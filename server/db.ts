import {initializeFinance} from "./app/bootstrap/finance-schema.js";
import { databaseSchemas } from "./schemas.js";
import { devFixtureValidator, enableDevFixtureMetadata } from "./dev-fixture-metadata.js";
import { initializeBusiness } from "./app/bootstrap/customers-schema.js";
import { initializePhase10 } from "./app/bootstrap/workforce-schema.js";
import { initializeNetworkPolicy } from "./modules/attendance/network.js";
import { MongoClient, type ClientSession, type Db } from 'mongodb';
import type { z } from 'zod';
import { branchInput, employeeInput, roleInput, settingsInput } from "../shared/validation.js";
export type Base = { _id: string; createdAt: Date; updatedAt: Date; version: number };
export type User = Base &
  Omit<z.infer<typeof employeeInput>, 'temporaryPassword'> & {
    employeeCode: string;
    passwordHash: string;
    lastLoginAt: Date | null;
  };
export type Role = Base & z.infer<typeof roleInput> & { isSystem: boolean };
export type Branch = Base & z.infer<typeof branchInput>;
export type Settings = Base & z.infer<typeof settingsInput>;
export type Session = {
  _id: string;
  userId: string;
  expiresAt: Date;
  accessUntil: Date;
  activeBranch: string | null;
};
export type Audit = {
  _id: string;
  actorId: string;
  actorName: string;
  action: string;
  module: string;
  entityType: string;
  entityId: string;
  branchId: string | null;
  branchIds: string[];
  before: unknown;
  after: unknown;
  metadata: Record<string, unknown>;
  ip: string;
  userAgent: string;
  createdAt: Date;
};
export class Database {
  client: MongoClient;
  db: Db;
  constructor(uri: string, name: string) {
    this.client = new MongoClient(uri, {
      maxPoolSize: 20,
      minPoolSize: 0,
      maxIdleTimeMS: 60_000,
      serverSelectionTimeoutMS: 15_000,
      connectTimeoutMS: 15_000,
      retryReads: true,
      retryWrites: true,
    });
    this.db = this.client.db(name);
  }
  get users() {
    return this.db.collection<User>('users');
  }
  get roles() {
    return this.db.collection<Role>('roles');
  }
  get branches() {
    return this.db.collection<Branch>('branches');
  }
  get settings() {
    return this.db.collection<Settings>('settings');
  }
  get sessions() {
    return this.db.collection<Session>('sessions');
  }
  get audits() {
    return this.db.collection<Audit>('auditLogs');
  }
  async connect() {
    await this.client.connect();
    await this.initialize();
    return this;
  }
  async initialize() {
    const existing = await this.db.listCollections().toArray();
    for (const [name, schema] of Object.entries(databaseSchemas)) {
      const validator = devFixtureValidator(this.db, {
        $jsonSchema: { bsonType: 'object', ...schema },
      });
      if (existing.some((c) => c.name === name))
        await this.db.command({ collMod: name, validator, validationLevel: 'strict' });
      else await this.db.createCollection(name, { validator });
    }
    await this.users.createIndexes([
      { key: { username: 1 }, unique: true },
      { key: { employeeCode: 1 }, unique: true },
      { key: { email: 1 }, unique: true, partialFilterExpression: { email: { $gt: '' } } },
      { key: { branchIds: 1, status: 1 } },
      { key: { roleIds: 1 } },
    ]);
    await this.roles.createIndex({ code: 1 }, { unique: true });
    await this.branches.createIndex({ code: 1 }, { unique: true });
    await this.db.collection('permissions').createIndex({ code: 1 }, { unique: true });
    await this.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.sessions.createIndex({ userId: 1 });
    await this.audits.createIndexes([
      { key: { createdAt: -1 } },
      { key: { actorId: 1, createdAt: -1 } },
      { key: { module: 1, createdAt: -1 } },
      { key: { branchIds: 1, createdAt: -1 } },
      { key: { entityId: 1, createdAt: -1 } },
    ]);
    await this.db
      .collection('loginLimits')
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    for (const key of ['security', 'employee'])
      await this.db
        .collection<{ _id: string; seq: number }>('counters')
        .updateOne({ _id: key }, { $setOnInsert: { seq: 0 } }, { upsert: true });
    await initializeBusiness(this);
    await (await import('./infrastructure/mongodb/rentals.js')).initializeRentals(this);
  await this.db.collection('notifications').createIndexes([
    { key: { userId: 1, readAt: 1, createdAt: -1 } },
    { key: { branchId: 1, type: 1, createdAt: -1 } },
    { key: { dedupeKey: 1 }, unique: true, sparse: true },
  ]);
    await initializeFinance(this);
    await initializePhase10(this);
    await initializeNetworkPolicy(this);
    // Remove privileges inherited from the former broad Manager role on existing installs.
    await this.roles.updateOne(
      { code: 'MANAGER', isSystem: true },
      {
        $pull: {
          permissions: {
            $in: [
              'salary_structure.manage',
              'payroll.approve',
              'payroll.finalize',
              'payroll.mark_paid',
              'payroll.pay',
              'payroll.lock',
            ],
          },
        },
      },
    );
    await enableDevFixtureMetadata(this.db);
  }
  async transaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = this.client.startSession();
    try {
      return await session.withTransaction(
        async () => {
          // Serialize core administration to prevent concurrent privilege and reference races.
          await this.db
            .collection<{ _id: string; seq: number }>('counters')
            .updateOne({ _id: 'security' }, { $inc: { seq: 1 } }, { session });
          return fn(session);
        },
        { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
      );
    } finally {
      await session.endSession();
    }
  }
}
