import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses } from '../../lib/schemas.ts';
import {
  LevelEventListQuerySchema,
  LevelEventListResponseSchema,
  RewardsSummaryResponseSchema,
} from './schema.ts';

// XP, level progress, coin summary, and level-up history routes (FR-007 to FR-009, FR-013).
export const rewardsRoutes = new Elysia({ prefix: '/rewards', tags: ['Rewards'] })
  .get('/summary', () => notImplemented('GET /api/rewards/summary'), {
    response: {
      200: RewardsSummaryResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Get XP, level, and coin summary',
      description:
        'Returns current level, progress toward next level, XP breakdown, and total coins (FR-007–FR-009, FR-013).',
    },
  })
  .get('/level-events', () => notImplemented('GET /api/rewards/level-events'), {
    query: LevelEventListQuerySchema,
    response: {
      200: LevelEventListResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'List level-up history',
      description: 'Returns paginated level-up milestones (FR-013).',
    },
  });
