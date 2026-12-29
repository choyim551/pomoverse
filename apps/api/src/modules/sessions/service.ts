import { addDecimal4, formatDisplayDecimal } from '@pomoverse/shared';
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import {
  focusSessions,
  labels,
  levelEvents,
  rewardEvents,
  sessionTasks,
  tasks,
} from '../../db/schema/index.ts';
import { ApiError } from '../../lib/errors.ts';

export interface SessionListFilters {
  page?: number;
  limit?: number;
  from?: string;
  to?: string;
  mode?: 'conventional' | 'count_up';
  phase?: 'focus' | 'short_break' | 'long_break' | 'break';
  outcome?: 'completed' | 'finished_early' | 'skipped' | 'reset';
  labelId?: string;
  presetName?: string;
}

export interface SessionSummaryDto {
  id: string;
  segmentId: string;
  cycleId: string | null;
  mode: 'conventional' | 'count_up';
  phase: 'focus' | 'short_break' | 'long_break' | 'break';
  outcome: 'completed' | 'finished_early' | 'skipped' | 'reset';
  durationSeconds: number;
  ratio: number | null;
  label: { id: string; name: string; color: string } | null;
  presetName: string | null;
  xp: string;
  xpDisplay: string;
  coins: string;
  coinsDisplay: string;
  startedAt: string;
  endedAt: string;
  localDate: string;
}

export interface SessionDetailDto extends SessionSummaryDto {
  tasks: Array<{
    id: string;
    title: string;
    completedAt: string | null;
  }>;
  levelUps: Array<{
    id: string;
    level: number;
    reachedAt: string;
  }>;
}

// Service querying paginated focus/break session history and single-session details (FR-012).
export function createSessionsService(db: Database) {
  async function loadRewardsBySessionIds(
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
      const current = map.get(row.sessionId) ?? { xp: '0.0000', coins: '0.0000' };
      map.set(row.sessionId, {
        xp: addDecimal4(current.xp, row.xp),
        coins: addDecimal4(current.coins, row.coins),
      });
    }

    return map;
  }

  function toSummaryDto(
    row: typeof focusSessions.$inferSelect,
    labelRow: { id: string; name: string; color: string } | null,
    rewardTotals: { xp: string; coins: string } | undefined,
  ): SessionSummaryDto {
    const xp = rewardTotals?.xp ?? '0.0000';
    const coins = rewardTotals?.coins ?? '0.0000';

    return {
      id: row.id,
      segmentId: row.segmentId,
      cycleId: row.cycleId,
      mode: row.mode,
      phase: row.phase,
      outcome: row.outcome,
      durationSeconds: row.durationSeconds,
      ratio: row.ratio,
      label: labelRow,
      presetName: row.presetName,
      xp,
      xpDisplay: formatDisplayDecimal(xp),
      coins,
      coinsDisplay: formatDisplayDecimal(coins),
      startedAt: row.startedAt.toISOString(),
      endedAt: row.endedAt.toISOString(),
      localDate: row.localDate,
    };
  }

  return {
    async listSessions(userId: string, filters: SessionListFilters = {}) {
      if (filters.from && filters.to && filters.from > filters.to) {
        throw new ApiError({
          status: 400,
          code: 'VALIDATION_ERROR',
          message: 'Query parameter "from" must not be after "to".',
        });
      }

      const safePage = Math.max(1, Math.floor(filters.page ?? 1));
      const safeLimit = Math.min(100, Math.max(1, Math.floor(filters.limit ?? 20)));
      const offset = (safePage - 1) * safeLimit;

      const conditions: SQL[] = [eq(focusSessions.userId, userId)];
      if (filters.from) conditions.push(gte(focusSessions.localDate, filters.from));
      if (filters.to) conditions.push(lte(focusSessions.localDate, filters.to));
      if (filters.mode) conditions.push(eq(focusSessions.mode, filters.mode));
      if (filters.phase) conditions.push(eq(focusSessions.phase, filters.phase));
      if (filters.outcome) conditions.push(eq(focusSessions.outcome, filters.outcome));
      if (filters.labelId === 'none') {
        conditions.push(isNull(focusSessions.labelId));
      } else if (filters.labelId) {
        conditions.push(eq(focusSessions.labelId, filters.labelId));
      }
      if (filters.presetName) {
        conditions.push(eq(focusSessions.presetName, filters.presetName));
      }

      const whereClause = and(...conditions);

      const [[totalRow], rows] = await Promise.all([
        db.select({ count: count() }).from(focusSessions).where(whereClause),
        db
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
          .where(whereClause)
          .orderBy(desc(focusSessions.endedAt), desc(focusSessions.createdAt))
          .limit(safeLimit)
          .offset(offset),
      ]);

      const rewardsMap = await loadRewardsBySessionIds(
        userId,
        rows.map((r) => r.session.id),
      );

      const total = Number(totalRow?.count ?? 0);
      return {
        items: rows.map((r) =>
          toSummaryDto(r.session, r.label?.id ? r.label : null, rewardsMap.get(r.session.id)),
        ),
        pagination: {
          page: safePage,
          limit: safeLimit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / safeLimit),
        },
      };
    },

    async getSessionById(userId: string, sessionId: string): Promise<SessionDetailDto> {
      const [found] = await db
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
        .where(and(eq(focusSessions.id, sessionId), eq(focusSessions.userId, userId)));

      if (!found) {
        throw new ApiError({
          status: 404,
          code: 'NOT_FOUND',
          message: 'Session not found.',
        });
      }

      const [rewardsMap, taskRows, levelRows] = await Promise.all([
        loadRewardsBySessionIds(userId, [sessionId]),
        db
          .select({
            id: tasks.id,
            title: tasks.title,
            completedAt: tasks.completedAt,
          })
          .from(sessionTasks)
          .innerJoin(tasks, eq(sessionTasks.taskId, tasks.id))
          .where(eq(sessionTasks.sessionId, sessionId))
          .orderBy(asc(tasks.createdAt)),
        db
          .select({
            id: levelEvents.id,
            level: levelEvents.level,
            reachedAt: levelEvents.reachedAt,
          })
          .from(levelEvents)
          .where(and(eq(levelEvents.userId, userId), eq(levelEvents.sessionId, sessionId)))
          .orderBy(asc(levelEvents.level)),
      ]);

      const summary = toSummaryDto(
        found.session,
        found.label?.id ? found.label : null,
        rewardsMap.get(sessionId),
      );

      return {
        ...summary,
        tasks: taskRows.map((task) => ({
          id: task.id,
          title: task.title,
          completedAt: task.completedAt ? task.completedAt.toISOString() : null,
        })),
        levelUps: levelRows.map((lvl) => ({
          id: lvl.id,
          level: lvl.level,
          reachedAt: lvl.reachedAt.toISOString(),
        })),
      };
    },
  };
}

export type SessionsService = ReturnType<typeof createSessionsService>;
