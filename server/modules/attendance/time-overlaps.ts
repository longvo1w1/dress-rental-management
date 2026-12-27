type Range = { _id: string; employeeId: string; startTime: Date; endTime: Date };
const valid = (x: Date) => x instanceof Date && Number.isFinite(+x);
export function overlappingPairs(rows: Range[]) {
  const sorted = [
    ...new Map(
      rows.filter((r) => valid(r.startTime) && valid(r.endTime)).map((r) => [r._id, r]),
    ).values(),
  ].sort((a, b) => +a.startTime - +b.startTime);
  const pairs: [Range, Range][] = [];
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length && sorted[j].startTime < sorted[i].endTime; j++)
      if (sorted[i].employeeId === sorted[j].employeeId) pairs.push([sorted[i], sorted[j]]);
  return pairs;
}
