import { t } from 'elysia';
import {
  DecimalStringSchema,
  DisplayDecimalStringSchema,
  IsoTimestampSchema,
  LabelSummarySchema,
  LocalDateSchema,
  PresetSummarySchema,
  RewardSourceSchema,
  SessionOutcomeSchema,
  TimerModeSchema,
  TimerPhaseSchema,
  TimerStatusSchema,
  UuidSchema,
} from '../../lib/schemas.ts';

export const TimerActionMetaSchema = t.Object({
  actionId: UuidSchema,
  occurredAt: IsoTimestampSchema,
});

export const StartTimerBodySchema = t.Object({
  actionId: UuidSchema,
  occurredAt: IsoTimestampSchema,
  mode: t.Optional(TimerModeSchema),
  presetId: t.Optional(t.Nullable(UuidSchema)),
  ratio: t.Optional(t.Integer({ minimum: 1, maximum: 5 })),
  labelId: t.Optional(t.Nullable(UuidSchema)),
  taskIds: t.Optional(t.Array(UuidSchema)),
});

export const UpdateTimerTasksBodySchema = t.Object({
  taskIds: t.Array(UuidSchema),
});

export const TimerTaskItemSchema = t.Object({
  id: UuidSchema,
  title: t.String({ maxLength: 200 }),
  completedAt: t.Nullable(IsoTimestampSchema),
});

export const RecordedSessionEventSchema = t.Object({
  id: UuidSchema,
  segmentId: UuidSchema,
  mode: TimerModeSchema,
  phase: TimerPhaseSchema,
  outcome: SessionOutcomeSchema,
  durationSeconds: t.Integer({ minimum: 0 }),
  localDate: LocalDateSchema,
});

export const RewardEventItemSchema = t.Object({
  id: UuidSchema,
  sessionId: UuidSchema,
  source: RewardSourceSchema,
  xp: DecimalStringSchema,
  xpDisplay: DisplayDecimalStringSchema,
  coins: DecimalStringSchema,
  coinsDisplay: DisplayDecimalStringSchema,
});

export const LevelUpEventItemSchema = t.Object({
  id: UuidSchema,
  level: t.Integer({ minimum: 2 }),
  sessionId: UuidSchema,
  reachedAt: IsoTimestampSchema,
});

export const TimerStateResponseSchema = t.Object({
  serverNow: IsoTimestampSchema,
  timer: t.Object({
    mode: TimerModeSchema,
    phase: TimerPhaseSchema,
    status: TimerStatusSchema,
    segmentId: t.Nullable(UuidSchema),
    startedAt: t.Nullable(IsoTimestampSchema),
    runningSince: t.Nullable(IsoTimestampSchema),
    accumulatedSeconds: t.Integer({ minimum: 0 }),
    elapsedSeconds: t.Integer({ minimum: 0 }),
    plannedSeconds: t.Nullable(t.Integer({ minimum: 1 })),
    preset: t.Nullable(PresetSummarySchema),
    ratio: t.Nullable(t.Integer({ minimum: 1, maximum: 5 })),
    breakBalanceSeconds: t.Integer({ minimum: 0 }),
    nextCheckinSeconds: t.Nullable(t.Integer({ minimum: 0 })),
    checkin: t.Object({
      status: t.Union([t.Literal('none'), t.Literal('pending')]),
      dueAt: t.Nullable(IsoTimestampSchema),
      expiresAt: t.Nullable(IsoTimestampSchema),
    }),
    label: t.Nullable(LabelSummarySchema),
    labelLocked: t.Boolean(),
    tasks: t.Array(TimerTaskItemSchema),
    cycle: t.Object({
      cycleId: t.Nullable(UuidSchema),
      focusCount: t.Integer({ minimum: 0 }),
      focusTarget: t.Nullable(t.Integer({ minimum: 2, maximum: 10 })),
      focusSeconds: t.Integer({ minimum: 0 }),
      bonusForfeited: t.Boolean(),
    }),
    lastActionId: t.Nullable(UuidSchema),
    lastActionAt: t.Nullable(IsoTimestampSchema),
  }),
  events: t.Object({
    recordedSessions: t.Array(RecordedSessionEventSchema),
    rewards: t.Array(RewardEventItemSchema),
    levelUps: t.Array(LevelUpEventItemSchema),
    checkinRolledBack: t.Boolean(),
    cycleRestarted: t.Boolean(),
  }),
});
