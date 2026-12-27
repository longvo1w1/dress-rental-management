import type { Database } from "../../db.js";
type Rule = Record<string, unknown>;
const str: Rule = { bsonType: 'string' },
  date: Rule = { bsonType: 'date' },
  nullableDate: Rule = { bsonType: ['date', 'null'] },
  bool: Rule = { bsonType: 'bool' },
  num: Rule = { bsonType: ['int', 'long', 'double'], minimum: 0 },
  nullableString: Rule = { bsonType: ['string', 'null'] },
  object: Rule = { bsonType: 'object' },
  array: Rule = { bsonType: 'array' };
const base = {
  _id: str,
  createdAt: date,
  updatedAt: date,
  version: { ...num, minimum: 1 },
  createdBy: str,
};
const scope = { customerId: str, originalCustomerId: str, branchId: str };
const ids: Rule = { bsonType: 'array', uniqueItems: true, items: str };
const fields = (properties: Record<string, Rule>, optional: Record<string, Rule> = {}) => ({
  $jsonSchema: {
    bsonType: 'object',
    required: Object.keys(properties),
    additionalProperties: false,
    properties: { ...properties, ...optional },
  },
});
export async function initializeBusiness(db: Database) {
  const schemas: Record<string, Record<string, unknown>> = {
    customers: fields({
      ...base,
      fullName: { ...str, minLength: 1 },
      phone: nullableString,
      email: str,
      birthday: nullableString,
      gender: str,
      avatar: str,
      address: str,
      note: str,
      tags: ids,
      source: str,
      branchId: str,
      status: { enum: ['ACTIVE', 'INACTIVE', 'BLOCKED', 'MERGED'] },
      customerCode: str,
      normalizedPhone: nullableString,
      searchKeys: ids,
      lastVisitAt: nullableDate,
      mergedIntoCustomerId: nullableString,
    }),
    customerTags: fields({ ...base, code: str, name: str, description: str, active: bool }),
    customerNotes: fields({ ...base, ...scope, content: str, updatedBy: str }),
    customerTimeline: fields({
      ...base,
      ...scope,
      action: str,
      entityId: str,
      actorName: str,
      details: object,
    }),
    customerImports: fields({
      ...base,
      branchId: str,
      expiresAt: date,
      status: { enum: ['PREVIEW', 'COMMITTED'] },
      fileHash: str,
      rows: array,
      result: { bsonType: ['object', 'null'] },
    }),
    migrations: fields({ _id: str, appliedAt: date }),
  };
  const existing = await db.db.listCollections().toArray();
  for (const [name, validator] of Object.entries(schemas)) {
    if (existing.some((c) => c.name === name))
      await db.db.command({ collMod: name, validator, validationLevel: 'strict' });
    else await db.db.createCollection(name, { validator });
  }
  const c = (name: string) => db.db.collection(name);
  await c('customers').createIndexes([
    { key: { customerCode: 1 }, unique: true },
    { key: { branchId: 1, normalizedPhone: 1 } },
    { key: { branchId: 1, status: 1, createdAt: -1 } },
    { key: { searchKeys: 1, branchId: 1 } },
    { key: { mergedIntoCustomerId: 1 } },
    { key: { branchId: 1, tags: 1 } },
  ]);
  for (const name of ['customerTags'])
    await c(name).createIndex({ code: 1 }, { unique: true });
  for (const name of ['customerNotes', 'customerTimeline'])
    await c(name).createIndex({ customerId: 1, createdAt: -1 });
  await c('customerImports').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  for (const key of ['customer'])
    await db.db
      .collection<{ _id: string; seq: number }>('counters')
      .updateOne({ _id: key }, { $setOnInsert: { seq: 0 } }, { upsert: true });
}
