import { t } from 'elysia';
import { IsoTimestampSchema, UuidSchema } from '../../lib/schemas.ts';

export const PresetSchema = t.Object({
  id: t.Nullable(UuidSchema),
  isBuiltIn: t.Boolean(),
  name: t.String({ minLength: 1, maxLength: 50 }),
  focusMinutes: t.Integer({ minimum: 1, maximum: 180 }),
  shortBreakMinutes: t.Integer({ minimum: 1, maximum: 45 }),
  longBreakMinutes: t.Integer({ minimum: 1, maximum: 60 }),
  sessionsBeforeLongBreak: t.Integer({ minimum: 2, maximum: 10 }),
  createdAt: t.Nullable(IsoTimestampSchema),
  updatedAt: t.Nullable(IsoTimestampSchema),
});

export const PresetListResponseSchema = t.Object({
  items: t.Array(PresetSchema),
});

export const CreatePresetBodySchema = t.Object({
  name: t.String({ minLength: 1, maxLength: 50 }),
  focusMinutes: t.Integer({ minimum: 1, maximum: 180 }),
  shortBreakMinutes: t.Integer({ minimum: 1, maximum: 45 }),
  longBreakMinutes: t.Integer({ minimum: 1, maximum: 60 }),
  sessionsBeforeLongBreak: t.Optional(t.Integer({ minimum: 2, maximum: 10, default: 4 })),
});

export const UpdatePresetBodySchema = t.Object({
  name: t.Optional(t.String({ minLength: 1, maxLength: 50 })),
  focusMinutes: t.Optional(t.Integer({ minimum: 1, maximum: 180 })),
  shortBreakMinutes: t.Optional(t.Integer({ minimum: 1, maximum: 45 })),
  longBreakMinutes: t.Optional(t.Integer({ minimum: 1, maximum: 60 })),
  sessionsBeforeLongBreak: t.Optional(t.Integer({ minimum: 2, maximum: 10 })),
});
