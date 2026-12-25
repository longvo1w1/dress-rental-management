import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash,
  randomUUID,
} from 'node:crypto';
import type { ClientSession } from 'mongodb';
import type { Database, User, Role, Audit } from "./db.js";
// Versioned format: scrypt-v1 uses N=32768, r=8, p=3 (32 MiB memory).
const scrypt = (value: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) => {
    scryptCallback(
      value,
      salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}
export const fail = (
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): never => {
  throw new ApiError(status, code, message, details);
};
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt);
  return `scrypt-v1:${salt}:${key.toString('hex')}`;
}
export async function verifyPassword(password: string, hash: string) {
  const valid = /^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$/.test(hash);
  const [, salt, hex] = hash.split(':');
  const key = await scrypt(password, valid ? salt : '0'.repeat(32));
  const expected = valid ? Buffer.from(hex, 'hex') : Buffer.alloc(64);
  return timingSafeEqual(key, expected) && valid;
}
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export const getEffectivePermissions = (roles: Role[]) => {
  const active = roles.filter((r) => r.active);
  const grants = new Set(active.flatMap((r) => r.permissions));
  // Preserve stored grants while exposing the explicit payroll action names.
  if (grants.has('payroll.manager_approve')) grants.add('payroll.submit');
  if (grants.has('payroll.finalize')) grants.add('payroll.return');
  if (grants.has('payroll.finalize') && active.some((r) => r.isSystem && r.code === 'SUPER_ADMIN'))
    grants.add('payroll.cross_branch_view');
  return [...grants];
};
export const canAccessBranch = (user: Pick<User, 'allBranches' | 'branchIds'>, branchId: string) =>
  user.allBranches || user.branchIds.includes(branchId);
export async function authority(db: Database, userId: string, session?: ClientSession) {
  const user = await db.users.findOne({ _id: userId }, { session });
  if (!user || user.status !== 'ACTIVE')
    return fail(401, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ.');
  const roles = await db.roles
    .find({ _id: { $in: user.roleIds }, active: true }, { session })
    .toArray();
  return { user, roles, permissions: getEffectivePermissions(roles) };
}
export const sanitize = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !/(password|token|secret|cookie|authorization)/i.test(key))
        .map(([k, v]) => [k, sanitize(v)]),
    );
  return value;
};
export function publicUser(user: User) {
  const { passwordHash: _passwordHash, ...safe } = user;
  return safe;
}
export async function audit(
  db: Database,
  session: ClientSession,
  data: Omit<Audit, '_id' | 'createdAt'>,
) {
  await db.audits.insertOne(
    {
      ...data,
      before: sanitize(data.before),
      after: sanitize(data.after),
      metadata: sanitize(data.metadata) as Record<string, unknown>,
      _id: randomUUID(),
      createdAt: new Date(),
    },
    { session },
  );
}
