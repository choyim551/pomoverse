import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema, IdParamSchema } from '../../lib/schemas.ts';
import {
  SessionDetailResponseSchema,
  SessionListQuerySchema,
  SessionListResponseSchema,
} from './schema.ts';

// Paginated focus/break session history and detail routes (FR-012).
export const sessionsRoutes = new Elysia({ prefix: '/sessions', tags: ['Sessions'] })
  .get('/', () => notImplemented('GET /api/sessions'), {
    query: SessionListQuerySchema,
    response: {
      200: SessionListResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'List focus and break sessions',
      description:
        'Returns paginated session history filterable by local date range, mode, phase, outcome, labelId, and presetName (FR-012).',
    },
  })
  .get('/:id', () => notImplemented('GET /api/sessions/:id'), {
    params: IdParamSchema,
    response: {
      200: SessionDetailResponseSchema,
      ...CommonErrorResponses,
      404: ErrorResponseSchema,
    },
    detail: {
      summary: 'Get session details',
      description:
        'Returns a single session with attached tasks, rewards, and triggered level-ups.',
    },
  });
