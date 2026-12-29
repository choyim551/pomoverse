import { Elysia, t } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema, IdParamSchema } from '../../lib/schemas.ts';
import { requireAuthUser } from '../auth/middleware.ts';
import {
  CreateTaskBodySchema,
  TaskListQuerySchema,
  TaskListResponseSchema,
  TaskSchema,
  UpdateTaskBodySchema,
} from './schema.ts';
import type { TasksService } from './service.ts';

// User task list CRUD and soft-delete routes (FR-017).
export function createTasksRoutes(service?: TasksService) {
  return new Elysia({ prefix: '/tasks', tags: ['Tasks'] })
    .get(
      '/',
      async ({ query, request }) => {
        if (!service) return notImplemented('GET /api/tasks');
        const user = requireAuthUser(request);
        return service.listTasks(user.id, query.status ?? 'active');
      },
      {
        query: TaskListQuerySchema,
        response: {
          200: TaskListResponseSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'List tasks',
          description: 'Lists non-deleted tasks filtered by completion status (FR-017).',
        },
      },
    )
    .post(
      '/',
      async ({ body, request, set }) => {
        if (!service) return notImplemented('POST /api/tasks');
        const user = requireAuthUser(request);
        set.status = 201;
        return service.createTask(user.id, body.title);
      },
      {
        body: CreateTaskBodySchema,
        response: {
          201: TaskSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'Create task',
          description: 'Creates a task item (FR-017).',
        },
      },
    )
    .patch(
      '/:id',
      async ({ params, body, request }) => {
        if (!service) return notImplemented('PATCH /api/tasks/:id');
        const user = requireAuthUser(request);
        return service.updateTask(user.id, params.id, body);
      },
      {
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
      },
    )
    .delete(
      '/:id',
      async ({ params, request, set }) => {
        if (!service) return notImplemented('DELETE /api/tasks/:id');
        const user = requireAuthUser(request);
        await service.deleteTask(user.id, params.id);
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
          summary: 'Soft-delete task',
          description:
            'Soft-deletes a task so it is hidden from the list and timer while preserving completed counts (FR-017).',
        },
      },
    );
}

export const tasksRoutes = createTasksRoutes();
