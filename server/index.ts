import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { ApiError, verifyPassword, newToken, tokenHash, getEffectivePermissions } from './security';
import { transaction, check, day, id, str, type Context } from './db';
import { photo } from './identity';
import { hr } from './hr';
import { rental } from './rental';
export const app = express();
const origin = z.string().url().parse(process.env.FRONTEND_URL);
const cookie = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: origin.startsWith('https:'),
  path: '/api',
};
app.disable('x-powered-by');
app.use(helmet(), cookieParser(), express.json({ limit: '64kb' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.headers.origin !== origin)
    return res.status(403).json({ error: 'Nguồn truy cập không hợp lệ' });
  next();
});
app.post('/api/login', rateLimit({ windowMs: 60000, limit: 12 }), async (req, res) => {
  const { login, password } = z
    .object({ login: str, password: z.string().max(150) })
    .parse(req.body);
  const token = newToken();
  await transaction(async (q) => {
    const [u] = await q('select * from staff where login=$1 and active', [login]);
    check((await verifyPassword(password, u?.hash ?? '')) && u, 'Sai tài khoản hoặc mật khẩu', 401);
    await q("insert into sessions values($1,$2,now()+interval '12 hours')", [
      tokenHash(token),
      u.id,
    ]);
    await q("insert into history(branch,actor,action) values($1,$2,'login')", [u.branch, u.id]);
  });
  res.cookie('shop', token, cookie).json({ ok: true });
});
async function authenticated(req: Request, work: (c: Context) => Promise<unknown>) {
  return transaction(async (q) => {
    const [u] = await q(
      'select u.* from staff u join sessions s on u.id=s.actor where s.token=$1 and s.expires>now() and u.active',
      [tokenHash(req.cookies.shop || '')],
    );
    check(u, 'Vui lòng đăng nhập', 401);
    const permissions = getEffectivePermissions([
      {
        code: u.role,
        active: true,
        isSystem: true,
        permissions:
          u.role === 'admin' ? ['manage', 'admin'] : u.role === 'manager' ? ['manage'] : [],
      },
    ]);
    const requireRole = (p: string) => check(permissions.includes(p), 'Không đủ quyền', 403);
    const branch = req.headers['x-branch'] ? id.parse(req.headers['x-branch']) : u.branch;
    if (branch !== u.branch) {
      requireRole('admin');
      check((await q('select id from branches where id=$1', [branch])).length);
    }
    return work({
      q,
      actor: u.id,
      branch,
      role: u.role,
      manage: () => requireRole('manage'),
      admin: () => requireRole('admin'),
      audit: (action, subject, detail) =>
        q('insert into history(branch,actor,action,subject,detail) values($1,$2,$3,$4,$5)', [
          branch,
          u.id,
          action,
          subject,
          JSON.stringify(detail ?? null),
        ]),
    });
  });
}
app.post('/api/logout', async (req, res) => {
  await transaction((q) =>
    q('delete from sessions where token=$1', [tokenHash(req.cookies.shop || '')]),
  );
  res.clearCookie('shop', cookie).json({ ok: true });
});
app.get('/api/shop', async (req, res) =>
  res.json(
    await authenticated(req, async ({ q, branch, role, actor }) => {
      const management = role !== 'staff';
      const list = (sql: string) => q(sql, [branch]);
      return {
        branch,
        role,
        actor,
        today: day(),
        branches:
          role === 'admin'
            ? await q('select * from branches')
            : await list('select * from branches where id=$1'),
        products: await list('select * from products where branch=$1 order by code'),
        customers: await list('select * from customers where branch=$1 order by name'),
        orders: await list('select * from rentals where branch=$1 order by startday desc'),
        items: await list(
          'select i.* from items i join rentals r on r.id=i.rental where r.branch=$1',
        ),
        photos: await list('select id,subject,kind from photos where branch=$1 order by position'),
        ledger: await list(
          'select * from ledger where branch=$1 ' +
            (management ? '' : 'and rental is not null') +
            ' order by at desc',
        ),
        staff: management
          ? await list('select id,name,login,role,rate,otrate,active from staff where branch=$1')
          : await q('select id,name from staff where id=$1', [actor]),
        shifts: management
          ? await list('select * from shifts where branch=$1 order by starts desc')
          : await q('select * from shifts where employee=$1 order by starts desc', [actor]),
        payroll: management
          ? await list('select * from payroll where branch=$1 order by firstday desc')
          : [],
        history:
          role === 'admin'
            ? await list(
                'select h.*,s.name from history h join staff s on h.actor=s.id where h.branch=$1 order by h.id desc limit 200',
              )
            : [],
      };
    }),
  ),
);
app.get('/api/photo/:id', async (req, res) =>
  res
    .type('jpeg')
    .send(await authenticated(req, (c) => photo(c, 'view', req.params.id, '', Buffer.alloc(0)))),
);
app.post(
  '/api/photo/:action/:id/:kind',
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '8mb' }),
  async (req, res) => {
    const { action, id, kind } = req.params;
    check(
      ['upload', 'remove', 'cover'].includes(action) &&
        (action !== 'upload' || Buffer.isBuffer(req.body)),
    );
    res.json(await authenticated(req, (c) => photo(c, action, id, kind, req.body)));
  },
);
app.post('/api/:scope/:action', async (req, res) => {
  const { scope, action } = req.params;
  check(['hr', 'rental'].includes(scope), 'Không tìm thấy', 404);
  res.json(
    await authenticated(req, (c) =>
      (scope === 'hr' ? hr : rental)(c, action, z.record(z.string(), z.unknown()).parse(req.body)),
    ),
  );
});
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof ApiError) return res.status(error.status).json({ error: error.message });
  if (error instanceof z.ZodError || error instanceof SyntaxError)
    return res.status(400).json({ error: 'Kiểm tra dữ liệu đã nhập' });
  const code = (error as { code?: string }).code;
  if (code === '23505')
    return res.status(409).json({ error: 'Đã ghi nhận trước đó hoặc trùng mã' });
  if ((error as { status?: number }).status === 413)
    return res.status(413).json({ error: 'Tệp quá lớn' });
  res.status(500).json({ error: 'Không thể hoàn thành thao tác' });
});
if (process.env.NODE_ENV !== 'test') app.listen(4000, '127.0.0.1');
