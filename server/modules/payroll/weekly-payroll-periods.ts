import { payrollPeriodType } from "./payroll-routing.js";
import { Temporal } from '@js-temporal/polyfill';
import { createHash } from 'node:crypto';
import type { Database } from "../../db.js";
import { base, nextCode } from "../../shared/business-context.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import type { PayrollPeriod } from "../../shared/contracts/workforce.js";
import { audit } from "../../security.js";

const actor = 'SYSTEM_WEEKLY_PAYROLL';
export function payrollWeek(now: Date, timezone = 'Asia/Ho_Chi_Minh') {
  const date = Temporal.Instant.from(now.toISOString()).toZonedDateTimeISO(timezone).toPlainDate();
  const sunday = date.subtract({ days: date.dayOfWeek % 7 });
  return weeklyPeriod(sunday.toString(), timezone);
}
export function weeklyPeriod(from: string, timezone: string) {
  const sunday = Temporal.PlainDate.from(from);
  if (sunday.dayOfWeek !== 7) throw new Error('Weekly payroll start must be Sunday');
  const next = sunday.add({ days: 7 }),
    saturday = next.subtract({ days: 1 });
  const timestamp = (date: Temporal.PlainDate) =>
    new Date(
      Number(date.toZonedDateTime({ timeZone: timezone, plainTime: '00:00' }).epochMilliseconds),
    );
  const label = (date: Temporal.PlainDate) =>
    `${String(date.day).padStart(2, '0')}/${String(date.month).padStart(2, '0')}`;
  return {
    from,
    to: saturday.toString(),
    periodStart: timestamp(sunday),
    periodEnd: timestamp(next),
    timezone,
    name: `Kỳ lương ${label(sunday)}${sunday.year !== saturday.year ? `/${sunday.year}` : ''}–${label(saturday)}/${saturday.year}`,
  };
}

// Startup + timer, independent of UI. A transaction commits each missing week and
// its cursor/audit together; another instance retries and observes the same row.
export async function ensureWeeklyPayrollPeriods(db: Database, now = new Date()) {
  const branches = await db.branches.find({ active: true }).toArray();
  const result = { created: 0, errors: [] as Array<{ branchId: string; message: string }> };
  for (const branch of branches) {
    try {
      const timezone = branch.timezone || 'Asia/Ho_Chi_Minh';
      const current = payrollWeek(now, timezone);
      const cursorId = `weekly-payroll-sunday-v2:${branch._id}`;
      for (let batch = 0; batch < 52; batch++) {
        const progress = await db.transaction(async (session) => {
          const cursors = db.db.collection<{ _id: string; seq: number }>('counters');
          const cursor = await cursors.findOne({ _id: cursorId }, { session });
          // First enablement starts this week; never silently creates historical payroll.
          const from = cursor
            ? Temporal.PlainDate.from('1970-01-01').add({ days: cursor.seq }).toString()
            : current.from;
          if (from > current.from) return { done: true, created: false };
          const week = weeklyPeriod(from, timezone);
          const key = createHash('sha256')
            .update(
              JSON.stringify([
                branch._id,
                week.periodStart.toISOString(),
                week.periodEnd.toISOString(),
                'WEEKLY',
              ]),
            )
            .digest('hex');
          const store = phase10Store(db);
          const existing = await store.payrollPeriods.findOne(
            { branchId: branch._id, from: week.from, to: week.to },
            { session },
          );
          if (!existing) {
            const overlap = (
              await store.payrollPeriods
                .find(
                  { branchId: branch._id, from: { $lte: week.to }, to: { $gte: week.from } },
                  { session },
                )
                .toArray()
            ).find((row) => payrollPeriodType(row) === 'WEEKLY');
            if (overlap)
              throw new Error(
                'WEEKLY_CALENDAR_CONFLICT: Existing payroll overlaps the Sunday calendar; authorized reconciliation required.',
              );
            const row: PayrollPeriod = {
              ...base(actor),
              ...week,
              branchId: branch._id,
              code: await nextCode(db, 'payroll-period', 'PAY', session),
              periodType: 'WEEKLY',
              createdSource: 'AUTOMATIC',
              idempotencyKey: key,
              status: 'DRAFT',
              attendanceClosedAt: null,
              attendanceClosedBy: null,
              calculatedAt: null,
              approvedBy: null,
              approvedAt: null,
              managerId: null,
              managerApprovedAt: null,
              managerNote: '',
              finalizedBy: null,
              finalizedAt: null,
              finalAmount: null,
              lockedBy: null,
              lockedAt: null,
              paidAt: null,
            };
            await store.payrollPeriods.insertOne(row, { session });
            await audit(db, session, {
              action: 'AUTOMATIC_WEEKLY_CREATE',
              module: 'payroll',
              entityId: row._id,
              entityType: 'payroll',
              actorId: actor,
              actorName: 'Weekly payroll worker',
              branchId: branch._id,
              branchIds: [branch._id],
              before: null,
              metadata: { createdSource: 'AUTOMATIC', idempotencyKey: key },
              after: {
                periodType: 'WEEKLY',
                from: row.from,
                to: row.to,
                periodStart: row.periodStart,
                periodEnd: row.periodEnd,
                createdSource: 'AUTOMATIC',
              },
              ip: '',
              userAgent: 'weekly-payroll-worker',
            });
          }
          const nextWeek = Temporal.PlainDate.from(from).add({ days: 7 }).toString();
          await cursors.updateOne(
            { _id: cursorId },
            {
              $set: {
                seq: Temporal.PlainDate.from(nextWeek).since(Temporal.PlainDate.from('1970-01-01'))
                  .days,
              },
            },
            { upsert: true, session },
          );
          return { done: nextWeek > current.from, created: !existing };
        });
        if (progress.created) result.created++;
        if (progress.done) break;
      }
    } catch (error) {
      result.errors.push({
        branchId: branch._id,
        message: error instanceof Error ? error.message : 'Weekly payroll job failed',
      });
    }
  }
  return result;
}
