import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import type { Pool } from 'pg';
import { createDatabase, type Database } from '../src/db/client.ts';
import {
  account,
  focusSessions,
  freezeDays,
  labels,
  levelEvents,
  presets,
  rewardEvents,
  session,
  sessionTasks,
  tasks,
  timerStates,
  timerStateTasks,
  user,
  userSettings,
} from '../src/db/schema/index.ts';

const PG_UNIQUE_VIOLATION = '23505';
const PG_CHECK_VIOLATION = '23514';

function getPgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const err = error as { code?: unknown; cause?: unknown };
  if (typeof err.code === 'string') return err.code;
  if (err.cause && typeof err.cause === 'object') {
    const cause = err.cause as { code?: unknown };
    if (typeof cause.code === 'string') return cause.code;
  }
  return undefined;
}

async function expectPgError(promise: Promise<unknown>, expectedCode: string): Promise<void> {
  try {
    await promise;
    throw new Error(`Expected PostgreSQL error ${expectedCode}, but query succeeded.`);
  } catch (error) {
    const code = getPgErrorCode(error);
    if (code !== expectedCode) {
      throw error;
    }
    expect(code).toBe(expectedCode);
  }
}

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run database schema integration tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');

describe('database schema integrity', () => {
  let pool: Pool;
  let db: Database;

  beforeAll(async () => {
    const connection = createDatabase(testDatabaseUrl);
    pool = connection.pool;
    db = connection.db;
    await migrate(db, { migrationsFolder });
  });

  afterAll(async () => {
    await pool.end();
  });

  async function createTestUser() {
    const now = new Date();
    const id = crypto.randomUUID();
    const suffix = id.slice(0, 8);
    const [created] = await db
      .insert(user)
      .values({
        id,
        name: `user_${suffix}`,
        username: `user_${suffix}`,
        email: `user_${suffix}@example.test`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (!created) {
      throw new Error('Failed to insert test user.');
    }
    return created;
  }

  async function cleanupUser(userId: string) {
    await db.delete(user).where(eq(user.id, userId));
  }

  test('deleting a user cascades and removes all owned rows', async () => {
    const createdUser = await createTestUser();
    const userId = createdUser.id;
    const now = new Date();
    const later = new Date(now.getTime() + 1500 * 1000);

    try {
      await db.insert(session).values({
        userId,
        token: `tok_${crypto.randomUUID()}`,
        expiresAt: later,
        createdAt: now,
        updatedAt: now,
      });

      await db.insert(account).values({
        userId,
        accountId: userId,
        providerId: 'credential',
        password: 'hashed-password-placeholder',
        createdAt: now,
        updatedAt: now,
      });

      const [preset] = await db
        .insert(presets)
        .values({
          userId,
          name: 'Deep Work',
          focusMinutes: 50,
          shortBreakMinutes: 10,
          longBreakMinutes: 20,
          sessionsBeforeLongBreak: 3,
        })
        .returning();
      if (!preset) throw new Error('Failed to insert preset.');

      await db.insert(userSettings).values({
        userId,
        theme: 'dark',
        timezone: 'Asia/Jakarta',
        lastPresetId: preset.id,
        lastRatio: 4,
      });

      const [label] = await db
        .insert(labels)
        .values({
          userId,
          name: 'Study',
          color: '#3B82F6',
        })
        .returning();
      if (!label) throw new Error('Failed to insert label.');

      const [task] = await db
        .insert(tasks)
        .values({
          userId,
          title: 'Finish schema migration',
        })
        .returning();
      if (!task) throw new Error('Failed to insert task.');

      await db.insert(timerStates).values({
        userId,
        mode: 'conventional',
        phase: 'focus',
        status: 'running',
        segmentId: crypto.randomUUID(),
        startedAt: now,
        runningSince: now,
        presetId: preset.id,
        presetName: preset.name,
        labelId: label.id,
      });

      await db.insert(timerStateTasks).values({
        userId,
        taskId: task.id,
      });

      const [focusSession] = await db
        .insert(focusSessions)
        .values({
          userId,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 1500,
          labelId: label.id,
          presetName: preset.name,
          startedAt: now,
          endedAt: later,
          localDate: '2026-12-28',
        })
        .returning();
      if (!focusSession) throw new Error('Failed to insert focus session.');

      await db.insert(sessionTasks).values({
        sessionId: focusSession.id,
        taskId: task.id,
      });

      await db.insert(rewardEvents).values({
        userId,
        sessionId: focusSession.id,
        source: 'session',
        xp: '5.9125',
        coins: '2.6875',
      });

      await db.insert(levelEvents).values({
        userId,
        level: 2,
        sessionId: focusSession.id,
      });

      await db.insert(freezeDays).values({
        userId,
        day: '2026-12-27',
      });

      await db.delete(user).where(eq(user.id, userId));

      expect(await db.select().from(session).where(eq(session.userId, userId))).toHaveLength(0);
      expect(await db.select().from(account).where(eq(account.userId, userId))).toHaveLength(0);
      expect(
        await db.select().from(userSettings).where(eq(userSettings.userId, userId)),
      ).toHaveLength(0);
      expect(await db.select().from(presets).where(eq(presets.userId, userId))).toHaveLength(0);
      expect(await db.select().from(labels).where(eq(labels.userId, userId))).toHaveLength(0);
      expect(await db.select().from(tasks).where(eq(tasks.userId, userId))).toHaveLength(0);
      expect(
        await db.select().from(timerStates).where(eq(timerStates.userId, userId)),
      ).toHaveLength(0);
      expect(
        await db.select().from(timerStateTasks).where(eq(timerStateTasks.userId, userId)),
      ).toHaveLength(0);
      expect(
        await db.select().from(focusSessions).where(eq(focusSessions.userId, userId)),
      ).toHaveLength(0);
      expect(
        await db.select().from(sessionTasks).where(eq(sessionTasks.sessionId, focusSession.id)),
      ).toHaveLength(0);
      expect(
        await db.select().from(rewardEvents).where(eq(rewardEvents.userId, userId)),
      ).toHaveLength(0);
      expect(
        await db.select().from(levelEvents).where(eq(levelEvents.userId, userId)),
      ).toHaveLength(0);
      expect(await db.select().from(freezeDays).where(eq(freezeDays.userId, userId))).toHaveLength(
        0,
      );
    } finally {
      await cleanupUser(userId);
    }
  });

  test('deleting a label sets label_id to null on focus_sessions and timer_states', async () => {
    const createdUser = await createTestUser();
    const userId = createdUser.id;
    const now = new Date();
    const later = new Date(now.getTime() + 600 * 1000);

    try {
      const [label] = await db
        .insert(labels)
        .values({ userId, name: 'Coding', color: '#10B981' })
        .returning();
      if (!label) throw new Error('Failed to insert label.');

      const [focusSession] = await db
        .insert(focusSessions)
        .values({
          userId,
          segmentId: crypto.randomUUID(),
          mode: 'count_up',
          phase: 'focus',
          outcome: 'finished_early',
          durationSeconds: 600,
          ratio: 5,
          labelId: label.id,
          startedAt: now,
          endedAt: later,
          localDate: '2026-12-28',
        })
        .returning();
      if (!focusSession) throw new Error('Failed to insert focus session.');

      await db.insert(timerStates).values({
        userId,
        mode: 'count_up',
        phase: 'focus',
        status: 'paused',
        labelId: label.id,
      });

      await db.delete(labels).where(eq(labels.id, label.id));

      const [reloadedSession] = await db
        .select()
        .from(focusSessions)
        .where(eq(focusSessions.id, focusSession.id));
      const [reloadedTimer] = await db
        .select()
        .from(timerStates)
        .where(eq(timerStates.userId, userId));

      expect(reloadedSession).toBeDefined();
      expect(reloadedSession?.labelId).toBeNull();
      expect(reloadedTimer).toBeDefined();
      expect(reloadedTimer?.labelId).toBeNull();
    } finally {
      await cleanupUser(userId);
    }
  });

  test('rejects duplicate segment_id in focus_sessions', async () => {
    const createdUser = await createTestUser();
    const userId = createdUser.id;
    const segmentId = crypto.randomUUID();
    const now = new Date();
    const later = new Date(now.getTime() + 900 * 1000);

    try {
      await db.insert(focusSessions).values({
        userId,
        segmentId,
        mode: 'conventional',
        phase: 'focus',
        outcome: 'completed',
        durationSeconds: 900,
        startedAt: now,
        endedAt: later,
        localDate: '2026-12-28',
      });

      await expectPgError(
        db.insert(focusSessions).values({
          userId,
          segmentId,
          mode: 'conventional',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 900,
          startedAt: now,
          endedAt: later,
          localDate: '2026-12-28',
        }),
        PG_UNIQUE_VIOLATION,
      );
    } finally {
      await cleanupUser(userId);
    }
  });

  test('enforces check constraints across user_settings, presets, timer_states, and focus_sessions', async () => {
    const createdUser = await createTestUser();
    const userId = createdUser.id;
    const now = new Date();

    try {
      // user_settings.last_ratio: 1..5
      await expectPgError(
        db.insert(userSettings).values({ userId, lastRatio: 0 }),
        PG_CHECK_VIOLATION,
      );
      await expectPgError(
        db.insert(userSettings).values({ userId, lastRatio: 6 }),
        PG_CHECK_VIOLATION,
      );

      // presets bounds
      await expectPgError(
        db.insert(presets).values({
          userId,
          name: 'Too Short Focus',
          focusMinutes: 0,
          shortBreakMinutes: 5,
          longBreakMinutes: 15,
          sessionsBeforeLongBreak: 4,
        }),
        PG_CHECK_VIOLATION,
      );
      await expectPgError(
        db.insert(presets).values({
          userId,
          name: 'Too Long Focus',
          focusMinutes: 181,
          shortBreakMinutes: 5,
          longBreakMinutes: 15,
          sessionsBeforeLongBreak: 4,
        }),
        PG_CHECK_VIOLATION,
      );
      await expectPgError(
        db.insert(presets).values({
          userId,
          name: 'Bad Short Break',
          focusMinutes: 25,
          shortBreakMinutes: 46,
          longBreakMinutes: 15,
          sessionsBeforeLongBreak: 4,
        }),
        PG_CHECK_VIOLATION,
      );
      await expectPgError(
        db.insert(presets).values({
          userId,
          name: 'Bad Long Break',
          focusMinutes: 25,
          shortBreakMinutes: 5,
          longBreakMinutes: 61,
          sessionsBeforeLongBreak: 4,
        }),
        PG_CHECK_VIOLATION,
      );
      await expectPgError(
        db.insert(presets).values({
          userId,
          name: 'Bad Interval',
          focusMinutes: 25,
          shortBreakMinutes: 5,
          longBreakMinutes: 15,
          sessionsBeforeLongBreak: 1,
        }),
        PG_CHECK_VIOLATION,
      );
      await expectPgError(
        db.insert(presets).values({
          userId,
          name: 'Too Many Interval',
          focusMinutes: 25,
          shortBreakMinutes: 5,
          longBreakMinutes: 15,
          sessionsBeforeLongBreak: 11,
        }),
        PG_CHECK_VIOLATION,
      );

      // timer_states.ratio: 1..5 when non-null
      await expectPgError(
        db.insert(timerStates).values({
          userId,
          mode: 'count_up',
          status: 'idle',
          ratio: 6,
        }),
        PG_CHECK_VIOLATION,
      );

      // timer_states_running_since: (status = 'running') = (running_since IS NOT NULL)
      await expectPgError(
        db.insert(timerStates).values({
          userId,
          mode: 'conventional',
          status: 'running',
          runningSince: null,
        }),
        PG_CHECK_VIOLATION,
      );
      await expectPgError(
        db.insert(timerStates).values({
          userId,
          mode: 'conventional',
          status: 'paused',
          runningSince: now,
        }),
        PG_CHECK_VIOLATION,
      );

      // focus_sessions_duration_positive: duration_seconds >= 0
      await expectPgError(
        db.insert(focusSessions).values({
          userId,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'reset',
          durationSeconds: -1,
          startedAt: now,
          endedAt: now,
          localDate: '2026-12-28',
        }),
        PG_CHECK_VIOLATION,
      );

      // Valid boundary: durationSeconds = 0 for reset succeeds
      const [resetSession] = await db
        .insert(focusSessions)
        .values({
          userId,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'reset',
          durationSeconds: 0,
          startedAt: now,
          endedAt: now,
          localDate: '2026-12-28',
        })
        .returning();
      expect(resetSession?.durationSeconds).toBe(0);
    } finally {
      await cleanupUser(userId);
    }
  });

  test('preserves numeric(12,4) precision and unique reward/level constraints', async () => {
    const createdUser = await createTestUser();
    const userId = createdUser.id;
    const now = new Date();
    const later = new Date(now.getTime() + 645 * 1000);

    try {
      const [focusSession] = await db
        .insert(focusSessions)
        .values({
          userId,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 645,
          startedAt: now,
          endedAt: later,
          localDate: '2026-12-28',
        })
        .returning();
      if (!focusSession) throw new Error('Failed to insert focus session.');

      const [reward] = await db
        .insert(rewardEvents)
        .values({
          userId,
          sessionId: focusSession.id,
          source: 'session',
          xp: '5.9125',
          coins: '2.6875',
        })
        .returning();

      expect(reward?.xp).toBe('5.9125');
      expect(reward?.coins).toBe('2.6875');

      await expectPgError(
        db.insert(rewardEvents).values({
          userId,
          sessionId: focusSession.id,
          source: 'session',
          xp: '1.0000',
          coins: '1.0000',
        }),
        PG_UNIQUE_VIOLATION,
      );

      await db.insert(levelEvents).values({
        userId,
        level: 2,
        sessionId: focusSession.id,
      });

      await expectPgError(
        db.insert(levelEvents).values({
          userId,
          level: 2,
          sessionId: focusSession.id,
        }),
        PG_UNIQUE_VIOLATION,
      );
    } finally {
      await cleanupUser(userId);
    }
  });
});
