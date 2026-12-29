import { Elysia, t } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema, IdParamSchema } from '../../lib/schemas.ts';
import {
  CreateTaskBodySchema,
  TaskListQuerySchema,
  TaskListResponseSchema,
  TaskSchema,
  UpdateTaskBodySchema,
} from './schema.ts';

// User task list CRUD and soft-delete routes (FR-017).
export const tasksRoutes = new Elysia({ prefix: '/tasks', tags: ['Tasks'] })
  .get('/', () => notImplemented('GET /api/tasks'), {
    query: TaskListQuerySchema,
    response: {
      200: TaskListResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'List tasks',
      description: 'Lists non-deleted tasks filtered by completion status (FR-017).',
    },
  })
  .post('/', () => notImplemented('POST /api/tasks'), {
    body: CreateTaskBodySchema,
    response: {
      201: TaskSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Create task',
      description: 'Creates a task item (FR-017).',
    },
  })
  .patch('/:id', () => notImplemented('PATCH /api/tasks/:id'), {
    params: IdParamSchema,
    body: UpdateTaskBodySchema,
    response: {
      200: TaskSchema,
      ...CommonErrorResponses,
      404: ErrorResponseSchema,
    },
    detail: {
      summary: 'Update or check off task',
      description: 'Updates task title or toggles completed state (FR-017).',
    },
  })
  .delete('/:id', () => notImplemented('DELETE /api/tasks/:id'), {
    params: IdParamSchema,
    response: {
      204: t.Void(),
      ...CommonErrorResponses,
      404: ErrorResponseSchema,
    },
    detail: {
      summary: 'Soft-delete task',
      description:
        'Soft-deletes a task so it is hidden from the list and timer while preserving completed counts (FR-017).',
    },
  });
