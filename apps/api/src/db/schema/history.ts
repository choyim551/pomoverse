// Historical tables for completed sessions, task links, rewards, level-ups, and streak freezes.
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { rewardSourceEnum, sessionOutcomeEnum, timerModeEnum, timerPhaseEnum } from './enums.ts';
import { labels, tasks } from './user-data.ts';

export const focusSessions = pgTable(
  'focus_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    segmentId: uuid('segment_id').notNull().unique(),
    cycleId: uuid('cycle_id'),
    mode: timerModeEnum('mode').notNull(),
    phase: timerPhaseEnum('phase').notNull(),
    outcome: sessionOutcomeEnum('outcome').notNull(),
    durationSeconds: integer('duration_seconds').notNull(),
    ratio: smallint('ratio'),
    labelId: uuid('label_id').references(() => labels.id, { onDelete: 'set null' }),
    presetName: varchar('preset_name', { length: 50 }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }).notNull(),
    localDate: date('local_date').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('focus_sessions_user_id_local_date_idx').on(table.userId, table.localDate),
    index('focus_sessions_user_id_ended_at_idx').on(table.userId, table.endedAt),
    check('focus_sessions_duration_positive', sql`${table.durationSeconds} >= 0`),
  ],
);

export const sessionTasks = pgTable(
  'session_tasks',
  {
    sessionId: uuid('session_id')
      .notNull()
      .references(() => focusSessions.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.taskId] }),
    index('session_tasks_task_id_idx').on(table.taskId),
  ],
);

export const rewardEvents = pgTable(
  'reward_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => focusSessions.id, { onDelete: 'cascade' }),
    source: rewardSourceEnum('source').notNull(),
    xp: numeric('xp', { precision: 12, scale: 4 }).notNull().default('0'),
    coins: numeric('coins', { precision: 12, scale: 4 }).notNull().default('0'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('reward_events_session_id_source_uidx').on(table.sessionId, table.source),
    index('reward_events_user_id_created_at_idx').on(table.userId, table.createdAt),
  ],
);

export const levelEvents = pgTable(
  'level_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    level: integer('level').notNull(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => focusSessions.id, { onDelete: 'cascade' }),
    reachedAt: timestamp('reached_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('level_events_user_id_level_uidx').on(table.userId, table.level)],
);

export const freezeDays = pgTable(
  'freeze_days',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.day] })],
);
