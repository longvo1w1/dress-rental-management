import type { Database } from "../../db.js";
import type { AttendanceReview } from "../payroll/scheduled-payroll.js";

export async function enrichReviewEvidence<
  T extends {
    scheduleId: string;
    attendanceIds: string[];
    reviewStale: boolean;
    review: AttendanceReview | null;
    previousReview: AttendanceReview | null;
  },
>(db: Database, items: T[]) {
  const [reviewers, changes] = await Promise.all([
    db.users
      .find(
        {
          _id: {
            $in: items.flatMap((i) =>
              (i.review ?? i.previousReview)?.reviewedBy
                ? [(i.review ?? i.previousReview)!.reviewedBy]
                : [],
            ),
          },
        },
        { projection: { fullName: 1 } },
      )
      .toArray(),
    db.audits
      .find(
        {
          entityId: {
            $in: items
              .filter((i) => i.reviewStale)
              .flatMap((i) => [i.scheduleId, ...i.attendanceIds]),
          },
          action: {
            $nin: [
              'ATTENDANCE_EXCEPTION_ACCEPT',
              'ATTENDANCE_EXCEPTION_REJECT',
              'REVIEW_ATTENDANCE_PAYROLL',
            ],
          },
        },
        { projection: { entityId: 1, actorName: 1, createdAt: 1, action: 1 } },
      )
      .sort({ createdAt: -1 })
      .toArray(),
  ]);
  return items.map((item) => ({
    ...item,
    reviewerName:
      reviewers.find((r) => r._id === (item.review ?? item.previousReview)?.reviewedBy)?.fullName ??
      null,
    sourceChange:
      item.reviewStale && item.previousReview
        ? (changes.find(
            (a) =>
              (a.entityId === item.scheduleId || item.attendanceIds.includes(a.entityId)) &&
              a.createdAt > item.previousReview!.reviewedAt,
          ) ?? null)
        : null,
  }));
}
