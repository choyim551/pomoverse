// Shared Elysia validation and OpenAPI response schemas used across API modules.
import { t } from 'elysia';

export const UuidSchema = t.String({
  format: 'uuid',
  description: 'UUID v4 identifier',
});

export const IsoTimestampSchema = t.String({
  format: 'date-time',
  description: 'ISO 8601 UTC timestamp',
});

export const LocalDateSchema = t.String({
  pattern: '^\\d{4}-\\d{2}-\\d{2}$',
  description: 'Local calendar date (YYYY-MM-DD) in the user IANA time zone',
});

export const DecimalStringSchema = t.String({
  pattern: '^-?\\d+(\\.\\d{1,4})?$',
  description: 'Exact decimal string with up to 4 fractional digits (numeric(12,4))',
});

export const DisplayDecimalStringSchema = t.String({
  pattern: '^-?\\d+(\\.\\d{1,2})?$',
  description: 'Display decimal string rounded down to at most 2 decimal places',
});

export const HexColorSchema = t.String({
  pattern: '^#[0-9A-Fa-f]{6}$',
  description: 'Hex color code (#RRGGBB)',
});

export const ErrorResponseSchema = t.Object({
  error: t.Object({
    code: t.String(),
    message: t.String(),
    requestId: t.String(),
    fields: t.Optional(t.Record(t.String(), t.String())),
  }),
});

export const PaginationQuerySchema = t.Object({
  page: t.Optional(t.Integer({ minimum: 1, default: 1 })),
  limit: t.Optional(t.Integer({ minimum: 1, maximum: 100, default: 20 })),
});

export const PaginationMetaSchema = t.Object({
  page: t.Integer({ minimum: 1 }),
  limit: t.Integer({ minimum: 1, maximum: 100 }),
  total: t.Integer({ minimum: 0 }),
  totalPages: t.Integer({ minimum: 0 }),
});

export const IdParamSchema = t.Object({
  id: UuidSchema,
});

export const ThemeSchema = t.Union([t.Literal('light'), t.Literal('dark'), t.Literal('system')]);

export const TimerModeSchema = t.Union([t.Literal('conventional'), t.Literal('count_up')]);

export const TimerPhaseSchema = t.Union([
  t.Literal('focus'),
  t.Literal('short_break'),
  t.Literal('long_break'),
  t.Literal('break'),
]);

export const TimerStatusSchema = t.Union([
  t.Literal('idle'),
  t.Literal('running'),
  t.Literal('paused'),
]);

export const SessionOutcomeSchema = t.Union([
  t.Literal('completed'),
  t.Literal('finished_early'),
  t.Literal('skipped'),
  t.Literal('reset'),
]);

export const RewardSourceSchema = t.Union([t.Literal('session'), t.Literal('cycle_bonus')]);

export const PresetSummarySchema = t.Object({
  id: t.Nullable(UuidSchema),
  name: t.String({ maxLength: 50 }),
  isBuiltIn: t.Boolean(),
});

export const LabelSummarySchema = t.Object({
  id: UuidSchema,
  name: t.String({ maxLength: 50 }),
  color: HexColorSchema,
});

export const CommonErrorResponses = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  500: ErrorResponseSchema,
} as const;
