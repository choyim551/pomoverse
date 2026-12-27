import { t } from 'elysia';
import { IsoTimestampSchema, UuidSchema } from '../../lib/schemas.ts';

export const TaskSchema = t.Object({
  id: UuidSchema,
  title: t.String({ minLength: 1, maxLength: 200 }),
  completedAt: t.Nullable(IsoTimestampSchema),
  createdAt: IsoTimestampSchema,
  updatedAt: IsoTimestampSchema,
});

export const TaskListQuerySchema = t.Object({
  status: t.Optional(
    t.Union([t.Literal('active'), t.Literal('completed'), t.Literal('all')], {
      default: 'active',
    }),
  ),
});

export const TaskListResponseSchema = t.Object({
  items: t.Array(TaskSchema),
});

export const CreateTaskBodySchema = t.Object({
  title: t.String({ minLength: 1, maxLength: 200 }),
});

export const UpdateTaskBodySchema = t.Object({
  title: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
  completed: t.Optional(t.Boolean()),
});
