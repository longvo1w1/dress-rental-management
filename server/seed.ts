import { randomUUID } from 'node:crypto';
import { defaultRoles, permissions } from "../shared/permissions.js";
import { initialSettings, password } from "../shared/validation.js";
import { type Database } from "./db.js";
import { hashPassword, audit } from "./security.js";
export async function seed(db: Database, username?: string, secret?: string, _seedCatalog = true) {
  if ((username && !secret) || (!username && secret))
    throw new Error('Both seed credentials are required');
  const passwordHash = secret ? await hashPassword(password.parse(secret)) : undefined;
  if (username && !/^[a-z0-9_.-]{3,60}$/.test(username)) throw new Error('Invalid seed username');
  await db.transaction(async (session) => {
    const now = new Date(),
      base = () => ({ _id: randomUUID(), createdAt: now, updatedAt: now, version: 1 });
    for (const code of permissions)
      await db.db
        .collection<{ _id: string; code: string; module: string }>('permissions')
        .updateOne(
          { code },
          { $setOnInsert: { _id: randomUUID(), code, module: code.split('.')[0] } },
          { upsert: true, session },
        );
    for (const [code, grants] of Object.entries(defaultRoles))
      await db.roles.updateOne(
        { code },
        {
          $setOnInsert: {
            ...base(),
            name: code,
            code,
            description: `Vai trò ${code}`,
            permissions: grants,
            isSystem: true,
            active: true,
          },
        },
        { upsert: true, session },
      );
    await db.roles.updateOne(
      { code: 'RECEPTIONIST', isSystem: true },
      {
        $addToSet: { permissions: { $each: defaultRoles.RECEPTIONIST } },
        $set: {
          name: 'RECEPTIONIST',
          description: 'Phụ trách tiếp nhận khách, bán hàng tại quầy, thanh toán, công nợ và các thao tác kho cơ bản.',
          active: true,
          updatedAt: now,
        },
      },
      { session },
    );
    await db.branches.updateOne(
      { code: 'CT01' },
      {
        $setOnInsert: {
          ...base(),
          code: 'CT01',
          name: 'Cửa hàng',
          address: '',
          phone: '',
          email: '',
          timezone: 'Asia/Ho_Chi_Minh',
          openingTime: '06:00',
          closingTime: '23:00',
          active: true,
        },
      },
      { upsert: true, session },
    );
    await db.settings.updateOne(
      { _id: 'system' },
      { $setOnInsert: { ...base(), ...initialSettings, _id: 'system' } },
      { upsert: true, session },
    );
    if (username && passwordHash && (await db.users.countDocuments({}, { session })) === 0) {
      const branch = await db.branches.findOne({ code: 'CT01' }, { session }),
        role = await db.roles.findOne({ code: 'SUPER_ADMIN' }, { session });
      const counter = await db.db
        .collection<{ _id: string; seq: number }>('counters')
        .findOneAndUpdate(
          { _id: 'employee' },
          { $inc: { seq: 1 } },
          { session, returnDocument: 'after' },
        );
      const user = {
        ...base(),
        username,
        fullName: 'Quản trị hệ thống',
        employeeCode: `EMP${String(counter!.seq).padStart(6, '0')}`,
        email: '',
        phone: '',
        avatar: '',
        note: '',
        branchIds: [branch!._id],
        roleIds: [role!._id],
        allBranches: true,
        status: 'ACTIVE' as const,
        passwordHash,
        forcePasswordChange: true,
        lastLoginAt: null,
      };
      await db.users.insertOne(user, { session });
      await audit(db, session, {
        actorId: user._id,
        actorName: user.fullName,
        action: 'CREATE',
        module: 'employees',
        entityType: 'Employee',
        entityId: user._id,
        branchId: branch!._id,
        branchIds: user.branchIds,
        before: null,
        after: user,
        metadata: { bootstrap: true },
        ip: '',
        userAgent: 'seed',
      });
    }
  });
}
