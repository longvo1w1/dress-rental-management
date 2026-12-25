import { z } from 'zod';
import vi from 'zod/v4/locales/vi.js';
import { permissions } from "./permissions.js";
z.config(vi());
const text = z.string().trim().max(300);
const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.union([z.email().max(254), z.literal('')]))
  .default('');
const phone = z
  .string()
  .trim()
  .max(25)
  .regex(/^[+\d\s().-]*$/)
  .transform((v) => v.replace(/[\s().-]/g, ''))
  .default('');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const zone = z.string().refine((v) => {
  try {
    new Intl.DateTimeFormat('vi', { timeZone: v });
    return true;
  } catch {
    return false;
  }
}, 'Múi giờ không hợp lệ');
const url = z
  .union([z.url().refine((v) => v.startsWith('https://'), 'Chỉ chấp nhận HTTPS'), z.literal('')])
  .default('');
export const password = z.string().min(12, 'Mật khẩu cần ít nhất 12 ký tự').max(128);
export const id = z.uuid();
export const employeeInput = z
  .object({
    fullName: text.min(1),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .min(3)
      .max(60)
      .regex(/^[a-z0-9_.-]+$/),
    email,
    phone,
    avatar: url,
    branchIds: z
      .array(id)
      .min(1)
      .max(100)
      .transform((v) => [...new Set(v)]),
    roleIds: z
      .array(id)
      .min(1)
      .max(30)
      .transform((v) => [...new Set(v)]),
    status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
    note: z.string().max(2000).default(''),
    allBranches: z.boolean().default(false),
    forcePasswordChange: z.boolean().default(true),
    temporaryPassword: password,
  })
  .strict();
export const employeeUpdate = employeeInput
  .omit({
    temporaryPassword: true,
    forcePasswordChange: true,
    status: true,
    roleIds: true,
    branchIds: true,
    allBranches: true,
  })
  .partial()
  .strict();
export const assignmentInput = z
  .object({
    roleIds: z
      .array(id)
      .min(1)
      .max(30)
      .transform((v) => [...new Set(v)]),
    branchIds: z
      .array(id)
      .min(1)
      .max(100)
      .transform((v) => [...new Set(v)]),
    allBranches: z.boolean(),
  })
  .strict();
export const branchInput = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(2)
      .max(20)
      .regex(/^[A-Z0-9_-]+$/),
    name: text.min(1),
    address: text.default(''),
    phone,
    email,
    timezone: zone.default('Asia/Ho_Chi_Minh'),
    openingTime: time.default('06:00'),
    closingTime: time.default('23:00'),
    active: z.boolean().default(true),
  })
  .strict();
export const roleInput = z
  .object({
    name: text.min(1),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(2)
      .max(40)
      .regex(/^[A-Z0-9_]+$/),
    description: z.string().max(1000).default(''),
    active: z.boolean().default(true),
    permissions: z
      .array(z.string().refine((p) => permissions.includes(p), 'Quyền không hợp lệ'))
      .max(200)
      .transform((v) => [...new Set(v)]),
  })
  .strict();
const prefix = z
  .string()
  .trim()
  .min(1)
  .max(12)
  .regex(/^[A-Z][A-Z0-9]*$/);
export const settingsInput = z
  .object({
    clubName: text.min(1),
    logo: url,
    hotline: phone,
    email,
    address: text,
    timezone: zone,
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .refine((v) => {
        try {
          new Intl.NumberFormat('vi', { style: 'currency', currency: v });
          return true;
        } catch {
          return false;
        }
      }),
    locale: z
      .string()
      .max(35)
      .refine((v) => {
        try {
          new Intl.DateTimeFormat(v);
          return true;
        } catch {
          return false;
        }
      }),
    dateFormat: z.enum(['dd/MM/yyyy', 'yyyy-MM-dd']),
    timeFormat: z.enum(['HH:mm', 'hh:mm a']),
    defaultOpeningTime: time,
    defaultClosingTime: time,
    customerCodePrefix: prefix,
    employeeCodePrefix: prefix,
    orderCodePrefix: prefix,
    paymentCodePrefix: prefix,
  })
  .strict();
export const initialSettings: z.infer<typeof settingsInput> = {
  clubName: 'Dress Rental',
  logo: '',
  hotline: '',
  email: '',
  address: '',
  timezone: 'Asia/Ho_Chi_Minh',
  currency: 'VND',
  locale: 'vi-VN',
  dateFormat: 'dd/MM/yyyy',
  timeFormat: 'HH:mm',
  defaultOpeningTime: '06:00',
  defaultClosingTime: '23:00',
  customerCodePrefix: 'CUS',
  employeeCodePrefix: 'EMP',
  orderCodePrefix: 'ORD',
  paymentCodePrefix: 'PAY',
};
