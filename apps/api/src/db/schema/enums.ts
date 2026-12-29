// PostgreSQL enum types shared across Pomoverse user data, timer, and history tables.
import { pgEnum } from 'drizzle-orm/pg-core';

export const themeEnum = pgEnum('theme', ['light', 'dark', 'system']);

export const timerModeEnum = pgEnum('timer_mode', ['conventional', 'count_up']);

export const timerPhaseEnum = pgEnum('timer_phase', [
  'focus',
  'short_break',
  'long_break',
  'break',
]);

export const timerStatusEnum = pgEnum('timer_status', ['idle', 'running', 'paused']);

export const sessionOutcomeEnum = pgEnum('session_outcome', [
  'completed',
  'finished_early',
  'skipped',
  'reset',
]);

export const rewardSourceEnum = pgEnum('reward_source', ['session', 'cycle_bonus']);
