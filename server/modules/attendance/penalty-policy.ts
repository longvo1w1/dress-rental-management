import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import type { BusinessBase } from "../../shared/contracts/customers.js";
import type { PenaltyRule } from "../../../shared/attendance-penalty.js";
import { base } from "../../shared/business-context.js";
import type { AttendanceReview, scheduledPayrollDay } from "../payroll/scheduled-payroll.js";

export type AttendancePenaltyPolicy = BusinessBase & {
  branchId: string;
  effectiveFrom: string;
  minuteRounding: 'CEIL';
  latePenaltyEnabled: boolean;
  earlyLeavePenaltyEnabled: boolean;
  lateRules: PenaltyRule[];
  earlyLeaveRules: PenaltyRule[];
  missingCheckIn?: {
    enabled: boolean;
    handling: 'MANAGER_REVIEW' | 'REMINDER';
    explanation: string;
    amount?: number;
  };
  missingCheckOut?: {
    enabled: boolean;
    handling: 'MANAGER_REVIEW' | 'REMINDER';
    explanation: string;
    amount?: number;
  };
  active: boolean;
  updatedBy: string;
  reason: string;
};
export type AttendancePenalty = BusinessBase & {
  type: 'ATTENDANCE_PENALTY';
  branchId: string;
  employeeId: string;
  scheduleId: string;
  attendanceId: string | null;
  date: string;
  exceptionType: 'LATE' | 'EARLY_LEAVE' | 'MISSING_CHECKIN' | 'MISSING_CHECKOUT';
  financialTreatment?: 'REVIEW_ONLY';
  configuredAmount?: number;
  managerDecisionVersion?: number;
  managerDecisionRef?: string;
  auditReference?: string;
  penaltyMinutes: number;
  policyId: string;
  ruleId: string;
  ruleVersion: number;
  amount: number;
  note: string;
  reviewNote: string;
  signature: string;
  activeKey: string | null;
  status: 'ACTIVE' | 'REMOVED';
  removedAt?: Date;
  overrideReason?: string;
};
export const penaltyStore = (db: Database) => ({
  policies: db.db.collection<AttendancePenaltyPolicy>('attendancePenaltyPolicies'),
  penalties: db.db.collection<AttendancePenalty>('attendancePenalties'),
});
export function penaltyMinutes(milliseconds: number) {
  return Math.max(0, Math.ceil(milliseconds / 60000));
}
export function matchPenaltyRule(
  policy: AttendancePenaltyPolicy | undefined,
  type: 'LATE' | 'EARLY_LEAVE',
  minutes: number,
) {
  if (
    !policy?.active ||
    !minutes ||
    (type === 'LATE' ? !policy.latePenaltyEnabled : !policy.earlyLeavePenaltyEnabled)
  )
    return null;
  return (
    (type === 'LATE' ? policy.lateRules : policy.earlyLeaveRules).find(
      (r) =>
        r.active && minutes >= r.fromMinutes && (r.toMinutes === null || minutes <= r.toMinutes),
    ) ?? null
  );
}
export async function reviewPenalties(
  db: Database,
  session: ClientSession,
  review: AttendanceReview,
  detail: ReturnType<typeof scheduledPayrollDay>['details'][number],
  overrides: Array<{ exceptionType: 'LATE' | 'EARLY_LEAVE'; amount: number; note: string }>,
  audit: (action: string, id: string, before: unknown, after: unknown) => Promise<void>,
) {
  const store = penaltyStore(db);
  const previous = await store.penalties
    .find({ scheduleId: review._id, branchId: review.branchId, status: 'ACTIVE' }, { session })
    .toArray();
  const remove = async (record: AttendancePenalty) => {
    const after = {
      ...record,
      status: 'REMOVED' as const,
      activeKey: null,
      removedAt: new Date(),
      updatedAt: new Date(),
      version: record.version + 1,
    };
    const result = await store.penalties.replaceOne(
      { _id: record._id, version: record.version },
      after,
      { session },
    );
    if (!result.modifiedCount) throw new Error('Concurrent discipline update');
    await audit('ATTENDANCE_PENALTY_REMOVED', record._id, record, after);
  };
  if (review.action !== 'APPLY_PENALTY' || review.status !== 'REJECTED') {
    for (const record of previous) await remove(record);
    return [];
  }
  const policy = await store.policies
    .find({ branchId: review.branchId, effectiveFrom: { $lte: review.date } }, { session })
    .sort({ effectiveFrom: -1, version: -1 })
    .limit(1)
    .next();
  const results: AttendancePenalty[] = [];
  for (const exceptionType of [
    'LATE',
    'EARLY_LEAVE',
    'MISSING_CHECKIN',
    'MISSING_CHECKOUT',
  ] as const) {
    const relevant =
      detail.exceptions.includes(exceptionType) ||
      (detail.exceptions.includes('MISSING_ATTENDANCE') &&
        ['MISSING_CHECKIN', 'MISSING_CHECKOUT'].includes(exceptionType));
    const old = previous.find((p) => p.exceptionType === exceptionType);
    if (
      old &&
      old.signature === detail.signature &&
      relevant &&
      old.managerDecisionVersion === review.version
    ) {
      results.push(old);
      continue;
    }
    if (old) await remove(old);
    if (!relevant || !policy?.active) continue;
    const minutes =
      exceptionType === 'LATE'
        ? detail.latePenaltyMinutes
        : exceptionType === 'EARLY_LEAVE'
          ? detail.earlyLeavePenaltyMinutes
          : 0;
    const missingPolicy =
      exceptionType === 'MISSING_CHECKIN'
        ? policy.missingCheckIn
        : exceptionType === 'MISSING_CHECKOUT'
          ? policy.missingCheckOut
          : undefined;
    const rule =
      exceptionType === 'LATE' || exceptionType === 'EARLY_LEAVE'
        ? matchPenaltyRule(policy, exceptionType, minutes)
        : null;
    if (missingPolicy ? !missingPolicy.enabled : !rule) continue;
    const override = overrides.find((o) => o.exceptionType === exceptionType);
    // Configuration/Manager rejection are not legal authority for a salary fine.
    // Record the configured value for review, with zero payroll deduction.
    const record: AttendancePenalty = {
      ...base(review.reviewedBy),
      type: 'ATTENDANCE_PENALTY',
      branchId: review.branchId,
      employeeId: review.employeeId,
      scheduleId: review._id,
      attendanceId: detail.attendanceIds[0] ?? null,
      date: review.date,
      exceptionType,
      penaltyMinutes: minutes,
      policyId: policy._id,
      ruleId: rule?.ruleId ?? exceptionType,
      ruleVersion: policy.version,
      amount: 0,
      configuredAmount: override?.amount ?? missingPolicy?.amount ?? rule?.amount ?? 0,
      financialTreatment: 'REVIEW_ONLY',
      managerDecisionVersion: review.version,
      managerDecisionRef: `${review._id}:${review.version}`,
      auditReference: `ATTENDANCE_PENALTY_CREATED:${review._id}:${review.version}:${exceptionType}`,
      note: missingPolicy?.explanation || rule?.note || exceptionType,
      reviewNote: review.reason,
      signature: detail.signature,
      activeKey: `${review.branchId}:${review._id}:${exceptionType}`,
      status: 'ACTIVE',
      ...(override ? { overrideReason: override.note } : {}),
    };
    await store.penalties.insertOne(record, { session });
    await audit('ATTENDANCE_PENALTY_CREATED', record._id, null, record);
    results.push(record);
  }
  return results;
}
