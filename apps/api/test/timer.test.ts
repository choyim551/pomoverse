import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import type { Pool } from 'pg';
import pino from 'pino';
import { Writable } from 'node:stream';
import { createApp } from '../src/app.ts';
import { createDatabase, type Database } from '../src/db/client.ts';
import {
  account,
  focusSessions,
  labels,
  levelEvents,
  rewardEvents,
  sessionTasks,
  tasks,
  user,
  userSettings,
} from '../src/db/schema/index.ts';
import { createAuth, type Auth } from '../src/modules/auth/auth.ts';
import { createTimerService } from '../src/modules/timer/service.ts';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run timer integration tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');
const TEST_SECRET = 't6V9xZ2bC5dF8gH1jK4mN7pQ0rS3uW6y';
const TEST_PASSWORD = 'password123';
const TEST_BASE_URL = 'http://localhost:3000';
const TEST_WEB_ORIGIN = 'http://localhost:5173';

let nextIpOctet = 150;
function uniqueClientIp(): string {
  const octet = nextIpOctet;
  nextIpOctet += 1;
  return `203.0.113.${octet}`;
}

function extractSessionCookiePair(response: Response): string {
  const raw = response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith('better-auth.session_token='));
  if (!raw) {
    throw new Error('Expected better-auth.session_token cookie in response.');
  }
  return raw.split(';')[0] ?? raw;
}

