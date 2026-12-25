import type { Request } from 'express';
import type { ClientSession } from 'mongodb';
import { randomUUID } from 'node:crypto';
import type { Database, User } from "../db.js";
import { canAccessBranch, fail, sanitize } from "../security.js";
import type { Authority, Core } from "./core-contract.js";
import type { Customer } from "./contracts/customers.js";
import { businessStore } from "./database/customers-store.js";
export const base = (actorId: string) => {
  const now = new Date();
  return { _id: randomUUID(), createdAt: now, updatedAt: now, version: 1, createdBy: actorId };
};
export const must = (auth: Authority, permission: string) => {
  if (!auth.permissions.includes(permission))
    fail(403, 'PERMISSION_DENIED', 'Bạn không có quyền thực hiện thao tác này.');
};
export const isSuperAdmin = (auth: Pick<Authority, 'roles'>) =>
  auth.roles.some((role) => role.active && role.isSystem && role.code === 'SUPER_ADMIN');
export const normalizeSearch = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
export function searchKeys(name: string) {
  const words = normalizeSearch(name).split(' '),
    keys = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    const value = words.slice(i).join(' ');
    for (let n = 1; n <= Math.min(100, value.length); n++) keys.add(value.slice(0, n));
  }
  return [...keys];
}
export const scoped = (user: User) =>
  user.allBranches ? {} : { branchId: { $in: user.branchIds } };
export const scopedCatalog = (user: User) =>
  user.allBranches ? {} : { branchIds: { $in: user.branchIds } };
export async function activeBranch(
  db: Database,
  user: User,
  branchId: string | null | undefined,
  session?: ClientSession,
) {
  if (!branchId) fail(400, 'BRANCH_REQUIRED', 'Chọn cơ sở đang làm việc.');
  if (
    !canAccessBranch(user, branchId!) ||
    !(await db.branches.findOne({ _id: branchId!, active: true }, { session }))
  )
    fail(403, 'BRANCH_DENIED', 'Cơ sở không được phép hoặc đã khóa.');
  return branchId!;
}
export async function customerFor(
  db: Database,
  user: User,
  id: string,
  session?: ClientSession,
  requireActive = false,
) {
  const customer = await businessStore(db).customers.findOne({ _id: id }, { session });
  if (!customer) return fail(404, 'CUSTOMER_NOT_FOUND', 'Không tìm thấy khách hàng.');
  if (!canAccessBranch(user, customer.branchId))
    fail(403, 'BRANCH_DENIED', 'Khách hàng ngoài phạm vi cơ sở.');
  if (requireActive && customer.status !== 'ACTIVE')
    fail(409, 'CUSTOMER_INACTIVE', 'Khách hàng không hoạt động hoặc đã hợp nhất.');
  return customer;
}
export async function catalogScope(
  db: Database,
  user: User,
  ids: string[],
  session: ClientSession,
) {
  if (ids.some((id) => !canAccessBranch(user, id)))
    fail(403, 'BRANCH_DENIED', 'Không thể cấp cơ sở ngoài phạm vi.');
  if (
    (await db.branches.countDocuments({ _id: { $in: ids }, active: true }, { session })) !==
    ids.length
  )
    fail(400, 'INVALID_BRANCH', 'Cơ sở không tồn tại hoặc đã khóa.');
}
export function checkVersion(record: { version: number }, version: number) {
  if (record.version !== version)
    fail(409, 'VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Hãy tải lại.');
}
export async function nextCode(db: Database, key: string, prefix: string, session: ClientSession) {
  const value = await db.db
    .collection<{ _id: string; seq: number }>('counters')
    .findOneAndUpdate({ _id: key }, { $inc: { seq: 1 } }, { session, returnDocument: 'after' });
  if (!value) fail(409, 'SEED_REQUIRED', 'Chưa khởi tạo bộ đếm.');
  return `${prefix}${String(value!.seq).padStart(6, '0')}`;
}
export async function timeline(
  db: Database,
  core: Core,
  req: Request,
  session: ClientSession,
  auth: Authority,
  customer: Customer,
  action: string,
  entityId: string,
  details: Record<string, unknown> = {},
) {
  await businessStore(db).timeline.insertOne(
    {
      ...base(auth.user._id),
      customerId: customer._id,
      originalCustomerId: customer._id,
      branchId: customer.branchId,
      action,
      entityId,
      actorName: auth.user.fullName,
      details: sanitize(details) as Record<string, unknown>,
    },
    { session },
  );
}
