import { randomUUID } from 'node:crypto';
import type { Database } from "../../db.js";
import { audit } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import type { OvertimeRecord } from "../../shared/contracts/workforce.js";

export function isExplicitAutomaticOvertime(row: OvertimeRecord) {
  // Legacy writer had no source enum. Require its complete provenance tuple,
  // never infer automatic origin from duration, a free-text note alone or age.
  return Boolean(
    row.attendanceId &&
    row.shiftId &&
    row.idempotencyKey === `attendance:${row.attendanceId}` &&
    row.note === 'Tự động phát hiện từ giờ check-out.' &&
    row.reason === 'Làm việc sau giờ kết thúc ca.',
  );
}

export async function cleanupAutomaticOvertime(
  db: Database,
  options: { execute?: boolean; actorId: string; branchId?: string; correlationId?: string },
) {
  if (!options.actorId.trim()) throw new Error('Cleanup requires an accountable actor');
  const correlationId = options.correlationId ?? randomUUID();
  const store = phase10Store(db);
  const rows = await store.overtime
    .find(options.branchId ? { branchId: options.branchId } : {})
    .toArray();
  const results: Array<{
    id: string;
    branchId: string;
    attendanceId: string | null;
    reason: string;
    changed: boolean;
  }> = [];
  for (const snapshot of rows) {
    // Recheck eligibility inside the same transaction as the conditional mutation
    // and audit. Core review/payroll mutations share Database.transaction locking.
    const inspect = async (session?: import('mongodb').ClientSession) => {
      const row = await store.overtime.findOne({ _id: snapshot._id }, { session });
      let reason = 'ELIGIBLE';
      if (!row) reason = 'NOT_FOUND';
      else if (!isExplicitAutomaticOvertime(row)) reason = 'AMBIGUOUS_OR_MANUAL_SOURCE';
      else if (
        row.status !== 'PENDING' ||
        row.approvedBy ||
        row.approvedAt ||
        row.approvedMinutes !== null ||
        row.calculatedAt
      )
        reason = 'NOT_UNAPPROVED_PENDING';
      else if (await store.payrollEntries.findOne({ overtimeRecordIds: row._id }, { session }))
        reason = 'LINKED_PAYROLL_ENTRY';
      else if (
        await store.payrollPeriods.findOne(
          {
            branchId: row.branchId,
            from: { $lte: row.workDate },
            to: { $gte: row.workDate },
            status: { $ne: 'DRAFT' },
          },
          { session },
        )
      )
        reason = 'PROTECTED_PAYROLL_PERIOD';
      else if (
        !(await store.attendance.findOne(
          {
            _id: row.attendanceId!,
            employeeId: row.employeeId,
            branchId: row.branchId,
            scheduleId: row.shiftId!,
            date: row.workDate,
          },
          { session },
        ))
      )
        reason = 'INVALID_ATTENDANCE_LINK';
      let changed = false;
      if (reason === 'ELIGIBLE' && options.execute && row && session) {
        const now = new Date();
        const after = await store.overtime.findOneAndUpdate(
          { _id: row._id, version: row.version, status: 'PENDING' },
          {
            $set: { status: 'CANCELLED', reason: 'AUTO_OT_POLICY_DISABLED', updatedAt: now },
            $inc: { version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!after) throw new Error('Concurrent OT modification; retry cleanup');
        await audit(db, session, {
          action: 'AUTO_OT_POLICY_DISABLED',
          module: 'overtime',
          entityType: 'overtime',
          entityId: row._id,
          actorId: options.actorId,
          actorName: 'Authorized OT cleanup',
          branchId: row.branchId,
          branchIds: [row.branchId],
          before: row,
          after,
          metadata: { correlationId, reason: 'AUTO_OT_POLICY_DISABLED' },
          ip: '',
          userAgent: 'automatic-overtime-cleanup',
        });
        changed = true;
      }
      return {
        id: snapshot._id,
        branchId: snapshot.branchId,
        attendanceId: snapshot.attendanceId,
        reason,
        changed,
      };
    };
    results.push(options.execute ? await db.transaction(inspect) : await inspect());
  }
  return {
    mode: options.execute ? 'execute' : 'dry-run',
    correlationId,
    total: results.length,
    eligible: results.filter((r) => r.reason === 'ELIGIBLE').length,
    changed: results.filter((r) => r.changed).length,
    skipped: results.filter((r) => r.reason !== 'ELIGIBLE').length,
    results,
  };
}
