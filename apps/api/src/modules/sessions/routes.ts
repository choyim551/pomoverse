import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema, IdParamSchema } from '../../lib/schemas.ts';
import { requireAuthUser } from '../auth/middleware.ts';
import {
  SessionDetailResponseSchema,
  SessionListQuerySchema,
  SessionListResponseSchema,
} from './schema.ts';
import type { SessionsService } from './service.ts';

// Paginated focus/break session history and detail routes (FR-012).
export function createSessionsRoutes(service?: SessionsService) {
  return new Elysia({ prefix: '/sessions', tags: ['Sessions'] })
    .get(
      '/',
      async ({ query, request }) => {
        if (!service) return notImplemented('GET /api/sessions');
        const user = requireAuthUser(request);
        return service.listSessions(user.id, query);
      },
      {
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
      },
    )
    .get(
      '/:id',
      async ({ params, request }) => {
        if (!service) return notImplemented('GET /api/sessions/:id');
        const user = requireAuthUser(request);
        return service.getSessionById(user.id, params.id);
      },
      {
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
      },
    );
}

export const sessionsRoutes = createSessionsRoutes();
