import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import type { Authority } from "../../shared/core-contract.js";
import { base, nextCode } from "../../shared/business-context.js";
import { financeStore } from "../../shared/database/finance-store.js";
import type { FinancialDirection } from "../../shared/contracts/finance.js";
type Tx = { db: Database; session: ClientSession; auth: Authority };
export async function openShiftFor(t: Tx, branchId: string, cashierId = t.auth.user._id) {
  return financeStore(t.db).shifts.findOne(
    { branchId, cashierId, status: 'OPEN' },
    { session: t.session },
  );
}
export async function postFinancial(
  t: Tx,
  input: {
    branchId: string;
    type: string;
    categoryId?: string | null;
    amount: number;
    direction: FinancialDirection;
    paymentMethod: string;
    referenceType: string;
    referenceId: string;
    referenceCode: string;
    customerId?: string | null;
    employeeId?: string | null;
    cashierShiftId?: string | null;
    transactionAt?: Date;
    description: string;
    note?: string;
  },
) {
  const s = financeStore(t.db),
    existing = await s.transactions.findOne(
      { referenceType: input.referenceType, referenceId: input.referenceId, type: input.type },
      { session: t.session },
    );
  if (existing) return existing;
  const row = {
    ...base(t.auth.user._id),
    transactionCode: await nextCode(t.db, 'financial', 'FIN', t.session),
    categoryId: null,
    customerId: null,
    employeeId: null,
    cashierShiftId: null,
    transactionAt: new Date(),
    note: '',
    status: 'POSTED' as const,
    reversalOfId: null,
    ...input,
  };
  await s.transactions.insertOne(row, { session: t.session });
  return row;
}
