import type { BusinessBase } from "./customers.js";
export type WorkShift = BusinessBase & {
  branchId: string;
  name: string;
  code: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  active: boolean;
  settings: Record<string, unknown>;
};
export type EmployeeSchedule = BusinessBase & {
  breakMinutes?: number;
  employeeId: string;
  branchId: string;
  date: string;
  shiftId: string;
  startTime: Date;
  endTime: Date;
  assignment: string;
  status: 'SCHEDULED' | 'CONFIRMED' | 'COMPLETED' | 'ABSENT' | 'CANCELLED';
  notes: string;
};
export type ShiftRequestItem = {
  date: string;
  startTime: string;
  endTime: string;
  role: string;
  department: string;
  location: string;
  note: string;
};
export type ShiftRequest = BusinessBase & {
  employeeId: string;
  branchId: string;
  weekStart: string;
  weekEnd: string;
  requestedShifts: ShiftRequestItem[];
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  note: string;
  submittedAt: Date | null;
  submittedBy: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  rejectionReason: string;
  activeKey: string | null;
};
export type Attendance = BusinessBase & {
  historicalOpenAttendanceIds?: string[];
  originalPunch?: { checkInAt: Date | null; checkOutAt: Date | null };
  approvedAdjustment?: {
    id: string;
    reviewedBy: string;
    reviewedAt: Date;
    checkInAt: Date;
    checkOutAt: Date;
  };
  employeeId: string;
  branchId: string;
  scheduleId: string;
  date: string;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  workedMinutes?: number | null;
  lateMinutes?: number;
  lateSeconds?: number;
  earlyLeaveSeconds?: number;
  earlyLeaveMinutes?: number;
  earlyCheckInMinutes?: number;
  lateCheckOutMinutes?: number;
  attendanceStatus?: 'IN_PROGRESS' | 'PRESENT' | 'LATE' | 'EARLY_LEAVE';
  status: 'PRESENT' | 'LATE' | 'EARLY_LEAVE' | 'ABSENT' | 'ON_LEAVE';
  source: string;
  adjustmentReason: string;
  approvedBy: string | null;
  idempotencyKey: string;
};
export type OperationalTask = BusinessBase & {
  branchId: string;
  title: string;
  description: string;
  type: string;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  assignedTo: string | null;
  assignedBy: string;
  dueAt: Date | null;
  status: 'OPEN' | 'PENDING' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED' | 'OVERDUE' | 'CANCELLED';
  relatedEntityType: string;
  relatedEntityId: string;
  completedAt: Date | null;
  notes: string;
  templateId?: string | null;
  scheduleId?: string | null;
  roleId?: string | null;
  required?: boolean;
  assignedAt?: Date;
  completedBy?: string | null;
  updatedBy?: string;
  generationKey?: string;
  idempotencyKey?: string;
  requestHash?: string;
  checklistItems?: {
    id: string;
    title: string;
    required: boolean;
    completed: boolean;
    completedAt: Date | null;
    completedBy: string | null;
  }[];
  history?: { action: string; actorId: string; at: Date; note: string }[];
};
export type InternalTaskTemplate = BusinessBase &
  import('zod').infer<typeof import("../../../shared/internal-tasks.js").internalTaskTemplateInput> & {
    branchId: string;
    updatedBy: string;
    defaultKey?: string;
  };
