import { t } from 'elysia';
import { DecimalStringSchema, IsoTimestampSchema } from '../../lib/schemas.ts';

export const EmailChangeBodySchema = t.Object({
  newEmail: t.String({ format: 'email' }),
  currentPassword: t.String({ minLength: 8 }),
});

export const EmailChangeResponseSchema = t.Object({
  status: t.Literal('verification_sent'),
  pendingEmail: t.String({ format: 'email' }),
  expiresAt: IsoTimestampSchema,
});

export const DeletionPreviewResponseSchema = t.Object({
  sessionsCount: t.Integer({ minimum: 0 }),
  totalFocusSeconds: t.Integer({ minimum: 0 }),
  totalXp: DecimalStringSchema,
  totalCoins: DecimalStringSchema,
  presetsCount: t.Integer({ minimum: 0 }),
  labelsCount: t.Integer({ minimum: 0 }),
  tasksCount: t.Integer({ minimum: 0 }),
});

export const DeletionRequestBodySchema = t.Object({
  password: t.String({ minLength: 8 }),
});

export const DeletionRequestResponseSchema = t.Object({
  deletionRequestedAt: IsoTimestampSchema,
  permanentDeletionAt: IsoTimestampSchema,
});

export const RestoreAccountBodySchema = t.Object({
  restoreToken: t.String({ minLength: 1 }),
});

export const RestoreAccountResponseSchema = t.Object({
  restored: t.Literal(true),
});
