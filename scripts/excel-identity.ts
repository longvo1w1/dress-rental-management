import type { Db, MongoClient } from 'mongodb';
import { excelIdentity } from '../shared/rental-review.js';
type Source = {
  _id: string;
  branchId: string;
  excel?: { deposit?: string };
  reviewEdit?: unknown;
  deposit: number;
  excelGuarantee?: string;
};
const tag = 'EXCEL_ID_BOTH_V1';
export async function migrateIdentity(
  client: MongoClient,
  db: Db,
  branchId: string,
  mode: 'dry-run' | 'apply' | 'rollback' = 'dry-run',
) {
  const rows = db.collection<Source>('rentals');
  const backups = db.collection<{ _id: string; branchId: string; original: string; at: Date }>(
    'excelIdentityBackupV1',
  );
  const report = { scanned: 0, eligible: 0, updated: 0, manual: 0, unknown: [] as string[] };
  for await (const row of rows.find(
    { branchId, excel: { $exists: true } },
    { projection: { 'excel.deposit': 1, reviewEdit: 1, deposit: 1, excelGuarantee: 1 } },
  )) {
    report.scanned++;
    if (row.reviewEdit) {
      report.manual++;
      continue;
    }
    const original = row.excel?.deposit ?? '';
    if (!excelIdentity(original) || row.deposit) {
      if (!/^\s*\d+(?:[.,]\d+)?\s*(CK|TM)\s*$/iu.test(original)) report.unknown.push(row._id);
      continue;
    }
    const undo = mode === 'rollback';
    if (undo ? row.excelGuarantee !== tag : row.excelGuarantee !== undefined) continue;
    report.eligible++;
    if (mode === 'dry-run') continue;
    const changed = await client.withSession((session) =>
      session.withTransaction(async () => {
        const filter = {
          _id: row._id,
          branchId,
          'excel.deposit': original,
          deposit: 0,
          reviewEdit: { $exists: false },
          excelGuarantee: undo ? tag : { $exists: false },
        };
        if (!(await rows.findOne(filter, { session }))) return 0;
        if (!undo)
          await backups.updateOne(
            { _id: row._id, branchId },
            { $setOnInsert: { original, at: new Date() } },
            { upsert: true, session },
          );
        if (!(await backups.findOne({ _id: row._id, branchId, original }, { session })))
          throw Error('Không khớp bản sao trước khi cập nhật');
        return (
          await rows.updateOne(
            filter,
            undo ? { $unset: { excelGuarantee: '' } } : { $set: { excelGuarantee: tag } },
            { session },
          )
        ).modifiedCount;
      }),
    );
    report.updated += changed;
  }
  return report;
}
