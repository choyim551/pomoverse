import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { tasks, timerStateTasks } from '../../db/schema/index.ts';
import { ApiError } from '../../lib/errors.ts';

export type TaskStatusFilter = 'active' | 'completed' | 'all';

export interface TaskDto {
  id: string;
  title: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateTaskInput {
  title?: string;
  completed?: boolean;
}

function toDto(row: typeof tasks.$inferSelect): TaskDto {
  return {
    id: row.id,
    title: row.title,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function requireTrimmedTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length === 0) {
    throw new ApiError({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Task title must not be empty.',
      fields: { title: 'Must contain at least one non-whitespace character.' },
    });
  }
  return trimmed;
}

// Service managing user tasks with completion toggling and soft deletion (FR-017).
export function createTasksService(db: Database) {
  return {
    async listTasks(
      userId: string,
      status: TaskStatusFilter = 'active',
    ): Promise<{ items: TaskDto[] }> {
      const conditions = [eq(tasks.userId, userId), isNull(tasks.deletedAt)];
      if (status === 'active') {
        conditions.push(isNull(tasks.completedAt));
      } else if (status === 'completed') {
        conditions.push(isNotNull(tasks.completedAt));
      }

      const rows = await db
        .select()
        .from(tasks)
        .where(and(...conditions))
        .orderBy(asc(tasks.createdAt));

      return { items: rows.map(toDto) };
    },

    async createTask(userId: string, title: string): Promise<TaskDto> {
      const [created] = await db
        .insert(tasks)
        .values({
          userId,
          title: requireTrimmedTitle(title),
        })
        .returning();

      if (!created) {
        throw new ApiError({
          status: 500,
          code: 'INTERNAL_ERROR',
          message: 'Failed to create task.',
        });
      }

      return toDto(created);
    },

    async updateTask(userId: string, taskId: string, input: UpdateTaskInput): Promise<TaskDto> {
      const [existing] = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId), isNull(tasks.deletedAt)));

      if (!existing) {
        throw new ApiError({
          status: 404,
          code: 'NOT_FOUND',
          message: 'Task not found.',
        });
      }

      const now = new Date();
      const updates: Partial<typeof tasks.$inferInsert> = {
        updatedAt: now,
      };
      if (input.title !== undefined) updates.title = requireTrimmedTitle(input.title);
      if (input.completed !== undefined) {
        updates.completedAt = input.completed ? (existing.completedAt ?? now) : null;
      }

      const [updated] = await db
        .update(tasks)
        .set(updates)
        .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId), isNull(tasks.deletedAt)))
        .returning();

      if (!updated) {
        throw new ApiError({
          status: 404,
          code: 'NOT_FOUND',
          message: 'Task not found.',
        });
      }

      return toDto(updated);
    },

    async deleteTask(userId: string, taskId: string): Promise<void> {
      await db.transaction(async (tx) => {
        const now = new Date();
        const deleted = await tx
          .update(tasks)
          .set({ deletedAt: now, updatedAt: now })
          .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId), isNull(tasks.deletedAt)))
          .returning({ id: tasks.id });

        if (deleted.length === 0) {
          throw new ApiError({
            status: 404,
            code: 'NOT_FOUND',
            message: 'Task not found.',
          });
        }

        // Remove the soft-deleted task from the active timer while keeping historical session links.
        await tx
          .delete(timerStateTasks)
          .where(and(eq(timerStateTasks.userId, userId), eq(timerStateTasks.taskId, taskId)));
      });
    },
  };
}

export type TasksService = ReturnType<typeof createTasksService>;
