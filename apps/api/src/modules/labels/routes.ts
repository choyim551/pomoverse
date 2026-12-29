import { Elysia, t } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema, IdParamSchema } from '../../lib/schemas.ts';
import {
  CreateLabelBodySchema,
  LabelListResponseSchema,
  LabelSchema,
  UpdateLabelBodySchema,
} from './schema.ts';

// Focus label CRUD routes scoped to the authenticated user (FR-016).
export const labelsRoutes = new Elysia({ prefix: '/labels', tags: ['Labels'] })
  .get('/', () => notImplemented('GET /api/labels'), {
    response: {
      200: LabelListResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'List labels',
      description: 'Returns all focus labels owned by the authenticated user (FR-016).',
    },
  })
  .post('/', () => notImplemented('POST /api/labels'), {
    body: CreateLabelBodySchema,
    response: {
      201: LabelSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Create label',
      description: 'Creates a focus label with a name and hex color (FR-016).',
    },
  })
  .patch('/:id', () => notImplemented('PATCH /api/labels/:id'), {
    params: IdParamSchema,
    body: UpdateLabelBodySchema,
    response: {
      200: LabelSchema,
      ...CommonErrorResponses,
      404: ErrorResponseSchema,
    },
    detail: {
      summary: 'Update label',
      description: 'Updates a label name or color (FR-016).',
    },
  })
  .delete('/:id', () => notImplemented('DELETE /api/labels/:id'), {
    params: IdParamSchema,
    response: {
      204: t.Void(),
      ...CommonErrorResponses,
      404: ErrorResponseSchema,
    },
    detail: {
      summary: 'Delete label',
      description:
        'Deletes a label; existing sessions and active timer move to "No label" (FR-016).',
    },
  });
