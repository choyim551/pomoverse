import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses } from '../../lib/schemas.ts';
import { requireAuthUser } from '../auth/middleware.ts';
import { UpdateSettingsBodySchema, UserSettingsSchema } from './schema.ts';
import type { SettingsService } from './service.ts';

// User preferences and theme settings routes (FR-014, FR-015).
export function createSettingsRoutes(service?: SettingsService) {
  return new Elysia({ prefix: '/settings', tags: ['Settings'] })
    .get(
      '/',
      async ({ request }) => {
        if (!service) return notImplemented('GET /api/settings');
        const user = requireAuthUser(request);
        return service.getSettings(user.id);
      },
      {
        response: {
          200: UserSettingsSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'Get user settings',
          description:
            'Returns Pomodoro preferences and theme settings for the authenticated user.',
        },
      },
    )
    .patch(
      '/',
      async ({ body, request }) => {
        if (!service) return notImplemented('PATCH /api/settings');
        const user = requireAuthUser(request);
        return service.updateSettings(user.id, body);
      },
      {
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
      },
    );
}

export const settingsRoutes = createSettingsRoutes();
