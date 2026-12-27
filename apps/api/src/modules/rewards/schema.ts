import { t } from 'elysia';
import {
  DecimalStringSchema,
  DisplayDecimalStringSchema,
  IsoTimestampSchema,
  PaginationMetaSchema,
  PaginationQuerySchema,
  UuidSchema,
} from '../../lib/schemas.ts';

export const RewardsSummaryResponseSchema = t.Object({
  level: t.Integer({ minimum: 1 }),
  totalXp: DecimalStringSchema,
  totalXpDisplay: DisplayDecimalStringSchema,
  sessionXp: DecimalStringSchema,
  sessionXpDisplay: DisplayDecimalStringSchema,
  cycleBonusXp: DecimalStringSchema,
  cycleBonusXpDisplay: DisplayDecimalStringSchema,
  currentLevelXp: DecimalStringSchema,
  nextLevelRequiredXp: DecimalStringSchema,
  xpToNextLevel: DecimalStringSchema,
  xpToNextLevelDisplay: DisplayDecimalStringSchema,
  progressRatio: t.Number({ minimum: 0, maximum: 1 }),
  totalCoins: DecimalStringSchema,
  totalCoinsDisplay: DisplayDecimalStringSchema,
});

export const LevelEventListQuerySchema = PaginationQuerySchema;

export const LevelEventListResponseSchema = t.Object({
  items: t.Array(
    t.Object({
      id: UuidSchema,
      level: t.Integer({ minimum: 2 }),
      sessionId: UuidSchema,
      reachedAt: IsoTimestampSchema,
    }),
  ),
  pagination: PaginationMetaSchema,
});
