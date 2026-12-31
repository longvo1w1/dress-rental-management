import type { Express } from 'express';
import type { ClientSession } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { defaultRoles, permissions } from '../../../shared/permissions.js';
import { config, defaults, type Revision } from '../../../shared/pricing/config.js';
import { ensure, storeFor } from '../rentals/context.js';
import { activeBranch } from '../../shared/business-context.js';
import { registerSimulator } from './simulate.js';
const table = (db: Database) => db.db.collection<Revision>('rentalPricingPolicies');
function initial(branchId: string): Revision {
  return {
    _id: 'base-' + branchId,
    branchId,
    config: defaults,
    version: '1.0',
    base: '',
    note: '19 chính sách mặc định',
    createdBy: 'Chouvie',
    createdAt: '1970-01-01T00:00:00.000Z',
    effectiveAt: '1970-01-01T00:00:00.000Z',
    publishedBy: 'Chouvie',
  };
}
export async function initializePolicies(db: Database) {
  const rows = table(db);
  await rows.createIndex({ branchId: 1, version: 1 }, { unique: true });
  for (const key of ['effectiveAt', 'requestId'])
    await rows.createIndex(
      { branchId: 1, [key]: 1 },
      { unique: true, partialFilterExpression: { [key]: { $type: 'string' } } },
    );
  for (const branch of await db.branches.find({}).toArray()) {
    const row = initial(branch._id);
    await rows.updateOne({ _id: row._id }, { $setOnInsert: row }, { upsert: true });
  }
  const codes = permissions.filter((x) => x.startsWith('pricing_policies.'));
  for (const code of codes)
    await db.db
      .collection<{ _id: string; code: string; module: string }>('permissions')
      .updateOne(
        { code },
        { $setOnInsert: { _id: randomUUID(), code, module: 'pricing_policies' } },
        { upsert: true },
      );
  for (const code of ['ADMIN', 'SUPER_ADMIN', 'MANAGER']) {
    const role = await db.roles.findOne({ code, isSystem: true });
    if (!role) continue;
    const migrations = db.db.collection<{ _id: string }>('rentalPolicyMigrations');
    const _id = 'permissions-1-' + role._id;
    if (await migrations.findOne({ _id })) continue;
    await db.roles.updateOne(
      { _id: role._id },
      {
        $addToSet: { permissions: { $each: defaultRoles[code].filter((x) => codes.includes(x)) } },
      },
    );
    await migrations.updateOne({ _id }, { $setOnInsert: { _id } }, { upsert: true });
  }
}
export async function current(
  db: Database,
  branchId: string,
  session?: ClientSession,
  now = new Date().toISOString(),
) {
  const row =
    (await table(db).findOne(
      { branchId, effectiveAt: { $type: 'string', $lte: now } },
      { sort: { effectiveAt: -1 }, session },
    )) ?? initial(branchId);
  return { ...row, config: config.parse(row.config) };
}
export function registerPolicies(app: Express, db: Database, core: Core) {
  const { branch } = storeFor(db, core),
    rows = table(db),
    url = '/api/pricing-policies';
  registerSimulator(app, db, core);
  app.get(url + '/current', core.guard('pricing_policies.view'), async (req, res) =>
    res.json(await current(db, await branch(req))),
  );
  app.get('/api/pricing/services', core.guard('rentals.create'), async (req, res) => {
    const { makeupSingle, makeupDress, firstWearA, firstWearB, eveningEnabled, eveningTime } =
      config.parse((await current(db, await branch(req))).config);
    res.json({ eveningEnabled, eveningTime, makeupSingle, makeupDress, firstWearA, firstWearB });
  });
  app.get('/api/pricing/shipping', core.guard('rentals.create'), async (req, res) =>
    res.json((await current(db, await branch(req))).config.lead),
  );
  app.get([url, url + '/history'], core.guard('pricing_policies.history'), async (req, res) => {
    const b = await branch(req),
      now = new Date().toISOString(),
      active = await current(db, b, undefined, now);
    const all = await rows.find({ branchId: b }).sort({ createdAt: -1 }).toArray();
    if (!all.some((x) => x.version === '1.0')) all.push(initial(b));
    res.json(
      all.map((x) => ({
        ...x,
        config: config.parse(x.config),
        status: x.supersededBy
          ? 'ARCHIVED'
          : x._id === active._id
            ? 'ACTIVE'
            : !x.effectiveAt
              ? 'DRAFT'
              : x.effectiveAt > now
                ? 'SCHEDULED'
                : 'ARCHIVED',
      })),
    );
  });
  const save = z.object({
    base: z.string().min(1),
    note: z.string().trim().min(1).max(500),
    config: config.optional(),
    source: z.string().optional(),
  });
  for (const kind of ['create', 'update', 'restore', 'publish'] as const) {
    const publish = kind === 'publish';
    const path = kind === 'create' ? url : url + '/:id' + (kind === 'update' ? '' : '/' + kind);
    app[kind === 'update' ? 'patch' : 'post'](path, async (req, res) =>
      res.json(
        await core.mutate(
          req,
          'pricing_policies.' + (kind === 'restore' ? 'create' : kind),
          async (session, auth) => {
            const branchId = await activeBranch(
              db,
              auth.user,
              core.context(req).activeBranch,
              session,
            );
            const now = new Date().toISOString(),
              actor = auth.user.fullName;
            const active = await current(db, branchId, session, now);
            const first = initial(branchId);
            await rows.updateOne(
              { _id: first._id },
              { $setOnInsert: first },
              { session, upsert: true },
            );
            const id = 'id' in req.params ? z.string().parse(req.params.id) : '';
            const old = id ? await rows.findOne({ _id: id, branchId }, { session }) : null;
            ensure(!id || old, 'Không tìm thấy phiên bản');
            if (publish && old) {
              const input = z
                .object({
                  requestId: z.uuid(),
                  base: z.string(),
                  effectiveAt: z.iso.datetime().optional(),
                })
                .parse(req.body);
              if (old.requestId === input.requestId) return old;
              ensure(
                !old.effectiveAt &&
                  old.base === active._id &&
                  input.base === active._id &&
                  !old.supersededBy,
                'Phiên bản đã thay đổi. Tải lại chính sách.',
              );
              if (input.effectiveAt)
                ensure(input.effectiveAt > now, 'Chọn thời điểm trong tương lai');
              const effectiveAt = input.effectiveAt
                ? new Date(input.effectiveAt).toISOString()
                : now;
              ensure(
                !(await rows.findOne({ branchId, effectiveAt }, { session })),
                'Đã có chính sách tại thời điểm này',
              );
              config.parse(old.config);
              const updated = {
                ...old,
                publishedBy: actor,
                publishedAt: now,
                effectiveAt,
                requestId: input.requestId,
              };
              await rows.replaceOne({ _id: id, branchId }, updated, { session });
              await core.record(
                req,
                session,
                auth.user,
                'PUBLISH',
                'pricing_policies',
                id,
                active,
                updated,
                [branchId],
              );
              return updated;
            }
            const input = save.parse(req.body);
            ensure(input.base === active._id, 'Chính sách đã thay đổi. Tải lại trước khi lưu.');
            if (kind === 'update') {
              ensure(
                old && !old.effectiveAt && !old.supersededBy && old.base === active._id,
                'Bản nháp đã thay đổi',
              );
            }
            if (kind === 'restore')
              ensure(old && auth.permissions.includes('pricing_policies.history'));
            const version = '1.' + (await rows.countDocuments({ branchId }, { session }));
            const row: Revision = {
              _id: randomUUID(),
              branchId,
              version,
              createdAt: now,
              createdBy: actor,
              base: active._id,
              note: input.note,
              config: config.parse(kind === 'restore' ? old?.config : input.config),
            };
            if (old) row.source = old._id;
            if (kind === 'update')
              await rows.updateOne({ _id: id }, { $set: { supersededBy: row._id } }, { session });
            await rows.insertOne(row, { session });
            await core.record(
              req,
              session,
              auth.user,
              kind.toUpperCase(),
              'pricing_policies',
              row._id,
              old ?? active,
              row,
              [branchId],
            );
            return row;
          },
        ),
      ),
    );
  }
}
