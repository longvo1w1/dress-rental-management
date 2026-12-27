import type { Database } from "../../db.js";
import type { ClientSession } from 'mongodb';
import { base } from "../../shared/business-context.js";
import { phase10Store } from "../../shared/database/workforce-store.js";

export const defaultTaskChecklists = [
  {
    role: 'RECEPTIONIST',
    title: 'Checklist đầu ca Lễ tân',
    items: ['Kiểm tra quầy','Kiểm tra đơn giao và nhận trả','Kiểm tra tiền lẻ đầu ca','Kiểm tra khoản cọc cần hoàn'],
  },
  {
    role: 'STAFF',
    title: 'Chuẩn bị trang phục',
    items: ['Kiểm tra váy cần chỉnh sửa', 'Kiểm tra yêu cầu giặt', 'Chuẩn bị phụ kiện', 'Kiểm tra đơn gửi tỉnh'],
  },
  {
    role: 'WAREHOUSE',
    title: 'Checklist đầu ca Kho',
    items: [
      'Kiểm tra tồn trang phục',
      'Kiểm tra hàng sắp hết',
      'Kiểm tra phiếu chờ duyệt',
      'Kiểm tra hàng cần nhập',
      'Kiểm tra hàng hỏng/hết hạn',
    ],
  },
  {
    role: 'MANAGER',
    title: 'Checklist đầu ca Quản lý',
    items: [
      'Kiểm tra chấm công',
      'Duyệt yêu cầu lịch',
      'Duyệt kho',
      'Kiểm tra công nợ',
      'Kiểm tra doanh thu',
      'Kiểm tra vấn đề vận hành',
    ],
  },
];
export async function createDefaultTaskTemplates(
  db: Database,
  branchId: string,
  actorId: string,
  session: ClientSession,
) {
  const created: string[] = [];
  for (const definition of defaultTaskChecklists) {
    const role = await db.roles.findOne({ code: definition.role, active: true }, { session });
    if (!role) continue;
    const row = {
      ...base(actorId),
      branchId,
      updatedBy: actorId,
      roleId: role._id,
      title: definition.title,
      description: '',
      frequency: 'PER_SHIFT' as const,
      required: true,
      priority: 'NORMAL' as const,
      defaultDueOffset: 15,
      dueAnchor: 'START' as const,
      active: true,
      customDates: [],
      defaultKey: definition.role,
      checklistItems: definition.items.map((title, index) => ({
        id: `item-${index + 1}`,
        title,
        required: true,
      })),
    };
    const result = await phase10Store(db).taskTemplates.updateOne(
      { branchId, defaultKey: definition.role },
      { $setOnInsert: row },
      { upsert: true, session },
    );
    if (result.upsertedCount) created.push(row._id);
  }
  return created;
}
