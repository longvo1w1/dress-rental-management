function safeInteger(value: number, label: string) {
  if (!Number.isSafeInteger(value)) throw new Error(`${label} must be a safe integer.`);
  return value;
}

export function moneyRound(numerator: number, denominator = 1) {
  safeInteger(numerator, 'Money numerator');
  safeInteger(denominator, 'Money denominator');
  if (denominator <= 0) throw new Error('Money denominator must be positive.');
  const sign = numerator < 0 ? -1n : 1n,
    absolute = BigInt(Math.abs(numerator)),
    divisor = BigInt(denominator),
    rounded = (absolute * 2n + divisor) / (divisor * 2n),
    result = Number(rounded * sign);
  return safeInteger(result, 'Rounded money');
}

function multiplyAndRound(left: number, right: number, denominator: number) {
  safeInteger(left, 'Money factor');
  safeInteger(right, 'Money factor');
  safeInteger(denominator, 'Money denominator');
  if (denominator <= 0) throw new Error('Money denominator must be positive.');
  const negative = left < 0 !== right < 0,
    numerator = BigInt(Math.abs(left)) * BigInt(Math.abs(right)),
    divisor = BigInt(denominator),
    rounded = (numerator * 2n + divisor) / (divisor * 2n),
    result = Number(negative ? -rounded : rounded);
  return safeInteger(result, 'Rounded money');
}

export function calculateHourlyAmount(rate: number, payableMinutes: number) {
  safeInteger(rate, 'Hourly rate');
  safeInteger(payableMinutes, 'Payable minutes');
  return multiplyAndRound(rate, payableMinutes, 60);
}

export function calculateMonthlyAmount(
  monthlySalary: number,
  payableEquivalent: number,
  standardWorkingDays: number,
) {
  safeInteger(monthlySalary, 'Monthly salary');
  safeInteger(payableEquivalent, 'Payable equivalent');
  return multiplyAndRound(monthlySalary, payableEquivalent, standardWorkingDays);
}

export function allocateIntegerAmount(total: number, units: number) {
  safeInteger(total, 'Allocation total');
  safeInteger(units, 'Allocation units');
  if (units < 0) throw new Error('Allocation units cannot be negative.');
  if (units === 0) return [];
  const sign = total < 0 ? -1 : 1,
    absolute = Math.abs(total),
    base = Math.floor(absolute / units),
    remainder = absolute % units;
  return Array.from({ length: units }, (_, index) => sign * (base + (index < remainder ? 1 : 0)));
}

export function assertMoney(...amounts: number[]) {
  for (const amount of amounts) safeInteger(amount, 'VND amount');
}
