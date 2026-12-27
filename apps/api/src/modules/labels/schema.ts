import { t } from 'elysia';
import { HexColorSchema, IsoTimestampSchema, UuidSchema } from '../../lib/schemas.ts';

export const LabelSchema = t.Object({
  id: UuidSchema,
  name: t.String({ minLength: 1, maxLength: 50 }),
  color: HexColorSchema,
  createdAt: IsoTimestampSchema,
  updatedAt: IsoTimestampSchema,
});

export const LabelListResponseSchema = t.Object({
  items: t.Array(LabelSchema),
});

export const CreateLabelBodySchema = t.Object({
  name: t.String({ minLength: 1, maxLength: 50 }),
  color: HexColorSchema,
});

export const UpdateLabelBodySchema = t.Object({
  name: t.Optional(t.String({ minLength: 1, maxLength: 50 })),
  color: t.Optional(HexColorSchema),
});
