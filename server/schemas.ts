import { permissions } from "../shared/permissions.js";
import { settingsInput } from "../shared/validation.js";
type Rule = Record<string, unknown>;
const string: Rule = { bsonType: 'string' },
  boolean: Rule = { bsonType: 'bool' },
  date: Rule = { bsonType: 'date' },
  number: Rule = { bsonType: ['int', 'long', 'double'], minimum: 0 };
const ids: Rule = { bsonType: 'array', uniqueItems: true, items: string };
const time: Rule = { bsonType: 'string', pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' };
const base = { _id: string, createdAt: date, updatedAt: date, version: { ...number, minimum: 1 } };
const shape = (properties: Record<string, Rule>, required = Object.keys(properties)) => ({
  required,
  additionalProperties: false,
  properties,
});
export const databaseSchemas: Record<string, Record<string, unknown>> = {
  users: shape({
    ...base,
    username: { ...string, pattern: '^[a-z0-9_.-]{3,60}$' },
    employeeCode: string,
    fullName: { ...string, minLength: 1, maxLength: 300 },
    phone: string,
    email: string,
    avatar: string,
    note: { ...string, maxLength: 2000 },
    passwordHash: { ...string, pattern: '^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$' },
    roleIds: { ...ids, minItems: 1, maxItems: 30 },
    branchIds: { ...ids, minItems: 1, maxItems: 100 },
    allBranches: boolean,
    status: { enum: ['ACTIVE', 'INACTIVE'] },
    forcePasswordChange: boolean,
    lastLoginAt: { bsonType: ['date', 'null'] },
  }),
  roles: shape({
    ...base,
    name: { ...string, minLength: 1 },
    code: { ...string, pattern: '^[A-Z0-9_]{2,40}$' },
    description: string,
    active: boolean,
    isSystem: boolean,
    permissions: { bsonType: 'array', uniqueItems: true, items: { enum: permissions } },
  }),
  branches: shape({
    ...base,
    code: { ...string, pattern: '^[A-Z0-9_-]{2,20}$' },
    name: { ...string, minLength: 1 },
    address: string,
    phone: string,
    email: string,
    timezone: string,
    openingTime: time,
    closingTime: time,
    active: boolean,
  }),
  settings: shape({
    ...base,
    ...Object.fromEntries(Object.keys(settingsInput.shape).map((k) => [k, string])),
    dateFormat: { enum: ['dd/MM/yyyy', 'yyyy-MM-dd'] },
    timeFormat: { enum: ['HH:mm', 'hh:mm a'] },
    currency: { ...string, pattern: '^[A-Z]{3}$' },
    defaultOpeningTime: time,
    defaultClosingTime: time,
    ...Object.fromEntries(
      ['customerCodePrefix', 'employeeCodePrefix', 'orderCodePrefix', 'paymentCodePrefix'].map(
        (k) => [k, { ...string, pattern: '^[A-Z][A-Z0-9]{0,11}$' }],
      ),
    ),
  }),
  sessions: shape({
    _id: string,
    userId: string,
    expiresAt: date,
    accessUntil: date,
    activeBranch: { bsonType: ['string', 'null'] },
  }),
  auditLogs: shape({
    _id: string,
    actorId: string,
    actorName: string,
    action: string,
    module: string,
    entityType: string,
    entityId: string,
    branchId: { bsonType: ['string', 'null'] },
    branchIds: ids,
    before: {},
    after: {},
    metadata: { bsonType: 'object' },
    ip: string,
    userAgent: string,
    createdAt: date,
  }),
  permissions: shape({ _id: string, code: { enum: permissions }, module: string }),
  counters: shape({ _id: string, seq: number }),
  loginLimits: shape({ _id: string, count: number, expiresAt: date }),
};
