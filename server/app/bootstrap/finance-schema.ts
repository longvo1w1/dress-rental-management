import type { Database } from "../../db.js";
type R = Record<string, unknown>;
const s: R = { bsonType: 'string' },
  ns: R = { bsonType: ['string', 'null'] },
  d: R = { bsonType: 'date' },
  n: R = { bsonType: ['int', 'long', 'double'], multipleOf: 1 },
  nn: R = { ...n, minimum: 0 },
  common = { _id: s, createdAt: d, updatedAt: d, createdBy: s, version: { ...nn, minimum: 1 } };
export async function initializeFinance(db: Database) {
  const names = new Set((await db.db.listCollections().toArray()).map((x) => x.name)),
    schemas: Record<string, Record<string, R>> = {
      financialTransactions: {
        ...common,
        transactionCode: s,
        branchId: s,
        type: s,
        categoryId: ns,
        amount: { ...nn, minimum: 1 },
        direction: s,
        paymentMethod: s,
        referenceType: s,
        referenceId: s,
        referenceCode: s,
        customerId: ns,
        employeeId: ns,
        cashierShiftId: ns,
        transactionAt: d,
        description: s,
        note: s,
        status: s,
        reversalOfId: ns,
      },
    };
  for (const [name, properties] of Object.entries(schemas)) {
    const validator = {
      $jsonSchema: {
        bsonType: 'object',
        required: Object.keys(properties),
        properties,
        additionalProperties: false,
      },
    };
    if (names.has(name))
      await db.db.command({ collMod: name, validator, validationLevel: 'strict' });
    else await db.db.createCollection(name, { validator });
  }
  const f = db.db.collection('financialTransactions');
  await f.createIndexes([
    { key: { transactionCode: 1 }, unique: true },
    { key: { referenceType: 1, referenceId: 1, type: 1 }, unique: true },
    { key: { branchId: 1, transactionAt: -1 } },
    { key: { cashierShiftId: 1, transactionAt: 1 } },
    { key: { customerId: 1, transactionAt: -1 } },
  ]);
  for (const key of ['financial', 'expense', 'shift', 'cash-movement'])
    await db.db
      .collection<{ _id: string; seq: number }>('counters')
      .updateOne({ _id: key }, { $setOnInsert: { seq: 0 } }, { upsert: true });
}
