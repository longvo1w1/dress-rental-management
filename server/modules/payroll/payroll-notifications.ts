import { randomUUID } from 'node:crypto';
import type { Database } from "../../db.js";
import { authority } from "../../security.js";
import { isSuperAdmin } from "../../shared/business-context.js";
import type { ClientSession } from 'mongodb';

export async function enqueuePayrollNotification(
  db: Database,
  periodId: string,
  version: number,
  action: string,
  session: ClientSession,
) {
  const result = await db.audits.updateOne(
    {
      entityId: periodId,
      action,
      $or: [{ 'after.period.version': version }, { 'after.version': version }],
    },
    { $set: { 'metadata.payrollDelivery.enqueuedAt': new Date() } },
    { session },
  );
  if (result.matchedCount !== 1) throw new Error('Payroll notification audit event missing');
}

const actions = [
  'PAYROLL_SUBMITTED_TO_ADMIN',
  'PAYROLL_MANAGER_APPROVE',
  'PAYROLL_RETURN_FOR_CORRECTION',
  'PAYROLL_FINALIZE',
];
export async function deliverPayrollNotifications(db: Database, now = new Date()) {
  const events = await db.audits
    .find({
      module: 'payroll',
      action: { $in: actions },
      'metadata.payrollDelivery.enqueuedAt': { $exists: true },
      'metadata.payrollDelivery.completedAt': { $exists: false },
      $or: [
        { 'metadata.payrollDelivery.retryAt': { $exists: false } },
        { 'metadata.payrollDelivery.retryAt': { $lte: now } },
      ],
    })
    .sort({ createdAt: 1 })
    .limit(50)
    .toArray();
  for (const event of events) {
    try {
      const envelope = event.after as {
        period?: { branchId: string; managerId?: string; version: number; periodType?: string };
        branchId?: string;
        managerId?: string;
        version?: number;
        periodType?: string;
        reason?: string;
      };
      const period = envelope.period ?? envelope;
      const branchId = period.branchId;
      if (!branchId) throw new Error('Missing payroll event branch');
      const submitted = ['PAYROLL_SUBMITTED_TO_ADMIN', 'PAYROLL_MANAGER_APPROVE'].includes(
        event.action,
      );
      const users = await db.users
        .find({ status: 'ACTIVE', ...(submitted ? {} : { _id: period.managerId }) })
        .toArray();
      for (const user of users) {
        const auth = await authority(db, user._id);
        const cross = isSuperAdmin(auth) && auth.permissions.includes('payroll.cross_branch_view');
        if (
          !auth.permissions.includes('payroll.view') ||
          (!cross && !user.allBranches && !user.branchIds.includes(branchId))
        )
          continue;
        if (
          submitted &&
          !auth.permissions.includes('payroll.finalize') &&
          !auth.permissions.includes('payroll.return')
        )
          continue;
        const dedupeKey = `payroll:${event.entityId}:${period.version}:${event.action}:${user._id}`;
        await db.db.collection('notifications').updateOne(
          { dedupeKey },
          {
            $setOnInsert: {
              _id: randomUUID(),
              dedupeKey,
              branchId,
              userId: user._id,
              type: event.action,
              title: submitted
                ? 'Bảng lương cần duyệt'
                : event.action === 'PAYROLL_RETURN_FOR_CORRECTION'
                  ? 'Bảng lương đã trả lại'
                  : 'Bảng lương đã chốt',
              message: envelope.reason ?? '',
              severity: 'INFO',
              entityType: 'payroll',
              entityId: event.entityId,
              readAt: null,
              createdAt: now,
              metadata: {
                auditId: event._id,
                submissionVersion: period.version,
                href: submitted
                  ? `/payroll/approvals?periodId=${event.entityId}&periodType=${period.periodType ?? 'WEEKLY'}&branchId=${branchId}`
                  : `/payroll?periodId=${event.entityId}&periodType=${period.periodType ?? 'WEEKLY'}&branchId=${branchId}`,
              },
            },
          },
          { upsert: true },
        );
      }
      await db.audits.updateOne(
        { _id: event._id },
        {
          $set: {
            'metadata.payrollDelivery.completedAt': now,
            'metadata.payrollDelivery.lastError': null,
          },
          $unset: { 'metadata.payrollDelivery.retryAt': '' },
        },
      );
    } catch (error) {
      await db.audits.updateOne(
        { _id: event._id },
        {
          $set: {
            'metadata.payrollDelivery.lastError':
              error instanceof Error ? error.name : 'DeliveryError',
            'metadata.payrollDelivery.retryAt': new Date(now.getTime() + 60000),
          },
          $inc: { 'metadata.payrollDelivery.attempts': 1 },
        },
      );
    }
  }
}
