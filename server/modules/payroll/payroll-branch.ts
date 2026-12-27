import type { Request } from 'express';
import { z } from 'zod';
import type { Core } from "../../shared/core-contract.js";
import { isSuperAdmin } from "../../shared/business-context.js";
import { fail } from "../../security.js";

export function payrollBranch(req: Request, core: Core) {
  const auth = core.context(req);
  const requested = req.query.branchId ? z.uuid().parse(req.query.branchId) : null;
  if (requested && requested !== auth.activeBranch) {
    if (!isSuperAdmin(auth) || !auth.permissions.includes('payroll.cross_branch_view'))
      fail(403, 'BRANCH_DENIED', 'Bạn không có quyền xem bảng lương của cơ sở này.');
    return requested;
  }
  if (!auth.activeBranch) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn cơ sở.');
  return auth.activeBranch!;
}
