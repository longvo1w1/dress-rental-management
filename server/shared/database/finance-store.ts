import type { Database } from "../../db.js";
import type {
  FinancialTransaction,
  ExpenseCategory,
  Expense,
  CashierShift,
  CashMovement,
  DailyClosing,
} from "../contracts/finance.js";
export const financeStore = (db: Database) => ({
  transactions: db.db.collection<FinancialTransaction>('financialTransactions'),
  categories: db.db.collection<ExpenseCategory>('expenseCategories'),
  expenses: db.db.collection<Expense>('expenses'),
  shifts: db.db.collection<CashierShift>('cashierShifts'),
  cashMovements: db.db.collection<CashMovement>('cashMovements'),
  closings: db.db.collection<DailyClosing>('dailyClosings'),
});
