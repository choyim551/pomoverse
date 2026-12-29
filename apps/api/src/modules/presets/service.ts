import { POMODORO_CLASSIC_PRESET } from '@pomoverse/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { presets } from '../../db/schema/index.ts';
import { ApiError } from '../../lib/errors.ts';

export interface PresetDto {
  id: string | null;
  isBuiltIn: boolean;
  name: string;
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  sessionsBeforeLongBreak: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface CreatePresetInput {
  name: string;
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  sessionsBeforeLongBreak?: number;
}

export interface UpdatePresetInput {
  name?: string;
  focusMinutes?: number;
  shortBreakMinutes?: number;
  longBreakMinutes?: number;
  sessionsBeforeLongBreak?: number;
}

function toDto(row: typeof presets.$inferSelect): PresetDto {
  return {
    id: row.id,
    isBuiltIn: false,
    name: row.name,
    focusMinutes: row.focusMinutes,
    shortBreakMinutes: row.shortBreakMinutes,
    longBreakMinutes: row.longBreakMinutes,
    sessionsBeforeLongBreak: row.sessionsBeforeLongBreak,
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
      message: 'Preset name must not be empty.',
      fields: { name: 'Must contain at least one non-whitespace character.' },
    });
  }
  return trimmed;
}

// Service managing the built-in Pomodoro Classic preset and user custom presets (FR-015).
export function createPresetsService(db: Database) {
  return {
    async listPresets(userId: string): Promise<{ items: PresetDto[] }> {
      const rows = await db
        .select()
        .from(presets)
        .where(eq(presets.userId, userId))
        .orderBy(asc(presets.createdAt));

      return {
        items: [{ ...POMODORO_CLASSIC_PRESET }, ...rows.map(toDto)],
      };
    },

    async createPreset(userId: string, input: CreatePresetInput): Promise<PresetDto> {
      const [created] = await db
        .insert(presets)
        .values({
          userId,
          name: requireTrimmedName(input.name),
          focusMinutes: input.focusMinutes,
          shortBreakMinutes: input.shortBreakMinutes,
          longBreakMinutes: input.longBreakMinutes,
          sessionsBeforeLongBreak: input.sessionsBeforeLongBreak ?? 4,
        })
        .returning();

      if (!created) {
        throw new ApiError({
          status: 500,
          code: 'INTERNAL_ERROR',
          message: 'Failed to create preset.',
        });
      }

      return toDto(created);
    },

    async updatePreset(
      userId: string,
      presetId: string,
      input: UpdatePresetInput,
    ): Promise<PresetDto> {
      const updates: Partial<typeof presets.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (input.name !== undefined) updates.name = requireTrimmedName(input.name);
      if (input.focusMinutes !== undefined) updates.focusMinutes = input.focusMinutes;
      if (input.shortBreakMinutes !== undefined)
        updates.shortBreakMinutes = input.shortBreakMinutes;
      if (input.longBreakMinutes !== undefined) updates.longBreakMinutes = input.longBreakMinutes;
      if (input.sessionsBeforeLongBreak !== undefined) {
        updates.sessionsBeforeLongBreak = input.sessionsBeforeLongBreak;
      }

      const [updated] = await db
        .update(presets)
        .set(updates)
        .where(and(eq(presets.id, presetId), eq(presets.userId, userId)))
        .returning();

      if (!updated) {
        throw new ApiError({
          status: 404,
          code: 'NOT_FOUND',
          message: 'Preset not found.',
        });
      }

      return toDto(updated);
    },

    async deletePreset(userId: string, presetId: string): Promise<void> {
      const deleted = await db
        .delete(presets)
        .where(and(eq(presets.id, presetId), eq(presets.userId, userId)))
        .returning({ id: presets.id });

      if (deleted.length === 0) {
        throw new ApiError({
          status: 404,
          code: 'NOT_FOUND',
          message: 'Preset not found.',
        });
      }
    },
  };
}

export type PresetsService = ReturnType<typeof createPresetsService>;
