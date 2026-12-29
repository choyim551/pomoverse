import { addDecimal4, formatDisplayDecimal, getLevelProgress } from '@pomoverse/shared';
import { count, desc, eq, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { levelEvents, rewardEvents } from '../../db/schema/index.ts';

export interface RewardsSummaryDto {
  level: number;
  totalXp: string;
  totalXpDisplay: string;
  sessionXp: string;
  sessionXpDisplay: string;
  cycleBonusXp: string;
  cycleBonusXpDisplay: string;
  currentLevelXp: string;
  nextLevelRequiredXp: string;
  xpToNextLevel: string;
  xpToNextLevelDisplay: string;
  progressRatio: number;
  totalCoins: string;
  totalCoinsDisplay: string;
}

export interface LevelEventItemDto {
  id: string;
  level: number;
  sessionId: string;
  reachedAt: string;
}

export interface LevelEventListResult {
  items: LevelEventItemDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// Service aggregating XP, level progress, coins, and level-up history from exact numeric(12,4) rows (FR-007 to FR-009, FR-013).
export function createRewardsService(db: Database) {
  return {
    async getSummary(userId: string): Promise<RewardsSummaryDto> {
      const [agg] = await db
        .select({
          sessionXp: sql<string>`COALESCE(SUM(CASE WHEN ${rewardEvents.source} = 'session' THEN ${rewardEvents.xp} ELSE 0 END), 0)::numeric(12,4)::text`,
          cycleBonusXp: sql<string>`COALESCE(SUM(CASE WHEN ${rewardEvents.source} = 'cycle_bonus' THEN ${rewardEvents.xp} ELSE 0 END), 0)::numeric(12,4)::text`,
          totalCoins: sql<string>`COALESCE(SUM(${rewardEvents.coins}), 0)::numeric(12,4)::text`,
        })
        .from(rewardEvents)
        .where(eq(rewardEvents.userId, userId));

      const sessionXp = agg?.sessionXp ?? '0.0000';
      const cycleBonusXp = agg?.cycleBonusXp ?? '0.0000';
      const totalXp = addDecimal4(sessionXp, cycleBonusXp);
      const totalCoins = agg?.totalCoins ?? '0.0000';
      const progress = getLevelProgress(totalXp);

      return {
        level: progress.level,
        totalXp,
        totalXpDisplay: formatDisplayDecimal(totalXp),
        sessionXp,
        sessionXpDisplay: formatDisplayDecimal(sessionXp),
        cycleBonusXp,
        cycleBonusXpDisplay: formatDisplayDecimal(cycleBonusXp),
        currentLevelXp: progress.xpIntoLevel,
        nextLevelRequiredXp: `${progress.nextLevelRequiredXp}.0000`,
        xpToNextLevel: progress.xpRemaining,
        xpToNextLevelDisplay: formatDisplayDecimal(progress.xpRemaining),
        progressRatio: Math.min(1, Math.max(0, progress.progressPercent / 100)),
        totalCoins,
        totalCoinsDisplay: formatDisplayDecimal(totalCoins),
      };
    },

    async listLevelEvents(userId: string, page = 1, limit = 20): Promise<LevelEventListResult> {
      const safePage = Math.max(1, Math.floor(page));
      const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
      const offset = (safePage - 1) * safeLimit;

      const [[totalRow], rows] = await Promise.all([
        db.select({ count: count() }).from(levelEvents).where(eq(levelEvents.userId, userId)),
        db
          .select()
          .from(levelEvents)
          .where(eq(levelEvents.userId, userId))
          .orderBy(desc(levelEvents.reachedAt), desc(levelEvents.level))
          .limit(safeLimit)
          .offset(offset),
      ]);

      const total = Number(totalRow?.count ?? 0);
      return {
        items: rows.map((row) => ({
          id: row.id,
          level: row.level,
          sessionId: row.sessionId,
          reachedAt: row.reachedAt.toISOString(),
        })),
        pagination: {
          page: safePage,
          limit: safeLimit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / safeLimit),
        },
      };
    },
  };
}

export type RewardsService = ReturnType<typeof createRewardsService>;
