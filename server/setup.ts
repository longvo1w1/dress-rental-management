import { pool, transaction } from './db';
import { hashPassword } from './security';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
const hash = await hashPassword(z.string().min(12).parse(process.env.BOOTSTRAP_PASSWORD));
await pool.query(readFileSync('server/001.sql', 'utf8').replace(/^\uFEFF/, ''));
await transaction(async (q) => {
  const [b] = await q("insert into branches(name) values('Cửa hàng') returning id");
  await q(
    "insert into staff(branch,login,name,hash,role) values($1,'admin','Quản trị',$2,'admin')",
    [b.id, hash],
  );
});
await pool.end();
