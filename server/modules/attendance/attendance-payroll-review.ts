import { actualWorkCredit } from "../../../shared/work-credit.js";
import { enrichReviewEvidence } from "./attendance-review-evidence.js";
import type { Express, Request } from 'express';
import { z } from 'zod';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { fail } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { scheduledPayrollDay, type AttendanceReview } from "../payroll/scheduled-payroll.js";
import { recalculatePayrollForAttendanceDate } from "../payroll/payroll-invalidation.js";
import { reviewPenalties, penaltyStore } from "./penalty-policy.js";
import { routesToPayroll } from "../payroll/payroll-routing.js";
import { selectSalaryStructure } from "../payroll/salary-service.js";
import { attendancePeriods } from "./attendance-periods.js";
import { createHash } from 'node:crypto';
import { lockEmployeeTime } from "./employee-time-lock.js";
import {
  employeeAttendanceIntervals,
  type AttendancePayrollCorrection,
} from "./attendance-resolution.js";
import { payrollBranch } from "../payroll/payroll-branch.js";
import { overlapsLiveAttendanceClaim } from "./attendance-lifecycle.js";

const input = z
  .object({
    version: z.number().int().nonnegative(),
    signature: z.string().length(64),
    status: z.enum(['APPROVED', 'ACCEPTED', 'REJECTED', 'WAIVED']),
    action: z.enum([
      'ACCEPT_ATTENDANCE',
      'ATTENDANCE_TIME_ADJUSTMENT',
      'DEDUCTION',
      'ABSENT',
      'PAID_LEAVE',
      'APPLY_PENALTY',
    ]),
    approvedPaidMinutes: z.number().int().min(0).max(1440).nullable().default(null),
    deductionAmount: z.number().int().min(0).max(1e12).default(0),
    reason: z.string().trim().min(3).max(2000),
    requestId: z.uuid().optional(),
    confirmScheduledWork: z.boolean().optional(),
    workCreditBasis: z.enum(['ACTUAL', 'SCHEDULED']).optional(),
    resolution: z
      .object({
        startAt: z.iso.datetime({ offset: true }),
        endAt: z.iso.datetime({ offset: true }),
        paidMinutes: z.number().int().min(0).max(1440),
      })
      .strict()
      .optional(),
    penaltyOverrides: z
      .array(
        z
          .object({
            exceptionType: z.enum(['LATE', 'EARLY_LEAVE']),
            amount: z.number().int().min(0).max(1e12),
            note: z.string().trim().min(3).max(1000),
          })
          .strict(),
      )
      .max(2)
      .default([]),
  })
  .strict();

