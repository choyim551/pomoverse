import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses } from '../../lib/schemas.ts';
import { UpdateSettingsBodySchema, UserSettingsSchema } from './schema.ts';

// User preferences and theme settings routes (FR-014, FR-015).
export const settingsRoutes = new Elysia({ prefix: '/settings', tags: ['Settings'] })
  .get('/', () => notImplemented('GET /api/settings'), {
    response: {
      200: UserSettingsSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Get user settings',
      description: 'Returns Pomodoro preferences and theme settings for the authenticated user.',
    },
  })
  .patch('/', () => notImplemented('PATCH /api/settings'), {
    body: UpdateSettingsBodySchema,
    response: {
      200: UserSettingsSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Update user settings',
      description:
        'Partially updates theme, IANA time zone, auto-start flags, or last timer settings.',
    },
  });
