import { Elysia, t } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema, IdParamSchema } from '../../lib/schemas.ts';
import { requireAuthUser } from '../auth/middleware.ts';
import {
  CreateLabelBodySchema,
  LabelListResponseSchema,
  LabelSchema,
  UpdateLabelBodySchema,
} from './schema.ts';
import type { LabelsService } from './service.ts';

// Focus label CRUD routes scoped to the authenticated user (FR-016).
export function createLabelsRoutes(service?: LabelsService) {
  return new Elysia({ prefix: '/labels', tags: ['Labels'] })
    .get(
      '/',
      async ({ request }) => {
        if (!service) return notImplemented('GET /api/labels');
        const user = requireAuthUser(request);
        return service.listLabels(user.id);
      },
      {
        response: {
          200: LabelListResponseSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'List labels',
          description: 'Returns all focus labels owned by the authenticated user (FR-016).',
        },
      },
    )
    .post(
      '/',
      async ({ body, request, set }) => {
        if (!service) return notImplemented('POST /api/labels');
        const user = requireAuthUser(request);
        set.status = 201;
        return service.createLabel(user.id, body);
      },
      {
        body: CreateLabelBodySchema,
        response: {
          201: LabelSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'Create label',
          description: 'Creates a focus label with a name and hex color (FR-016).',
        },
      },
    )
    .patch(
      '/:id',
      async ({ params, body, request }) => {
        if (!service) return notImplemented('PATCH /api/labels/:id');
        const user = requireAuthUser(request);
        return service.updateLabel(user.id, params.id, body);
      },
      {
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
      },
    )
    .delete(
      '/:id',
      async ({ params, request, set }) => {
        if (!service) return notImplemented('DELETE /api/labels/:id');
        const user = requireAuthUser(request);
        await service.deleteLabel(user.id, params.id);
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
          summary: 'Delete label',
          description:
            'Deletes a label; existing sessions and active timer move to "No label" (FR-016).',
        },
      },
    );
}

export const labelsRoutes = createLabelsRoutes();
