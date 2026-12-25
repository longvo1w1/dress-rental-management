import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { randomUUID } from 'node:crypto';
import type { Express, Request } from 'express';
import type { ClientSession } from 'mongodb';
import { z } from 'zod';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { base } from "../../shared/business-context.js";
import { fail } from "../../security.js";

export type BranchNetworkPolicy = ReturnType<typeof base> & {
  branchId: string;
  enabled: boolean;
  allowedPublicIps: string[];
  allowedCidrs: string[];
  ipEntries?: Array<{
    ip: string;
    note: string;
    addedAt: Date;
    addedBy: string;
    active: boolean;
  }>;
  updatedBy: string;
};

function normalizedIp(value: string | undefined) {
  const ip = (value ?? '').trim();
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

function ipv4Number(ip: string) {
  return ip.split('.').reduce((value, octet) => (value * 256 + Number(octet)) >>> 0, 0);
}

function isPublicIp(ip: string) {
  const version = isIP(ip);
  if (version === 4) {
    const n = ipv4Number(ip);
    return ![
      ['0.0.0.0', 8],
      ['10.0.0.0', 8],
      ['100.64.0.0', 10],
      ['127.0.0.0', 8],
      ['169.254.0.0', 16],
      ['172.16.0.0', 12],
      ['192.0.0.0', 24],
      ['192.0.2.0', 24],
      ['192.168.0.0', 16],
      ['198.18.0.0', 15],
      ['198.51.100.0', 24],
      ['203.0.113.0', 24],
      ['224.0.0.0', 4],
    ].some(([network, bits]) => {
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - Number(bits))) >>> 0;
      return (n & mask) === (ipv4Number(String(network)) & mask);
    });
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    return (
      lower !== '::' &&
      lower !== '::1' &&
      !lower.startsWith('fc') &&
      !lower.startsWith('fd') &&
      !/^fe[89ab]/.test(lower)
    );
  }
  return false;
}

function matchesCidr(ip: string, cidr: string) {
  if (cidr.split('/').length !== 2) return false;
  try {
    const address = ipaddr.process(normalizedIp(ip)),
      [network, bits] = ipaddr.parseCIDR(cidr);
    return address.kind() === network.kind() && address.match(network, bits);
  } catch {
    return false;
  }
}

export function isIpAllowed(clientIp: string, allowedPublicIps: string[], allowedCidrs: string[]) {
  return matchedNetworkRule(clientIp, allowedPublicIps, allowedCidrs) !== null;
}

export function matchedNetworkRule(
  clientIp: string,
  allowedPublicIps: string[],
  allowedCidrs: string[],
) {
  const ip = normalizedIp(clientIp);
  if (!isIP(ip)) return null;
  return (
    allowedPublicIps.find((entry) => normalizedIp(entry) === ip) ??
    allowedCidrs.find((cidr) => matchesCidr(ip, cidr)) ??
    null
  );
}

function policyMatches(
  policy: Pick<BranchNetworkPolicy, 'allowedPublicIps' | 'allowedCidrs'>,
  ip: string,
) {
  return isIpAllowed(ip, policy.allowedPublicIps, policy.allowedCidrs);
}

export function forwardedFor(req: Request) {
  const value = req.headers['x-forwarded-for'];
  return Array.isArray(value) ? value.join(', ') : (value ?? '');
}

export function resolveClientIp(req: Request) {
  // Render guarantees the first X-Forwarded-For value is the real client IP. The request can
  // traverse Vercel, Cloudflare and Render, so a numeric hop count is not stable there.
  if (process.env.RENDER === 'true') {
    const first = forwardedFor(req).split(',')[0]?.trim();
    if (first && isPublicIp(normalizedIp(first))) return normalizedIp(first);
  }
  // Outside Render, never parse a client-provided forwarding header directly.
  return normalizedIp(req.ip || req.socket.remoteAddress);
}

export async function requireOnsiteNetwork(
  db: Database,
  req: Request,
  _auth: ReturnType<Core['context']>,
  branchId?: string,
  session?: ClientSession,
) {
  if (!branchId) fail(409, 'BRANCH_REQUIRED', 'Không xác định được chi nhánh chấm công.');
  const ip = resolveClientIp(req);
  const policy = await db.db
    .collection<BranchNetworkPolicy>('branchNetworkPolicies')
    .findOne({ branchId }, { session });
  if (!policy?.enabled)
    return { allowed: true, ip, branchId, matchedRule: null, enforcementEnabled: false };
  const matchedRule = policy
    ? matchedNetworkRule(ip, policy.allowedPublicIps, policy.allowedCidrs)
    : null;
  if (!matchedRule)
    fail(403, 'ATTENDANCE_ONSITE_REQUIRED', 'Chấm công chỉ được thực hiện khi bạn đang ở cửa hàng.');
  return { allowed: true, ip, branchId, matchedRule, enforcementEnabled: true };
}

