import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses } from '../../lib/schemas.ts';
import {
  StatsBreakdownQuerySchema,
  StatsBreakdownResponseSchema,
  StatsHeatmapQuerySchema,
  StatsHeatmapResponseSchema,
  StatsProductiveTimesQuerySchema,
  StatsProductiveTimesResponseSchema,
  StatsSeriesQuerySchema,
  StatsSeriesResponseSchema,
  StatsSummaryResponseSchema,
} from './schema.ts';

// Dashboard analytics routes: summaries, time series, breakdowns, heatmap, and productive times (FR-011, FR-012).
export const statsRoutes = new Elysia({ prefix: '/stats', tags: ['Stats'] })
  .get('/summary', () => notImplemented('GET /api/stats/summary'), {
    response: {
      200: StatsSummaryResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Get focus statistics summary',
      description:
        'Returns focus/break totals (today, this week, this month, all time), outcome counts, full cycles, mode comparison, and completed task count (FR-012).',
    },
  })
  .get('/series', () => notImplemented('GET /api/stats/series'), {
    query: StatsSeriesQuerySchema,
    response: {
      200: StatsSeriesResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Get time-series focus and reward charts',
      description:
        'Returns daily, weekly, or monthly buckets for focus, break, XP, and coins (FR-012, FR-013).',
    },
  })
  .get('/breakdown', () => notImplemented('GET /api/stats/breakdown'), {
    query: StatsBreakdownQuerySchema,
    response: {
      200: StatsBreakdownResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Get focus breakdown by label or preset',
      description: 'Groups focus time by label (including "No label") or preset name (FR-012).',
    },
  })
  .get('/heatmap', () => notImplemented('GET /api/stats/heatmap'), {
    query: StatsHeatmapQuerySchema,
    response: {
      200: StatsHeatmapResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Get 12-month activity heatmap',
      description:
        'Returns 12 months of daily focus totals, personal quartile levels (0..4), freeze flags, sessions, XP, and coins (FR-011).',
    },
  })
  .get('/productive-times', () => notImplemented('GET /api/stats/productive-times'), {
    query: StatsProductiveTimesQuerySchema,
    response: {
      200: StatsProductiveTimesResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Get most productive hours and days',
      description:
        'Aggregates focus time by hour of day and day of week in the user IANA time zone (FR-012).',
    },
  });
