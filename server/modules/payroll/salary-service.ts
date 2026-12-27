import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import type { SalaryStructure } from "../../shared/contracts/workforce.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { calculateHourlyAmount } from "./money.js";

type RuntimeSalaryStructure = SalaryStructure & { updatedAt: Date; createdAt: Date };

export function salaryBusinessDate(value: string | Date, timezone: string) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function selectSalaryStructure(
  structures: RuntimeSalaryStructure[],
  branchId: string,
  employeeId: string,
) {
  return (
    structures
      .filter((structure) => structure.branchId === branchId && structure.employeeId === employeeId)
      .sort(
        (a, b) =>
          Number(b.active) - Number(a.active) ||
          b.version - a.version ||
          b.updatedAt.getTime() - a.updatedAt.getTime() ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      )[0] ?? null
  );
}

export async function resolveSalaryStructure(
  db: Database,
  branchId: string,
  employeeId: string,
  session?: ClientSession,
  candidates?: RuntimeSalaryStructure[],
) {
  if (candidates) return selectSalaryStructure(candidates, branchId, employeeId);
  return phase10Store(db).salaryStructures.findOne(
    { branchId, employeeId },
    { sort: { active: -1, version: -1, updatedAt: -1, createdAt: -1 }, session },
  );
}

export async function calculateOvertimeAmount(
  db: Database,
  branchId: string,
  employeeId: string,
  _date: string,
  minutes: number,
  session?: ClientSession,
) {
  const structure = await resolveSalaryStructure(db, branchId, employeeId, session);
  if (!structure)
    return {
      status: 'SALARY_CONFIGURATION_MISSING' as const,
      structure: null,
      rate: null,
      amount: null,
    };
  if (!Number.isFinite(structure.overtimeRate) || structure.overtimeRate <= 0)
    return { status: 'OT_RATE_NOT_CONFIGURED' as const, structure, rate: null, amount: null };
  return {
    status: 'READY' as const,
    structure,
    rate: structure.overtimeRate,
    amount: calculateHourlyAmount(structure.overtimeRate, minutes),
  };
}