const policyInput = z
  .object({
    enabled: z.boolean(),
    ipEntries: z
      .array(
        z
          .object({
            ip: z.string().trim(),
            note: z.string().trim().max(200).default(''),
            active: z.boolean().default(true),
          })
          .strict(),
      )
      .max(50)
      .default([]),
    allowedCidrs: z.array(z.string().trim()).max(50).default([]),
  })
  .strict()
  .superRefine((value, ctx) => {
    value.ipEntries.forEach((entry, index) => {
      if (!isPublicIp(entry.ip))
        ctx.addIssue({
          code: 'custom',
          path: ['ipEntries', index, 'ip'],
          message: 'Phải là public IP hợp lệ.',
        });
    });
    value.allowedCidrs.forEach((cidr, index) => {
      const [network, bits] = cidr.split('/');
      if (
        cidr.split('/').length !== 2 ||
        !isPublicIp(network) ||
        isIP(network) !== 4 ||
        !/^\d{1,2}$/.test(bits ?? '') ||
        Number(bits) > 32 ||
        !matchesCidr(network, cidr)
      )
        ctx.addIssue({
          code: 'custom',
          path: ['allowedCidrs', index],
          message: 'Phải là public IPv4 CIDR hợp lệ.',
        });
    });
    if (
      value.enabled &&
      !value.ipEntries.some((entry) => entry.active) &&
      !value.allowedCidrs.length
    )
      ctx.addIssue({
        code: 'custom',
        path: ['enabled'],
        message: 'Không thể bật khi allowlist đang trống.',
      });
  });

