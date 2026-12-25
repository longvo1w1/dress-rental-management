import { Temporal } from '@js-temporal/polyfill';
import { randomUUID } from 'node:crypto';
import type { Database } from "../../db.js";
import { audit } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { ensureWeeklyPayrollPeriods } from "./weekly-payroll-periods.js";
import { calculatePayrollPreview } from "./payroll-calculation.js";
import { payrollHistorySnapshot } from "./payroll-history.js";

const actor = 'SYSTEM_WEEKLY_PAYROLL';
type Job = {
  _id: string;
  revision: number;
  day?: string;
  state?: string;
  calculatedAt?: Date;
  failedAt?: Date;
  error?: string;
};

// The branch lock is the same transaction lock used by source edits and Manager
// submission. All effects and the durable daily checkpoint commit together.
export async function runPayrollAutomation(db: Database, now = new Date()) {
  const created = await ensureWeeklyPayrollPeriods(db, now);
  const result = { ...created, refreshed: 0, closed: 0 };
  const jobs = db.db.collection<Job>('payrollAutomationJobs');
  const periods = await phase10Store(db)
    .payrollPeriods.find({
      createdSource: 'AUTOMATIC',
      periodType: 'WEEKLY',
      status: 'DRAFT',
    })
    .toArray();
  for (const candidate of periods) {
    const jobId = `weekly:${candidate._id}`;
    try {
      const outcome = await db.transaction(async (session) => {
        await db.db
          .collection<{ _id: string; revision: number }>('attendanceWorkflowLocks')
          .updateOne(
            { _id: candidate.branchId },
            { $inc: { revision: 1 } },
            { upsert: true, session },
          );
        await jobs.updateOne({ _id: jobId }, { $inc: { revision: 1 } }, { upsert: true, session });
        const s = phase10Store(db);
        const period = await s.payrollPeriods.findOne(
          { _id: candidate._id, status: 'DRAFT' },
          { session },
        );
        if (!period || Temporal.PlainDate.from(period.from).dayOfWeek !== 7) return 'SKIPPED';
        const branch = await db.branches.findOne(
          { _id: period.branchId, active: true },
          { session },
        );
        if (!branch) return 'SKIPPED';
        const zone = period.timezone ?? branch.timezone ?? 'Asia/Ho_Chi_Minh';
        const today = Temporal.Instant.from(now.toISOString())
          .toZonedDateTimeISO(zone)
          .toPlainDate()
          .toString();
        const job = await jobs.findOne({ _id: jobId }, { session });
        if (period.to < today) {
          // Freeze the last preview; never recompute an expired week on catch-up.
          await s.payrollPeriods.updateOne(
            { _id: period._id, status: 'DRAFT' },
            {
              $set: { status: 'MANAGER_REVIEW', updatedAt: now },
              $inc: { version: 1 },
            },
            { session },
          );
          await jobs.updateOne(
            { _id: jobId },
            { $set: { state: 'READY_FOR_REVIEW', day: today }, $unset: { error: '' } },
            { session },
          );
          await audit(db, session, {
            action: 'AUTOMATIC_WEEKLY_CLOSE',
            module: 'payroll',
            metadata: {},
            entityId: period._id,
            entityType: 'payroll',
            actorId: actor,
            actorName: actor,
            branchId: period.branchId,
            branchIds: [period.branchId],
            before: { status: period.status },
            after: { status: 'MANAGER_REVIEW', calculatedAt: period.calculatedAt },
            ip: '',
            userAgent: 'payroll-worker',
          });
          return 'CLOSED';
        }
        if (
          period.from > today ||
          (job?.day === today && ['SUCCEEDED', 'BLOCKED'].includes(job.state ?? ''))
        )
          return 'SKIPPED';
        const before = await payrollHistorySnapshot(db, period, session);
        const calculation = await calculatePayrollPreview(
          db,
          session,
          period.branchId,
          period._id,
          actor,
          now,
        );
        await jobs.updateOne(
          { _id: jobId },
          {
            $set: {
              day: today,
              state: calculation.blockingIssues ? 'BLOCKED' : 'SUCCEEDED',
              calculatedAt: now,
            },
            $unset: { error: '', failedAt: '' },
          },
          { session },
        );
        await audit(db, session, {
          action: 'AUTOMATIC_DAILY_PREVIEW',
          module: 'payroll',
          metadata: {},
          entityId: period._id,
          entityType: 'payroll',
          actorId: actor,
          actorName: actor,
          branchId: period.branchId,
          branchIds: [period.branchId],
          before,
          after: await payrollHistorySnapshot(db, calculation.period, session),
          ip: '',
          userAgent: 'payroll-worker',
        });
        return 'REFRESHED';
      });
      if (outcome === 'REFRESHED') result.refreshed++;
      if (outcome === 'CLOSED') result.closed++;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Payroll job failed';
      await db.transaction(async (session) => {
        const current = await jobs.findOne({ _id: jobId }, { session });
        // Another instance may already have committed a newer successful run.
        if (!current?.calculatedAt || current.calculatedAt < now)
          await jobs.updateOne(
            { _id: jobId },
            { $set: { state: 'FAILED', failedAt: now, error: message }, $inc: { revision: 1 } },
            { upsert: true, session },
          );
        await db.db
          .collection<{
            _id: string;
            jobId: string;
            periodId: string;
            branchId: string;
            failedAt: Date;
            error: string;
          }>('payrollAutomationFailures')
          .insertOne(
            {
              _id: randomUUID(),
              jobId,
              periodId: candidate._id,
              branchId: candidate.branchId,
              failedAt: now,
              error: message,
            },
            { session },
          );
      });
      result.errors.push({ branchId: candidate.branchId, message });
    }
  }
  return result;
}
