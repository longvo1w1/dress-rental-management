import { z } from 'zod';
import { id } from "./validation.js";
const text = z.string().trim().max(300);
const code = z
  .string()
  .trim()
  .toUpperCase()
  .min(2)
  .max(40)
  .regex(/^[A-Z0-9_-]+$/);
export const money = z.number().int().min(0).max(1_000_000_000_000);
export const quantity = z.number().int().min(1).max(10000);
export const dateOnly = z.iso.date();
export const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const ids = z
  .array(id)
  .max(100)
  .transform((v) => [...new Set(v)]);
export function normalizePhone(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  const phone = value.replace(/[\s().-]/g, '');
  if (/^0\d{8,10}$/.test(phone)) return `+84${phone.slice(1)}`;
  if (/^84\d{8,10}$/.test(phone)) return `+${phone}`;
  return phone;
}
export const customerPhone = z
  .string()
  .trim()
  .max(30)
  .nullable()
  .optional()
  .transform(normalizePhone)
  .refine((v) => v === null || /^\+?\d{7,15}$/.test(v), 'Số điện thoại không hợp lệ');
export const sources = ['WALK_IN', 'FACEBOOK', 'TIKTOK', 'REFERRAL', 'EVENT', 'OTHER'] as const;
export const customerInput = z
  .object({
    fullName: text.min(1),
    phone: customerPhone,
    email: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.union([z.email().max(254), z.literal('')]))
      .default(''),
    birthday: dateOnly.nullable().default(null),
    gender: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNSPECIFIED']).default('UNSPECIFIED'),
    avatar: z.union([z.url().refine((v) => v.startsWith('https://')), z.literal('')]).default(''),
    address: text.default(''),
    note: z.string().max(2000).default(''),
    tags: ids.default([]),
    source: z.enum(sources).default('WALK_IN'),
    branchId: id.optional(),
    status: z.enum(['ACTIVE', 'INACTIVE', 'BLOCKED']).default('ACTIVE'),
    allowDuplicate: z.boolean().default(false),
  })
  .strict();
export const tagInput = z
  .object({
    code,
    name: text.min(1),
    description: z.string().max(1000).default(''),
    active: z.boolean().default(true),
  })
  .strict();
export const noteInput = z.object({ content: z.string().trim().min(1).max(5000) }).strict();
export type Json<T> = T extends Date
  ? string
  : T extends object
    ? { [K in keyof T]: Json<T[K]> }
    : T;
