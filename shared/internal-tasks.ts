import { z } from 'zod';

export const taskPriority = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
export const checklistItemInput = z
  .object({
    id: z.string().min(1).max(100),
    title: z.string().trim().min(1).max(300),
    required: z.boolean().default(true),
  })
  .strict();
const checklist = z
  .array(checklistItemInput)
  .max(100)
  .default([])
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
    'Mã checklist bị trùng.',
  );
export const internalTaskTemplateInput = z
  .object({
    title: z.string().trim().min(2).max(200),
    description: z.string().max(5000).default(''),
    roleId: z.uuid(),
    frequency: z.enum(['DAILY', 'PER_SHIFT', 'WEEKLY', 'MONTHLY', 'CUSTOM']),
    required: z.boolean().default(true),
    priority: taskPriority.default('NORMAL'),
    defaultDueOffset: z.number().int().min(0).max(44640).default(15),
    dueAnchor: z.enum(['START', 'END']).default('START'),
    active: z.boolean().default(true),
    checklistItems: checklist,
    customDates: z.array(z.iso.date()).max(366).default([]),
  })
  .strict()
  .refine(
    (value) => value.frequency !== 'CUSTOM' || value.customDates.length > 0,
    'Chọn ngày cho lịch tùy chỉnh.',
  );
export const internalTaskInput = z
  .object({
    title: z.string().trim().min(2).max(200),
    description: z.string().max(5000).default(''),
    type: z.string().trim().min(2).max(50).default('INTERNAL'),
    priority: taskPriority.default('NORMAL'),
    assignedTo: z.uuid(),
    dueAt: z.iso.datetime({ offset: true }),
    required: z.boolean().default(false),
    checklistItems: checklist,
    relatedEntityType: z
      .enum([
        '',
        'RENTAL',
        'CUSTOMER',
        'INVENTORY',
        'EMPLOYEE',
        'EVENT',
        'OTHER',
        'MAINTENANCE',
      ])
      .default(''),
    relatedEntityId: z.string().max(100).default(''),
    notes: z.string().max(2000).default(''),
    idempotencyKey: z.uuid(),
  })
  .strict()
  .refine(
    (value) => Boolean(value.relatedEntityType) === Boolean(value.relatedEntityId),
    'Nhập đủ loại và mã liên quan.',
  );
export const taskStatusLabels: Record<string, string> = {
  OPEN: 'Chưa làm',
  PENDING: 'Chưa làm',
  IN_PROGRESS: 'Đang làm',
  BLOCKED: 'Tạm dừng',
  COMPLETED: 'Đã hoàn thành',
  OVERDUE: 'Quá hạn',
  CANCELLED: 'Đã hủy',
};
export const taskPriorityLabels: Record<string, string> = {
  LOW: 'Thấp',
  NORMAL: 'Bình thường',
  HIGH: 'Cao',
  URGENT: 'Khẩn cấp',
};
export const taskFrequencyLabels: Record<string, string> = {
  DAILY: 'Hằng ngày',
  PER_SHIFT: 'Theo ca',
  WEEKLY: 'Hằng tuần',
  MONTHLY: 'Hằng tháng',
  CUSTOM: 'Tùy chỉnh',
};
