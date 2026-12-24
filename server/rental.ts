import { z } from 'zod';
import { type Context, check, day, id, str, note, money } from './db';
import { validDay, dispatchDay, depositPolicy } from '../shared/rules';
const date = z.string().refine(validDay),
  method = z.enum(['CASH', 'BANK_TRANSFER']);
const condition = z.enum(['Sẵn sàng', 'Bẩn', 'Hư hỏng', 'Thiếu']);
const interval = `select i.product from items i join rentals r on r.id=i.rental where r.branch=$1 and (r.state in ('out','reserved') and r.startday<=$3 and (r.due>=$2 or (r.state='out' and r.due < to_char(now() at time zone 'Asia/Ho_Chi_Minh','YYYY-MM-DD'))))`;
export async function rental(ctx: Context, action: string, body: Record<string, unknown>) {
  const { q, branch, manage, audit } = ctx;
  if (action === 'availability') {
    const { from, to } = z.object({ from: date, to: date }).parse(body);
    check(from <= to);
    return (await q(interval, [branch, from, to])).map((x) => x.product);
  }
  if (action === 'product') {
    manage();
    const p = z
      .object({
        code: str,
        name: str,
        category: z.enum(['Váy', 'Giày', 'Túi', 'Phụ kiện']),
        price: money,
        value: money,
        size: note,
        color: note,
        condition,
        note,
      })
      .parse(body);
    const [row] = await q(
      'insert into products(branch,code,name,category,price,value,size,color,condition,note) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id',
      [branch, ...Object.values(p)],
    );
    await audit(action, row.id);
    return row;
  }
  const key = id.parse(body.id);
  if (action === 'condition') {
    manage();
    check(
      (
        await q('update products set condition=$3 where branch=$1 and id=$2 returning id', [
          branch,
          key,
          condition.parse(body.condition),
        ])
      ).length,
    );
    await audit(action, key, body.condition);
    return { ok: true };
  }
  if (action === 'cash') {
    manage();
    const a = z
      .object({ kind: z.enum(['income', 'expense']), amount: money, method, note: str })
      .parse(body);
    await q('insert into ledger(id,branch,kind,amount,method,note) values($1,$2,$3,$4,$5,$6)', [
      key,
      branch,
      ...Object.values(a),
    ]);
    await audit(action, key);
    return { ok: true };
  }
  if (action === 'reserve') {
    const a = z
      .object({
        phone: z.string().regex(/^\+?\d{8,15}$/),
        name: str,
        wear: date,
        due: date,
        region: z.enum(['LOCAL', 'SOUTH', 'CENTRAL', 'NORTH']),
        channel: z.enum(['Online', 'Tại cửa hàng']),
        products: z.array(id).min(1),
        alteration: note,
        wash: note,
        method,
      })
      .parse(body);
    const start = a.region === 'LOCAL' ? date.parse(body.start) : dispatchDay(a.wear, a.region);
    check(start <= a.wear && a.wear <= a.due && start >= day(), 'Kiểm tra ngày giao, mặc và trả');
    const rows = await q(
      'select * from products where branch=$1 and id=any($2) order by id for update',
      [branch, a.products],
    );
    check(
      rows.length === a.products.length && rows.every((p) => p.condition === 'Sẵn sàng'),
      'Sản phẩm chưa sẵn sàng',
    );
    const dresses = rows.filter((p) => p.category === 'Váy');
    check(
      dresses.length === 1 && dresses[0].price !== 300000,
      'Cần một váy. Nhiều váy hoặc giá đúng 300.000đ đang chờ chính sách.',
    );
    check(
      !(await q(interval, [branch, start, a.due])).some((x) => a.products.includes(x.product)),
      'Sản phẩm đã có khách giữ',
    );
    const policy = depositPolicy(
      dresses[0].price,
      a.region === 'LOCAL' ? 'LOCAL' : 'PROVINCE',
      dresses[0].value,
    );
    const amount = rows.reduce((s, p) => s + p.price, 0);
    await q(
      'insert into customers values($1,$2,$3) on conflict(branch,phone) do update set name=excluded.name',
      [branch, a.phone, a.name],
    );
    await q(
      'insert into rentals(id,branch,phone,name,startday,wear,due,region,channel,alteration,wash,prepared,amount,deposit,identity_required) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',
      [
        key,
        branch,
        a.phone,
        a.name,
        start,
        a.wear,
        a.due,
        a.region,
        a.channel,
        a.alteration,
        a.wash,
        !a.wash && !a.alteration,
        amount,
        policy.amount,
        policy.identityRequired,
      ],
    );
    for (const p of rows)
      await q('insert into items(rental,product,price) values($1,$2,$3)', [key, p.id, p.price]);
    await q(
      "insert into ledger(id,branch,rental,kind,amount,method) values(gen_random_uuid(),$1,$2,'rent',$3,$4)",
      [branch, key, amount, a.method],
    );
    await audit(action, key);
    return { id: key };
  }
  const [o] = await q('select * from rentals where branch=$1 and id=$2 for update', [branch, key]);
  check(o, 'Không tìm thấy đơn', 404);
  const pay = async (kind: string) =>
    q(
      'insert into ledger(id,branch,rental,kind,amount,method) values(gen_random_uuid(),$1,$2,$3,$4,$5)',
      [branch, key, kind, o.deposit, method.parse(body.method)],
    );
  if (action === 'prepare') {
    check(o.state === 'reserved');
    await q('update rentals set prepared=true where id=$1', [key]);
  } else if (action === 'refund') {
    manage();
    check(o.state === 'returned' && Number(o.deposit) > 0);
    check((await q("select id from ledger where rental=$1 and kind='deposit'", [key])).length);
    await pay('refund');
    await q("update rentals set state='closed' where id=$1", [key]);
  } else {
    const rows = await q(
      'select p.* from items i join products p on p.id=i.product where i.rental=$1 order by p.id for update of p',
      [key],
    );
    const results = z.record(id, z.string()).parse(body.results);
    check(
      rows.length === Object.keys(results).length &&
        rows.every((p) => Object.hasOwn(results, p.id)),
      'Kiểm tra từng món',
    );
    if (action === 'handover') {
      check(
        o.state === 'reserved' && o.prepared && o.startday === day(),
        'Cần chuẩn bị xong và giao đúng ngày',
      );
      check(rows.every((p) => p.condition === 'Sẵn sàng' && results[p.id] === 'OK'));
      check(
        !(
          await q(
            "select 1 from items i join rentals r on i.rental=r.id where r.state='out' and i.product=any($1)",
            [rows.map((p) => p.id)],
          )
        ).length,
      );
      check(
        (
          await q("select id from ledger where rental=$1 and kind='rent' and amount=$2", [
            key,
            o.amount,
          ])
        ).length,
      );
      if (o.identity_required)
        check(
          (
            await q(
              "select id from photos where subject=$1 and kind in ('front','back') for share",
              [key],
            )
          ).length === 2,
          'Cần đủ hai mặt CCCD',
        );
      if (Number(o.deposit)) await pay('deposit');
      await q("update rentals set state='out',handover=$2 where id=$1", [
        key,
        note.parse(body.note),
      ]);
    } else {
      check(action === 'inspect' && o.state === 'out');
      for (const p of rows) {
        const value = condition.parse(results[p.id]);
        await q('update items set result=$3 where rental=$1 and product=$2', [key, p.id, value]);
        await q('update products set condition=$2 where id=$1', [p.id, value]);
      }
      await q(
        "update rentals set state=case when deposit>0 then 'returned' else 'closed' end,inspection=$2 where id=$1",
        [key, note.parse(body.note)],
      );
    }
  }
  await audit(action, key);
  return { ok: true };
}
