import { sum, vnd } from './types.js';
export function allocate(total: number, rows: { id: string; weight: number }[]) {
  const base = BigInt(sum(rows.map((r) => r.weight))),
    result: Record<string, number> = {};
  if (!base && total) throw Error('Không có giá trị để phân bổ');
  const ranked = rows
    .map(({ id, weight }) => {
      const n = BigInt(vnd(total)) * BigInt(weight);
      result[id] = base ? Number(n / base) : 0;
      return { id, remainder: base ? n % base : 0n };
    })
    .sort((a, b) =>
      a.remainder === b.remainder ? a.id.localeCompare(b.id) : a.remainder > b.remainder ? -1 : 1,
    );
  const left = total - sum(Object.values(result));
  for (const { id } of ranked.slice(0, left)) result[id]++;
  return result;
}
