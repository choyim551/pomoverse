// User-owned configuration and master data tables (presets, settings, labels, tasks).
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { themeEnum, timerModeEnum } from './enums.ts';

export const presets = pgTable(
  'presets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 50 }).notNull(),
    focusMinutes: smallint('focus_minutes').notNull(),
    shortBreakMinutes: smallint('short_break_minutes').notNull(),
    longBreakMinutes: smallint('long_break_minutes').notNull(),
    sessionsBeforeLongBreak: smallint('sessions_before_long_break').notNull().default(4),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('presets_user_id_idx').on(table.userId),
    check('presets_focus_range', sql`${table.focusMinutes} BETWEEN 1 AND 180`),
    check('presets_short_break_range', sql`${table.shortBreakMinutes} BETWEEN 1 AND 45`),
    check('presets_long_break_range', sql`${table.longBreakMinutes} BETWEEN 1 AND 60`),
    check('presets_interval_range', sql`${table.sessionsBeforeLongBreak} BETWEEN 2 AND 10`),
  ],
);

export const userSettings = pgTable(
  'user_settings',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    theme: themeEnum('theme').notNull().default('system'),
    timezone: text('timezone').notNull().default('UTC'),
    autoStartBreak: boolean('auto_start_break').notNull().default(false),
    autoStartFocus: boolean('auto_start_focus').notNull().default(false),
    lastMode: timerModeEnum('last_mode').notNull().default('conventional'),
    lastPresetId: uuid('last_preset_id').references(() => presets.id, { onDelete: 'set null' }),
    lastRatio: smallint('last_ratio').notNull().default(5),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [check('user_settings_ratio_range', sql`${table.lastRatio} BETWEEN 1 AND 5`)],
);

export const labels = pgTable(
  'labels',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 50 }).notNull(),
    color: varchar('color', { length: 7 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index('labels_user_id_idx').on(table.userId)],
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 200 }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index('tasks_user_id_completed_at_idx').on(table.userId, table.completedAt)],
);
