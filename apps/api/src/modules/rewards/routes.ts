import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses } from '../../lib/schemas.ts';
import { requireAuthUser } from '../auth/middleware.ts';
import {
  LevelEventListQuerySchema,
  LevelEventListResponseSchema,
  RewardsSummaryResponseSchema,
} from './schema.ts';
import type { RewardsService } from './service.ts';

// XP, level progress, coin summary, and level-up history routes (FR-007 to FR-009, FR-013).
export function createRewardsRoutes(service?: RewardsService) {
  return new Elysia({ prefix: '/rewards', tags: ['Rewards'] })
    .get(
      '/summary',
      async ({ request }) => {
        if (!service) return notImplemented('GET /api/rewards/summary');
        const user = requireAuthUser(request);
        return service.getSummary(user.id);
      },
      {
        response: {
          200: RewardsSummaryResponseSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'Get XP, level, and coin summary',
          description:
            'Returns current level, progress toward next level, XP breakdown, and total coins (FR-007–FR-009, FR-013).',
        },
      },
    )
    .get(
      '/level-events',
      async ({ query, request }) => {
        if (!service) return notImplemented('GET /api/rewards/level-events');
        const user = requireAuthUser(request);
        return service.listLevelEvents(user.id, query.page ?? 1, query.limit ?? 20);
      },
      {
        query: LevelEventListQuerySchema,
        response: {
          200: LevelEventListResponseSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'List level-up history',
          description: 'Returns paginated level-up milestones (FR-013).',
        },
      },
    );
}

export const rewardsRoutes = createRewardsRoutes();