describe('server-authoritative timer state machine (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: Database;
  let auth: Auth;
  let app: ReturnType<typeof createApp>;
  let passwordHash: string;
  let clock = new Date('2026-12-30T17:30:00.000Z'); // 00:30 next day in Asia/Jakarta
  const pinoLines: string[] = [];

  beforeAll(async () => {
    const connection = createDatabase(testDatabaseUrl);
    pool = connection.pool;
    db = connection.db;
    await migrate(db, { migrationsFolder });

    auth = createAuth(db, {
      secret: TEST_SECRET,
      baseURL: TEST_BASE_URL,
      trustedOrigins: [TEST_WEB_ORIGIN],
    });

    const logStream = new Writable({
      write(chunk, _encoding, callback) {
        const text = chunk.toString().trim();
        if (text) pinoLines.push(...text.split('\n'));
        callback();
      },
    });
    const logger = pino({ level: 'info' }, logStream);
    const timerService = createTimerService(db, () => clock);

    app = createApp({ logger, auth, timerService });

    const ctx = await auth.$context;
    passwordHash = await ctx.password.hash(TEST_PASSWORD);
  });

  afterAll(async () => {
    await pool.end();
  });

  function setClock(iso: string): Date {
    clock = new Date(iso);
    return clock;
  }

  function advanceClockSeconds(seconds: number): Date {
    clock = new Date(clock.getTime() + seconds * 1000);
    return clock;
  }

  async function seedUser(timezone = 'Asia/Jakarta') {
    const now = new Date();
    const id = crypto.randomUUID();
    const suffix = id.slice(0, 8);
    const username = `tm_${suffix}`;
    const email = `${username}@example.test`;

    await db.insert(user).values({
      id,
      name: username,
      username,
      email,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(account).values({
      userId: id,
      accountId: id,
      providerId: 'credential',
      password: passwordHash,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(userSettings).values({
      userId: id,
      timezone,
    });

    const signInRes = await app.handle(
      new Request(`${TEST_BASE_URL}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: TEST_WEB_ORIGIN,
          'x-forwarded-for': uniqueClientIp(),
        },
        body: JSON.stringify({ email, password: TEST_PASSWORD }),
      }),
    );
    expect(signInRes.status).toBe(200);

    return { id, cookie: extractSessionCookiePair(signInRes) };
  }

  async function cleanupUser(userId: string) {
    await db.delete(user).where(eq(user.id, userId));
  }

  function timerPost(cookie: string, endpoint: string, body: Record<string, unknown>) {
    return app.handle(
      new Request(`${TEST_BASE_URL}/api/timer/${endpoint}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      }),
    );
  }

  test('conventional full cycle awards 55 session XP + 30 cycle bonus XP, level-up, task links, and IANA localDate', async () => {
    setClock('2026-12-30T17:30:00.000Z'); // 2026-12-31 in Asia/Jakarta (+07:00)
    const seeded = await seedUser('Asia/Jakarta');

    try {
      const [label] = await db
        .insert(labels)
        .values({ userId: seeded.id, name: 'Deep Focus', color: '#3B82F6' })
        .returning();
      const [task] = await db
        .insert(tasks)
        .values({ userId: seeded.id, title: 'Ship timer engine' })
        .returning();

      for (let i = 1; i <= 4; i += 1) {
        const startRes = await timerPost(seeded.cookie, 'start', {
          actionId: crypto.randomUUID(),
          occurredAt: clock.toISOString(),
          mode: 'conventional',
          labelId: label?.id ?? null,
          taskIds: i === 1 && task ? [task.id] : undefined,
        });
        expect(startRes.status).toBe(200);

        // Complete 25-minute focus session.
        advanceClockSeconds(25 * 60);
        const finishFocus = await timerPost(seeded.cookie, 'finish', {
          actionId: crypto.randomUUID(),
          occurredAt: clock.toISOString(),
        });
        expect(finishFocus.status).toBe(200);
        const focusPayload = (await finishFocus.json()) as {
          timer: { phase: string; status: string };
          events: {
            recordedSessions: Array<{ localDate: string }>;
            rewards: Array<{ source: string; xp: string }>;
            levelUps: Array<{ level: number }>;
          };
        };

        expect(focusPayload.events.recordedSessions[0]?.localDate).toBe('2026-12-31');

        if (i < 4) {
          expect(focusPayload.timer.phase).toBe('short_break');
          // Skip short break to move to next focus without forfeiting cycle bonus.
          advanceClockSeconds(1);
          const skipBreak = await timerPost(seeded.cookie, 'skip', {
            actionId: crypto.randomUUID(),
            occurredAt: clock.toISOString(),
          });
          expect(skipBreak.status).toBe(200);
        } else {
          expect(focusPayload.timer.phase).toBe('long_break');
          expect(focusPayload.events.rewards).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ source: 'session', xp: '13.7500' }),
              expect.objectContaining({ source: 'cycle_bonus', xp: '30.0000' }),
            ]),
          );
          expect(focusPayload.events.levelUps.map((l) => l.level)).toContain(2);
        }
        advanceClockSeconds(1);
      }

      const allRewards = await db
        .select()
        .from(rewardEvents)
        .where(eq(rewardEvents.userId, seeded.id));
      expect(allRewards).toHaveLength(5); // 4 session + 1 cycle_bonus

      const savedLevels = await db
        .select()
        .from(levelEvents)
        .where(eq(levelEvents.userId, seeded.id));
      expect(savedLevels.map((l) => l.level)).toEqual([2]);

      const savedSessions = await db
        .select()
        .from(focusSessions)
        .where(eq(focusSessions.userId, seeded.id));
      const linkedTasks = await db
        .select()
        .from(sessionTasks)
        .where(eq(sessionTasks.sessionId, savedSessions[0]?.id ?? ''));
      expect(linkedTasks).toHaveLength(1);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('conventional passive completion while closed stays idle, and skip/reset forfeit cycle bonus', async () => {
    setClock('2026-12-30T08:00:00.000Z');
    const seeded = await seedUser('UTC');

    try {
      await timerPost(seeded.cookie, 'start', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
        mode: 'conventional',
      });

      // App closed for 30 minutes -> reopening via GET records completion and stays idle on short_break.
      advanceClockSeconds(30 * 60);
      const getRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/timer`, { headers: { cookie: seeded.cookie } }),
      );
      expect(getRes.status).toBe(200);
      const getBody = (await getRes.json()) as {
        timer: {
          phase: string;
          status: string;
          cycle: { focusCount: number; bonusForfeited: boolean };
        };
        events: { recordedSessions: Array<{ outcome: string; durationSeconds: number }> };
      };
      expect(getBody.timer.phase).toBe('short_break');
      expect(getBody.timer.status).toBe('idle');
      expect(getBody.timer.cycle.focusCount).toBe(1);
      expect(getBody.events.recordedSessions[0]).toMatchObject({
        outcome: 'completed',
        durationSeconds: 1500,
      });

      // Skip break, start focus #2, then reset -> forfeits cycle bonus.
      advanceClockSeconds(1);
      await timerPost(seeded.cookie, 'skip', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
      });
      advanceClockSeconds(1);
      await timerPost(seeded.cookie, 'start', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
      });
      advanceClockSeconds(300);
      const resetRes = await timerPost(seeded.cookie, 'reset', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
      });
      expect(resetRes.status).toBe(200);
      const resetBody = (await resetRes.json()) as {
        timer: { status: string; cycle: { bonusForfeited: boolean } };
      };
      expect(resetBody.timer.status).toBe('idle');
      expect(resetBody.timer.cycle.bonusForfeited).toBe(true);

      // 24 hours idle restarts cycle to 0 while keeping earned rewards.
      advanceClockSeconds(24 * 60 * 60 + 5);
      const after24h = await app.handle(
        new Request(`${TEST_BASE_URL}/api/timer`, { headers: { cookie: seeded.cookie } }),
      );
      const after24hBody = (await after24h.json()) as {
        timer: { cycle: { focusCount: number; bonusForfeited: boolean } };
        events: { cycleRestarted: boolean };
      };
      expect(after24hBody.events.cycleRestarted).toBe(true);
      expect(after24hBody.timer.cycle.focusCount).toBe(0);
      expect(after24hBody.timer.cycle.bonusForfeited).toBe(false);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('count-up mode matches PRD FR-004 ratio break balance flow (50m -> 10m - 4m + 5m = 11m)', async () => {
    setClock('2026-12-30T10:00:00.000Z');
    const seeded = await seedUser('UTC');

    try {
      // 1. 50 minutes focus at 5:1 -> 10 minutes (600s) break balance.
      await timerPost(seeded.cookie, 'start', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
        mode: 'count_up',
        ratio: 5,
      });
      advanceClockSeconds(50 * 60);
      const finish1 = await timerPost(seeded.cookie, 'finish', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
      });
      expect(finish1.status).toBe(200);
      const body1 = (await finish1.json()) as {
        timer: { phase: string; status: string; breakBalanceSeconds: number };
      };
      expect(body1.timer).toMatchObject({
        phase: 'break',
        status: 'running',
        breakBalanceSeconds: 600,
      });

      // 2. After 4-minute break, continue-focus -> 6 minutes (360s) remain, starts focus.
      advanceClockSeconds(4 * 60);
      const contRes = await timerPost(seeded.cookie, 'continue-focus', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
      });
      expect(contRes.status).toBe(200);
      expect(
        ((await contRes.json()) as { timer: { phase: string; breakBalanceSeconds: number } }).timer,
      ).toMatchObject({
        phase: 'focus',
        breakBalanceSeconds: 360,
      });

      // 3. Another 25 minutes focus -> raises break balance to 11 minutes (660s).
      advanceClockSeconds(25 * 60);
      const finish2 = await timerPost(seeded.cookie, 'finish', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
      });
      expect(finish2.status).toBe(200);
      expect(
        ((await finish2.json()) as { timer: { breakBalanceSeconds: number } }).timer
          .breakBalanceSeconds,
      ).toBe(660);

      // 4. Break finish ends the run and clears break balance.
      advanceClockSeconds(30);
      const finishBreak = await timerPost(seeded.cookie, 'finish', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
      });
      expect(finishBreak.status).toBe(200);
      expect(
        ((await finishBreak.json()) as { timer: { status: string; breakBalanceSeconds: number } })
          .timer,
      ).toMatchObject({
        status: 'idle',
        breakBalanceSeconds: 0,
      });
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('count-up 55+3 minute check-in: confirms inside window and rolls back when missed', async () => {
    setClock('2026-12-30T12:00:00.000Z');
    const seeded = await seedUser('UTC');

    try {
      await timerPost(seeded.cookie, 'start', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
        mode: 'count_up',
        ratio: 5,
      });

      // At 56 minutes: check-in is pending; confirming schedules next check-in at 110 minutes (6600s).
      advanceClockSeconds(56 * 60);
      const pendingGet = await app.handle(
        new Request(`${TEST_BASE_URL}/api/timer`, { headers: { cookie: seeded.cookie } }),
      );
      expect(
        ((await pendingGet.json()) as { timer: { checkin: { status: string } } }).timer.checkin
          .status,
      ).toBe('pending');

      const checkinRes = await timerPost(seeded.cookie, 'check-in', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
      });
      expect(checkinRes.status).toBe(200);
      expect(
        ((await checkinRes.json()) as { timer: { nextCheckinSeconds: number } }).timer
          .nextCheckinSeconds,
      ).toBe(6600);

      // Advance past 113 minutes without confirming -> rolls back to 110m (6600s) and pauses.
      advanceClockSeconds(60 * 60); // now at 116 minutes total
      const rolledBackGet = await app.handle(
        new Request(`${TEST_BASE_URL}/api/timer`, { headers: { cookie: seeded.cookie } }),
      );
      const rolledBody = (await rolledBackGet.json()) as {
        timer: { status: string; accumulatedSeconds: number; elapsedSeconds: number };
        events: { checkinRolledBack: boolean };
      };
      expect(rolledBody.events.checkinRolledBack).toBe(true);
      expect(rolledBody.timer.status).toBe('paused');
      expect(rolledBody.timer.accumulatedSeconds).toBe(6600);
      expect(rolledBody.timer.elapsedSeconds).toBe(6600);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('enforces actionId idempotency, rejects stale device conflicts, locks label while active, and logs Pino HTTP requests', async () => {
    setClock('2026-12-30T15:00:00.000Z');
    const seeded = await seedUser('UTC');

    try {
      const [labelA] = await db
        .insert(labels)
        .values({ userId: seeded.id, name: 'Label A', color: '#EF4444' })
        .returning();
      const [labelB] = await db
        .insert(labels)
        .values({ userId: seeded.id, name: 'Label B', color: '#22C55E' })
        .returning();

      await timerPost(seeded.cookie, 'start', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
        mode: 'count_up',
        labelId: labelA?.id ?? null,
      });

      advanceClockSeconds(600);
      const pauseAt = clock.toISOString();
      const pauseRes = await timerPost(seeded.cookie, 'pause', {
        actionId: crypto.randomUUID(),
        occurredAt: pauseAt,
      });
      expect(pauseRes.status).toBe(200);

      // Attempting to change label while paused -> 409 TIMER_LABEL_LOCKED.
      advanceClockSeconds(5);
      const lockedLabelRes = await timerPost(seeded.cookie, 'start', {
        actionId: crypto.randomUUID(),
        occurredAt: clock.toISOString(),
        labelId: labelB?.id ?? null,
      });
      expect(lockedLabelRes.status).toBe(409);
      expect(((await lockedLabelRes.json()) as { error: { code: string } }).error.code).toBe(
        'TIMER_LABEL_LOCKED',
      );

      // Older action from stale device -> 409 TIMER_STALE_ACTION.
      const staleTime = new Date(Date.parse(pauseAt) - 10_000).toISOString();
      const staleRes = await timerPost(seeded.cookie, 'finish', {
        actionId: crypto.randomUUID(),
        occurredAt: staleTime,
      });
      expect(staleRes.status).toBe(409);
      expect(((await staleRes.json()) as { error: { code: string } }).error.code).toBe(
        'TIMER_STALE_ACTION',
      );

      // Idempotent offline replay of finish must not double-count sessions or rewards.
      const finishActionId = crypto.randomUUID();
      const finishTime = clock.toISOString();
      const firstFinish = await timerPost(seeded.cookie, 'finish', {
        actionId: finishActionId,
        occurredAt: finishTime,
      });
      expect(firstFinish.status).toBe(200);

      const duplicateFinish = await timerPost(seeded.cookie, 'finish', {
        actionId: finishActionId,
        occurredAt: finishTime,
      });
      expect(duplicateFinish.status).toBe(200);

      const sessions = await db
        .select()
        .from(focusSessions)
        .where(eq(focusSessions.userId, seeded.id));
      const rewards = await db
        .select()
        .from(rewardEvents)
        .where(eq(rewardEvents.userId, seeded.id));
      expect(sessions).toHaveLength(1);
      expect(rewards).toHaveLength(1);

      // Verify structured Pino HTTP request logs were emitted for /api/timer/*.
      const timerLogs = pinoLines
        .map((line) => JSON.parse(line) as { msg?: string; path?: string; status?: number })
        .filter((entry) => entry.msg === 'http_request' && entry.path?.startsWith('/api/timer'));
      expect(timerLogs.length).toBeGreaterThan(5);
      expect(timerLogs.some((entry) => entry.status === 200)).toBe(true);
      expect(timerLogs.some((entry) => entry.status === 409)).toBe(true);
    } finally {
      await cleanupUser(seeded.id);
    }
  });
});
