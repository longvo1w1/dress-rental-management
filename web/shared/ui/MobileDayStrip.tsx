import { useEffect, useState } from 'react';

export function useMobilePresentation() {
  const [mobile, setMobile] = useState(
    () => window.matchMedia?.('(max-width: 767px)').matches ?? false,
  );
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 767px)');
    if (!media) return;
    const changed = () => setMobile(media.matches);
    changed();
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  return mobile;
}

export function MobileDayStrip({
  days,
  selected,
  select,
  counts = {},
}: {
  days: string[];
  selected: string;
  select: (date: string) => void;
  counts?: Record<string, number>;
}) {
  return (
    <nav className="mobile-day-strip" aria-label="Chọn ngày trong tuần">
      {days.map((day) => (
        <button
          key={day}
          type="button"
          aria-pressed={day === selected}
          aria-label={`Ngày ${day}${counts[day] == null ? '' : `, ${counts[day]} ca`}`}
          onClick={() => select(day)}
        >
          <span>
            {new Date(`${day}T12:00:00`).toLocaleDateString('vi-VN', { weekday: 'short' })}
          </span>
          <strong>{day.slice(-2)}</strong>
          {counts[day] != null && <small>{counts[day]} ca</small>}
        </button>
      ))}
    </nav>
  );
}
