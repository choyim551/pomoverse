import {
  MIN_REWARD_SECONDS,
  WEEKLY_FREEZE_ALLOWANCE,
  evaluateStreaks,
  getLocalDateInTimeZone,
} from '@pomoverse/shared';
import { and, eq, gte, ne } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { focusSessions, freezeDays, userSettings } from '../../db/schema/index.ts';

export interface StreaksDto {
  currentStreak: number;
  longestStreak: number;
  activeToday: boolean;
  timezone: string;
  weekStart: string;
  weekEnd: string;
  freezesAllowance: 2;
  freezesUsedThisWeek: number;
  freezesRemainingThisWeek: number;
  recentFreezeDays: string[];
}

// Service evaluating daily streaks and weekly freeze days in the user's IANA time zone (FR-010).
export function createStreaksService(db: Database, nowFn: () => Date = () => new Date()) {
  return {
    async getStreaks(userId: string): Promise<StreaksDto> {
      const [settings] = await db
        .select({ timezone: userSettings.timezone })
        .from(userSettings)
        .where(eq(userSettings.userId, userId));

      const timezone = settings?.timezone ?? 'UTC';
      const today = getLocalDateInTimeZone(nowFn(), timezone);

      const sessionRows = await db
        .selectDistinct({ localDate: focusSessions.localDate })
        .from(focusSessions)
        .where(
          and(
            eq(focusSessions.userId, userId),
            eq(focusSessions.phase, 'focus'),
            ne(focusSessions.outcome, 'reset'),
            gte(focusSessions.durationSeconds, MIN_REWARD_SECONDS),
          ),
        );

      const activeDays = sessionRows.map((row) => row.localDate);
      const evaluation = evaluateStreaks({ activeDays, today });

      if (evaluation.freezeDays.length > 0) {
        await db
          .insert(freezeDays)
          .values(evaluation.freezeDays.map((day) => ({ userId, day })))
          .onConflictDoNothing();
      }

      const recentFreezeDays = [...evaluation.freezeDays].sort().reverse().slice(0, 30);

      return {
        currentStreak: evaluation.currentStreak,
        longestStreak: evaluation.longestStreak,
        activeToday: evaluation.activeToday,
        timezone,
        weekStart: evaluation.weekStart,
        weekEnd: evaluation.weekEnd,
        freezesAllowance: WEEKLY_FREEZE_ALLOWANCE,
        freezesUsedThisWeek: evaluation.freezesUsedThisWeek,
        freezesRemainingThisWeek: evaluation.freezesRemainingThisWeek,
        recentFreezeDays,
      };
    },
  };
}

export type StreaksService = ReturnType<typeof createStreaksService>;
