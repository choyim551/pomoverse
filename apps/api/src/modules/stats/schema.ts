import { t } from 'elysia';
import {
  DecimalStringSchema,
  DisplayDecimalStringSchema,
  HexColorSchema,
  LocalDateSchema,
  UuidSchema,
} from '../../lib/schemas.ts';

const TimeRangeBucketSchema = t.Object({
  focusSeconds: t.Integer({ minimum: 0 }),
  breakSeconds: t.Integer({ minimum: 0 }),
});

export const StatsSummaryResponseSchema = t.Object({
  totals: t.Object({
    today: TimeRangeBucketSchema,
    thisWeek: TimeRangeBucketSchema,
    thisMonth: TimeRangeBucketSchema,
    allTime: TimeRangeBucketSchema,
  }),
  outcomes: t.Object({
    completed: t.Integer({ minimum: 0 }),
    finishedEarly: t.Integer({ minimum: 0 }),
    skipped: t.Integer({ minimum: 0 }),
    reset: t.Integer({ minimum: 0 }),
    fullCycles: t.Integer({ minimum: 0 }),
  }),
  modes: t.Object({
    conventional: t.Object({
      focusSeconds: t.Integer({ minimum: 0 }),
      sessionCount: t.Integer({ minimum: 0 }),
    }),
    countUp: t.Object({
      focusSeconds: t.Integer({ minimum: 0 }),
      sessionCount: t.Integer({ minimum: 0 }),
    }),
  }),
  completedTasks: t.Integer({ minimum: 0 }),
});

export const StatsSeriesQuerySchema = t.Object({
  granularity: t.Union([t.Literal('daily'), t.Literal('weekly'), t.Literal('monthly')]),
  from: LocalDateSchema,
  to: LocalDateSchema,
});

export const StatsSeriesResponseSchema = t.Object({
  granularity: t.Union([t.Literal('daily'), t.Literal('weekly'), t.Literal('monthly')]),
  buckets: t.Array(
    t.Object({
      period: t.String(),
      focusSeconds: t.Integer({ minimum: 0 }),
      breakSeconds: t.Integer({ minimum: 0 }),
      sessionCount: t.Integer({ minimum: 0 }),
      xp: DecimalStringSchema,
      xpDisplay: DisplayDecimalStringSchema,
      coins: DecimalStringSchema,
      coinsDisplay: DisplayDecimalStringSchema,
    }),
  ),
});

export const StatsBreakdownQuerySchema = t.Object({
  groupBy: t.Union([t.Literal('label'), t.Literal('preset')]),
  from: t.Optional(LocalDateSchema),
  to: t.Optional(LocalDateSchema),
});

export const StatsBreakdownResponseSchema = t.Object({
  groupBy: t.Union([t.Literal('label'), t.Literal('preset')]),
  totalFocusSeconds: t.Integer({ minimum: 0 }),
  items: t.Array(
    t.Object({
      key: t.Nullable(t.Union([UuidSchema, t.String()])),
      name: t.String(),
      color: t.Optional(t.Nullable(HexColorSchema)),
      focusSeconds: t.Integer({ minimum: 0 }),
      sessionCount: t.Integer({ minimum: 0 }),
      percentage: t.Number({ minimum: 0, maximum: 100 }),
    }),
  ),
});

export const StatsHeatmapQuerySchema = t.Object({
  endDate: t.Optional(LocalDateSchema),
});

export const StatsHeatmapResponseSchema = t.Object({
  startDate: LocalDateSchema,
  endDate: LocalDateSchema,
  quartiles: t.Tuple([
    t.Integer({ minimum: 0 }),
    t.Integer({ minimum: 0 }),
    t.Integer({ minimum: 0 }),
  ]),
  days: t.Array(
    t.Object({
      date: LocalDateSchema,
      focusSeconds: t.Integer({ minimum: 0 }),
      level: t.Integer({ minimum: 0, maximum: 4 }),
      isFreeze: t.Boolean(),
      sessionCount: t.Integer({ minimum: 0 }),
      xp: DecimalStringSchema,
      xpDisplay: DisplayDecimalStringSchema,
      coins: DecimalStringSchema,
      coinsDisplay: DisplayDecimalStringSchema,
    }),
  ),
});

export const StatsProductiveTimesQuerySchema = t.Object({
  from: t.Optional(LocalDateSchema),
  to: t.Optional(LocalDateSchema),
});

export const StatsProductiveTimesResponseSchema = t.Object({
  byHour: t.Array(
    t.Object({
      hour: t.Integer({ minimum: 0, maximum: 23 }),
      focusSeconds: t.Integer({ minimum: 0 }),
      sessionCount: t.Integer({ minimum: 0 }),
    }),
  ),
  byDayOfWeek: t.Array(
    t.Object({
      dayOfWeek: t.Integer({ minimum: 1, maximum: 7, description: '1 = Monday, 7 = Sunday' }),
      focusSeconds: t.Integer({ minimum: 0 }),
      sessionCount: t.Integer({ minimum: 0 }),
    }),
  ),
});