export function registerAttendancePayrollReview(app: Express, db: Database, core: Core) {
  const store = phase10Store(db);
  const branch = (req: Request) => {
    const id = core.context(req).activeBranch;
    if (!id) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn cơ sở.');
    return id!;
  };
  app.get('/api/attendance-payroll-corrections', core.guard('payroll.review'), async (req, res) => {
    res.json({
      items: await db.db
        .collection('attendancePayrollCorrections')
        .find({ branchId: payrollBranch(req, core), status: 'PENDING' })
        .sort({ requestedAt: 1 })
        .toArray(),
    });
  });
  app.get(
    [
      '/api/payroll-periods/:id/attendance-reviews',
      '/api/attendance-periods/:id/attendance-reviews',
    ],
    core.guard('payroll.view'),
    async (req, res) => {
      const auth = core.context(req);
      const branchId =
        req.query.branchId &&
        auth.permissions.includes('payroll.cross_branch_view') &&
        auth.roles.some((role) => role.active && role.isSystem && role.code === 'SUPER_ADMIN')
          ? z.uuid().parse(req.query.branchId)
          : branch(req);
      const attendanceDomain = req.path.startsWith('/api/attendance-periods/');
      const payrollPeriod = attendanceDomain
        ? null
        : await store.payrollPeriods.findOne({
            _id: z.uuid().parse(req.params.id),
            branchId,
          });
      const period =
        payrollPeriod ??
        (attendanceDomain
          ? await attendancePeriods(db).findOne({ _id: z.uuid().parse(req.params.id), branchId })
          : null);
      if (!period) fail(404, 'PAYROLL_NOT_FOUND', 'Không tìm thấy kỳ lương.');
      const official = attendanceDomain && 'snapshot' in period! ? period!.snapshot : undefined;
      const canReview =
        auth.permissions.includes('payroll.review') || auth.permissions.includes('payroll.adjust');
      const scope = {
        branchId,
        ...(canReview ? {} : { employeeId: auth.user._id }),
        date: { $gte: period!.from, $lte: period!.to },
      };
      const [schedules, attendance, shifts, reviews] = official
        ? [
            official.schedules.filter((x) => canReview || x.employeeId === auth.user._id),
            official.attendance.filter((x) => canReview || x.employeeId === auth.user._id),
            official.shifts,
            official.reviews.filter((x) => canReview || x.employeeId === auth.user._id),
          ]
        : await Promise.all([
            store.schedules
              .find({ ...scope, status: { $ne: 'CANCELLED' } })
              .sort({ date: 1, startTime: 1 })
              .toArray(),
            store.attendance.find(scope).toArray(),
            store.shifts.find({ branchId }).toArray(),
            store.attendanceReviews.find(scope).toArray(),
          ]);
      const evaluatedAt = new Date();
      const policies = await penaltyStore(db)
        .policies.find({ branchId })
        .sort({ effectiveFrom: -1, version: -1 })
        .toArray();
      const items = schedules.flatMap((s) =>
        scheduledPayrollDay([s], attendance, shifts, reviews, evaluatedAt).details.map((d) => ({
          ...d,
          disciplinePolicy: (() => {
            const policy = policies.find((p) => p.effectiveFrom <= s.date);
            if (!policy?.active) return null;
            return {
              version: policy.version,
              effectiveFrom: policy.effectiveFrom,
              instructions: [
                ...(d.exceptions.includes('MISSING_CHECKIN') ||
                d.exceptions.includes('MISSING_ATTENDANCE')
                  ? [policy.missingCheckIn]
                  : []),
                ...(d.exceptions.includes('MISSING_CHECKOUT') ? [policy.missingCheckOut] : []),
              ]
                .filter((p) => p?.enabled)
                .map((p) => ({ handling: p!.handling, explanation: p!.explanation })),
            };
          })(),
          employeeId: s.employeeId,
          date: s.date,
          startTime: s.startTime,
          endTime: s.endTime,
        })),
      );
      const employees = await db.users
        .find(
          { _id: { $in: [...new Set(items.map((item) => item.employeeId))] } },
          { projection: { fullName: 1, employeeCode: 1 } },
        )
        .toArray();
      const profiles = await store.salaryStructures.find({ branchId }).toArray();
      res.json({
        evaluatedAt,
        timezone:
          (await db.branches.findOne({ _id: branchId }, { projection: { timezone: 1 } }))
            ?.timezone ?? 'Asia/Ho_Chi_Minh',
        items: await enrichReviewEvidence(
          db,
          items
            .filter(
              (d) =>
                d.exceptionResolution.visible &&
                (attendanceDomain ||
                  routesToPayroll(
                    selectSalaryStructure(profiles, branchId, d.employeeId)?.payType ??
                      'UNCONFIGURED',
                    payrollPeriod!,
                  )),
            )
            .map((item) => ({
              ...item,
              ...(!attendanceDomain &&
              selectSalaryStructure(profiles, branchId, item.employeeId)?.payType === 'MONTHLY'
                ? {
                    unresolved: false,
                    exceptionResolution: { ...item.exceptionResolution, blocking: false },
                  }
                : {}),
              employeeName: employees.find((employee) => employee._id === item.employeeId)
                ?.fullName,
              employeeCode: employees.find((employee) => employee._id === item.employeeId)
                ?.employeeCode,
            })),
        ),
      });
    },
  );
  app.post(
    '/api/employee-schedules/:id/payroll-review',
    core.guard('payroll.review'),
    async (req, res) => {
      const data = input.parse(req.body),
        branchId = branch(req),
        scheduleId = z.uuid().parse(req.params.id);
      const result = await core.mutate(req, 'payroll.review', async (session, auth) => {
        const requestHash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
        if (
          ['ATTENDANCE_TIME_ADJUSTMENT', 'DEDUCTION'].includes(data.action) &&
          !auth.permissions.includes('payroll.adjust')
        )
          fail(403, 'PERMISSION_DENIED', 'Cần quyền điều chỉnh lương.');
        if (
          data.penaltyOverrides.length &&
          !auth.permissions.includes('attendance_penalty.override')
        )
          fail(403, 'PERMISSION_DENIED', 'Cần quyền override mức phạt.');
        const schedule = await store.schedules.findOne(
          { _id: scheduleId, branchId, status: { $ne: 'CANCELLED' } },
          { session },
        );
        if (!schedule) fail(404, 'SCHEDULE_NOT_FOUND', 'Không tìm thấy ca.');
        if (schedule!.employeeId === auth.user._id)
          fail(403, 'SELF_APPROVAL_DENIED', 'Không được tự duyệt công của mình.');
        await lockEmployeeTime(db, schedule!.employeeId, session);
        if (schedule!.endTime > new Date())
          fail(409, 'SHIFT_NOT_ENDED', 'Chỉ review sau khi ca kết thúc.');
        const lockedPeriods = await store.payrollPeriods
          .find(
            {
              branchId,
              from: { $lte: schedule!.date },
              to: { $gte: schedule!.date },
              status: { $in: ['FINALIZED', 'PAID', 'LOCKED'] },
            },
            { session },
          )
          .toArray();
        const sealedEntries = await store.payrollEntries
          .find(
            {
              employeeId: schedule!.employeeId,
              periodId: { $in: lockedPeriods.map((p) => p._id) },
            },
            { session },
          )
          .toArray();
        const sealedEntry = sealedEntries[0];
        const [attendance, shifts, before] = await Promise.all([
          store.attendance
            .find({ branchId, employeeId: schedule!.employeeId, date: schedule!.date }, { session })
            .toArray(),
          store.shifts.find({ branchId }, { session }).toArray(),
          store.attendanceReviews.findOne({ _id: scheduleId }, { session }),
        ]);
        const detail = scheduledPayrollDay([schedule!], attendance, shifts, before ? [before] : [])
          .details[0];
        if (before?.requestHash === requestHash && detail.signature === before.signature)
          return before;
        if (data.requestId && before?.resolution?.requestId === data.requestId)
          fail(409, 'IDEMPOTENCY_CONFLICT', 'Mã yêu cầu đã dùng cho nội dung khác.');
        if (detail.signature !== data.signature || (before?.version ?? 0) !== data.version)
          fail(
            409,
            'CONCURRENT_UPDATE',
            'Ca, chấm công hoặc review vừa thay đổi. Vui lòng tải lại.',
          );
        const accepted = ['APPROVED', 'ACCEPTED', 'WAIVED'].includes(data.status);
        if (
          !sealedEntry &&
          accepted &&
          (await store.attendanceAdjustments.findOne(
            {
              branchId,
              attendanceId: {
                $in: attendance.filter((a) => a.scheduleId === scheduleId).map((a) => a._id),
              },
              status: 'PENDING',
            },
            { session },
          ))
        )
          fail(
            409,
            'ATTENDANCE_ADJUSTMENT_PENDING',
            'Xử lý yêu cầu sửa giờ chấm công đang chờ trước khi hoàn tất quyết định công ca.',
          );
        const missing = detail.exceptions.some((e) =>
          [
            'MISSING_ATTENDANCE',
            'MISSING_CHECKIN',
            'MISSING_CHECKOUT',
            'DUPLICATE_ATTENDANCE',
          ].includes(e),
        );
        const actual = actualWorkCredit({
          ...schedule!,
          ...attendance.find((a) => a.scheduleId === scheduleId),
          startTime: schedule!.startTime,
          endTime: schedule!.endTime,
          scheduledPaidMinutes: detail.scheduledPaidMinutes,
        });
        if (data.workCreditBasis && (data.action !== 'ACCEPT_ATTENDANCE' || !accepted))
          fail(400, 'INVALID_WORK_CREDIT_BASIS', 'Chọn một quyết định công được chấp nhận.');
        if (data.workCreditBasis === 'SCHEDULED' && data.resolution)
          fail(
            400,
            'INVALID_WORK_CREDIT_BASIS',
            'Chọn công đủ ca hoặc nhập khoảng công xác minh, không chọn đồng thời.',
          );
        if (
          data.workCreditBasis === 'ACTUAL' &&
          (!actual || data.resolution || data.confirmScheduledWork)
        )
          fail(
            400,
            'ACTUAL_WORK_EVIDENCE_REQUIRED',
            'Chưa đủ giờ vào/ra hợp lệ để công nhận theo thực tế. Hãy chọn công ca được xác minh hoặc xác nhận vắng.',
          );
        const confirmedResolution =
          data.workCreditBasis === 'ACTUAL' && actual
            ? { startAt: actual.startAt, endAt: actual.endAt, paidMinutes: actual.paidMinutes }
            : (data.confirmScheduledWork || data.workCreditBasis === 'SCHEDULED') &&
                data.action === 'ACCEPT_ATTENDANCE' &&
                accepted
              ? {
                  startAt: schedule!.startTime.toISOString(),
                  endAt: schedule!.endTime.toISOString(),
                  paidMinutes: detail.scheduledPaidMinutes,
                }
              : data.resolution;
        if (
          accepted &&
          missing &&
          !['ABSENT', 'PAID_LEAVE'].includes(data.action) &&
          !confirmedResolution
        )
          fail(
            400,
            'ATTENDANCE_RESOLUTION_REQUIRED',
            'Xác nhận khoảng giờ và phút công được công nhận; không tự lấy giờ kết thúc ca.',
          );
        if (detail.exceptions.includes('DUPLICATE_ATTENDANCE'))
          fail(409, 'DUPLICATE_ATTENDANCE', 'Xử lý bản ghi chấm công trùng trước khi duyệt.');
        const resolution = confirmedResolution
          ? {
              source: 'MANAGER_APPROVED' as const,
              startAt: new Date(confirmedResolution.startAt),
              endAt: new Date(confirmedResolution.endAt),
              paidMinutes: confirmedResolution.paidMinutes,
              requestId: data.requestId ?? requestHash,
            }
          : undefined;
        if (resolution) {
          if (
            !accepted ||
            ['ABSENT', 'PAID_LEAVE', 'APPLY_PENALTY'].includes(data.action) ||
            resolution.startAt < schedule!.startTime ||
            resolution.endAt > schedule!.endTime ||
            resolution.endAt <= resolution.startAt ||
            resolution.endAt > new Date() ||
            resolution.paidMinutes > detail.scheduledPaidMinutes ||
            resolution.paidMinutes >
              Math.floor((+resolution.endAt - +resolution.startAt) / 60000) ||
            (data.action === 'ATTENDANCE_TIME_ADJUSTMENT' &&
              data.approvedPaidMinutes !== resolution.paidMinutes)
          )
            fail(
              400,
              'INVALID_ATTENDANCE_RESOLUTION',
              'Khoảng giờ hoặc phút công không hợp lệ. Nghỉ không trả lương phải được loại trừ; ngoài ca dùng OT riêng.',
            );
          const others = await employeeAttendanceIntervals(db, schedule!.employeeId, session);
          if (
            others.some(
              (a) =>
                a.scheduleId !== scheduleId &&
                overlapsLiveAttendanceClaim(a, resolution.startAt, resolution.endAt),
            )
          )
            fail(
              409,
              'ATTENDANCE_RESOLUTION_OVERLAP',
              'Khoảng giờ được duyệt trùng chấm công khác. Xử lý xung đột trước khi tính lương.',
            );
          const otherReviews = await store.attendanceReviews
            .find(
              {
                employeeId: schedule!.employeeId,
                _id: { $ne: scheduleId },
                'resolution.source': 'MANAGER_APPROVED',
              },
              { session },
            )
            .toArray();
          const otherSchedules = await store.schedules
            .find(
              { _id: { $in: otherReviews.map((r) => r._id) }, status: { $ne: 'CANCELLED' } },
              { session },
            )
            .toArray();
          const allAttendance = await store.attendance
            .find({ employeeId: schedule!.employeeId }, { session })
            .toArray();
          if (
            otherSchedules.some((s) => {
              const r = scheduledPayrollDay([s], allAttendance, shifts, otherReviews).details[0]
                .resolution;
              return r && r.startAt < resolution.endAt && r.endAt > resolution.startAt;
            })
          )
            fail(
              409,
              'ATTENDANCE_RESOLUTION_OVERLAP',
              'Khoảng giờ được duyệt trùng kết quả công khác.',
            );
        }
        if (accepted && !resolution && !['ABSENT', 'PAID_LEAVE'].includes(data.action)) {
          const current = attendance.find((a) => a.scheduleId === scheduleId);
          if (current?.checkInAt && current.checkOutAt) {
            const others = await employeeAttendanceIntervals(db, schedule!.employeeId, session);
            if (
              others.some(
                (a) =>
                  a.scheduleId !== scheduleId &&
                  overlapsLiveAttendanceClaim(a, current.checkInAt!, current.checkOutAt!),
              )
            )
              fail(
                409,
                'ATTENDANCE_RESOLUTION_OVERLAP',
                'Chấm công trùng khoảng giờ khác. Xử lý xung đột trước khi duyệt.',
              );
          }
        }
        if (
          data.action === 'ATTENDANCE_TIME_ADJUSTMENT' &&
          (data.approvedPaidMinutes === null ||
            data.approvedPaidMinutes > detail.scheduledPaidMinutes)
        )
          fail(
            400,
            'INVALID_PAID_MINUTES',
            'Nhập phút công từ 0 đến phút ca được trả; phần tăng ngoài ca dùng OT riêng.',
          );
        if (data.status === 'WAIVED' && data.action !== 'ACCEPT_ATTENDANCE')
          fail(400, 'INVALID_WAIVER', 'Bỏ qua chỉ giữ nguyên công ca.');
        if (data.action !== 'DEDUCTION' && data.deductionAmount !== 0)
          fail(400, 'INVALID_DEDUCTION', 'Chọn khấu trừ để nhập số tiền.');
        if (
          data.action === 'APPLY_PENALTY' &&
          (data.status !== 'REJECTED' ||
            !detail.exceptions.some((e) =>
              [
                'LATE',
                'EARLY_LEAVE',
                'MISSING_CHECKIN',
                'MISSING_CHECKOUT',
                'MISSING_ATTENDANCE',
              ].includes(e),
            ))
        )
          fail(400, 'INVALID_PENALTY_REVIEW', 'Không chấp nhận chỉ áp policy cho đi trễ/về sớm.');
        if (data.penaltyOverrides.length && data.action !== 'APPLY_PENALTY')
          fail(400, 'INVALID_PENALTY_OVERRIDE', 'Override chỉ dùng trong quyết định áp phạt.');
        if (
          new Set(data.penaltyOverrides.map((o) => o.exceptionType)).size !==
            data.penaltyOverrides.length ||
          data.penaltyOverrides.some((o) => !detail.exceptions.includes(o.exceptionType))
        )
          fail(400, 'INVALID_PENALTY_OVERRIDE', 'Override phải khớp ngoại lệ, không trùng loại.');
        const value: AttendanceReview = {
          _id: scheduleId,
          branchId,
          employeeId: schedule!.employeeId,
          date: schedule!.date,
          signature: detail.signature,
          sourceEvidence: detail.sourceEvidence,
          sourceVersions: {
            schedule: schedule!.version + 1,
            attendance: attendance
              .filter((a) => a.scheduleId === scheduleId)
              .map((a) => ({ id: a._id, version: a.version + 1 })),
          },
          resolvedExceptionTypes: detail.exceptions,
          version: data.version + 1,
          status: data.status,
          action: data.action,
          ...(data.workCreditBasis ? { workCreditBasis: data.workCreditBasis } : {}),
          approvedPaidMinutes:
            data.action === 'ABSENT'
              ? 0
              : accepted && data.action === 'PAID_LEAVE'
                ? detail.scheduledPaidMinutes
                : resolution
                  ? resolution.paidMinutes
                  : data.action === 'ATTENDANCE_TIME_ADJUSTMENT'
                    ? data.approvedPaidMinutes
                    : accepted && !missing && data.action === 'ACCEPT_ATTENDANCE'
                      ? detail.scheduledPaidMinutes
                      : null,
          deductionAmount: data.action === 'DEDUCTION' ? data.deductionAmount : 0,
          reason: data.reason,
          reviewedBy: auth.user._id,
          reviewedAt: new Date(),
          ...(resolution ? { resolution } : {}),
          requestHash,
        };
        if (sealedEntry) {
          const corrections = db.db.collection<AttendancePayrollCorrection>(
            'attendancePayrollCorrections',
          );
          // At most one correction per immutable source signature, even with a new requestId.
          const correctionId = `${scheduleId}:${detail.signature}`;
          const existing = await corrections.findOne({ _id: correctionId, branchId }, { session });
          if (existing && existing.requestHash !== requestHash)
            fail(409, 'IDEMPOTENCY_CONFLICT', 'Mã yêu cầu đã dùng cho nội dung khác.');
          if (!existing) {
            const correction = {
              _id: correctionId,
              branchId,
              employeeId: schedule!.employeeId,
              scheduleId,
              periodIds: [...new Set(sealedEntries.map((e) => e.periodId))],
              status: 'PENDING' as const,
              proposal: value,
              requestedBy: auth.user._id,
              requestedAt: new Date(),
              requestHash,
              requestPayload: data,
            };
            await corrections.insertOne(correction, { session });
            await core.record(
              req,
              session,
              auth.user,
              'REQUEST_LOCKED_ATTENDANCE_CORRECTION',
              'attendancePayrollCorrection',
              correctionId,
              null,
              correction,
              [branchId],
            );
          }
          return {
            status: 'PENDING_CORRECTION',
            correctionId,
            message:
              'Kỳ lương đã khóa. Đã ghi nhận yêu cầu điều chỉnh để Admin xét duyệt; chưa thay đổi giờ công hoặc lương.',
          };
        }
        value.penalties = await reviewPenalties(
          db,
          session,
          value,
          detail,
          data.penaltyOverrides,
          (action, id, before, after) =>
            core
              .record(req, session, auth.user, action, 'attendancePenalty', id, before, after, [
                branchId,
              ])
              .then(() => {}),
        );
        // Touch the schedule to serialize review with schedule/attendance transactions.
        const lock = await store.schedules.updateOne(
          { _id: scheduleId, version: schedule!.version },
          { $inc: { version: 1 } },
          { session },
        );
        if (lock.matchedCount !== 1) fail(409, 'CONCURRENT_UPDATE', 'Ca vừa thay đổi.');
        for (const record of attendance.filter((a) => a.scheduleId === scheduleId)) {
          const changed = await store.attendance.updateOne(
            { _id: record._id, version: record.version },
            { $inc: { version: 1 } },
            { session },
          );
          if (changed.matchedCount !== 1) fail(409, 'CONCURRENT_UPDATE', 'Chấm công vừa thay đổi.');
        }
        if (before) {
          const changed = await store.attendanceReviews.replaceOne(
            { _id: scheduleId, version: data.version },
            value,
            { session },
          );
          if (changed.matchedCount !== 1) fail(409, 'CONCURRENT_UPDATE', 'Review vừa thay đổi.');
        } else await store.attendanceReviews.insertOne(value, { session });
        await recalculatePayrollForAttendanceDate(
          db,
          session,
          branchId,
          schedule!.employeeId,
          schedule!.date,
        );
        await core.record(
          req,
          session,
          auth.user,
          data.action === 'APPLY_PENALTY'
            ? 'ATTENDANCE_EXCEPTION_REJECT'
            : data.action === 'ACCEPT_ATTENDANCE' &&
                ['APPROVED', 'ACCEPTED', 'WAIVED'].includes(data.status)
              ? 'ATTENDANCE_EXCEPTION_ACCEPT'
              : 'REVIEW_ATTENDANCE_PAYROLL',
          'attendancePayrollReview',
          scheduleId,
          before,
          value,
          [branchId],
        );
        return value;
      });
      res.json(result);
    },
  );
}