export function registerNetworkPolicy(app: Express, db: Database, core: Core) {
  const policies = db.db.collection<BranchNetworkPolicy>('branchNetworkPolicies');
  const branchFor = async (req: Request) => {
    const auth = core.context(req),
      branchId = z.uuid().parse(req.params.branchId);
    if (!auth.user.allBranches && !auth.user.branchIds.includes(branchId))
      fail(404, 'BRANCH_NOT_FOUND', 'Không tìm thấy chi nhánh.');
    const branch = await db.branches.findOne({ _id: branchId });
    if (!branch) fail(404, 'BRANCH_NOT_FOUND', 'Không tìm thấy chi nhánh.');
    return branch!;
  };
  const present = async (policy: BranchNetworkPolicy | null, branchId: string) => {
    const entries =
      policy?.ipEntries ??
      (policy?.allowedPublicIps ?? []).map((ip) => ({
        ip,
        note: '',
        addedAt: policy?.createdAt ?? new Date(0),
        addedBy: policy?.createdBy ?? '',
        active: true,
      }));
    const users = await db.users
      .find(
        { _id: { $in: entries.map((entry) => entry.addedBy).filter(Boolean) } },
        { projection: { fullName: 1 } },
      )
      .toArray();
    const names = new Map(users.map((user) => [user._id, user.fullName]));
    return {
      branchId,
      enabled: policy?.enabled ?? false,
      allowedPublicIps: policy?.allowedPublicIps ?? [],
      allowedCidrs: policy?.allowedCidrs ?? [],
      ipEntries: entries.map((entry) => ({
        ...entry,
        addedByName: names.get(entry.addedBy) ?? 'Hệ thống',
      })),
      version: policy?.version ?? 0,
      updatedAt: policy?.updatedAt ?? null,
      updatedBy: policy?.updatedBy ?? null,
    };
  };
  app.use('/api/attendance/check-in', async (req, _res, next) => {
    const scheduleId = z.uuid().parse(req.body?.scheduleId),
      schedule = await db.db
        .collection<{ _id: string; branchId: string }>('employeeSchedules')
        .findOne({ _id: scheduleId });
    if (!schedule) fail(404, 'SCHEDULE_NOT_FOUND', 'Không tìm thấy lịch làm việc.');
    (
      req as Request & { attendanceNetwork?: Awaited<ReturnType<typeof requireOnsiteNetwork>> }
    ).attendanceNetwork = await requireOnsiteNetwork(
      db,
      req,
      core.context(req),
      schedule!.branchId,
    );
    next();
  });
  app.use('/api/attendance/:id/check-out', async (req, _res, next) => {
    const attendanceId = z.uuid().parse(req.params.id),
      attendance = await db.db
        .collection<{ _id: string; branchId: string }>('employeeAttendance')
        .findOne({ _id: attendanceId });
    if (!attendance) fail(404, 'ATTENDANCE_NOT_FOUND', 'Không tìm thấy chấm công.');
    (
      req as Request & { attendanceNetwork?: Awaited<ReturnType<typeof requireOnsiteNetwork>> }
    ).attendanceNetwork = await requireOnsiteNetwork(
      db,
      req,
      core.context(req),
      attendance!.branchId,
    );
    next();
  });
  app.get(
    '/api/admin/network-diagnostic',
    core.guard('branch.network_policy.view'),
    async (req, res) => {
      const auth = core.context(req),
        branchId = auth.activeBranch;
      if (!branchId) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn chi nhánh.');
      const activeBranch = branchId!;
      const [selected, policy] = await Promise.all([
        db.branches.findOne({ _id: activeBranch }),
        policies.findOne({ branchId: activeBranch }),
      ]);
      if (!selected) fail(404, 'BRANCH_NOT_FOUND', 'Không tìm thấy chi nhánh.');
      const clientIp = resolveClientIp(req),
        allowed = Boolean(policy?.enabled && policyMatches(policy, clientIp));
      res.json({
        clientIp,
        forwardedFor: forwardedFor(req),
        matchedBranch: allowed ? selected!.name : null,
        matchedRule: allowed
          ? matchedNetworkRule(clientIp, policy!.allowedPublicIps, policy!.allowedCidrs)
          : null,
        allowed,
      });
    },
  );
  app.get(
    '/api/branches/:branchId/network-policy',
    core.guard('branch.network_policy.view'),
    async (req, res) => {
      const selected = await branchFor(req),
        policy = await policies.findOne({ branchId: selected._id });
      res.json(await present(policy, selected._id));
    },
  );
  app.post(
    '/api/branches/:branchId/network-policy/test',
    core.guard('branch.network_policy.view'),
    async (req, res) => {
      const selected = await branchFor(req),
        policy = await policies.findOne({ branchId: selected._id }),
        requestedIp = z.object({ ip: z.string().trim().optional() }).strict().parse(req.body).ip,
        clientIp = requestedIp ?? resolveClientIp(req);
      if (requestedIp && !isPublicIp(requestedIp))
        fail(400, 'INVALID_PUBLIC_IP', 'IP kiểm tra phải là public IP hợp lệ.');
      const allowed = Boolean(policy?.enabled && policyMatches(policy, clientIp));
      res.json({
        clientIp,
        matchedBranch: allowed ? { _id: selected._id, name: selected.name } : null,
        matchedRule: allowed
          ? matchedNetworkRule(clientIp, policy!.allowedPublicIps, policy!.allowedCidrs)
          : null,
        allowed,
      });
    },
  );
  app.post(
    '/api/branches/:branchId/network-policy/current-ip',
    core.guard('branch.network_policy.manage'),
    async (req, res) => {
      const selected = await branchFor(req),
        branchId = selected._id,
        clientIp = resolveClientIp(req);
      if (!isPublicIp(clientIp))
        fail(400, 'INVALID_PUBLIC_IP', 'Không xác định được public IP hiện tại hợp lệ.');
      const row = await core.mutate(req, 'branch.network_policy.manage', async (session, auth) => {
        const before = await policies.findOne({ branchId }, { session }),
          now = new Date(),
          previousEntries =
            before?.ipEntries ??
            (before?.allowedPublicIps ?? []).map((ip) => ({
              ip,
              note: '',
              addedAt: before!.createdAt,
              addedBy: before!.createdBy,
              active: true,
            }));
        if (previousEntries.some((entry) => entry.ip === clientIp)) return before!;
        const entry = {
            ip: clientIp,
            note: 'Mạng hiện tại của quản trị viên',
            addedAt: now,
            addedBy: auth.user._id,
            active: true,
          },
          ipEntries = [...previousEntries, entry],
          value: BranchNetworkPolicy = {
            ...(before ?? base(auth.user._id)),
            branchId,
            enabled: before?.enabled ?? false,
            allowedPublicIps: ipEntries.filter((item) => item.active).map((item) => item.ip),
            allowedCidrs: before?.allowedCidrs ?? [],
            ipEntries,
            updatedBy: auth.user._id,
            updatedAt: now,
            version: before ? before.version + 1 : 1,
          };
        await policies.replaceOne({ branchId }, value, { upsert: true, session });
        await core.record(
          req,
          session,
          auth.user,
          'ATTENDANCE_NETWORK_ADD',
          'branch.network_policy',
          branchId,
          null,
          entry,
          [branchId],
        );
        return value;
      });
      res.json(await present(row, branchId));
    },
  );
  app.put(
    '/api/branches/:branchId/network-policy',
    core.guard('branch.network_policy.manage'),
    async (req, res) => {
      const selected = await branchFor(req),
        data = policyInput.parse(req.body),
        branchId = selected._id;
      const row = await core.mutate(req, 'branch.network_policy.manage', async (session, auth) => {
        const before = await policies.findOne({ branchId }, { session }),
          previousEntries =
            before?.ipEntries ??
            (before?.allowedPublicIps ?? []).map((ip) => ({
              ip,
              note: '',
              addedAt: before!.createdAt,
              addedBy: before!.createdBy,
              active: true,
            })),
          previousByIp = new Map(previousEntries.map((entry) => [entry.ip, entry])),
          now = new Date(),
          ipEntries = [
            ...new Map(
              data.ipEntries.map((entry) => [
                entry.ip,
                {
                  ...entry,
                  addedAt: previousByIp.get(entry.ip)?.addedAt ?? now,
                  addedBy: previousByIp.get(entry.ip)?.addedBy ?? auth.user._id,
                },
              ]),
            ).values(),
          ],
          value: BranchNetworkPolicy = {
            ...(before ?? base(auth.user._id)),
            branchId,
            enabled: data.enabled,
            allowedPublicIps: ipEntries.filter((entry) => entry.active).map((entry) => entry.ip),
            allowedCidrs: [...new Set(data.allowedCidrs)],
            ipEntries,
            updatedBy: auth.user._id,
            updatedAt: now,
            version: before ? before.version + 1 : 1,
          };
        await policies.replaceOne({ branchId }, value, { upsert: true, session });
        if (before?.enabled !== value.enabled)
          await core.record(
            req,
            session,
            auth.user,
            value.enabled ? 'ATTENDANCE_NETWORK_ENABLE' : 'ATTENDANCE_NETWORK_DISABLE',
            'branch.network_policy',
            branchId,
            before,
            value,
            [branchId],
          );
        for (const entry of ipEntries.filter((entry) => !previousByIp.has(entry.ip)))
          await core.record(
            req,
            session,
            auth.user,
            'ATTENDANCE_NETWORK_ADD',
            'branch.network_policy',
            branchId,
            null,
            entry,
            [branchId],
          );
        for (const entry of previousEntries.filter(
          (entry) => !ipEntries.some((current) => current.ip === entry.ip),
        ))
          await core.record(
            req,
            session,
            auth.user,
            'ATTENDANCE_NETWORK_REMOVE',
            'branch.network_policy',
            branchId,
            entry,
            null,
            [branchId],
          );
        if (
          before?.enabled === value.enabled &&
          !ipEntries.some((entry) => !previousByIp.has(entry.ip)) &&
          !previousEntries.some((entry) => !ipEntries.some((current) => current.ip === entry.ip))
        )
          await core.record(
            req,
            session,
            auth.user,
            'ATTENDANCE_NETWORK_UPDATE',
            'branch.network_policy',
            branchId,
            before,
            value,
            [branchId],
          );
        return value;
      });
      res.json(await present(row, branchId));
    },
  );
}

export async function initializeNetworkPolicy(db: Database) {
  const existing = await db.db.listCollections({ name: 'branchNetworkPolicies' }).hasNext();
  if (!existing) await db.db.createCollection('branchNetworkPolicies');
  await db.db.collection('branchNetworkPolicies').createIndex({ branchId: 1 }, { unique: true });
  for (const code of ['branch.network_policy.view', 'branch.network_policy.manage'])
    await db.db
      .collection('permissions')
      .updateOne(
        { code },
        { $setOnInsert: { _id: randomUUID(), code, module: 'branch.network_policy' } },
        { upsert: true },
      );
  await db.roles.updateMany(
    { code: { $in: ['SUPER_ADMIN', 'ADMIN'] }, isSystem: true },
    {
      $addToSet: {
        permissions: { $each: ['branch.network_policy.view', 'branch.network_policy.manage'] },
      },
    },
  );
}
