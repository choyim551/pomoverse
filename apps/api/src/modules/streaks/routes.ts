import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses } from '../../lib/schemas.ts';
import { StreaksResponseSchema } from './schema.ts';

// Daily streak and weekly freeze allowance route evaluated in the user's IANA time zone (FR-010).
export const streaksRoutes = new Elysia({ prefix: '/streaks', tags: ['Streaks'] }).get(
  '/',
  () => notImplemented('GET /api/streaks'),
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
