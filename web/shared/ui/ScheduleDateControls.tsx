export function ScheduleDateControls({
  date,
  onChange,
  previous,
  next,
  today,
}: {
  date: string;
  onChange: (date: string) => void;
  previous: () => void;
  next: () => void;
  today: () => void;
}) {
  return (
    <>
      <button type="button" aria-label="Khoảng trước" onClick={previous}>
        ‹
      </button>
      <input
        aria-label="Ngày xem lịch"
        type="date"
        value={date}
        onChange={(e) => onChange(e.target.value)}
      />
      <button type="button" aria-label="Khoảng sau" onClick={next}>
        ›
      </button>
      <button type="button" onClick={today}>
        Hôm nay
      </button>
    </>
  );
}
