import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { presets, userSettings } from '../../db/schema/index.ts';
import { ApiError } from '../../lib/errors.ts';

export interface UserSettingsDto {
  theme: 'light' | 'dark' | 'system';
  timezone: string;
  autoStartBreak: boolean;
  autoStartFocus: boolean;
  lastMode: 'conventional' | 'count_up';
  lastPresetId: string | null;
  lastRatio: number;
  updatedAt: string;
}

export interface UpdateSettingsInput {
  theme?: 'light' | 'dark' | 'system';
  timezone?: string;
  autoStartBreak?: boolean;
  autoStartFocus?: boolean;
  lastMode?: 'conventional' | 'count_up';
  lastPresetId?: string | null;
  lastRatio?: number;
}

// Validates an IANA time zone identifier using the runtime Intl database.
export function isValidTimeZone(timeZone: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

function toDto(row: typeof userSettings.$inferSelect): UserSettingsDto {
  return {
    theme: row.theme,
    timezone: row.timezone,
    autoStartBreak: row.autoStartBreak,
    autoStartFocus: row.autoStartFocus,
    lastMode: row.lastMode,
    lastPresetId: row.lastPresetId,
    lastRatio: row.lastRatio,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// Service managing per-user preferences, theme, time zone, and last timer settings (FR-014, FR-015).
export function createSettingsService(db: Database) {
  async function ensureRow(userId: string): Promise<typeof userSettings.$inferSelect> {
    await db.insert(userSettings).values({ userId }).onConflictDoNothing();
    const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, userId));
    if (!row) {
      throw new ApiError({
        status: 500,
        code: 'INTERNAL_ERROR',
        message: 'Failed to load user settings.',
      });
    }
    return row;
  }

  return {
    async getSettings(userId: string): Promise<UserSettingsDto> {
      const row = await ensureRow(userId);
      return toDto(row);
    },

    async updateSettings(userId: string, input: UpdateSettingsInput): Promise<UserSettingsDto> {
      if (input.timezone !== undefined && !isValidTimeZone(input.timezone)) {
        throw new ApiError({
          status: 400,
          code: 'VALIDATION_ERROR',
          message: 'Invalid IANA time zone.',
          fields: { timezone: 'Must be a valid IANA time zone name, e.g. Asia/Jakarta.' },
        });
      }

      if (typeof input.lastPresetId === 'string') {
        const [ownedPreset] = await db
          .select({ id: presets.id })
          .from(presets)
          .where(and(eq(presets.id, input.lastPresetId), eq(presets.userId, userId)));
        if (!ownedPreset) {
          throw new ApiError({
            status: 404,
            code: 'NOT_FOUND',
            message: 'Preset not found.',
          });
        }
      }

      await ensureRow(userId);

      const updates: Partial<typeof userSettings.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (input.theme !== undefined) updates.theme = input.theme;
      if (input.timezone !== undefined) updates.timezone = input.timezone;
      if (input.autoStartBreak !== undefined) updates.autoStartBreak = input.autoStartBreak;
      if (input.autoStartFocus !== undefined) updates.autoStartFocus = input.autoStartFocus;
      if (input.lastMode !== undefined) updates.lastMode = input.lastMode;
      if (input.lastPresetId !== undefined) updates.lastPresetId = input.lastPresetId;
      if (input.lastRatio !== undefined) updates.lastRatio = input.lastRatio;

      const [updated] = await db
        .update(userSettings)
        .set(updates)
        .where(eq(userSettings.userId, userId))
        .returning();

      if (!updated) {
        throw new ApiError({
          status: 500,
          code: 'INTERNAL_ERROR',
          message: 'Failed to update user settings.',
        });
      }

      return toDto(updated);
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
