import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses } from '../../lib/schemas.ts';
import { requireAuthUser } from '../auth/middleware.ts';
import { StreaksResponseSchema } from './schema.ts';
import type { StreaksService } from './service.ts';

// Daily streak and weekly freeze allowance route evaluated in the user's IANA time zone (FR-010).
export function createStreaksRoutes(service?: StreaksService) {
  return new Elysia({ prefix: '/streaks', tags: ['Streaks'] }).get(
    '/',
    async ({ request }) => {
      if (!service) return notImplemented('GET /api/streaks');
      const user = requireAuthUser(request);
      return service.getStreaks(user.id);
    },
    {
      response: {
        200: StreaksResponseSchema,
        ...CommonErrorResponses,
      },
      detail: {
        summary: 'Get streak and freeze status',
        description:
          'Evaluates missed days and automatic weekly freezes (2 per Monday–Sunday week) in the user IANA time zone (FR-010).',
      },
    },
  );
}

export const streaksRoutes = createStreaksRoutes();
