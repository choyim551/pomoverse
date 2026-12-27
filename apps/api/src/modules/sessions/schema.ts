import { t } from 'elysia';
import {
  DecimalStringSchema,
  DisplayDecimalStringSchema,
  IsoTimestampSchema,
  LabelSummarySchema,
  LocalDateSchema,
  PaginationMetaSchema,
  PaginationQuerySchema,
  SessionOutcomeSchema,
  TimerModeSchema,
  TimerPhaseSchema,
  UuidSchema,
} from '../../lib/schemas.ts';

export const SessionListQuerySchema = t.Intersect([
  PaginationQuerySchema,
  t.Object({
    from: t.Optional(LocalDateSchema),
    to: t.Optional(LocalDateSchema),
    mode: t.Optional(TimerModeSchema),
    phase: t.Optional(TimerPhaseSchema),
    outcome: t.Optional(SessionOutcomeSchema),
    labelId: t.Optional(
      t.Union([UuidSchema, t.Literal('none')], {
        description: 'Label UUID or "none" for sessions without a label',
      }),
    ),
    presetName: t.Optional(t.String({ minLength: 1, maxLength: 50 })),
  }),
]);

export const SessionSummarySchema = t.Object({
  id: UuidSchema,
  segmentId: UuidSchema,
  cycleId: t.Nullable(UuidSchema),
  mode: TimerModeSchema,
  phase: TimerPhaseSchema,
  outcome: SessionOutcomeSchema,
  durationSeconds: t.Integer({ minimum: 0 }),
  ratio: t.Nullable(t.Integer({ minimum: 1, maximum: 5 })),
  label: t.Nullable(LabelSummarySchema),
  presetName: t.Nullable(t.String({ maxLength: 50 })),
  xp: DecimalStringSchema,
  xpDisplay: DisplayDecimalStringSchema,
  coins: DecimalStringSchema,
  coinsDisplay: DisplayDecimalStringSchema,
  startedAt: IsoTimestampSchema,
  endedAt: IsoTimestampSchema,
  localDate: LocalDateSchema,
});

export const SessionListResponseSchema = t.Object({
  items: t.Array(SessionSummarySchema),
  pagination: PaginationMetaSchema,
});

export const SessionDetailResponseSchema = t.Intersect([
  SessionSummarySchema,
  t.Object({
    tasks: t.Array(
      t.Object({
        id: UuidSchema,
        title: t.String({ maxLength: 200 }),
        completedAt: t.Nullable(IsoTimestampSchema),
      }),
    ),
    levelUps: t.Array(
      t.Object({
        id: UuidSchema,
        level: t.Integer({ minimum: 2 }),
        reachedAt: IsoTimestampSchema,
      }),
    ),
  }),
]);
