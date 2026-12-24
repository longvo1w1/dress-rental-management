import { z } from 'zod';
import { type Context, check, id, str, money } from './db';
import { hashPassword } from './security';
import { scheduledPayrollDay } from './modules/payroll/scheduled-payroll';
import { calculateHourlyAmount } from './modules/payroll/money';
import { weeklyPeriod, monthlyPeriod } from './modules/payroll/payroll-calendar';

import { deriveAttendance, earliestAllowedCheckIn } from './modules/attendance/attendance-policy';
import { validDay } from '../shared/rules';
const date = z.string().refine(validDay),
  time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const instant = (d: string, t: unknown) => new Date(d + 'T' + time.parse(t) + ':00+07:00');
const role = z.enum(['admin', 'manager', 'staff']);
export async function hr(ctx: Context, action: string, b: Record<string, unknown>) {
  const { q, actor, branch, admin, manage, audit } = ctx;
  await q('select id from branches where id=$1 for update', [branch]);
  if (action === 'branch') {
    admin();
    const [row] = await q('insert into branches(name) values($1) returning id', [
      str.parse(b.name),
    ]);
    await audit(action, row.id);
    return row;
  }
  if (action === 'employee') {
    admin();
    const a = z
      .object({
        login: str,
        name: str,
        password: z.string().min(12).max(150),
        role,
        rate: money,
        otrate: money,
      })
      .parse(b);
    const [row] = await q(
      'insert into staff(branch,login,name,hash,role,rate,otrate) values($1,$2,$3,$4,$5,$6,$7) returning id',
      [branch, a.login, a.name, await hashPassword(a.password), a.role, a.rate, a.otrate],
    );
    await audit(action, row.id);
    return row;
  }
  if (action === 'profile') {
    admin();
    const a = z
      .object({ id, name: str, role, rate: money, otrate: money, active: z.boolean() })
      .parse(b);
    check(
      a.id !== actor &&
        (
          await q(
            'update staff set name=$3,role=$4,rate=$5,otrate=$6,active=$7 where branch=$1 and id=$2 returning id',
            [branch, ...Object.values(a)],
          )
        ).length,
    );
    await q('delete from sessions where actor=$1', [a.id]);
    await audit(action, a.id, a);
    return { ok: true };
  }
  if (action === 'submit') {
    check(ctx.role === 'manager', 'Chỉ quản lý gửi bảng lương', 403);
    const from = date.parse(b.from);
    const monthly = z.enum(['month', 'week']).parse(b.period) === 'month';
    check(
      monthly ? from.endsWith('-01') : new Date(from).getUTCDay() === 0,
      'Chọn ngày đầu tháng hoặc Chủ nhật',
    );
    const to = (monthly ? monthlyPeriod : weeklyPeriod)(from, 'Asia/Ho_Chi_Minh').to;
    check(
      !(
        await q(
          "select id from payroll where branch=$1 and state<>'returned' and firstday<=$3 and lastday>=$2",
          [branch, from, to],
        )
      ).length,
      'Kỳ lương trùng',
    );
    const rows = await q(
      'select s.*,u.name from shifts s join staff u on s.employee=u.id where s.branch=$1 and s.day between $2 and $3 order by starts',
      [branch, from, to],
    );
    check(rows.length, 'Chưa có ca');
    const entries = rows.map((s) => {
      check(s.arrival && s.departure, 'Chưa đủ chấm công');
      const base = {
        branchId: branch,
        employeeId: s.employee,
        date: s.day,
        createdBy: actor,
        createdAt: s.starts,
        updatedAt: s.ends,
        version: 1,
      };
      const schedule = {
        ...base,
        _id: s.id,
        startTime: s.starts,
        endTime: s.ends,
        status: 'SCHEDULED' as const,
        shiftId: 'CUSTOM',
        breakMinutes: 0,
        notes: '',
        assignment: '',
      };
      const attendance = {
        ...base,
        _id: s.id,
        scheduleId: s.id,
        checkInAt: s.arrival,
        checkOutAt: s.departure,
        status: 'PRESENT' as const,
        source: 'SELF' as const,
        adjustmentReason: '',
        approvedBy: null,
        idempotencyKey: s.id,
      };
      const result = scheduledPayrollDay([schedule], [attendance], [], []);
      check(result.uniqueCompletedShifts === 1, 'Cần rà soát chấm công ' + s.name + ' ' + s.day);
      const minutes = result.regularPayableMinutes;
      return {
        shift: s.id,
        name: s.name,
        employee: s.employee,
        day: s.day,
        minutes,
        ot: s.ot,
        rate: s.rate,
        otrate: s.otrate,
        total: calculateHourlyAmount(s.rate, minutes) + calculateHourlyAmount(s.otrate, s.ot),
      };
    });
    const [row] = await q(
      "insert into payroll(branch,firstday,lastday,state,entries) values($1,$2,$3,'submitted',$4) on conflict(branch,firstday,lastday) do update set entries=excluded.entries,state='submitted',reason=null returning id",
      [branch, from, to, JSON.stringify(entries)],
    );
    await audit(action, row.id, entries);
    return row;
  }
  if (['approve', 'lock', 'return'].includes(action)) {
    admin();
    const key = id.parse(b.id),
      reason = action === 'return' ? str.parse(b.reason) : null;
    const [p] = await q('select * from payroll where id=$1 and branch=$2 for update', [
      key,
      branch,
    ]);
    check(
      p &&
        (action === 'lock'
          ? p.state === 'approved'
          : p.state === 'submitted' || (action === 'return' && p.state === 'approved')),
    );
    await q('update payroll set state=$2,reason=$3 where id=$1', [
      key,
      action === 'approve' ? 'approved' : action === 'lock' ? 'locked' : 'returned',
      reason,
    ]);
    await audit(action, key, { reason });
    return { ok: true };
  }
  async function editable(d: string) {
    check(
      !(
        await q(
          "select id from payroll where branch=$1 and $2 between firstday and lastday and state<>'returned'",
          [branch, d],
        )
      ).length,
      'Kỳ lương đã gửi hoặc khóa',
    );
  }
  if (action === 'shift') {
    manage();
    const d = date.parse(b.day),
      employee = id.parse(b.employee),
      start = instant(d, b.starts),
      end = instant(d, b.ends);
    await editable(d);
    const [u] = await q('select * from staff where id=$1 and branch=$2 and active', [
      employee,
      branch,
    ]);
    check(
      u?.rate &&
        end > start &&
        !(
          await q('select id from shifts where employee=$1 and starts<$3 and ends>$2', [
            employee,
            start,
            end,
          ])
        ).length,
      'Kiểm tra lương hoặc ca trùng',
    );
    const [row] = await q(
      'insert into shifts(branch,employee,day,starts,ends,rate,otrate) values($1,$2,$3,$4,$5,$6,$7) returning id',
      [branch, employee, d, start, end, u.rate, u.otrate],
    );
    await audit(action, row.id);
    return row;
  }
  const key = id.parse(b.id);
  const [s] = await q('select * from shifts where branch=$1 and id=$2 for update', [branch, key]);
  check(s);
  await editable(s.day);
  let arrival = s.arrival,
    departure = s.departure,
    ot = s.ot,
    reason = '';
  if (action === 'correct') {
    manage();
    reason = str.parse(b.reason);
    arrival = instant(s.day, b.arrival);
    departure = instant(s.day, b.departure);
    ot = z.number().int().min(0).max(1440).parse(b.ot);
    check(departure > arrival && departure <= new Date());
  } else {
    check(s.employee === actor, 'Chỉ chấm công cho chính mình', 403);
    const now = new Date();
    if (action === 'enter') {
      check(!arrival && now >= earliestAllowedCheckIn(s.starts) && now < s.ends);
      arrival = now;
    } else {
      check(action === 'exit' && arrival && !departure);
      departure = now;
    }
  }
  check(
    !(
      await q(
        "select id from shifts where employee=$1 and id<>$2 and arrival<coalesce($4::timestamptz,'infinity') and coalesce(departure,'infinity')>$3",
        [s.employee, key, arrival, departure],
      )
    ).length,
    'Giờ công trùng',
  );
  await q('update shifts set arrival=$2,departure=$3,ot=$4 where id=$1', [
    key,
    arrival,
    departure,
    ot,
  ]);
  await audit(action, key, {
    before: [s.arrival, s.departure, s.ot],
    arrival,
    departure,
    ot,
    reason,
  });
  return deriveAttendance(
    { startTime: s.starts, endTime: s.ends },
    { checkInAt: arrival, checkOutAt: departure },
  );
}
