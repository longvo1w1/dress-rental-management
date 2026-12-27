import { BSON, type ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import { fail, sanitize } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";

// Reserve space for the audit envelope and MongoDB's 16 MiB document limit.
export function checkedPayrollHistory(value: unknown) {
  const safe = sanitize(value) as Record<string, unknown>;
  if (BSON.calculateObjectSize(safe) > 8 * 1024 * 1024)
    fail(
      409,
      'PAYROLL_HISTORY_TOO_LARGE',
      'Snapshot quá lớn để lưu lịch sử an toàn. Liên hệ quản trị; chưa gửi bảng lương.',
    );
  return safe;
}
export async function payrollHistorySnapshot(
  db: Database,
  period: { _id: string },
  session: ClientSession,
) {
  return checkedPayrollHistory({
    period,
    entries: await phase10Store(db)
      .payrollEntries.find({ periodId: period._id }, { session })
      .toArray(),
  });
}
