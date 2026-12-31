import { Alerts } from './Activity';
import { ScheduleDateControls } from '../../shared/ui/ScheduleDateControls';
import { MobileDayStrip, useMobilePresentation } from '../../shared/ui/MobileDayStrip';
import '../../shared/styles/mobile-operations.css';
import '../scheduling/workforce-scheduler.css';
import { useState } from 'react';
import { today, shift, displayDate, type Rental } from '../../../shared/rentals';
import './order-calendar.css';
function useRentalPeriod() {
  const [anchor, set] = useState(today()),
    [period, periodSet] = useState('7');
  const monday = shift(anchor, -((new Date(anchor + 'T12:00:00Z').getUTCDay() + 6) % 7));
  const first = period === 'month' ? anchor.slice(0, 7) + '-01' : period === '7' ? monday : anchor;
  const days = Array.from({ length: period === 'month' ? 31 : Number(period) }, (_, i) =>
    shift(first, i),
  ).filter((d) => period !== 'month' || d.slice(0, 7) === first.slice(0, 7));
  const mobile = useMobilePresentation();
  const controls = (
    <ScheduleDateControls
      date={anchor}
      onChange={(date) => set(date || today())}
      previous={() => set(period === 'month' ? shift(first, -1) : shift(anchor, -days.length))}
      next={() => set(period === 'month' ? shift(first, days.length) : shift(anchor, days.length))}
      today={() => set(today())}
    />
  );
  const tabs = (
    <nav aria-label="Khoảng lịch" className="segmented">
      {[
        ['1', 'Ngày'],
        ['7', 'Tuần'],
        ['month', 'Tháng'],
      ].map(([key, text]) => (
        <button
          key={key}
          aria-pressed={period === key}
          className={period === key ? 'active' : ''}
          onClick={() => periodSet(key)}
        >
          {text}
        </button>
      ))}
    </nav>
  );
  return {
    mobile,
    anchor,
    set,
    periodSet,
    period,
    days,
    toolbar: mobile ? (
      <div className="mobile-schedule-controls">
        {tabs}
        <div className="mobile-date-controls">{controls}</div>
        {period === '7' && <MobileDayStrip days={days} selected={anchor} select={set} />}
      </div>
    ) : (
      <>
        {tabs}
        {controls}
      </>
    ),
  };
}

export function OrderCalendar({
  orders,
  open,
  status,
}: {
  orders: Rental[];
  open: (id: string) => void;
  status: (o: Rental) => string;
}) {
  const { mobile, anchor, set, periodSet, period, days, toolbar } = useRentalPeriod();
  const now = today();
  const month = period === 'month';
  const offset = (new Date(days[0] + 'T12:00:00Z').getUTCDay() + 6) % 7;
  const focus = (day: string) => {
    set(day);
    periodSet('1');
  };
  return (
    <section className="scheduling-workspace order-schedule" aria-label="Lịch thuê">
      <div className="scheduler-controls">
        {toolbar}
        <strong aria-live="polite">
          {displayDate(days[0])}
          {days.length > 1 && ' – ' + displayDate(days[days.length - 1])}
        </strong>
      </div>
      <div
        className={'order-days ' + (month ? 'month' : period === '1' || mobile ? 'single' : 'week')}
      >
        {days.map((d, i) => {
          const list = orders
            .filter((o) =>
              o.start && o.due && o.start <= o.due
                ? o.start <= d && d <= o.due
                : d === (o.start || o.due),
            )
            .sort((a, b) => Number(a.state === 'closed') - Number(b.state === 'closed'));
          const limit = month ? (mobile ? 0 : 3) : list.length;
          const weekday = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][
            new Date(d + 'T12:00:00Z').getUTCDay()
          ];
          return (
            <section
              key={d}
              data-order-day={d}
              hidden={mobile && period === '7' && d !== anchor}
              style={month && !i ? { gridColumnStart: offset + 1 } : undefined}
            >
              <button
                type="button"
                className="day-heading"
                aria-current={d === now ? 'date' : undefined}
                aria-label={displayDate(d) + ' · ' + list.length + ' đơn'}
                onClick={() => focus(d)}
              >
                <span>
                  {weekday} <b>{mobile && month ? d.slice(8) : displayDate(d).slice(0, 5)}</b>
                </span>
                <small>
                  {list.length}
                  {!mobile || !month ? ' đơn' : ''}
                </small>
              </button>
              {!list.length && !month && <small className="no-orders">Không có đơn</small>}
              {list.slice(0, limit).map((o) => (
                <button
                  type="button"
                  className="order-entry"
                  data-state={o.state}
                  key={o._id}
                  onClick={() => open(o._id)}
                >
                  <b>{o.fullName}</b>
                  <Alerts o={o} />
                  <small>
                    {!o.items.length && o.pricing?.makeupFee
                      ? 'Lịch Makeup'
                      : !o.start || !o.due || o.start > o.due
                        ? 'Kiểm tra ngày'
                        : o.start === d && o.due === d
                          ? 'Giao và trả'
                          : o.start === d
                            ? 'Giao'
                            : o.due === d
                              ? 'Hẹn trả'
                              : 'Trong kỳ thuê'}
                  </small>
                  <small>
                    {displayDate(o.start).slice(0, 5) || '?'}
                    {o.start !== o.due && ' – ' + (displayDate(o.due).slice(0, 5) || '?')}
                    {o.wear && ' · Mặc ' + displayDate(o.wear).slice(0, 5)}
                  </small>
                  {!!o.pricing?.makeupFee && (
                    <span className="booked-item">Makeup · {displayDate(o.wear)}</span>
                  )}
                  {!o.lines.length && !o.pricing?.makeupFee && (
                    <span className="booked-item">{o.excel?.main || 'Chưa ghi mã trang phục'}</span>
                  )}
                  {o.lines.map((item) => (
                    <span className="booked-item" key={item._id}>
                      <span>{item.name}</span>
                      <small>
                        {[item.code, item.size, item.color].filter(Boolean).join(' · ')}
                      </small>
                    </span>
                  ))}
                  {!o.reviewEdit && o.excel?.extra && o.excel.extra !== '/' && (
                    <span className="booked-item">Phụ kiện: {o.excel.extra}</span>
                  )}
                  <small>#{o._id.slice(-8).toUpperCase()}</small>
                  <small>{status(o)}</small>
                  {o.state === 'review' && o.excel?.originalStatus && (
                    <small>{o.reviewEdit ? 'Đã lưu một phần' : o.excel.originalStatus}</small>
                  )}
                </button>
              ))}
              {month && !mobile && list.length > limit && (
                <button type="button" onClick={() => focus(d)}>
                  +{list.length - limit} đơn
                </button>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
