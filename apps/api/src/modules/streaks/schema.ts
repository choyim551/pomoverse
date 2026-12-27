import { t } from 'elysia';
import { LocalDateSchema } from '../../lib/schemas.ts';

export const StreaksResponseSchema = t.Object({
  currentStreak: t.Integer({ minimum: 0 }),
  longestStreak: t.Integer({ minimum: 0 }),
  activeToday: t.Boolean(),
  timezone: t.String(),
  weekStart: LocalDateSchema,
  weekEnd: LocalDateSchema,
  freezesAllowance: t.Literal(2),
  freezesUsedThisWeek: t.Integer({ minimum: 0, maximum: 2 }),
  freezesRemainingThisWeek: t.Integer({ minimum: 0, maximum: 2 }),
  recentFreezeDays: t.Array(LocalDateSchema),
});
