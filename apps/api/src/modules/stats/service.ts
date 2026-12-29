import {
  MIN_REWARD_SECONDS,
  addDaysToLocalDate,
  addDecimal4,
  evaluateStreaks,
  formatDisplayDecimal,
  getLocalDateInTimeZone,
  getWeekBoundsForDate,
} from '@pomoverse/shared';
import { and, count, eq, gte, inArray, isNotNull, lte, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import {
  focusSessions,
  freezeDays,
  labels,
  rewardEvents,
  tasks,
  userSettings,
} from '../../db/schema/index.ts';
import { ApiError } from '../../lib/errors.ts';

type Granularity = 'daily' | 'weekly' | 'monthly';

const WEEKDAY_TO_ISO: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

function assertValidRange(from?: string, to?: string) {
  if (from && to && from > to) {
    throw new ApiError({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Query parameter "from" must not be after "to".',
    });
  }
}

function nextMonthKey(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  let year = Number.parseInt(yStr ?? '0', 10);
  let month = Number.parseInt(mStr ?? '1', 10) + 1;
  if (month > 12) {
    month = 1;
    year += 1;
  }
  return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}`;
}

function periodKeyForDate(localDate: string, granularity: Granularity): string {
  if (granularity === 'daily') return localDate;
  if (granularity === 'weekly') return getWeekBoundsForDate(localDate).weekStart;
  return localDate.slice(0, 7);
}

function buildContiguousPeriods(from: string, to: string, granularity: Granularity): string[] {
  const periods: string[] = [];
  if (granularity === 'daily') {
    for (let d = from; d <= to; d = addDaysToLocalDate(d, 1)) {
      periods.push(d);
    }
    return periods;
  }

  if (granularity === 'weekly') {
    const startWeek = getWeekBoundsForDate(from).weekStart;
    const endWeek = getWeekBoundsForDate(to).weekStart;
    for (let w = startWeek; w <= endWeek; w = addDaysToLocalDate(w, 7)) {
      periods.push(w);
    }
    return periods;
  }

  const startMonth = from.slice(0, 7);
  const endMonth = to.slice(0, 7);
  for (let m = startMonth; m <= endMonth; m = nextMonthKey(m)) {
    periods.push(m);
  }
  return periods;
}

function computePersonalQuartiles(positiveSeconds: number[]): [number, number, number] {
  if (positiveSeconds.length === 0) return [0, 0, 0];
  const sorted = [...positiveSeconds].sort((a, b) => a - b);
  const last = sorted.length - 1;
  const q1 = sorted[Math.floor(last * 0.25)] ?? 0;
  const q2 = sorted[Math.floor(last * 0.5)] ?? 0;
  const q3 = sorted[Math.floor(last * 0.75)] ?? 0;
  return [q1, q2, q3];
}

function assignHeatmapLevel(focusSeconds: number, quartiles: [number, number, number]): number {
  if (focusSeconds <= 0) return 0;
  const [q1, q2, q3] = quartiles;
  if (q1 === q3) return 4;
  if (focusSeconds > q3) return 4;
  if (focusSeconds > q2) return 3;
  if (focusSeconds > q1) return 2;
  return 1;
}

// Service computing dashboard statistics, time series, breakdowns, 12-month heatmap, and productive times (FR-011 to FR-013).
export function createStatsService(db: Database, nowFn: () => Date = () => new Date()) {
  async function loadUserTimezone(userId: string): Promise<string> {
    const [row] = await db
      .select({ timezone: userSettings.timezone })
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    return row?.timezone ?? 'UTC';
  }

  async function loadRewardsBySession(
    userId: string,
    sessionIds: string[],
  ): Promise<Map<string, { xp: string; coins: string }>> {
    const map = new Map<string, { xp: string; coins: string }>();
    if (sessionIds.length === 0) return map;

    const rows = await db
      .select({
        sessionId: rewardEvents.sessionId,
        xp: rewardEvents.xp,
        coins: rewardEvents.coins,
      })
      .from(rewardEvents)
      .where(and(eq(rewardEvents.userId, userId), inArray(rewardEvents.sessionId, sessionIds)));

    for (const row of rows) {
      const existing = map.get(row.sessionId) ?? { xp: '0.0000', coins: '0.0000' };
      map.set(row.sessionId, {
        xp: addDecimal4(existing.xp, row.xp),
        coins: addDecimal4(existing.coins, row.coins),
      });
    }
    return map;
  }

  return {
    async getSummary(userId: string) {
      const timezone = await loadUserTimezone(userId);
      const today = getLocalDateInTimeZone(nowFn(), timezone);
      const { weekStart, weekEnd } = getWeekBoundsForDate(today);
      const monthPrefix = today.slice(0, 7);

      const [sessions, [cycleBonusRow], [completedTasksRow]] = await Promise.all([
        db.select().from(focusSessions).where(eq(focusSessions.userId, userId)),
        db
          .select({ count: count() })
          .from(rewardEvents)
          .where(and(eq(rewardEvents.userId, userId), eq(rewardEvents.source, 'cycle_bonus'))),
        db
          .select({ count: count() })
          .from(tasks)
          .where(and(eq(tasks.userId, userId), isNotNull(tasks.completedAt))),
      ]);

      const totals = {
        today: { focusSeconds: 0, breakSeconds: 0 },
        thisWeek: { focusSeconds: 0, breakSeconds: 0 },
        thisMonth: { focusSeconds: 0, breakSeconds: 0 },
        allTime: { focusSeconds: 0, breakSeconds: 0 },
      };

      const outcomes = {
        completed: 0,
        finishedEarly: 0,
        skipped: 0,
        reset: 0,
        fullCycles: Number(cycleBonusRow?.count ?? 0),
      };

      const modes = {
        conventional: { focusSeconds: 0, sessionCount: 0 },
        countUp: { focusSeconds: 0, sessionCount: 0 },
      };

      for (const s of sessions) {
        const isFocus = s.phase === 'focus';
        const field = isFocus ? 'focusSeconds' : 'breakSeconds';

        totals.allTime[field] += s.durationSeconds;
        if (s.localDate === today) totals.today[field] += s.durationSeconds;
        if (s.localDate >= weekStart && s.localDate <= weekEnd) {
          totals.thisWeek[field] += s.durationSeconds;
        }
        if (s.localDate.startsWith(monthPrefix)) {
          totals.thisMonth[field] += s.durationSeconds;
        }

        if (isFocus) {
          if (s.outcome === 'completed') outcomes.completed += 1;
          else if (s.outcome === 'finished_early') outcomes.finishedEarly += 1;
          else if (s.outcome === 'skipped') outcomes.skipped += 1;
          else if (s.outcome === 'reset') outcomes.reset += 1;

          if (s.outcome !== 'reset') {
            const targetMode = s.mode === 'conventional' ? modes.conventional : modes.countUp;
            targetMode.focusSeconds += s.durationSeconds;
            targetMode.sessionCount += 1;
          }
        }
      }

      return {
        totals,
        outcomes,
        modes,
        completedTasks: Number(completedTasksRow?.count ?? 0),
      };
    },

    async getSeries(userId: string, granularity: Granularity, from: string, to: string) {
      assertValidRange(from, to);

      const rows = await db
        .select()
        .from(focusSessions)
        .where(
          and(
            eq(focusSessions.userId, userId),
            gte(focusSessions.localDate, from),
            lte(focusSessions.localDate, to),
          ),
        );

      const rewardsMap = await loadRewardsBySession(
        userId,
        rows.map((r) => r.id),
      );

      const periods = buildContiguousPeriods(from, to, granularity);
      const bucketMap = new Map<
        string,
        {
          focusSeconds: number;
          breakSeconds: number;
          sessionCount: number;
          xp: string;
          coins: string;
        }
      >();

      for (const period of periods) {
        bucketMap.set(period, {
          focusSeconds: 0,
          breakSeconds: 0,
          sessionCount: 0,
          xp: '0.0000',
          coins: '0.0000',
        });
      }

      for (const s of rows) {
        const key = periodKeyForDate(s.localDate, granularity);
        const bucket = bucketMap.get(key);
        if (!bucket) continue;

        if (s.phase === 'focus') {
          bucket.focusSeconds += s.durationSeconds;
          if (s.outcome !== 'reset') {
            bucket.sessionCount += 1;
          }
        } else {
          bucket.breakSeconds += s.durationSeconds;
        }

        const reward = rewardsMap.get(s.id);
        if (reward) {
          bucket.xp = addDecimal4(bucket.xp, reward.xp);
          bucket.coins = addDecimal4(bucket.coins, reward.coins);
        }
      }

      return {
        granularity,
        buckets: periods.map((period) => {
          const b = bucketMap.get(period)!;
          return {
            period,
            focusSeconds: b.focusSeconds,
            breakSeconds: b.breakSeconds,
            sessionCount: b.sessionCount,
            xp: b.xp,
            xpDisplay: formatDisplayDecimal(b.xp),
            coins: b.coins,
            coinsDisplay: formatDisplayDecimal(b.coins),
          };
        }),
      };
    },

    async getBreakdown(userId: string, groupBy: 'label' | 'preset', from?: string, to?: string) {
      assertValidRange(from, to);

      const conditions: SQL[] = [
        eq(focusSessions.userId, userId),
        eq(focusSessions.phase, 'focus'),
      ];
      if (from) conditions.push(gte(focusSessions.localDate, from));
      if (to) conditions.push(lte(focusSessions.localDate, to));

      const rows = await db
        .select({
          session: focusSessions,
          label: {
            id: labels.id,
            name: labels.name,
            color: labels.color,
          },
        })
        .from(focusSessions)
        .leftJoin(labels, eq(focusSessions.labelId, labels.id))
        .where(and(...conditions));

      const groups = new Map<
        string,
        {
          key: string | null;
          name: string;
          color: string | null;
          focusSeconds: number;
          sessionCount: number;
        }
      >();

      let totalFocusSeconds = 0;

      for (const r of rows) {
        if (r.session.outcome === 'reset') continue;

        let mapKey: string;
        let itemKey: string | null;
        let name: string;
        let color: string | null = null;

        if (groupBy === 'label') {
          if (r.label?.id) {
            mapKey = r.label.id;
            itemKey = r.label.id;
            name = r.label.name;
            color = r.label.color;
          } else {
            mapKey = '__no_label__';
            itemKey = null;
            name = 'No label';
          }
        } else {
          name =
            r.session.mode === 'count_up'
              ? 'Count Up'
              : (r.session.presetName ?? 'Pomodoro Classic');
          mapKey = name;
          itemKey = name;
        }

        totalFocusSeconds += r.session.durationSeconds;
        const current = groups.get(mapKey) ?? {
          key: itemKey,
          name,
          color,
          focusSeconds: 0,
          sessionCount: 0,
        };
        current.focusSeconds += r.session.durationSeconds;
        current.sessionCount += 1;
        groups.set(mapKey, current);
      }

      const items = [...groups.values()]
        .sort((a, b) => b.focusSeconds - a.focusSeconds || a.name.localeCompare(b.name))
        .map((item) => ({
          ...item,
          percentage:
            totalFocusSeconds > 0
              ? Math.round((item.focusSeconds / totalFocusSeconds) * 10_000) / 100
              : 0,
        }));

      return {
        groupBy,
        totalFocusSeconds,
        items,
      };
    },

    async getHeatmap(userId: string, requestedEndDate?: string) {
      const timezone = await loadUserTimezone(userId);
      const endDate = requestedEndDate ?? getLocalDateInTimeZone(nowFn(), timezone);
      const startDate = addDaysToLocalDate(endDate, -364);

      const [allFocusRows, persistedFreezes] = await Promise.all([
        db
          .select()
          .from(focusSessions)
          .where(and(eq(focusSessions.userId, userId), eq(focusSessions.phase, 'focus'))),
        db.select().from(freezeDays).where(eq(freezeDays.userId, userId)),
      ]);

      const activeDays = [
        ...new Set(
          allFocusRows
            .filter((s) => s.outcome !== 'reset' && s.durationSeconds >= MIN_REWARD_SECONDS)
            .map((s) => s.localDate),
        ),
      ];
      const evaluated = evaluateStreaks({ activeDays, today: endDate });
      const freezeSet = new Set<string>([
        ...persistedFreezes.map((f) => f.day),
        ...evaluated.freezeDays,
      ]);

      const windowSessions = allFocusRows.filter(
        (s) => s.localDate >= startDate && s.localDate <= endDate,
      );
      const rewardsMap = await loadRewardsBySession(
        userId,
        windowSessions.map((s) => s.id),
      );

      const byDay = new Map<
        string,
        { focusSeconds: number; sessionCount: number; xp: string; coins: string }
      >();

      for (const s of windowSessions) {
        const entry = byDay.get(s.localDate) ?? {
          focusSeconds: 0,
          sessionCount: 0,
          xp: '0.0000',
          coins: '0.0000',
        };
        entry.focusSeconds += s.durationSeconds;
        if (s.outcome !== 'reset') {
          entry.sessionCount += 1;
        }
        const reward = rewardsMap.get(s.id);
        if (reward) {
          entry.xp = addDecimal4(entry.xp, reward.xp);
          entry.coins = addDecimal4(entry.coins, reward.coins);
        }
        byDay.set(s.localDate, entry);
      }

      const positiveFocusValues = [...byDay.values()]
        .map((v) => v.focusSeconds)
        .filter((sec) => sec > 0);
      const quartiles = computePersonalQuartiles(positiveFocusValues);

      const days: Array<{
        date: string;
        focusSeconds: number;
        level: number;
        isFreeze: boolean;
        sessionCount: number;
        xp: string;
        xpDisplay: string;
        coins: string;
        coinsDisplay: string;
      }> = [];

      for (let d = startDate; d <= endDate; d = addDaysToLocalDate(d, 1)) {
        const entry = byDay.get(d);
        const focusSeconds = entry?.focusSeconds ?? 0;
        const xp = entry?.xp ?? '0.0000';
        const coins = entry?.coins ?? '0.0000';

        days.push({
          date: d,
          focusSeconds,
          level: assignHeatmapLevel(focusSeconds, quartiles),
          isFreeze: freezeSet.has(d),
          sessionCount: entry?.sessionCount ?? 0,
          xp,
          xpDisplay: formatDisplayDecimal(xp),
          coins,
          coinsDisplay: formatDisplayDecimal(coins),
        });
      }

      return {
        startDate,
        endDate,
        quartiles,
        days,
      };
    },

    async getProductiveTimes(userId: string, from?: string, to?: string) {
      assertValidRange(from, to);
      const timezone = await loadUserTimezone(userId);

      const conditions: SQL[] = [
        eq(focusSessions.userId, userId),
        eq(focusSessions.phase, 'focus'),
      ];
      if (from) conditions.push(gte(focusSessions.localDate, from));
      if (to) conditions.push(lte(focusSessions.localDate, to));

      const rows = await db
        .select()
        .from(focusSessions)
        .where(and(...conditions));

      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: '2-digit',
        hourCycle: 'h23',
        weekday: 'short',
      });

      const byHour = Array.from({ length: 24 }, (_, hour) => ({
        hour,
        focusSeconds: 0,
        sessionCount: 0,
      }));
      const byDayOfWeek = Array.from({ length: 7 }, (_, idx) => ({
        dayOfWeek: idx + 1,
        focusSeconds: 0,
        sessionCount: 0,
      }));

      for (const s of rows) {
        if (s.outcome === 'reset') continue;
        const parts = formatter.formatToParts(s.startedAt);
        const hourRaw = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
        const hour = hourRaw === 24 ? 0 : hourRaw;
        const weekdayShort = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
        const dayOfWeek = WEEKDAY_TO_ISO[weekdayShort] ?? 1;

        const hourBucket = byHour[hour];
        if (hourBucket) {
          hourBucket.focusSeconds += s.durationSeconds;
          hourBucket.sessionCount += 1;
        }
        const dayBucket = byDayOfWeek[dayOfWeek - 1];
        if (dayBucket) {
          dayBucket.focusSeconds += s.durationSeconds;
          dayBucket.sessionCount += 1;
        }
      }

      return {
        byHour,
        byDayOfWeek,
      };
    },
  };
}

export type StatsService = ReturnType<typeof createStatsService>;
