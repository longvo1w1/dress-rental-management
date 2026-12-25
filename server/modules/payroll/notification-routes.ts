import { isSuperAdmin } from '../../shared/business-context.js';
import { id } from '../../../shared/validation.js';
import { fail } from '../../security.js';
import type { Express } from 'express';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
export function registerNotifications(app: Express, db: Database, core: Core) {
  const s = {
    notifications: db.db.collection<{
      _id: string;
      userId: string;
      branchId: string;
      type: string;
      readAt: Date | null;
      createdAt: Date;
    }>('notifications'),
  };
  app.get('/api/notifications', core.guard('notifications.view'), async (req, res) => {
    const auth = core.context(req);
    res.json({
      items: await s.notifications
        .find({
          userId: auth.user._id,
          $or: [
            { type: { $not: /^PAYROLL_/ } },
            ...(auth.permissions.includes('payroll.view')
              ? [
                  {
                    type: /^PAYROLL_/,
                    ...((isSuperAdmin(auth) &&
                      auth.permissions.includes('payroll.cross_branch_view')) ||
                    auth.user.allBranches
                      ? {}
                      : { branchId: { $in: auth.user.branchIds } }),
                  },
                ]
              : []),
          ],
        })
        .sort({ createdAt: -1 })
        .limit(200)
        .toArray(),
    });
  });
  app.post('/api/notifications/:id/read', core.guard('notifications.view'), async (req, res) => {
    const auth = core.context(req);
    const before = await s.notifications.findOne({
      _id: id.parse(req.params.id),
      userId: auth.user._id,
    });
    if (
      String(before?.type ?? '').startsWith('PAYROLL_') &&
      (!auth.permissions.includes('payroll.view') ||
        (!auth.user.allBranches &&
          !(isSuperAdmin(auth) && auth.permissions.includes('payroll.cross_branch_view')) &&
          !auth.user.branchIds.includes(String(before?.branchId))))
    )
      fail(404, 'NOTIFICATION_NOT_FOUND', 'Không tìm thấy thông báo.');
    const after = await s.notifications.findOneAndUpdate(
      { _id: id.parse(req.params.id), userId: auth.user._id },
      { $set: { readAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!after) fail(404, 'NOTIFICATION_NOT_FOUND', 'Không tìm thấy thông báo.');
    res.json(after);
  });
}