export type PurchaseOrder = BusinessBase & {
  poNumber: string;
  branchId: string;
  supplierId: string;
  status:
    'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CANCELLED';
  orderDate: Date;
  expectedDate: Date | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  notes: string;
  approvedBy: string | null;
  approvedAt: Date | null;
  paidAmount: number;
  dueDate: Date | null;
  idempotencyKey: string;
};
export type PurchaseOrderItem = BusinessBase & {
  purchaseOrderId: string;
  productId: string;
  quantity: number;
  unit: string;
  unitCost: number;
  discount: number;
  tax: number;
  lineTotal: number;
  receivedQuantity: number;
};
export type GoodsReceipt = BusinessBase & {
  branchId: string;
  purchaseOrderId: string;
  supplierId: string;
  receiptNumber: string;
  receivedAt: Date;
  receivedBy: string;
  status: 'CONFIRMED';
  notes: string;
  idempotencyKey: string;
};
export type Asset = BusinessBase & {
  assetCode: string;
  branchId: string;
  name: string;
  category: string;
  serialNumber: string;
  purchaseDate: Date | null;
  purchaseCost: number;
  supplierId: string | null;
  warrantyUntil: Date | null;
  location: string;

  status: 'ACTIVE' | 'MAINTENANCE' | 'BROKEN' | 'RETIRED' | 'LOST';
  assignedTo: string | null;
  notes: string;
  attachments: string[];
};
export type MaintenanceSchedule = BusinessBase & {
  branchId: string;
  entityType: 'ASSET';
  entityId: string;
  frequencyDays: number;
  nextDueAt: Date;
  assignedTo: string | null;
  active: boolean;
  checklist: string[];
};
export type ApprovalRequest = BusinessBase & {
  branchId: string;
  entityType: string;
  entityId: string;
  action: string;
  requestedBy: string;
  requestedAt: Date;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reason: string;
  comment: string;
};
export type SalaryStructure = BusinessBase & {
  branchId: string;
  employeeId: string;
  payType: 'MONTHLY' | 'HOURLY' | 'DAILY' | 'SHIFT' | 'HYBRID';
  baseAmount: number;
  monthlySalary: number;
  hourlyRate: number;
  shiftRate: number;
  standardWorkingDays: number;
  overtimeRate: number;
  normalOvertimeMultiplier: number;
  weekendOvertimeMultiplier: number;
  holidayOvertimeMultiplier: number;
  allowances: number;
  allowanceItems: { name: string; type: 'FIXED' | 'PER_DAY' | 'PER_SHIFT'; amount: number }[];
  reason: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  active: boolean;
};
export type OvertimeRecord = BusinessBase & {
  branchId: string;
  employeeId: string;
  workDate: string;
  shiftId: string | null;
  attendanceId: string | null;
  startTime: Date;
  endTime: Date;
  totalMinutes: number;
  type: 'NORMAL_OT' | 'WEEKEND_OT' | 'HOLIDAY_OT' | 'MANUAL_ADJUSTMENT';
  rate: number | null;
  amount: number | null;
  calculationStatus: 'READY' | 'SALARY_CONFIGURATION_MISSING' | 'OT_RATE_NOT_CONFIGURED';
  salaryStructureId: string | null;
  salaryStructureVersion: number | null;
  overtimeRateApplied: number | null;
  approvedMinutes: number | null;
  approvedHours: number | null;
  calculatedAt: Date | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  note: string;
  reason: string;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: Date | null;
  rejectedBy: string | null;
  rejectedAt: Date | null;
  idempotencyKey: string;
};
export type PayrollPeriod = BusinessBase & {
  periodStart?: Date;
  periodEnd?: Date;
  timezone?: string;
  createdSource?: 'AUTOMATIC' | 'MANUAL';
  idempotencyKey?: string;
  sourceFingerprint?: string | null;
  sourceSnapshot?: Record<string, unknown>;
  periodType?: 'WEEKLY' | 'MONTHLY';
  branchId: string;
  code: string;
  name: string;
  from: string;
  to: string;
  status:
    | 'DRAFT'
    | 'MANAGER_REVIEW'
    | 'MANAGER_APPROVED'
    | 'SUPER_ADMIN_REVIEW'
    | 'SUBMITTED_TO_ADMIN'
    | 'RETURNED'
    | 'NEEDS_CORRECTION'
    | 'FINALIZED'
    | 'PAID'
    | 'LOCKED';
  attendanceClosedAt: Date | null;
  attendanceClosedBy: string | null;
  calculatedAt: Date | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  managerId: string | null;
  managerApprovedAt: Date | null;
  managerNote: string;
  finalizedBy: string | null;
  finalizedAt: Date | null;
  finalAmount: number | null;
  lockedBy: string | null;
  lockedAt: Date | null;
  paidAt: Date | null;
  paidBy?: string | null;
  paymentMethod?: string | null;
  paymentReference?: string | null;
  returnedBy?: string | null;
  returnedAt?: Date | null;
  returnReason?: string;
};
export type PayrollEntry = BusinessBase & {
  branchId: string;
  periodId: string;
  employeeId: string;
  salaryStructureId: string | null;
  payType: string;
  scheduledDays: number;
  paidDays: number;
  completedShifts: number;
  workedMinutes: number;
  overtimeMinutes: number;
  basePay: number;
  overtimePay: number;
  overtimeRecordIds: string[];
  allowances: number;
  bonus: number;
  commission: number;
  deductions: number;
  advances: number;
  adjustments: number;
  adjustmentReason?: string;
  grossPay: number;
  netPay: number;
  status:
    | 'DRAFT'
    | 'MANAGER_REVIEW'
    | 'MANAGER_APPROVED'
    | 'SUPER_ADMIN_REVIEW'
    | 'SUBMITTED_TO_ADMIN'
    | 'RETURNED'
    | 'NEEDS_CORRECTION'
    | 'FINALIZED'
    | 'PAID'
    | 'LOCKED';
  snapshot: Record<string, unknown>;
};
export type Payslip = BusinessBase & {
  branchId: string;
  periodId: string;
  employeeId: string;
  status: 'FINALIZED' | 'PAID' | 'CONFIG_MISSING';
  publishedAt: Date;
  publishedBy: string;
  snapshot: Record<string, unknown>;
};
export type AttendanceAdjustment = BusinessBase & {
  branchId: string;
  attendanceId: string;
  employeeId: string;
  requestedBy: string;
  reason: string;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewedBy: string | null;
  reviewedAt: Date | null;
  comment: string;
  approvedBy?: string | null;
  approvedAt?: Date | null;
  rejectedBy?: string | null;
  rejectedAt?: Date | null;
  rejectionReason?: string;
};
