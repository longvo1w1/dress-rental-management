import { salaryBusinessDate } from "./salary-service.js";

export function payrollExportFilename(now: Date, timezone: string) {
  const [year, month, day] = salaryBusinessDate(now, timezone).split('-');
  return `bang_luong_${day}_${month}_${year}.xlsx`;
}
