import { Elysia, t } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema, IdParamSchema } from '../../lib/schemas.ts';
import {
  CreatePresetBodySchema,
  PresetListResponseSchema,
  PresetSchema,
  UpdatePresetBodySchema,
} from './schema.ts';

// Built-in and custom Pomodoro preset routes scoped to the authenticated user (FR-015).
export const presetsRoutes = new Elysia({ prefix: '/presets', tags: ['Presets'] })
  .get('/', () => notImplemented('GET /api/presets'), {
    response: {
      200: PresetListResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'List presets',
      description:
        'Returns built-in Pomodoro Classic (id: null) followed by user custom presets (FR-015).',
    },
  })
  .post('/', () => notImplemented('POST /api/presets'), {
    body: CreatePresetBodySchema,
    response: {
      201: PresetSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Create custom preset',
      description: 'Creates a named custom Pomodoro preset within PRD duration limits (FR-015).',
    },
  })
  .patch('/:id', () => notImplemented('PATCH /api/presets/:id'), {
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
  })
  .delete('/:id', () => notImplemented('DELETE /api/presets/:id'), {
    params: IdParamSchema,
    response: {
      204: t.Void(),
      ...CommonErrorResponses,
      404: ErrorResponseSchema,
    },
    detail: {
      summary: 'Delete custom preset',
      description: 'Deletes a custom preset. Active timer and history snapshots keep presetName.',
    },
  });
