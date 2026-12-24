import type { BusinessBase } from '../../shared/contracts/base.js';
import type { PenaltyRule } from '../../../shared/attendance-penalty.js';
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
