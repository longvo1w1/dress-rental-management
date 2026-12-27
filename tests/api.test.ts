import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { Database, type User, type Role, type Branch } from "../server/db";
import { createApp } from "../server/app";
import { seed } from "../server/seed";
import { configSchema } from "../server/config";
import { defaultRoles, permissions } from "../shared/permissions";
import { initialSettings } from "../shared/validation";
import { audit, canAccessBranch, hashPassword, sanitize } from "../server/security";
let mongo: MongoMemoryReplSet,
  db: Database,
  app: ReturnType<typeof createApp>,
  admin: ReturnType<typeof request.agent>;
let branch: Branch, roles: Role[], adminUser: User;
const origin = 'http://127.0.0.1:5173',
  secret = 'Strong-local-test-password-42!';
const headers = { Origin: origin, 'X-Requested-With': '79sports' };
type Agent = ReturnType<typeof request.agent>;
const login = (agent: Agent, username: string, password = secret) =>
  agent.post('/api/auth/login').set(headers).send({ username, password });
async function fixture(code: string, overrides: Partial<User> = {}) {
  const now = new Date(),
    name = `test_${randomUUID().slice(0, 8)}`;
  const user: User = {
    _id: randomUUID(),
    username: name,
    employeeCode: `T${randomUUID()}`,
    fullName: name,
    phone: '',
    email: '',
    avatar: '',
    note: '',
    roleIds: [roles.find((r) => r.code === code)!._id],
    branchIds: [branch._id],
    allBranches: false,
    status: 'ACTIVE',
    forcePasswordChange: false,
    passwordHash: await hashPassword(secret),
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
    version: 1,
    ...overrides,
  };
  await db.users.insertOne(user);
  const agent = request.agent(app);
  await login(agent, user.username).expect(user.status === 'ACTIVE' ? 200 : 401);
  return { user, agent };
}
function newEmployee(username = `staff_${randomUUID().slice(0, 8)}`) {
  return {
    fullName: 'Nhân viên kiểm thử',
    username,
    phone: '090 123 4567',
    email: '',
    branchIds: [branch._id],
    roleIds: [roles.find((r) => r.code === 'STAFF')!._id],
    temporaryPassword: secret,
    forcePasswordChange: true,
  };
}
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  db = await new Database(mongo.getUri(), 'phase1_tests').connect();
  app = createApp(
    db,
    configSchema.parse({
      MONGODB_URI: mongo.getUri(),
      FRONTEND_URL: origin,
      NODE_ENV: 'test',
      LOGIN_LIMIT: 100,
    }),
  );
  await seed(db, 'bootstrap', secret);
  roles = await db.roles.find().toArray();
  branch = (await db.branches.findOne({ code: 'CT01' }))!;
  adminUser = (await db.users.findOne({ username: 'bootstrap' }))!;
  admin = request.agent(app);
  await login(admin, 'bootstrap').expect(200);
  await admin
    .post('/api/auth/change-password')
    .set(headers)
    .send({ currentPassword: secret, newPassword: 'Bootstrap-replacement-42!' })
    .expect(200);
  await login(admin, 'bootstrap', 'Bootstrap-replacement-42!').expect(200);
});
afterAll(async () => {
  await db?.client.close();
  await mongo?.stop();
});
describe('Authentication and session security', () => {
  it('logs in using username or email, never exposes credentials', async () => {
    const { user } = await fixture('STAFF', { email: 'host@example.com' });
    const agent = request.agent(app),
      res = await login(agent, user.email);
    expect(res.status).toBe(200);
    expect(res.body.roles[0].code).toBe('STAFF');
    expect(res.body.permissions).toContain('rentals.prepare');
    expect(res.body.branches[0]._id).toBe(branch._id);
    expect(res.body).not.toHaveProperty('passwordHash');
    expect(res.headers['set-cookie'][0]).toContain('HttpOnly');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers).toHaveProperty('x-content-type-options');
  });
  it('uses generic invalid response for unknown, wrong password and disabled', async () => {
    const agent = request.agent(app);
    const unknown = await login(agent, 'does_not_exist'),
      wrong = await login(agent, 'bootstrap', 'incorrect');
    const { user } = await fixture('STAFF', { status: 'INACTIVE' });
    const disabled = await login(agent, user.username);
    expect([unknown.status, wrong.status, disabled.status]).toEqual([401, 401, 401]);
    expect(unknown.body).toEqual(wrong.body);
    expect(wrong.body).toEqual(disabled.body);
  });
  it('returns current user, rejects anonymous requests', async () => {
    await request(app).get('/api/auth/me').expect(401);
    const res = await admin.get('/api/auth/me').expect(200);
    expect(res.body.employeeCode).toBe('EMP000001');
    expect(res.body.forcePasswordChange).toBe(false);
    expect(res.body.permissions.length).toBe(permissions.length);
  });
  it('rotates refresh credentials, rejects replay and logs out', async () => {
    const { user } = await fixture('STAFF'),
      agent = request.agent(app);
    const res = await login(agent, user.username),
      old = res.headers['set-cookie'][0].split(';')[0];
    const refresh = await agent.post('/api/auth/refresh').set(headers).expect(200);
    expect(refresh.headers['set-cookie'][0]).not.toBe(res.headers['set-cookie'][0]);
    await request(app).post('/api/auth/refresh').set(headers).set('Cookie', old).expect(401);
    await agent.get('/api/auth/me').expect(200);
    await agent.post('/api/auth/logout').set(headers).expect(200);
    await agent.get('/api/auth/me').expect(401);
  });
  it('expires access, permits refresh, enforces absolute expiry', async () => {
    const { agent, user } = await fixture('STAFF');
    await db.sessions.updateMany({ userId: user._id }, { $set: { accessUntil: new Date(0) } });
    const res = await agent.get('/api/auth/me').expect(401);
    expect(res.body.error.code).toBe('SESSION_EXPIRED');
    await agent.post('/api/auth/refresh').set(headers).expect(200);
    await agent.get('/api/auth/me').expect(200);
    await db.sessions.updateMany({ userId: user._id }, { $set: { expiresAt: new Date(0) } });
    await agent.post('/api/auth/refresh').set(headers).expect(401);
  });
  it('blocks every business API during forced password change and revokes all sessions on change', async () => {
    const { user, agent } = await fixture('MANAGER', { forcePasswordChange: true });
    await agent.get('/api/employees').expect(403);
    await agent.get('/api/dashboard').expect(403);
    await agent.get('/api/auth/me').expect(200);
    await agent
      .post('/api/auth/change-password')
      .set(headers)
      .send({ currentPassword: 'wrong', newPassword: 'New-strong-password-42!' })
      .expect(400);
    await agent
      .post('/api/auth/change-password')
      .set(headers)
      .send({ currentPassword: secret, newPassword: 'New-strong-password-42!' })
      .expect(200);
    await agent.get('/api/auth/me').expect(401);
    await login(agent, user.username).expect(401);
    await login(agent, user.username, 'New-strong-password-42!').expect(200);
    await agent.get('/api/employees').expect(200);
    expect((await db.users.findOne({ _id: user._id }))?.forcePasswordChange).toBe(false);
  });
  it('rejects cross-origin mutations, missing CSRF header and malformed bodies', async () => {
    await admin
      .post('/api/auth/refresh')
      .set({ Origin: 'https://evil.example', 'X-Requested-With': '79sports' })
      .expect(403);
    await admin.post('/api/auth/refresh').set('Origin', origin).expect(403);
    await request(app)
      .post('/api/auth/login')
      .set(headers)
      .send({ username: { $ne: null }, password: secret })
      .expect(400);
    await request(app).post('/api/auth/login').set(headers).type('json').send('{').expect(400);
  });
  it('shares login rate limits through MongoDB', async () => {
    const strict = createApp(
      db,
      configSchema.parse({
        MONGODB_URI: mongo.getUri(),
        FRONTEND_URL: origin,
        NODE_ENV: 'test',
        LOGIN_LIMIT: 1,
      }),
    );
    const agent = request.agent(strict);
    const res = await login(agent, 'rate_limit_account');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('900');
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
  it('revokes all sessions explicitly', async () => {
    const { agent, user } = await fixture('STAFF');
    await agent.post('/api/auth/revoke-sessions').set(headers).expect(200);
    expect(await db.sessions.countDocuments({ userId: user._id })).toBe(0);
    await agent.get('/api/auth/me').expect(401);
  });
});
describe('Employees and branch-aware authorization', () => {
  it('SUPER_ADMIN creates employees with atomic codes, validated fields and audit', async () => {
    const res = await admin.post('/api/employees').set(headers).send(newEmployee()).expect(201);
    expect(res.body.employeeCode).toMatch(/^EMP\d{6}$/);
    expect(res.body.phone).toBe('0901234567');
    expect(res.body).not.toHaveProperty('passwordHash');
    const stored = await db.users.findOne({ _id: res.body._id });
    expect(stored!.passwordHash).not.toBe(secret);
    expect(await db.audits.countDocuments({ entityId: res.body._id, action: 'CREATE' })).toBe(1);
  });
  it('rejects duplicate usernames and unknown fields', async () => {
    const body = newEmployee();
    await admin.post('/api/employees').set(headers).send(body).expect(201);
    await admin.post('/api/employees').set(headers).send(body).expect(409);
    await admin
      .post('/api/employees')
      .set(headers)
      .send({ ...newEmployee(), passwordHash: 'injected' })
      .expect(400);
    await admin
      .post('/api/employees')
      .set(headers)
      .send({ ...newEmployee(), email: 'invalid' })
      .expect(400);
  });
  it('creates unique employee codes under concurrent writes', async () => {
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        admin.post('/api/employees').set(headers).send(newEmployee()),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual(Array(8).fill(201));
    expect(new Set(responses.map((r) => r.body.employeeCode)).size).toBe(8);
  });
  it('supports update, search, sorting, pagination and status filters', async () => {
    const { user } = await fixture('STAFF');
    const updated = await admin
      .patch(`/api/employees/${user._id}`)
      .set(headers)
      .send({ version: 1, fullName: 'Searchable Employee' })
      .expect(200);
    expect(updated.body.version).toBe(2);
    const res = await admin
      .get('/api/employees')
      .query({
        search: 'Searchable',
        status: 'ACTIVE',
        role: user.roleIds[0],
        branch: branch._id,
        sort: 'fullName',
        direction: 'asc',
        page: 1,
        limit: 1,
      })
      .expect(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0]._id).toBe(user._id);
    await admin.get('/api/employees').query({ sort: 'passwordHash' }).expect(400);
  });
  it('rejects stale edits and permits only one simultaneous status update', async () => {
    const { user } = await fixture('STAFF');
    const results = await Promise.all(
      [1, 2].map(() =>
        admin
          .put(`/api/employees/${user._id}/status`)
          .set(headers)
          .send({ version: 1, status: 'INACTIVE' }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await db.audits.countDocuments({ entityId: user._id, action: 'DISABLE' })).toBe(1);
  });
  it('disables, revokes sessions and enables without deleting references', async () => {
    const { user, agent } = await fixture('STAFF');
    await admin
      .put(`/api/employees/${user._id}/status`)
      .set(headers)
      .send({ version: 1, status: 'INACTIVE' })
      .expect(200);
    await agent.get('/api/auth/me').expect(401);
    await login(agent, user.username).expect(401);
    await admin
      .put(`/api/employees/${user._id}/status`)
      .set(headers)
      .send({ version: 2, status: 'ACTIVE' })
      .expect(200);
    await login(agent, user.username).expect(200);
  });
  it('resets password, enforces first-login change and revokes sessions', async () => {
    const { user, agent } = await fixture('STAFF');
    await admin
      .post(`/api/employees/${user._id}/reset-password`)
      .set(headers)
      .send({ version: 1, temporaryPassword: 'Reset-temporary-password-42!' })
      .expect(200);
    await agent.get('/api/auth/me').expect(401);
    await login(agent, user.username).expect(401);
    const res = await login(agent, user.username, 'Reset-temporary-password-42!').expect(200);
    expect(res.body.forcePasswordChange).toBe(true);
    await agent.get('/api/dashboard').expect(403);
  });
  it('changes role and branch assignments with separate audit entries', async () => {
    const { user, agent } = await fixture('STAFF');
    await admin
      .put(`/api/employees/${user._id}/assignments`)
      .set(headers)
      .send({
        version: 1,
        roleIds: [roles.find((r) => r.code === 'RECEPTIONIST')!._id],
        branchIds: [branch._id],
        allBranches: false,
      })
      .expect(200);
    await agent.get('/api/auth/me').expect(401);
    expect(
      await db.audits.countDocuments({
        entityId: user._id,
        action: { $in: ['ASSIGN_ROLE', 'ASSIGN_BRANCH'] },
      }),
    ).toBe(2);
  });
  it('protects root account and rejects assignment escalation', async () => {
    await admin
      .put(`/api/employees/${adminUser._id}/status`)
      .set(headers)
      .send({ version: 2, status: 'INACTIVE' })
      .expect(409);
    await admin
      .post('/api/employees')
      .set(headers)
      .send({ ...newEmployee(), roleIds: [roles.find((r) => r.code === 'SUPER_ADMIN')!._id] })
      .expect(403);
    const role = {
      _id: randomUUID(),
      code: `CUSTOM_${randomUUID().slice(0, 8).toUpperCase()}`,
      name: 'Limited role admin',
      description: '',
      isSystem: false,
      active: true,
      permissions: ['employees.create', 'roles.assign'],
      createdAt: new Date(),
      updatedAt: new Date(),
      version: 1,
    };
    await db.roles.insertOne(role);
    const { agent } = await fixture('STAFF', { roleIds: [role._id] });
    await agent.post('/api/employees').set(headers).send(newEmployee()).expect(403);
  });
  it.each([
    ['MANAGER', '/api/employees', 200],
    ['STAFF', '/api/employees', 403],
    ['RECEPTIONIST', '/api/audit-logs', 403],
  ])('%s GET %s => %s', async (code, path, status) => {
    const { agent } = await fixture(code);
    await agent.get(path).expect(status);
  });
  it('HOST cannot update roles and WAREHOUSE cannot update settings', async () => {
    const host = await fixture('STAFF'),
      warehouse = await fixture('WAREHOUSE');
    await host.agent.put(`/api/roles/${roles[0]._id}`).set(headers).send({}).expect(403);
    await warehouse.agent.put('/api/settings').set(headers).send({}).expect(403);
  });
  it('validates branch header and active branch server-side, persists selection', async () => {
    const { agent } = await fixture('MANAGER');
    await agent.get('/api/employees').set('X-Branch-Id', randomUUID()).expect(403);
    await agent
      .put('/api/auth/active-branch')
      .set(headers)
      .send({ branchId: randomUUID() })
      .expect(403);
    await agent
      .put('/api/auth/active-branch')
      .set(headers)
      .send({ branchId: branch._id })
      .expect(200);
    const res = await agent.get('/api/auth/me').expect(200);
    expect(res.body.activeBranch).toBe(branch._id);
    expect(canAccessBranch({ branchIds: [branch._id], allBranches: false }, randomUUID())).toBe(
      false,
    );
  });
  it('denies employee detail and scoped lists outside branch access', async () => {
    const other = await db.branches.insertOne({ ...branch, _id: randomUUID(), code: 'REMOTE' });
    const remote = await fixture('STAFF', { branchIds: [other.insertedId] }),
      local = await fixture('MANAGER');
    await local.agent.get(`/api/employees/${remote.user._id}`).expect(403);
    const res = await local.agent
      .get('/api/employees')
      .query({ search: remote.user.username })
      .expect(200);
    expect(res.body.total).toBe(0);
    await local.agent.get(`/api/branches/${other.insertedId}`).expect(403);
  });
});
describe('Roles, branches, settings and audit', () => {
  it('creates and updates custom role permissions, clones via create', async () => {
    const created = await admin
      .post('/api/roles')
      .set(headers)
      .send({
        code: 'CUSTOM_HOST',
        name: 'Host tùy chỉnh',
        permissions: ['dashboard.view', 'rentals.prepare'],
      })
      .expect(201);
    const body = {
      code: 'CUSTOM_HOST',
      name: 'Host tùy chỉnh',
      permissions: ['dashboard.view'],
      version: 1,
    };
    await admin.put(`/api/roles/${created.body._id}`).set(headers).send(body).expect(200);
    await admin
      .post('/api/roles')
      .set(headers)
      .send({ code: 'CUSTOM_HOST_COPY', name: 'Bản sao', permissions: ['dashboard.view'] })
      .expect(201);
    await admin
      .post('/api/roles')
      .set(headers)
      .send({ code: 'CUSTOM_HOST', name: 'Trùng mã', permissions: [] })
      .expect(409);
    await admin.put(`/api/roles/${created.body._id}`).set(headers).send(body).expect(409);
  });
  it('unions active roles and immediately enforces changed grants', async () => {
    const created = await admin
      .post('/api/roles')
      .set(headers)
      .send({ code: 'AUDITOR', name: 'Audit role', permissions: ['audit.view'] })
      .expect(201);
    const { agent } = await fixture('STAFF', {
      roleIds: [roles.find((r) => r.code === 'STAFF')!._id, created.body._id],
    });
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.permissions).toContain('audit.view');
    expect(me.body.permissions).toContain('rentals.prepare');
    await agent.get('/api/audit-logs').expect(200);
    await admin
      .put(`/api/roles/${created.body._id}`)
      .set(headers)
      .send({ code: 'AUDITOR', name: 'Audit role', permissions: [], version: 1, active: false })
      .expect(200);
    await agent.get('/api/audit-logs').expect(403);
  });
  it('protects system roles, refuses invalid permissions and referenced deletion', async () => {
    const role = roles.find((r) => r.code === 'SUPER_ADMIN')!;
    await admin
      .put(`/api/roles/${role._id}`)
      .set(headers)
      .send({ code: role.code, name: role.name, permissions: [], version: 1 })
      .expect(409);
    await admin.delete(`/api/roles/${role._id}`).set(headers).send({ version: 1 }).expect(409);
    await admin
      .post('/api/roles')
      .set(headers)
      .send({ code: 'BAD_PERMISSION', name: 'Bad', permissions: ['unknown.admin'] })
      .expect(400);
    const res = await admin.get('/api/permissions').expect(200);
    expect(new Set(res.body).size).toBe(permissions.length);
  });
  it('creates, edits and disables branches with unique codes and access enforcement', async () => {
    const body = {
      code: 'CT02',
      name: 'Cơ sở mới',
      timezone: 'Asia/Ho_Chi_Minh',
      openingTime: '07:00',
      closingTime: '23:00',
    };
    const created = await admin.post('/api/branches').set(headers).send(body).expect(201);
    await admin.post('/api/branches').set(headers).send(body).expect(409);
    await admin.get(`/api/branches/${created.body._id}`).expect(200);
    await admin
      .put(`/api/branches/${created.body._id}`)
      .set(headers)
      .send({ ...body, active: false, version: 1 })
      .expect(200);
    await admin
      .put('/api/auth/active-branch')
      .set(headers)
      .send({ branchId: created.body._id })
      .expect(403);
    await admin
      .post('/api/branches')
      .set(headers)
      .send({ ...body, code: 'BADTZ', timezone: 'invalid-zone' })
      .expect(400);
  });
  it('updates typed settings with audit, rejects invalid fields and conflicting versions', async () => {
    const before = await admin.get('/api/settings').expect(200);
    await admin
      .put('/api/settings')
      .set(headers)
      .send({ ...initialSettings, clubName: 'Dress Rental Test', version: before.body.version })
      .expect(200);
    await admin
      .put('/api/settings')
      .set(headers)
      .send({ ...initialSettings, version: before.body.version })
      .expect(409);
    await admin
      .put('/api/settings')
      .set(headers)
      .send({ ...initialSettings, currency: 79, version: 2 })
      .expect(400);
    await admin
      .put('/api/settings')
      .set(headers)
      .send({ ...initialSettings, secret: 'injected', version: 2 })
      .expect(400);
    expect(await db.audits.countDocuments({ action: 'UPDATE_SETTINGS' })).toBe(1);
  });
  it('rolls back data and audit together when a transaction fails', async () => {
    const target = await db.users.findOne({ username: 'bootstrap' });
    const before = await db.audits.countDocuments();
    await expect(
      db.transaction(async (session) => {
        await db.users.updateOne(
          { _id: target!._id },
          { $set: { fullName: 'Must roll back' } },
          { session },
        );
        await audit(db, session, {
          actorId: target!._id,
          actorName: target!.fullName,
          action: 'UPDATE',
          module: 'employees',
          entityType: 'Employee',
          entityId: target!._id,
          branchId: branch._id,
          branchIds: [branch._id],
          before: null,
          after: null,
          metadata: {},
          ip: '',
          userAgent: '',
        });
        throw new Error('forced rollback');
      }),
    ).rejects.toThrow('forced rollback');
    expect((await db.users.findOne({ _id: target!._id }))!.fullName).toBe(target!.fullName);
    expect(await db.audits.countDocuments()).toBe(before);
  });
  it('sanitizes secrets recursively and exposes read-only audit with filters/detail', async () => {
    expect(
      sanitize({
        password: secret,
        deep: { accessToken: 'secret', safe: true },
        array: [{ refreshToken: 'secret', passwordHash: 'secret', secret: 'hidden', name: 'safe' }],
      }),
    ).toEqual({ deep: { safe: true }, array: [{ name: 'safe' }] });
    const logs = await db.audits.find().toArray();
    const text = JSON.stringify(logs);
    expect(text).not.toContain(secret);
    expect(text).not.toMatch(/passwordHash|temporaryPassword|accessToken|refreshToken/);
    const res = await admin
      .get('/api/audit-logs')
      .query({ module: 'employees', action: 'CREATE', page: 1, limit: 2 })
      .expect(200);
    expect(res.body.items.length).toBe(2);
    await admin.get(`/api/audit-logs/${res.body.items[0]._id}`).expect(200);
    await admin.delete(`/api/audit-logs/${res.body.items[0]._id}`).set(headers).expect(404);
    await admin
      .get('/api/audit-logs')
      .query({ from: '2026-12-01T00:00:00Z', to: '2026-01-01T00:00:00Z' })
      .expect(400);
  });
  it('does not expose global settings/role audit to branch-only managers', async () => {
    const { agent } = await fixture('MANAGER');
    const global = (await db.audits.findOne({ module: 'settings' }))!;
    await agent.get(`/api/audit-logs/${global._id}`).expect(403);
    const list = await agent.get('/api/audit-logs').query({ module: 'settings' }).expect(200);
    expect(list.body.total).toBe(0);
  });
  it('seed is idempotent and does not reset credentials, settings or custom roles', async () => {
    const counts = await Promise.all([
      db.users.countDocuments(),
      db.roles.countDocuments(),
      db.branches.countDocuments(),
      db.audits.countDocuments(),
    ]);
    const before = (await db.users.findOne({ username: 'bootstrap' }))!.passwordHash;
    await seed(db, 'bootstrap', secret);
    await seed(db, 'bootstrap', secret);
    expect(
      await Promise.all([
        db.users.countDocuments(),
        db.roles.countDocuments(),
        db.branches.countDocuments(),
        db.audits.countDocuments(),
      ]),
    ).toEqual(counts);
    expect((await db.users.findOne({ username: 'bootstrap' }))!.passwordHash).toBe(before);
    expect((await db.settings.findOne({ _id: 'system' }))!.clubName).toBe('Dress Rental Test');
    expect(await db.db.collection('permissions').countDocuments()).toBe(permissions.length);
    expect(roles.map((r) => r.code).sort()).toEqual(Object.keys(defaultRoles).sort());
  });
  it('database indexes and schema validators enforce constraints directly', async () => {
    const indexes = await db.users.indexes();
    expect(indexes.find((i) => i.name === 'username_1')?.unique).toBe(true);
    expect(indexes.find((i) => i.name === 'employeeCode_1')?.unique).toBe(true);
    await expect(
      db.db.collection('users').insertOne({ username: 'invalid_raw_user' }),
    ).rejects.toMatchObject({ code: 121 });
    const { user } = await fixture('STAFF');
    await expect(db.users.insertOne({ ...user, _id: randomUUID() })).rejects.toMatchObject({
      code: 11000,
    });
    const logIndexes = await db.audits.indexes();
    expect(logIndexes.map((i) => i.name)).toContain('actorId_1_createdAt_-1');
  });
  it('sanitizes internal errors and rejects unsafe production configuration', async () => {
    expect(
      configSchema.safeParse({
        MONGODB_URI: 'mongodb://localhost',
        FRONTEND_URL: origin,
        NODE_ENV: 'production',
      }).success,
    ).toBe(false);
    const bad = createApp(
      new Database('mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=100', 'bad'),
      configSchema.parse({ MONGODB_URI: mongo.getUri(), FRONTEND_URL: origin, NODE_ENV: 'test' }),
    );
    const res = await request(bad).get('/api/health');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/Mongo|stack|127\.0\.0\.1|server\//);
  });
  it('inherits branch defaults from settings and exposes safe UI preferences', async () => {
    const settings = await admin.get('/api/settings').expect(200);
    const {
      _id: _id,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      version,
      ...fields
    } = settings.body;
    await admin
      .put('/api/settings')
      .set(headers)
      .send({
        ...fields,
        version,
        defaultOpeningTime: '08:15',
        defaultClosingTime: '22:15',
        employeeCodePrefix: 'STAFF',
      })
      .expect(200);
    const created = await admin
      .post('/api/branches')
      .set(headers)
      .send({ code: 'DEFAULTS', name: 'Defaults branch' })
      .expect(201);
    expect(created.body.openingTime).toBe('08:15');
    expect(created.body.closingTime).toBe('22:15');
    const employee = await admin
      .post('/api/employees')
      .set(headers)
      .send(newEmployee())
      .expect(201);
    expect(employee.body.employeeCode).toMatch(/^STAFF\d{6}$/);
    const me = await admin.get('/api/auth/me').expect(200);
    expect(me.body.preferences.defaultOpeningTime).toBe('08:15');
    expect(me.body.preferences).not.toHaveProperty('employeeCodePrefix');
  });
  it('rotates a session only once under concurrent refresh requests', async () => {
    const { user } = await fixture('STAFF');
    const res = await login(request.agent(app), user.username).expect(200);
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    const results = await Promise.all(
      [1, 2].map(() => request(app).post('/api/auth/refresh').set(headers).set('Cookie', cookie)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });
  it('searches audit actors without leaking actors from other branches', async () => {
    const remote = (await db.branches.findOne({ code: 'REMOTE' }))!;
    const { user } = await fixture('STAFF', { branchIds: [remote._id] });
    const { agent } = await fixture('MANAGER');
    const allowed = await admin
      .get('/api/audit-actors')
      .query({ search: user.fullName })
      .expect(200);
    expect(allowed.body.map((v: { _id: string }) => v._id)).toContain(user._id);
    const denied = await agent
      .get('/api/audit-actors')
      .query({ search: user.fullName })
      .expect(200);
    expect(denied.body).toEqual([]);
  });
});
