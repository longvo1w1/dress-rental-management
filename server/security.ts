import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash,
  
} from 'node:crypto';
type Role={active:boolean;permissions:string[];code:string;isSystem:boolean}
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
