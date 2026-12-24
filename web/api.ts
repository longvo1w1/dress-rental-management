import { formatTime24 } from './time-format';
export type Row = Record<string, any>;
export type Shop = {
  role: string;
  actor: string;
  branch: string;
  today: string;
  products: Row[];
  orders: Row[];
  items: Row[];
  customers: Row[];
  ledger: Row[];
  staff: Row[];
  photos: Row[];
  shifts: Row[];
  payroll: Row[];
  branches: Row[];
  history: Row[];
};
export const cash = (n: number) => Number(n).toLocaleString('vi-VN') + 'đ';
export const date = (s: string) => s.slice(0, 10).split('-').reverse().join('/');
export const time = (s: string) => (s ? formatTime24(s, { timeZone: 'Asia/Ho_Chi_Minh' }) : '—');
export const fields = (form: HTMLFormElement) => Object.fromEntries(new FormData(form));
export async function api(path: string, data?: Row | File) {
  const file = data instanceof File;
  const branch = sessionStorage.getItem('branch');
  const r = await fetch('/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      ...(branch ? { 'x-branch': branch } : {}),
      ...(!file && data ? { 'Content-Type': 'application/json' } : {}),
    },
    body: file ? data : JSON.stringify(data),
  });
  if (r.status === 401) sessionStorage.removeItem('branch');
  if (!r.ok) throw Error((await r.json().catch(() => null))?.error || 'Thử lại sau');
  return r.headers.get('content-type')?.startsWith('image')
    ? URL.createObjectURL(await r.blob())
    : r.json();
}
export type Run = (path: string, data: Row | File, done?: () => void) => void;
