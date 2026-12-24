import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { type Context, check, id } from './db';
const key = Buffer.from(
  z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .parse(process.env.IDENTITY_ENCRYPTION_KEY),
  'hex',
);
function encrypt(data: Buffer) {
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, c.update(data), c.final(), c.getAuthTag()]);
}
function decrypt(data: Buffer) {
  const c = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  c.setAuthTag(data.subarray(-16));
  return Buffer.concat([c.update(data.subarray(12, -16)), c.final()]);
}
export async function photo(
  ctx: Context,
  action: string,
  subject: string,
  kind: string,
  data: Buffer,
) {
  const { q, branch, audit, manage } = ctx;
  id.parse(subject);
  if (action === 'upload') {
    z.enum(['front', 'back', 'product', 'out', 'in']).parse(kind);
    if (kind === 'product') {
      manage();
      check(
        (await q('select id from products where branch=$1 and id=$2 for update', [branch, subject]))
          .length,
      );
    } else {
      const [o] = await q('select * from rentals where branch=$1 and id=$2 for update', [
        branch,
        subject,
      ]);
      check(o && o.state === (kind === 'in' ? 'out' : 'reserved'));
      if (['front', 'back'].includes(kind)) check(o.identity_required);
    }
    const image = await sharp(data, { limitInputPixels: 25000000 })
      .rotate()
      .resize(1800, 1800, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer()
      .catch(() => null);
    check(image, 'Ảnh không hợp lệ');
    const [row] = await q(
      'insert into photos(branch,subject,kind,content,position) select $1,$2,$3,$4,coalesce(max(position),0)+1 from photos where subject=$2 returning id',
      [branch, subject, kind, encrypt(image)],
    );
    await audit(action, row.id);
    return row;
  }
  const [p] = await q('select * from photos where id=$1 and branch=$2 for update', [
    subject,
    branch,
  ]);
  check(p, 'Không tìm thấy', 404);
  if (p.kind !== 'product' || action !== 'view') manage();
  if (p.kind === 'front' || p.kind === 'back') ctx.admin();
  if (p.kind !== 'product' || action !== 'view') await audit(action, p.id);
  if (action === 'view') return decrypt(p.content);
  if (action === 'remove' && ['in', 'out'].includes(p.kind)) ctx.admin();
  if (action === 'remove') await q('delete from photos where id=$1', [p.id]);
  else {
    check(action === 'cover' && p.kind === 'product');
    await q(
      'update photos set position=(select min(position)-1 from photos where subject=$1) where id=$2',
      [p.subject, p.id],
    );
  }
  return { ok: true };
}
