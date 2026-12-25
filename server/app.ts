import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import { MongoServerError, type ClientSession, type Filter } from 'mongodb';
import { type Database, type User, type Audit } from "./db.js";
import { type Config } from "./config.js";
import {
  ApiError,
  fail,
  authority,
  publicUser,
  canAccessBranch,
  hashPassword,
  verifyPassword,
  newToken,
  tokenHash,
  audit,
} from "./security.js";
import {
  assignmentInput,
  branchInput,
  employeeInput,
  employeeUpdate,
  id,
  password,
  roleInput,
  settingsInput,
  initialSettings,
} from "../shared/validation.js";
import { permissions as catalog } from "../shared/permissions.js";
import { registerPhase10All } from "./app/routes/workforce-registration.js";
import { resolveClientIp } from "./modules/attendance/network.js";
import { registerRental } from './app/routes/rental-registration.js';
import {registerCustomers} from './modules/customers/customers.js';
type Authority = Awaited<ReturnType<typeof authority>>;
type Context = Authority & { sessionId: string; activeBranch: string | null };
type RequestContext = Request & { auth: Context };
const context = (req: Request) => (req as RequestContext).auth;
const must = (auth: Authority, permission: string) => {
  if (!auth.permissions.includes(permission))
    fail(403, 'PERMISSION_DENIED', 'Bạn không có quyền thực hiện thao tác này.');
};
const checkedId = (req: Request) => id.parse(req.params.id);
const versionBody = z.object({ version: z.number().int().positive() });
const withVersion = (body: unknown) => {
  const { version } = versionBody.parse(body);
  const data: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  delete data.version;
  return { version, data };
};
export function createApp(db: Database, config: Config) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(helmet());
  app.use(cors({ origin: config.FRONTEND_URL, credentials: true }));
  app.use((req, res, next) => {
    const requestId = randomUUID(),
      startedAt = Date.now();
    res.setHeader('X-Request-Id', requestId);
    res.on('finish', () => {
      console.log(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
          requestId,
          method: req.method,
          path: req.path.startsWith('/api/rental-images') ? '/api/rental-images' : req.path,
          ...(/^\/api\/attendance(?:\/|$)/.test(req.path)
            ? {
                ...(res.locals.attendanceFailure ? { error: res.locals.attendanceFailure } : {}),
                ...(typeof req.body?.scheduleId === 'string' &&
                /^[0-9a-f-]{36}$/i.test(req.body.scheduleId)
                  ? { scheduleId: req.body.scheduleId }
                  : {}),
              }
            : {}),
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
          userId: (req as Partial<RequestContext>).auth?.user._id ?? null,
          branchId: (req as Partial<RequestContext>).auth?.activeBranch ?? null,
        }),
      );
    });
    next();
  });
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', (req, _res, next) => {
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      (req.get('origin') !== config.FRONTEND_URL || req.get('x-requested-with') !== '79sports')
    )
      return next(new ApiError(403, 'ORIGIN_DENIED', 'Yêu cầu không hợp lệ.'));
    next();
  });
  const cookieOptions = {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: config.COOKIE_SAME_SITE,
    path: '/api',
  } as const;
  const cookie = (res: Response, token: string, expires: Date) =>
    res.cookie('dress_session', token, { ...cookieOptions, expires });
  const sessionToken = (req: Request) =>
    typeof req.cookies?.dress_session === 'string' ? tokenHash(req.cookies.dress_session) : '';
  const info = (req: Request) => ({
    ip: req.ip ?? '',
    userAgent: (req.get('user-agent') ?? '').slice(0, 500),
  });
  async function record(
    req: Request,
    session: ClientSession,
    actor: User,
    action: string,
    module: string,
    entityId: string,
    before: unknown,
    after: unknown,
    branchIds: string[] = actor.branchIds,
  ) {
    await audit(db, session, {
      actorId: actor._id,
      actorName: actor.fullName,
      action,
      module,
      entityType: module,
      entityId,
      branchId: context(req)?.activeBranch ?? null,
      branchIds,
      before,
      after,
      metadata: {},
      ...info(req),
    });
  }
  async function current(userId: string, activeBranch: string | null, session?: ClientSession) {
    const auth = await authority(db, userId, session);
    const settings = (await db.settings.findOne({ _id: 'system' }, { session })) ?? initialSettings;
    const branches = await db.branches
      .find(
        { active: true, ...(auth.user.allBranches ? {} : { _id: { $in: auth.user.branchIds } }) },
        { session },
      )
      .toArray();
    return {
      ...publicUser(auth.user),
      id: auth.user._id,
      roles: auth.roles,
      permissions: auth.permissions,
      branches,
      preferences: {
        clubName: settings.clubName,
        logo: settings.logo,
        locale: settings.locale,
        timezone: settings.timezone,
        currency: settings.currency,
        dateFormat: settings.dateFormat,
        timeFormat: settings.timeFormat,
        defaultOpeningTime: settings.defaultOpeningTime,
        defaultClosingTime: settings.defaultClosingTime,
      },
      activeBranch: branches.some((b) => b._id === activeBranch)
        ? activeBranch
        : (branches[0]?._id ?? null),
    };
  }
  async function authenticate(req: Request, _res: Response, next: NextFunction) {
    try {
      const stored = await db.sessions.findOne({
        _id: sessionToken(req),
        expiresAt: { $gt: new Date() },
      });
      if (!stored) return fail(401, 'UNAUTHENTICATED', 'Vui lòng đăng nhập.');
      if (stored.accessUntil <= new Date() && !['/auth/refresh', '/auth/logout'].includes(req.path))
        return fail(401, 'SESSION_EXPIRED', 'Phiên cần được làm mới.');
      const auth = await authority(db, stored.userId);
      const branchFilter = {
        active: true,
        ...(auth.user.allBranches ? {} : { _id: { $in: auth.user.branchIds } }),
      };
      const active =
        stored.activeBranch && canAccessBranch(auth.user, stored.activeBranch)
          ? await db.branches.findOne({ _id: stored.activeBranch, active: true })
          : null;
      const activeBranch = active?._id ?? (await db.branches.findOne(branchFilter))?._id ?? null;
      const expectedBranch = req.get('x-expected-branch');
      if (expectedBranch && expectedBranch !== activeBranch)
        fail(
          409,
          'BRANCH_CONTEXT_CHANGED',
          'Cơ sở đang làm việc đã thay đổi. Tải lại màn hình trước khi tiếp tục.',
        );
      (req as RequestContext).auth = {
        ...auth,
        sessionId: stored._id,
        activeBranch,
      };
      if (
        auth.user.forcePasswordChange &&
        !['/auth/me', '/auth/change-password', '/auth/logout', '/auth/refresh'].includes(req.path)
      )
        return fail(403, 'PASSWORD_CHANGE_REQUIRED', 'Bạn cần đổi mật khẩu trước khi tiếp tục.');
      const branch = req.get('x-branch-id');
      if (branch) {
        id.parse(branch);
        if (
          !canAccessBranch(auth.user, branch) ||
          !(await db.branches.findOne({ _id: branch, active: true }))
        )
          return fail(403, 'BRANCH_DENIED', 'Bạn không có quyền truy cập cơ sở này.');
        context(req).activeBranch = branch;
      }
      next();
    } catch (error) {
      next(error);
    }
  }
  const guard = (permission: string) => (req: Request, _res: Response, next: NextFunction) => {
    try {
      must(context(req), permission);
      next();
    } catch (error) {
      next(error);
    }
  };
  async function mutate<T>(
    req: Request,
    permission: string | null,
    fn: (session: ClientSession, auth: Authority) => Promise<T>,
  ) {
    return db.transaction(async (session) => {
      const auth = await authority(db, context(req).user._id, session);
      if (
        !(await db.sessions.findOne(
          { _id: context(req).sessionId, expiresAt: { $gt: new Date() } },
          { session },
        ))
      )
        return fail(401, 'UNAUTHENTICATED', 'Phiên đã được thu hồi.');
      if (
        auth.user.forcePasswordChange &&
        req.path !== '/api/auth/change-password' &&
        req.path !== '/api/auth/logout'
      )
        return fail(403, 'PASSWORD_CHANGE_REQUIRED', 'Bạn cần đổi mật khẩu trước khi tiếp tục.');
      if (permission) must(auth, permission);
      return fn(session, auth);
    });
  }
  const scopedUser = (actor: User, target: User) => {
    if (
      !actor.allBranches &&
      (target.allBranches || target.branchIds.some((b) => !canAccessBranch(actor, b)))
    )
      fail(403, 'BRANCH_DENIED', 'Nhân viên nằm ngoài phạm vi cơ sở của bạn.');
  };
  async function manageTarget(auth: Authority, target: User, session: ClientSession) {
    scopedUser(auth.user, target);
    const effective = await authorityForTarget(target, session);
    if (effective.some((p) => !auth.permissions.includes(p)))
      fail(403, 'PRIVILEGE_DENIED', 'Không thể quản lý tài khoản có quyền cao hơn.');
    const system = await db.roles.findOne(
      { _id: { $in: target.roleIds }, code: 'SUPER_ADMIN', isSystem: true },
      { session },
    );
    if (system)
      fail(
        409,
        'SYSTEM_ACCOUNT_PROTECTED',
        'Tài khoản quản trị gốc được bảo vệ. Hãy dùng chức năng đổi mật khẩu cá nhân.',
      );
  }
  async function authorityForTarget(user: User, session?: ClientSession) {
    const roles = await db.roles.find({ _id: { $in: user.roleIds } }, { session }).toArray();
    return [...new Set(roles.flatMap((r) => r.permissions))];
  }
  async function validateAssignments(
    auth: Authority,
    data: z.infer<typeof assignmentInput>,
    session: ClientSession,
  ) {
    must(auth, 'roles.assign');
    if (data.allBranches && !auth.user.allBranches)
      fail(403, 'BRANCH_DENIED', 'Không thể cấp quyền toàn bộ cơ sở.');
    if (data.branchIds.some((b) => !canAccessBranch(auth.user, b)))
      fail(403, 'BRANCH_DENIED', 'Không thể cấp cơ sở ngoài phạm vi.');
    if (
      (await db.branches.countDocuments(
        { _id: { $in: data.branchIds }, active: true },
        { session },
      )) !== new Set(data.branchIds).size
    )
      fail(400, 'INVALID_BRANCH', 'Cơ sở không tồn tại hoặc đã khóa.');
    const roles = await db.roles
      .find({ _id: { $in: data.roleIds }, active: true }, { session })
      .toArray();
    if (roles.length !== new Set(data.roleIds).size)
      fail(400, 'INVALID_ROLE', 'Vai trò không tồn tại hoặc đã khóa.');
    if (roles.some((r) => ['CASHIER', 'WAREHOUSE'].includes(r.code)))
      fail(
        400,
        'LEGACY_ROLE',
        'Vai trò cũ không còn được cấp mới. Hãy chọn Lễ tân / Thu ngân / Kho.',
      );
    if (roles.some((r) => r.code === 'SUPER_ADMIN' && r.isSystem))
      fail(403, 'SYSTEM_ROLE_PROTECTED', 'Không cấp vai trò quản trị gốc qua giao diện.');
    if (roles.some((r) => r.permissions.some((p) => !auth.permissions.includes(p))))
      fail(403, 'PRIVILEGE_DENIED', 'Không thể cấp quyền cao hơn quyền hiện có.');
  }
  app.get('/api/health', async (_req, res) => {
    await db.db.command({ ping: 1 });
    res.json({ status: 'ok' });
  });
  app.get('/api/ready', async (_req, res) => {
    await db.db.command({ ping: 1 });
    res.json({
      status: 'ready',
      release:
        process.env.RENDER_GIT_COMMIT?.slice(0, 7) ??
        process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ??
        'local',
    });
  });
  app.get('/api/readiness', async (_req, res) => {
    await db.db.command({ ping: 1 });
    res.json({ status: 'ready' });
  });
  app.post('/api/auth/login', async (req, res) => {
    const data = z
      .object({
        username: z.string().trim().toLowerCase().min(1).max(254),
        password: z.string().min(1).max(128),
      })
      .strict()
      .parse(req.body);
    const bucket = Math.floor(Date.now() / 900000),
      limits = db.db.collection<{ _id: string; count: number; expiresAt: Date }>('loginLimits');
    for (const key of [`ip:${resolveClientIp(req)}`, `account:${data.username}`]) {
      const row = await limits.findOneAndUpdate(
        { _id: tokenHash(`${key}:${bucket}`) },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 1) * 900000) } },
        { upsert: true, returnDocument: 'after' },
      );
      if (row!.count > config.LOGIN_LIMIT) {
        res.setHeader('Retry-After', '900');
        fail(429, 'RATE_LIMITED', 'Quá nhiều lần đăng nhập. Vui lòng thử lại sau.');
      }
    }
    const user = await db.users.findOne({
      $or: [{ username: data.username }, { email: data.username }],
    });
    const dummy = '00000000000000000000000000000000:' + '00'.repeat(64);
    const valid = await verifyPassword(data.password, user?.passwordHash ?? dummy);
    if (!user || !valid || user.status !== 'ACTIVE')
      return fail(401, 'INVALID_CREDENTIALS', 'Thông tin đăng nhập không hợp lệ.');
    const token = newToken(),
      expires = new Date(Date.now() + config.SESSION_HOURS * 3600000);
    const result = await db.transaction(async (session) => {
      const fresh = await db.users.findOne(
        { _id: user._id, passwordHash: user.passwordHash, status: 'ACTIVE' },
        { session },
      );
      if (!fresh) return fail(401, 'INVALID_CREDENTIALS', 'Thông tin đăng nhập không hợp lệ.');
      const branch = await db.branches.findOne(
        { active: true, ...(fresh.allBranches ? {} : { _id: { $in: fresh.branchIds } }) },
        { session },
      );
      await db.users.updateOne(
        { _id: fresh._id },
        { $set: { lastLoginAt: new Date() } },
        { session },
      );
      await db.sessions.insertOne(
        {
          _id: tokenHash(token),
          userId: fresh._id,
          expiresAt: expires,
          accessUntil: new Date(Date.now() + config.ACCESS_MINUTES * 60000),
          activeBranch: branch?._id ?? null,
        },
        { session },
      );
      await record(req, session, fresh, 'LOGIN', 'auth', fresh._id, null, { success: true });
      return current(fresh._id, branch?._id ?? null, session);
    });
    cookie(res, token, expires);
    res.json(result);
  });
  app.use('/api', authenticate);
  app.get('/api/auth/me', async (req, res) =>
    res.json(await current(context(req).user._id, context(req).activeBranch)),
  );
  app.post('/api/auth/refresh', async (req, res) => {
    const token = newToken();
    const stored = await db.transaction(async (session) => {
      await authority(db, context(req).user._id, session);
      const old = await db.sessions.findOneAndDelete(
        { _id: context(req).sessionId, expiresAt: { $gt: new Date() } },
        { session },
      );
      if (!old) return fail(401, 'UNAUTHENTICATED', 'Phiên đã hết hạn.');
      await db.sessions.insertOne(
        {
          ...old,
          _id: tokenHash(token),
          accessUntil: new Date(Date.now() + config.ACCESS_MINUTES * 60000),
        },
        { session },
      );
      return old;
    });
    cookie(res, token, stored.expiresAt);
    res.json({ success: true });
  });
  app.post('/api/auth/logout', async (req, res) => {
    await mutate(req, null, async (session, auth) => {
      await db.sessions.deleteOne({ _id: context(req).sessionId }, { session });
      await record(req, session, auth.user, 'LOGOUT', 'auth', auth.user._id, null, null);
    });
    res.clearCookie('dress_session', cookieOptions).json({ success: true });
  });
  app.post('/api/auth/change-password', async (req, res) => {
    const data = z
      .object({ currentPassword: z.string().min(1).max(128), newPassword: password })
      .strict()
      .parse(req.body);
    if (data.currentPassword === data.newPassword)
      fail(400, 'PASSWORD_UNCHANGED', 'Mật khẩu mới phải khác mật khẩu hiện tại.');
    const hash = await hashPassword(data.newPassword);
    await mutate(req, null, async (session, auth) => {
      if (!(await verifyPassword(data.currentPassword, auth.user.passwordHash)))
        return fail(400, 'INVALID_PASSWORD', 'Mật khẩu hiện tại không đúng.');
      await db.users.updateOne(
        { _id: auth.user._id },
        {
          $set: { passwordHash: hash, forcePasswordChange: false, updatedAt: new Date() },
          $inc: { version: 1 },
        },
        { session },
      );
      await db.sessions.deleteMany({ userId: auth.user._id }, { session });
      await record(req, session, auth.user, 'CHANGE_PASSWORD', 'auth', auth.user._id, null, {
        sessionsRevoked: true,
      });
    });
    res.clearCookie('dress_session', cookieOptions).json({ success: true });
  });
  app.post('/api/auth/revoke-sessions', async (req, res) => {
    await mutate(req, null, async (session, auth) => {
      await db.sessions.deleteMany({ userId: auth.user._id }, { session });
      await record(req, session, auth.user, 'REVOKE_SESSIONS', 'auth', auth.user._id, null, null);
    });
    res.clearCookie('dress_session', cookieOptions).json({ success: true });
  });
  app.put('/api/auth/active-branch', async (req, res) => {
    const { branchId } = z.object({ branchId: id }).strict().parse(req.body);
    await mutate(req, null, async (session, auth) => {
      if (
        !canAccessBranch(auth.user, branchId) ||
        !(await db.branches.findOne({ _id: branchId, active: true }, { session }))
      )
        return fail(403, 'BRANCH_DENIED', 'Không có quyền truy cập cơ sở.');
      await db.sessions.updateOne(
        { _id: context(req).sessionId },
        { $set: { activeBranch: branchId } },
        { session },
      );
    });
    res.json(await current(context(req).user._id, branchId));
  });
  app.get('/api/dashboard', guard('dashboard.view'), async (req, res) => {
    const user = context(req).user;
    const settings = await db.settings.findOne({ _id: 'system' });
    res.json({
      clubName: settings?.clubName ?? 'Dress Rental',
      activeEmployees: await db.users.countDocuments({
        status: 'ACTIVE',
        ...(user.allBranches ? {} : { branchIds: { $in: user.branchIds } }),
      }),
    });
  });
  app.get('/api/permissions', guard('roles.view'), (_req, res) => res.json(catalog));
  const paging = (req: Request) =>
    z
      .object({
        page: z.coerce.number().int().min(1).max(100000).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(20),
      })
      .parse(req.query);
  const accessibleUsers = (user: User): Filter<User> =>
    user.allBranches
      ? {}
      : { allBranches: false, branchIds: { $not: { $elemMatch: { $nin: user.branchIds } } } };
  app.get('/api/employees', guard('employees.view'), async (req, res) => {
    const { page, limit } = paging(req);
    const query = z
      .object({
        search: z.string().max(100).optional(),
        role: id.optional(),
        branch: id.optional(),
        status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
        sort: z.enum(['fullName', 'employeeCode', 'createdAt', 'lastLoginAt']).default('createdAt'),
        direction: z.enum(['asc', 'desc']).default('desc'),
      })
      .parse(req.query);
    const filter: Filter<User> = accessibleUsers(context(req).user);
    if (query.search) {
      const escaped = query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = ['fullName', 'username', 'employeeCode', 'phone'].map((key) => ({
        [key]: { $regex: escaped, $options: 'i' },
      }));
    }
    if (query.role) filter.roleIds = query.role;
    if (query.branch) {
      if (!canAccessBranch(context(req).user, query.branch))
        fail(403, 'BRANCH_DENIED', 'Cơ sở không được phép.');
      filter.$and = [{ branchIds: query.branch }];
    }
    if (query.status) filter.status = query.status;
    const items = await db.users
      .find(filter, { projection: { passwordHash: 0 } })
      .sort({ [query.sort]: query.direction === 'asc' ? 1 : -1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();
    res.json({ items, total: await db.users.countDocuments(filter), page, limit });
  });
  app.get('/api/employee-options', guard('employees.view'), async (req, res) => {
    const auth = context(req);
    const roles = await db.roles
      .find(
        { code: { $nin: ['CASHIER', 'WAREHOUSE'] } },
        { projection: { _id: 1, name: 1, code: 1, active: 1 } },
      )
      .toArray();
    const branches = await db.branches
      .find(auth.user.allBranches ? {} : { _id: { $in: auth.user.branchIds } })
      .toArray();
    res.json({ roles, branches });
  });
  app.get('/api/employees/:id', guard('employees.view'), async (req, res) => {
    const user = await db.users.findOne({ _id: checkedId(req) });
    if (!user) return fail(404, 'NOT_FOUND', 'Không tìm thấy nhân viên.');
    scopedUser(context(req).user, user);
    const roles = await db.roles.find({ _id: { $in: user.roleIds }, active: true }).toArray();
    res.json({
      ...publicUser(user),
      permissions: [...new Set(roles.flatMap((r) => r.permissions))],
    });
  });
  app.post('/api/employees', guard('employees.create'), async (req, res) => {
    const data = employeeInput.parse(req.body),
      hash = await hashPassword(data.temporaryPassword);
    const result = await mutate(req, 'employees.create', async (session, auth) => {
      await validateAssignments(auth, data, session);
      const settings = await db.settings.findOne({ _id: 'system' }, { session });
      if (!settings) fail(409, 'SEED_REQUIRED', 'Cần khởi tạo cấu hình hệ thống.');
      const counter = await db.db
        .collection<{ _id: string; seq: number }>('counters')
        .findOneAndUpdate(
          { _id: 'employee' },
          { $inc: { seq: 1 } },
          { session, returnDocument: 'after' },
        );
      const { temporaryPassword: _temporaryPassword, ...fields } = data;
      const now = new Date();
      const user: User = {
        ...fields,
        _id: randomUUID(),
        employeeCode: `${settings!.employeeCodePrefix}${String(counter!.seq).padStart(6, '0')}`,
        passwordHash: hash,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: null,
        version: 1,
      };
      await db.users.insertOne(user, { session });
      await record(
        req,
        session,
        auth.user,
        'CREATE',
        'employees',
        user._id,
        null,
        user,
        user.branchIds,
      );
      return publicUser(user);
    });
    res.status(201).json(result);
  });
  app.patch('/api/employees/:id', guard('employees.update'), async (req, res) => {
    const targetId = checkedId(req),
      { version, data } = withVersion(req.body),
      update = employeeUpdate.parse(data);
    const result = await mutate(req, 'employees.update', async (session, auth) => {
      const before = await db.users.findOne({ _id: targetId }, { session });
      if (!before) return fail(404, 'NOT_FOUND', 'Không tìm thấy nhân viên.');
      await manageTarget(auth, before, session);
      if (before.version !== version)
        fail(409, 'VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Hãy tải lại.');
      const after = await db.users.findOneAndUpdate(
        { _id: targetId, version },
        { $set: { ...update, updatedAt: new Date() }, $inc: { version: 1 } },
        { session, returnDocument: 'after' },
      );
      await record(
        req,
        session,
        auth.user,
        'UPDATE',
        'employees',
        targetId,
        before,
        after,
        before.branchIds,
      );
      return publicUser(after!);
    });
    res.json(result);
  });
  app.put('/api/employees/:id/assignments', guard('roles.assign'), async (req, res) => {
    const targetId = checkedId(req),
      { version, data } = withVersion(req.body),
      update = assignmentInput.parse(data);
    const result = await mutate(req, 'roles.assign', async (session, auth) => {
      const before = await db.users.findOne({ _id: targetId }, { session });
      if (!before) return fail(404, 'NOT_FOUND', 'Không tìm thấy nhân viên.');
      await manageTarget(auth, before, session);
      if (targetId === auth.user._id)
        fail(409, 'SELF_ASSIGNMENT', 'Không tự thay đổi quyền của chính mình.');
      await validateAssignments(auth, update, session);
      if (before.version !== version)
        fail(409, 'VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Hãy tải lại.');
      const after = await db.users.findOneAndUpdate(
        { _id: targetId, version },
        { $set: { ...update, updatedAt: new Date() }, $inc: { version: 1 } },
        { session, returnDocument: 'after' },
      );
      await db.sessions.deleteMany({ userId: targetId }, { session });
      await record(
        req,
        session,
        auth.user,
        'ASSIGN_ROLE',
        'employees',
        targetId,
        { roleIds: before.roleIds },
        { roleIds: after!.roleIds },
        [...new Set([...before.branchIds, ...update.branchIds])],
      );
      await record(
        req,
        session,
        auth.user,
        'ASSIGN_BRANCH',
        'employees',
        targetId,
        { branchIds: before.branchIds, allBranches: before.allBranches },
        { branchIds: update.branchIds, allBranches: update.allBranches },
        [...new Set([...before.branchIds, ...update.branchIds])],
      );
      return publicUser(after!);
    });
    res.json(result);
  });
  app.put('/api/employees/:id/status', guard('employees.disable'), async (req, res) => {
    const targetId = checkedId(req),
      data = z
        .object({ status: z.enum(['ACTIVE', 'INACTIVE']), version: z.number().int().positive() })
        .strict()
        .parse(req.body);
    const result = await mutate(req, 'employees.disable', async (session, auth) => {
      const before = await db.users.findOne({ _id: targetId }, { session });
      if (!before) return fail(404, 'NOT_FOUND', 'Không tìm thấy nhân viên.');
      await manageTarget(auth, before, session);
      if (targetId === auth.user._id) fail(409, 'SELF_DISABLE', 'Không tự khóa tài khoản.');
      if (before.version !== data.version)
        fail(409, 'VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Hãy tải lại.');
      const after = await db.users.findOneAndUpdate(
        { _id: targetId, version: data.version },
        { $set: { status: data.status, updatedAt: new Date() }, $inc: { version: 1 } },
        { session, returnDocument: 'after' },
      );
      await db.sessions.deleteMany({ userId: targetId }, { session });
      await record(
        req,
        session,
        auth.user,
        data.status === 'ACTIVE' ? 'ENABLE' : 'DISABLE',
        'employees',
        targetId,
        before,
        after,
        before.branchIds,
      );
      return publicUser(after!);
    });
    res.json(result);
  });
  app.post(
    '/api/employees/:id/reset-password',
    guard('employees.reset_password'),
    async (req, res) => {
      const targetId = checkedId(req),
        data = z
          .object({ temporaryPassword: password, version: z.number().int().positive() })
          .strict()
          .parse(req.body),
        hash = await hashPassword(data.temporaryPassword);
      await mutate(req, 'employees.reset_password', async (session, auth) => {
        const before = await db.users.findOne({ _id: targetId }, { session });
        if (!before) return fail(404, 'NOT_FOUND', 'Không tìm thấy nhân viên.');
        await manageTarget(auth, before, session);
        if (before.version !== data.version)
          fail(409, 'VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Hãy tải lại.');
        await db.users.updateOne(
          { _id: targetId },
          {
            $set: { passwordHash: hash, forcePasswordChange: true, updatedAt: new Date() },
            $inc: { version: 1 },
          },
          { session },
        );
        await db.sessions.deleteMany({ userId: targetId }, { session });
        await record(
          req,
          session,
          auth.user,
          'RESET_PASSWORD',
          'employees',
          targetId,
          null,
          { sessionsRevoked: true },
          before.branchIds,
        );
      });
      res.json({ success: true });
    },
  );
  app.get('/api/roles', guard('roles.view'), async (req, res) => {
    const roles = await db.roles
      .find({ code: { $nin: ['CASHIER', 'WAREHOUSE'] } })
      .sort({ isSystem: -1, code: 1 })
      .toArray();
    const result = [];
    for (const role of roles)
      result.push({
        ...role,
        employeeCount: await db.users.countDocuments({
          ...accessibleUsers(context(req).user),
          roleIds: role._id,
        }),
      });
    res.json(result);
  });
  app.post('/api/roles', guard('roles.create'), async (req, res) => {
    const data = roleInput.parse(req.body);
    const result = await mutate(req, 'roles.create', async (session, auth) => {
      if (
        data.code in
        { SUPER_ADMIN: 1, OWNER: 1, MANAGER: 1, RECEPTIONIST: 1, CASHIER: 1, WAREHOUSE: 1, STAFF: 1 }
      )
        fail(409, 'RESERVED_CODE', 'Mã vai trò hệ thống được bảo vệ.');
      if (data.permissions.some((p) => !auth.permissions.includes(p)))
        fail(403, 'PRIVILEGE_DENIED', 'Không thể cấp quyền cao hơn.');
      const now = new Date(),
        role = {
          ...data,
          _id: randomUUID(),
          isSystem: false,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
      await db.roles.insertOne(role, { session });
      await record(req, session, auth.user, 'CREATE', 'roles', role._id, null, role, []);
      return role;
    });
    res.status(201).json(result);
  });
  app.put('/api/roles/:id', guard('roles.update'), async (req, res) => {
    const targetId = checkedId(req),
      { version, data } = withVersion(req.body),
      update = roleInput.parse(data);
    const result = await mutate(req, 'roles.update', async (session, auth) => {
      const before = await db.roles.findOne({ _id: targetId }, { session });
      if (!before) return fail(404, 'NOT_FOUND', 'Không tìm thấy vai trò.');
      if (before.isSystem)
        fail(409, 'SYSTEM_ROLE_PROTECTED', 'Vai trò hệ thống chỉ đọc. Hãy nhân bản để tùy chỉnh.');
      if (await db.users.countDocuments({ roleIds: targetId, _id: auth.user._id }, { session }))
        fail(409, 'SELF_ROLE_UPDATE', 'Không sửa vai trò đang cấp cho chính mình.');
      if (
        !auth.user.allBranches &&
        (await db.users.countDocuments(
          {
            roleIds: targetId,
            $or: [
              { allBranches: true },
              { branchIds: { $elemMatch: { $nin: auth.user.branchIds } } },
            ],
          },
          { session },
        ))
      )
        fail(403, 'BRANCH_DENIED', 'Vai trò đang dùng ngoài phạm vi cơ sở.');
      if ([...before.permissions, ...update.permissions].some((p) => !auth.permissions.includes(p)))
        fail(403, 'PRIVILEGE_DENIED', 'Không thể quản lý quyền cao hơn.');
      if (before.version !== version)
        fail(409, 'VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Hãy tải lại.');
      const after = await db.roles.findOneAndUpdate(
        { _id: targetId, version },
        { $set: { ...update, updatedAt: new Date() }, $inc: { version: 1 } },
        { session, returnDocument: 'after' },
      );
      await record(
        req,
        session,
        auth.user,
        'UPDATE_PERMISSION',
        'roles',
        targetId,
        before,
        after,
        [],
      );
      return after;
    });
    res.json(result);
  });
  app.delete('/api/roles/:id', guard('roles.delete'), async (req, res) => {
    const targetId = checkedId(req),
      { version } = versionBody.strict().parse(req.body);
    await mutate(req, 'roles.delete', async (session, auth) => {
      const role = await db.roles.findOne({ _id: targetId }, { session });
      if (!role) return fail(404, 'NOT_FOUND', 'Không tìm thấy vai trò.');
      if (role.isSystem || (await db.users.countDocuments({ roleIds: targetId }, { session })))
        fail(409, 'ROLE_REFERENCED', 'Không xóa vai trò hệ thống hoặc đang được sử dụng.');
      if (role.permissions.some((p) => !auth.permissions.includes(p)))
        fail(403, 'PRIVILEGE_DENIED', 'Không thể quản lý quyền cao hơn.');
      if (role.version !== version) fail(409, 'VERSION_CONFLICT', 'Dữ liệu đã thay đổi.');
      await db.roles.deleteOne({ _id: targetId, version }, { session });
      await record(req, session, auth.user, 'DELETE', 'roles', targetId, role, null, []);
    });
    res.json({ success: true });
  });
  app.get('/api/branches', guard('branches.view'), async (req, res) =>
    res.json(
      await db.branches
        .find(context(req).user.allBranches ? {} : { _id: { $in: context(req).user.branchIds } })
        .sort({ code: 1 })
        .toArray(),
    ),
  );
  app.get('/api/branches/:id', guard('branches.view'), async (req, res) => {
    const targetId = checkedId(req);
    if (!canAccessBranch(context(req).user, targetId))
      fail(403, 'BRANCH_DENIED', 'Cơ sở không được phép.');
    const branch = await db.branches.findOne({ _id: targetId });
    if (!branch) return fail(404, 'NOT_FOUND', 'Không tìm thấy cơ sở.');
    res.json(branch);
  });
  app.post('/api/branches', guard('branches.create'), async (req, res) => {
    const data = branchInput.parse(req.body);
    const result = await mutate(req, 'branches.create', async (session, auth) => {
      if (!auth.user.allBranches)
        fail(403, 'BRANCH_DENIED', 'Tạo cơ sở yêu cầu phạm vi toàn hệ thống.');
      const settings =
        (await db.settings.findOne({ _id: 'system' }, { session })) ?? initialSettings;
      const values = branchInput.parse({
        ...data,
        timezone: req.body.timezone ?? settings.timezone,
        openingTime: req.body.openingTime ?? settings.defaultOpeningTime,
        closingTime: req.body.closingTime ?? settings.defaultClosingTime,
      });
      const now = new Date(),
        branch = { ...values, _id: randomUUID(), version: 1, createdAt: now, updatedAt: now };
      await db.branches.insertOne(branch, { session });
      await record(req, session, auth.user, 'CREATE', 'branches', branch._id, null, branch, [
        branch._id,
      ]);
      return branch;
    });
    res.status(201).json(result);
  });
  app.put('/api/branches/:id', guard('branches.update'), async (req, res) => {
    const targetId = checkedId(req),
      { version, data } = withVersion(req.body),
      update = branchInput.parse(data);
    const result = await mutate(req, 'branches.update', async (session, auth) => {
      if (!canAccessBranch(auth.user, targetId))
        fail(403, 'BRANCH_DENIED', 'Cơ sở không được phép.');
      const before = await db.branches.findOne({ _id: targetId }, { session });
      if (!before) return fail(404, 'NOT_FOUND', 'Không tìm thấy cơ sở.');
      if (update.active !== before.active) must(auth, 'branches.disable');
      if (before.version !== version)
        fail(409, 'VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Hãy tải lại.');
      const after = await db.branches.findOneAndUpdate(
        { _id: targetId, version },
        { $set: { ...update, updatedAt: new Date() }, $inc: { version: 1 } },
        { session, returnDocument: 'after' },
      );
      await record(
        req,
        session,
        auth.user,
        before.active !== update.active ? (update.active ? 'ENABLE' : 'DISABLE') : 'UPDATE',
        'branches',
        targetId,
        before,
        after,
        [targetId],
      );
      return after;
    });
    res.json(result);
  });
  app.get('/api/settings', guard('settings.view'), async (_req, res) => {
    const settings = await db.settings.findOne({ _id: 'system' });
    if (!settings) return fail(404, 'SEED_REQUIRED', 'Chưa khởi tạo hệ thống.');
    res.json(settings);
  });
  app.put('/api/settings', guard('settings.update'), async (req, res) => {
    const { version, data } = withVersion(req.body),
      update = settingsInput.parse(data);
    const result = await mutate(req, 'settings.update', async (session, auth) => {
      const before = await db.settings.findOne({ _id: 'system' }, { session });
      if (!before) return fail(404, 'SEED_REQUIRED', 'Chưa khởi tạo hệ thống.');
      if (before.version !== version)
        fail(409, 'VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Hãy tải lại.');
      const after = await db.settings.findOneAndUpdate(
        { _id: 'system', version },
        { $set: { ...update, updatedAt: new Date() }, $inc: { version: 1 } },
        { session, returnDocument: 'after' },
      );
      await record(
        req,
        session,
        auth.user,
        'UPDATE_SETTINGS',
        'settings',
        'system',
        before,
        after,
        [],
      );
      return after;
    });
    res.json(result);
  });
  app.get('/api/audit-actors', guard('audit.view'), async (req, res) => {
    const user = context(req).user;
    const { search = '' } = z.object({ search: z.string().max(100).optional() }).parse(req.query);
    const scope: Filter<Audit> = user.allBranches
      ? {}
      : {
          branchIds: { $ne: [], $not: { $elemMatch: { $nin: user.branchIds } } },
        };
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    res.json(
      await db.audits
        .aggregate([
          { $match: { ...scope, actorName: { $regex: escaped, $options: 'i' } } },
          { $sort: { createdAt: -1 } },
          { $group: { _id: '$actorId', name: { $first: '$actorName' } } },
          { $sort: { name: 1 } },
          { $limit: 100 },
        ])
        .toArray(),
    );
  });
  app.get('/api/audit-logs', guard('audit.view'), async (req, res) => {
    const { page, limit } = paging(req);
    const q = z
      .object({
        actorId: id.optional(),
        entityId: z.string().max(60).optional(),
        module: z.string().max(40).optional(),
        action: z.string().max(40).optional(),
        branchId: id.optional(),
        from: z.iso.datetime().optional(),
        to: z.iso.datetime().optional(),
      })
      .parse(req.query);
    if (q.from && q.to && q.from > q.to) fail(400, 'VALIDATION_ERROR', 'Khoảng ngày không hợp lệ.');
    const actor = context(req).user,
      filter: Filter<Audit> = actor.allBranches
        ? {}
        : { branchIds: { $ne: [], $not: { $elemMatch: { $nin: actor.branchIds } } } };
    for (const key of ['actorId', 'entityId', 'module', 'action'] as const)
      if (q[key]) filter[key] = q[key];
    if (q.branchId) {
      if (!canAccessBranch(actor, q.branchId)) fail(403, 'BRANCH_DENIED', 'Cơ sở không được phép.');
      filter.$and = [{ branchIds: q.branchId }];
    }
    if (q.from || q.to)
      filter.createdAt = {
        ...(q.from ? { $gte: new Date(q.from) } : {}),
        ...(q.to ? { $lte: new Date(q.to) } : {}),
      };
    res.json({
      items: await db.audits
        .find(filter)
        .sort({ createdAt: -1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      total: await db.audits.countDocuments(filter),
      page,
      limit,
    });
  });
  app.get('/api/audit-logs/:id', guard('audit.view'), async (req, res) => {
    const entry = await db.audits.findOne({ _id: checkedId(req) });
    if (!entry) return fail(404, 'NOT_FOUND', 'Không tìm thấy nhật ký.');
    const user = context(req).user;
    if (
      !user.allBranches &&
      (!entry.branchIds.length || entry.branchIds.some((b) => !canAccessBranch(user, b)))
    )
      fail(403, 'BRANCH_DENIED', 'Nhật ký ngoài phạm vi cơ sở.');
    res.json(entry);
  });
  registerRental(app,db,{context,guard,mutate,record});
  app.get('/api/customer-tags',guard('customers.view'),async (_req,res)=>{res.json(await db.db.collection('customerTags').find({active:true}).toArray())});
  registerCustomers(app,db,{context,guard,mutate,record});
  registerPhase10All(app, db, { context, guard, mutate, record });
  app.use((_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'Không tìm thấy tài nguyên.')));
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (/^\/api\/attendance(?:\/|$)/.test(_req.path)) {
      if (error instanceof ApiError)
        res.locals.attendanceFailure = {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        };
      else if (error instanceof ZodError)
        res.locals.attendanceFailure = { code: 'VALIDATION_ERROR' };
      else if (error instanceof MongoServerError && error.code === 11000)
        res.locals.attendanceFailure = { code: 'DUPLICATE' };
    }
    if (error instanceof ZodError) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Dữ liệu không hợp lệ.',
          fields: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
      return;
    }
    if (error instanceof ApiError) {
      res.status(error.status).json({
        success: false,
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      });
      return;
    }
    if (error instanceof MongoServerError && error.code === 11000) {
      res.status(409).json({
        success: false,
        error: { code: 'DUPLICATE', message: 'Username, email hoặc mã đã tồn tại.' },
      });
      return;
    }
    if (error instanceof SyntaxError) {
      res
        .status(400)
        .json({ success: false, error: { code: 'INVALID_JSON', message: 'JSON không hợp lệ.' } });
      return;
    }
    const status =
      typeof error === 'object' && error && 'status' in error && error.status === 413 ? 413 : 500;
    res.status(status).json({
      success: false,
      error: {
        code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR',
        message: status === 413 ? 'Yêu cầu quá lớn.' : 'Không thể xử lý yêu cầu. Vui lòng thử lại.',
      },
    });
  });
  return app;
}
