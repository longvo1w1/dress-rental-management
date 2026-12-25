import { expect, it } from 'vitest';
import { timelineDay, pointerClock, operatingRanges } from '../web/features/scheduling/scheduler-time';

it('aligns every hour and half-hour to the same absolute position as shifts', () => {
  const day = timelineDay('2026-10-15', 'Asia/Ho_Chi_Minh');
  expect(day.ticks).toHaveLength(49);
  expect(day.ticks.filter((x) => x.minute === 0)).toHaveLength(25);
  expect(day.position(Date.parse('2026-10-15T06:30:00+07:00'))).toBeCloseTo((6.5 / 24) * 100);
  expect(pointerClock('2026-10-15', 'Asia/Ho_Chi_Minh', 6.5 / 24)).toMatchObject({
    start: '06:30',
    end: '10:30',
  });
  expect(pointerClock('2026-10-15', 'Asia/Ho_Chi_Minh', 22.25 / 24)).toMatchObject({
    start: '22:15',
    end: '02:15',
  });
  expect(pointerClock('2026-10-15', 'Asia/Ho_Chi_Minh', 1)).toMatchObject({
    start: '23:59',
    end: '03:59',
  });
});

it('keeps ruler, pointer and shift position aligned on 23/25-hour DST days', () => {
  const spring = timelineDay('2026-03-08', 'America/New_York');
  expect((spring.end - spring.start) / 3600000).toBe(23);
  expect(spring.ticks.filter((x) => x.minute === 0 && x.hour === 2)).toHaveLength(0);
  expect(pointerClock('2026-03-08', 'America/New_York', 2 / 23).start).toBe('03:00');
  const fall = timelineDay('2026-11-01', 'America/New_York');
  expect((fall.end - fall.start) / 3600000).toBe(25);
  expect(fall.ticks.filter((x) => x.minute === 0 && x.hour === 1)).toHaveLength(2);
});

it('shades configured operating hours only, including ranges crossing midnight', () => {
  expect(operatingRanges('2026-10-15', 'Asia/Ho_Chi_Minh')).toEqual([]);
  expect(operatingRanges('2026-10-15', 'Asia/Ho_Chi_Minh', '07:30', '21:30')).toEqual([
    { left: 31.25, width: 58.33333333333334 },
  ]);
  const night = operatingRanges('2026-10-15', 'Asia/Ho_Chi_Minh', '22:00', '06:00');
  expect(night).toHaveLength(2);
  expect(night[0]).toEqual({ left: 0, width: 25 });
  expect(night[1].left).toBeCloseTo((22 / 24) * 100);
});
