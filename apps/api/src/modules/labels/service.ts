import { and, asc, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { labels } from '../../db/schema/index.ts';
import { ApiError } from '../../lib/errors.ts';

export interface LabelDto {
  id: string;
  name: string;
  color: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateLabelInput {
  name: string;
  color: string;
}

export interface UpdateLabelInput {
  name?: string;
  color?: string;
}

function toDto(row: typeof labels.$inferSelect): LabelDto {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function requireTrimmedName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new ApiError({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Label name must not be empty.',
      fields: { name: 'Must contain at least one non-whitespace character.' },
    });
  }
  return trimmed;
}

// Service managing user focus labels; deletion sets labelId to null on sessions and active timer (FR-016).
export function createLabelsService(db: Database) {
  return {
    async listLabels(userId: string): Promise<{ items: LabelDto[] }> {
      const rows = await db
        .select()
        .from(labels)
        .where(eq(labels.userId, userId))
        .orderBy(asc(labels.createdAt));

      return { items: rows.map(toDto) };
    },

    async createLabel(userId: string, input: CreateLabelInput): Promise<LabelDto> {
      const [created] = await db
        .insert(labels)
        .values({
          userId,
          name: requireTrimmedName(input.name),
          color: input.color.toUpperCase(),
        })
        .returning();

      if (!created) {
        throw new ApiError({
          status: 500,
          code: 'INTERNAL_ERROR',
          message: 'Failed to create label.',
        });
      }

      return toDto(created);
    },

    async updateLabel(userId: string, labelId: string, input: UpdateLabelInput): Promise<LabelDto> {
      const updates: Partial<typeof labels.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (input.name !== undefined) updates.name = requireTrimmedName(input.name);
      if (input.color !== undefined) updates.color = input.color.toUpperCase();

      const [updated] = await db
        .update(labels)
        .set(updates)
        .where(and(eq(labels.id, labelId), eq(labels.userId, userId)))
        .returning();

      if (!updated) {
        throw new ApiError({
          status: 404,
          code: 'NOT_FOUND',
          message: 'Label not found.',
        });
      }

      return toDto(updated);
    },

    async deleteLabel(userId: string, labelId: string): Promise<void> {
      const deleted = await db
        .delete(labels)
        .where(and(eq(labels.id, labelId), eq(labels.userId, userId)))
        .returning({ id: labels.id });

      if (deleted.length === 0) {
        throw new ApiError({
          status: 404,
          code: 'NOT_FOUND',
          message: 'Label not found.',
        });
      }
    },
  };
}

export type LabelsService = ReturnType<typeof createLabelsService>;
