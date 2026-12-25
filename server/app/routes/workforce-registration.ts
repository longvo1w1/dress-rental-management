import type { Express } from 'express';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { registerPhase10 } from "../../modules/workforce/routes.js";

import { registerPhase10Control } from "../../modules/workforce/control.js";
import { registerWorkforceAdvanced } from "../../modules/scheduling/workforce.js";
import { registerPayroll } from "../../modules/payroll/payroll.js";
import { registerWorkforceExports } from "../../modules/reports/workforce/exports.js";
import { registerAttendance } from "../../modules/attendance/attendance.js";
import { registerOvertime } from "../../modules/attendance/overtime.js";
import { registerNetworkPolicy } from "../../modules/attendance/network.js";
import { registerShiftRequests } from "../../modules/scheduling/shift-requests.js";
import { registerInternalTasks } from "../../modules/internal-tasks/internal-task-routes.js";
import { registerAttendancePayrollReview } from "../../modules/attendance/attendance-payroll-review.js";
import { registerPenaltyPolicy } from "../../modules/attendance/penalty-routes.js";
import { registerAttendancePeriods, attendanceWorkflowCore } from "../../modules/attendance/attendance-periods.js";
import {registerNotifications} from '../../modules/payroll/notification-routes.js';
export function registerPhase10All(app: Express, db: Database, core: Core) {
  core = attendanceWorkflowCore(db, core);
  registerAttendancePeriods(app, db, core);
  registerNetworkPolicy(app, db, core);
  registerPhase10(app, db, core);
  registerInternalTasks(app, db, core);

  registerPhase10Control(app, db, core);
  registerNotifications(app,db,core);
  registerPayroll(app, db, core);
  registerAttendancePayrollReview(app, db, core);
  registerPenaltyPolicy(app, db, core);
  registerWorkforceAdvanced(app, db, core);
  registerWorkforceExports(app, db, core);
  registerAttendance(app, db, core);
  registerOvertime(app, db, core);
  registerShiftRequests(app, db, core);
}
