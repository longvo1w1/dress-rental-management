import { z } from 'zod';
const rawConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGODB_URI: z.string().min(1),
    MONGODB_DB: z
      .string()
      .regex(/^[a-zA-Z0-9_-]+$/)
      .default('dress_dev'),
    FRONTEND_URL: z.url(),
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    SESSION_HOURS: z.coerce.number().min(1).max(168).default(12),
    ACCESS_MINUTES: z.coerce.number().min(1).max(60).default(15),
    LOGIN_LIMIT: z.coerce.number().int().min(1).max(100).default(10),
  })
  .superRefine((v, ctx) => {
    if (v.NODE_ENV === 'production' && !v.FRONTEND_URL.startsWith('https://'))
      ctx.addIssue({ code: 'custom', message: 'Production requires an HTTPS frontend URL' });
    if (v.NODE_ENV !== 'production' && v.COOKIE_SAME_SITE === 'none')
      ctx.addIssue({ code: 'custom', message: 'SameSite=None requires production HTTPS' });
    if (new URL(v.FRONTEND_URL).origin !== v.FRONTEND_URL)
      ctx.addIssue({
        code: 'custom',
        message: 'FRONTEND_URL must be an exact origin, without trailing slash',
      });
    const host = new URL(v.MONGODB_URI).hostname;
    if (
      v.NODE_ENV === 'development' &&
      !['localhost', '127.0.0.1', '::1'].includes(host) &&
      !/(?:^|[_-])(dev|development)(?:$|[_-])/i.test(v.MONGODB_DB)
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Development requires a DEV database name or a local MongoDB host',
      });
  });
export const configSchema = z.preprocess((input) => {
  if (!input || typeof input !== 'object') return input;
  const env = input as Record<string, unknown>;
  if (
    (env.NODE_ENV === undefined || env.NODE_ENV === 'development') &&
    typeof env.MONGODB_URI_DEV === 'string' &&
    env.MONGODB_URI_DEV
  )
    return {
      ...env,
      MONGODB_URI: env.MONGODB_URI_DEV,
      MONGODB_DB:
        typeof env.MONGODB_DB_DEV === 'string' && env.MONGODB_DB_DEV
          ? env.MONGODB_DB_DEV
          : 'dress_dev',
    };
  return env;
}, rawConfigSchema);
export type Config = z.infer<typeof configSchema>;
