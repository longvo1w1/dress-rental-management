import type { PayrollEntry } from "../../shared/contracts/workforce.js";

export function payrollExportTotals(entry: PayrollEntry) {
  const sum = (values: number[]) => {
    const value = values.reduce((total, n) => {
      if (!Number.isSafeInteger(n)) throw new Error('Payroll export requires integer VND');
      return total + BigInt(n);
    }, 0n);
    const result = Number(value);
    if (!Number.isSafeInteger(result))
      throw new Error('Payroll export total exceeds safe integer VND');
    return result;
  };
  const dailyDeductions = sum(
    ((entry.snapshot.dailyBreakdown ?? []) as Array<{ deductionAmount?: number }>).map(
      (row) => row.deductionAmount ?? 0,
    ),
  );
  const deductions = sum([entry.deductions, dailyDeductions]);
  // Signed adjustments already belong to grossPay in the existing engine. Never
  // add them again or deduct advances twice. Preserve its zero-floor net policy.
  return {
    gross: entry.grossPay,
    deductions,
    reductions: sum([deductions, entry.advances]),
    netFloorAdjustment: Math.max(0, sum([deductions, entry.advances]) - entry.grossPay),
  };
}
