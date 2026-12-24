import 'dotenv/config';
import pg from 'pg';
import { fail } from './security';
import { z } from 'zod';
const url = z.string().url().parse(process.env.SHOP_DATABASE_URL);
if (!/^\/dress_[a-z0-9_]+$/.test(new URL(url).pathname))
  throw Error('Expected dedicated dress_ database');
export const pool = new pg.Pool({ connectionString: url });
export type Query = (sql: string, args?: unknown[]) => Promise<pg.QueryResultRow[]>;
export async function transaction<T>(work: (q: Query) => Promise<T>) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const result = await work(async (sql, args) => (await c.query(sql, args)).rows);
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
export const id = z.string().uuid(),
  str = z.string().trim().min(1).max(200),
  note = z.string().trim().max(1000).default(''),
  money = z.number().int().positive().max(2147483647);
export function check(ok: unknown, message = 'Thao tác không hợp lệ', status = 409): asserts ok {
  if (!ok) fail(status, 'INVALID', message);
}
export type Context = {
  q: Query;
  branch: string;
  actor: string;
  role: string;
  manage: () => void;
  admin: () => void;
  audit: (action: string, subject: string, detail?: unknown) => Promise<unknown>;
};
export const day = (date = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(date);
