import { t } from 'elysia';
import { IsoTimestampSchema, ThemeSchema, TimerModeSchema, UuidSchema } from '../../lib/schemas.ts';

export const UserSettingsSchema = t.Object({
  theme: ThemeSchema,
  timezone: t.String({ minLength: 1, description: 'IANA time zone name, e.g. Asia/Jakarta' }),
  autoStartBreak: t.Boolean(),
  autoStartFocus: t.Boolean(),
  lastMode: TimerModeSchema,
  lastPresetId: t.Nullable(UuidSchema),
  lastRatio: t.Integer({ minimum: 1, maximum: 5 }),
  updatedAt: IsoTimestampSchema,
});

export const UpdateSettingsBodySchema = t.Object({
  theme: t.Optional(ThemeSchema),
  timezone: t.Optional(t.String({ minLength: 1 })),
  autoStartBreak: t.Optional(t.Boolean()),
  autoStartFocus: t.Optional(t.Boolean()),
  lastMode: t.Optional(TimerModeSchema),
  lastPresetId: t.Optional(t.Nullable(UuidSchema)),
  lastRatio: t.Optional(t.Integer({ minimum: 1, maximum: 5 })),
});
