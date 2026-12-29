// Active server-authoritative timer state and attached task join tables.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  pgTable,
  primaryKey,
  smallint,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { timerModeEnum, timerPhaseEnum, timerStatusEnum } from './enums.ts';
import { labels, presets, tasks } from './user-data.ts';

export const timerStates = pgTable(
  'timer_states',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    mode: timerModeEnum('mode').notNull(),
    phase: timerPhaseEnum('phase').notNull().default('focus'),
    status: timerStatusEnum('status').notNull().default('idle'),

    segmentId: uuid('segment_id'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    runningSince: timestamp('running_since', { withTimezone: true }),
    accumulatedSeconds: integer('accumulated_seconds').notNull().default(0),
    plannedSeconds: integer('planned_seconds'),

    presetName: varchar('preset_name', { length: 50 }),
    presetId: uuid('preset_id').references(() => presets.id, { onDelete: 'set null' }),
    ratio: smallint('ratio'),
    breakBalanceSeconds: integer('break_balance_seconds').notNull().default(0),
    nextCheckinSeconds: integer('next_checkin_seconds'),
    labelId: uuid('label_id').references(() => labels.id, { onDelete: 'set null' }),

    cycleId: uuid('cycle_id'),
    cycleFocusCount: smallint('cycle_focus_count').notNull().default(0),
    cycleFocusSeconds: integer('cycle_focus_seconds').notNull().default(0),
    cycleBonusForfeited: boolean('cycle_bonus_forfeited').notNull().default(false),
    lastRunningAt: timestamp('last_running_at', { withTimezone: true }),

    lastActionId: uuid('last_action_id'),
    lastActionAt: timestamp('last_action_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check('timer_states_ratio_range', sql`${table.ratio} BETWEEN 1 AND 5`),
    check(
      'timer_states_running_since',
      sql`(${table.status} = 'running') = (${table.runningSince} IS NOT NULL)`,
    ),
  ],
);

export const timerStateTasks = pgTable(
  'timer_state_tasks',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => timerStates.userId, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.taskId] })],
);
