import { Elysia, t } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema, IdParamSchema } from '../../lib/schemas.ts';
import { requireAuthUser } from '../auth/middleware.ts';
import {
  CreatePresetBodySchema,
  PresetListResponseSchema,
  PresetSchema,
  UpdatePresetBodySchema,
} from './schema.ts';
import type { PresetsService } from './service.ts';

// Built-in and custom Pomodoro preset routes scoped to the authenticated user (FR-015).
export function createPresetsRoutes(service?: PresetsService) {
  return new Elysia({ prefix: '/presets', tags: ['Presets'] })
    .get(
      '/',
      async ({ request }) => {
        if (!service) return notImplemented('GET /api/presets');
        const user = requireAuthUser(request);
        return service.listPresets(user.id);
      },
      {
        response: {
          200: PresetListResponseSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'List presets',
          description:
            'Returns built-in Pomodoro Classic (id: null) followed by user custom presets (FR-015).',
        },
      },
    )
    .post(
      '/',
      async ({ body, request, set }) => {
        if (!service) return notImplemented('POST /api/presets');
        const user = requireAuthUser(request);
        set.status = 201;
        return service.createPreset(user.id, body);
      },
      {
        body: CreatePresetBodySchema,
        response: {
          201: PresetSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'Create custom preset',
          description:
            'Creates a named custom Pomodoro preset within PRD duration limits (FR-015).',
        },
      },
    )
    .patch(
      '/:id',
      async ({ params, body, request }) => {
        if (!service) return notImplemented('PATCH /api/presets/:id');
        const user = requireAuthUser(request);
        return service.updatePreset(user.id, params.id, body);
      },
      {
        params: IdParamSchema,
        body: UpdatePresetBodySchema,
        response: {
          200: PresetSchema,
          ...CommonErrorResponses,
          404: ErrorResponseSchema,
        },
        detail: {
          summary: 'Update custom preset',
          description: 'Updates a custom preset; changes apply from the next session (FR-015).',
        },
      },
    )
    .delete(
      '/:id',
      async ({ params, request, set }) => {
        if (!service) return notImplemented('DELETE /api/presets/:id');
        const user = requireAuthUser(request);
        await service.deletePreset(user.id, params.id);
        set.status = 204;
      },
      {
        params: IdParamSchema,
        response: {
          204: t.Void(),
          ...CommonErrorResponses,
          404: ErrorResponseSchema,
        },
        detail: {
          summary: 'Delete custom preset',
          description:
            'Deletes a custom preset. Active timer and history snapshots keep presetName.',
        },
      },
    );
}

export const presetsRoutes = createPresetsRoutes();
