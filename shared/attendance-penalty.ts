import { z } from 'zod';
const missingPunchHandling = z
  .object({
    enabled: z.boolean(),
    handling: z.enum(['MANAGER_REVIEW', 'REMINDER']),
    explanation: z.string().trim().max(500),
    amount: z.number().int().min(0).max(1e12).default(0),
  })
  .strict();
export const penaltyRuleInput = z
  .object({
    ruleId: z.uuid(),
    fromMinutes: z.number().int().min(0).max(1440),
    toMinutes: z.number().int().min(0).max(1440).nullable(),
    amount: z.number().int().min(0).max(1e12),
    note: z.string().trim().min(3).max(500),
    active: z.boolean(),
  })
  .strict();
export const attendancePenaltyPolicyInput = z
  .object({
    version: z.number().int().nonnegative(),
    effectiveFrom: z.iso.date(),
    minuteRounding: z.literal('CEIL'),
    latePenaltyEnabled: z.boolean(),
    earlyLeavePenaltyEnabled: z.boolean(),
    lateRules: z.array(penaltyRuleInput).max(30),
    earlyLeaveRules: z.array(penaltyRuleInput).max(30),
    missingCheckIn: missingPunchHandling.default({
      enabled: true,
      handling: 'MANAGER_REVIEW',
      explanation: '',
      amount: 0,
    }),
    missingCheckOut: missingPunchHandling.default({
      enabled: true,
      handling: 'MANAGER_REVIEW',
      explanation: '',
      amount: 0,
    }),
    active: z.boolean(),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict()
  .superRefine((policy, ctx) => {
    for (const key of ['lateRules', 'earlyLeaveRules'] as const) {
      const rules = [...policy[key]]
        .filter((r) => r.active)
        .sort((a, b) => a.fromMinutes - b.fromMinutes);
      const ids = new Set<string>();
      for (const rule of policy[key]) {
        if (ids.has(rule.ruleId))
          ctx.addIssue({ code: 'custom', path: [key], message: 'Rule ID bị trùng.' });
        ids.add(rule.ruleId);
        if (rule.toMinutes !== null && rule.toMinutes < rule.fromMinutes)
          ctx.addIssue({ code: 'custom', path: [key], message: 'Khoảng phút không hợp lệ.' });
      }
      for (let i = 1; i < rules.length; i++)
        if (rules[i].fromMinutes <= (rules[i - 1].toMinutes ?? Infinity))
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'Các khoảng phạt đang bật không được chồng nhau.',
          });
    }
  });
export type PenaltyRule = z.infer<typeof penaltyRuleInput>;
