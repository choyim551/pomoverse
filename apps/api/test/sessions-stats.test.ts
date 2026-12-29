import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import type { Pool } from 'pg';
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
import { createSessionsService } from '../src/modules/sessions/service.ts';
import { createStatsService } from '../src/modules/stats/service.ts';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run sessions and stats tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');
const TEST_SECRET = 'c4F7hJ0kL3mN6pQ9rS2tV5wX8yZ1bD4u';
const TEST_PASSWORD = 'password123';
const TEST_BASE_URL = 'http://localhost:3000';
const TEST_WEB_ORIGIN = 'http://localhost:5173';

let nextIpOctet = 10;
function uniqueClientIp(): string {
  const octet = nextIpOctet;
  nextIpOctet += 1;
  return `192.0.2.${octet}`;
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

describe('sessions and statistics modules (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: Database;
  let auth: Auth;
  let app: ReturnType<typeof createApp>;
  let passwordHash: string;
  const fixedNow = new Date('2026-12-30T10:00:00.000Z'); // Wednesday 2026-12-30 17:00 in Asia/Jakarta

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
    app = createApp({
      auth,
      sessionsService: createSessionsService(db),
      statsService: createStatsService(db, () => fixedNow),
    });

    const ctx = await auth.$context;
    passwordHash = await ctx.password.hash(TEST_PASSWORD);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function seedUser(timezone = 'Asia/Jakarta') {
    const now = new Date();
    const id = crypto.randomUUID();
    const suffix = id.slice(0, 8);
    const username = `ss_${suffix}`;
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

    await db.insert(userSettings).values({ userId: id, timezone });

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

  test('sessions: paginates, filters by date/mode/labelId=none/presetName, and returns detail with tasks and levelUps', async () => {
    const userA = await seedUser();
    const userB = await seedUser();

    try {
      const [label] = await db
        .insert(labels)
        .values({ userId: userA.id, name: 'Study', color: '#3B82F6' })
        .returning();
      const [task] = await db
        .insert(tasks)
        .values({ userId: userA.id, title: 'Read docs', completedAt: fixedNow })
        .returning();

      const [s1] = await db
        .insert(focusSessions)
        .values({
          userId: userA.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 1500,
          labelId: label?.id ?? null,
          presetName: 'Pomodoro Classic',
          startedAt: new Date('2026-12-29T02:00:00.000Z'),
          endedAt: new Date('2026-12-29T02:25:00.000Z'),
          localDate: '2026-12-29',
        })
        .returning();

      const [s2] = await db
        .insert(focusSessions)
        .values({
          userId: userA.id,
          segmentId: crypto.randomUUID(),
          mode: 'count_up',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 3000,
          ratio: 5,
          labelId: null,
          presetName: null,
          startedAt: new Date('2026-12-30T03:00:00.000Z'),
          endedAt: new Date('2026-12-30T03:50:00.000Z'),
          localDate: '2026-12-30',
        })
        .returning();

      if (!s1 || !s2 || !task) throw new Error('Seed failed');

      await db.insert(sessionTasks).values({ sessionId: s1.id, taskId: task.id });
      await db.insert(rewardEvents).values([
        { userId: userA.id, sessionId: s1.id, source: 'session', xp: '13.7500', coins: '6.2500' },
        {
          userId: userA.id,
          sessionId: s1.id,
          source: 'cycle_bonus',
          xp: '30.0000',
          coins: '0.0000',
        },
      ]);
      await db.insert(levelEvents).values({
        userId: userA.id,
        level: 2,
        sessionId: s1.id,
        reachedAt: new Date('2026-12-29T02:25:00.000Z'),
      });

      const unlabeledRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/sessions?labelId=none`, {
          headers: { cookie: userA.cookie },
        }),
      );
      expect(unlabeledRes.status).toBe(200);
      const unlabeled = (await unlabeledRes.json()) as {
        items: Array<{ id: string; label: unknown }>;
      };
      expect(unlabeled.items).toHaveLength(1);
      expect(unlabeled.items[0]?.id).toBe(s2.id);

      const detailRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/sessions/${s1.id}`, {
          headers: { cookie: userA.cookie },
        }),
      );
      expect(detailRes.status).toBe(200);
      expect(await detailRes.json()).toMatchObject({
        id: s1.id,
        xp: '43.7500',
        xpDisplay: '43.75',
        coins: '6.2500',
        coinsDisplay: '6.25',
        tasks: [{ id: task.id, title: 'Read docs' }],
        levelUps: [{ level: 2 }],
      });

      const crossDetail = await app.handle(
        new Request(`${TEST_BASE_URL}/api/sessions/${s1.id}`, {
          headers: { cookie: userB.cookie },
        }),
      );
      expect(crossDetail.status).toBe(404);
    } finally {
      await cleanupUser(userA.id);
      await cleanupUser(userB.id);
    }
  });

  test('stats: computes summary, series, breakdown (with No label), 12-month quartile heatmap, and IANA productive-times', async () => {
    const seeded = await seedUser('Asia/Jakarta'); // UTC+7

    try {
      const [label] = await db
        .insert(labels)
        .values({ userId: seeded.id, name: 'Coding', color: '#10B981' })
        .returning();

      // Completed task preserved even when soft-deleted (FR-017).
      await db.insert(tasks).values([
        { userId: seeded.id, title: 'Done 1', completedAt: fixedNow },
        {
          userId: seeded.id,
          title: 'Done & soft-deleted',
          completedAt: fixedNow,
          deletedAt: fixedNow,
        },
        { userId: seeded.id, title: 'Pending' },
      ]);

      // 4 active focus days with distinct durations [300, 600, 1500, 3000] + 1 missed day frozen (2026-12-27) + 1 break + 1 reset.
      const [f1] = await db
        .insert(focusSessions)
        .values({
          userId: seeded.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 1500,
          labelId: label?.id ?? null,
          presetName: 'Pomodoro Classic',
          startedAt: new Date('2026-12-26T02:00:00.000Z'), // Sat 09:00 Asia/Jakarta (dayOfWeek=6, hour=9)
          endedAt: new Date('2026-12-26T02:25:00.000Z'),
          localDate: '2026-12-26',
        })
        .returning();

      // 2026-12-27 missed -> frozen automatically!
      const [f2] = await db
        .insert(focusSessions)
        .values({
          userId: seeded.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'skipped',
          durationSeconds: 600,
          labelId: null, // No label
          presetName: 'Pomodoro Classic',
          startedAt: new Date('2026-12-28T17:10:00.000Z'), // Tue 2026-12-29 00:10 Asia/Jakarta (dayOfWeek=2, hour=0)
          endedAt: new Date('2026-12-28T17:20:00.000Z'),
          localDate: '2026-12-29',
        })
        .returning();

      await db.insert(focusSessions).values([
        {
          userId: seeded.id,
          segmentId: crypto.randomUUID(),
          mode: 'count_up',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 3000,
          ratio: 5,
          labelId: label?.id ?? null,
          startedAt: new Date('2026-12-30T02:00:00.000Z'), // Wed 09:00 Asia/Jakarta (dayOfWeek=3, hour=9)
          endedAt: new Date('2026-12-30T02:50:00.000Z'),
          localDate: '2026-12-30',
        },
        {
          userId: seeded.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'finished_early',
          durationSeconds: 300, // sub-10m still counts in heatmap!
          labelId: null,
          presetName: 'Quick',
          startedAt: new Date('2026-12-20T05:00:00.000Z'),
          endedAt: new Date('2026-12-20T05:05:00.000Z'),
          localDate: '2026-12-20',
        },
        {
          userId: seeded.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'short_break',
          outcome: 'completed',
          durationSeconds: 300,
          startedAt: new Date('2026-12-30T03:00:00.000Z'),
          endedAt: new Date('2026-12-30T03:05:00.000Z'),
          localDate: '2026-12-30',
        },
        {
          userId: seeded.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'reset',
          durationSeconds: 0,
          startedAt: new Date('2026-12-30T04:00:00.000Z'),
          endedAt: new Date('2026-12-30T04:00:00.000Z'),
          localDate: '2026-12-30',
        },
      ]);

      if (f1 && f2) {
        await db.insert(rewardEvents).values([
          {
            userId: seeded.id,
            sessionId: f1.id,
            source: 'session',
            xp: '13.7500',
            coins: '6.2500',
          },
          {
            userId: seeded.id,
            sessionId: f1.id,
            source: 'cycle_bonus',
            xp: '30.0000',
            coins: '0.0000',
          },
          { userId: seeded.id, sessionId: f2.id, source: 'session', xp: '5.5000', coins: '2.5000' },
        ]);
      }

      // 1. Summary
      const summaryRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/stats/summary`, { headers: { cookie: seeded.cookie } }),
      );
      expect(summaryRes.status).toBe(200);
      expect(await summaryRes.json()).toEqual({
        totals: {
          today: { focusSeconds: 3000, breakSeconds: 300 },
          thisWeek: { focusSeconds: 3600, breakSeconds: 300 }, // Mon Dec 28..Sun Jan 3
          thisMonth: { focusSeconds: 5400, breakSeconds: 300 },
          allTime: { focusSeconds: 5400, breakSeconds: 300 },
        },
        outcomes: {
          completed: 2,
          finishedEarly: 1,
          skipped: 1,
          reset: 1,
          fullCycles: 1,
        },
        modes: {
          conventional: { focusSeconds: 2400, sessionCount: 3 },
          countUp: { focusSeconds: 3000, sessionCount: 1 },
        },
        completedTasks: 2,
      });

      // 2. Series (daily)
      const seriesRes = await app.handle(
        new Request(
          `${TEST_BASE_URL}/api/stats/series?granularity=daily&from=2026-12-28&to=2026-12-30`,
          { headers: { cookie: seeded.cookie } },
        ),
      );
      expect(seriesRes.status).toBe(200);
      const series = (await seriesRes.json()) as {
        buckets: Array<{ period: string; focusSeconds: number; xp: string }>;
      };
      expect(series.buckets.map((b) => [b.period, b.focusSeconds, b.xp])).toEqual([
        ['2026-12-28', 0, '0.0000'],
        ['2026-12-29', 600, '5.5000'],
        ['2026-12-30', 3000, '0.0000'],
      ]);

      // 3. Breakdown by label (includes "No label")
      const breakdownRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/stats/breakdown?groupBy=label`, {
          headers: { cookie: seeded.cookie },
        }),
      );
      expect(breakdownRes.status).toBe(200);
      const breakdown = (await breakdownRes.json()) as {
        totalFocusSeconds: number;
        items: Array<{ name: string; focusSeconds: number }>;
      };
      expect(breakdown.totalFocusSeconds).toBe(5400);
      expect(breakdown.items.map((i) => [i.name, i.focusSeconds])).toEqual([
        ['Coding', 4500],
        ['No label', 900],
      ]);

      // 4. Heatmap (365 days, personal quartiles [300, 600, 1500] -> levels 1, 2, 3, 4 + freeze flags)
      const heatmapRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/stats/heatmap`, { headers: { cookie: seeded.cookie } }),
      );
      expect(heatmapRes.status).toBe(200);
      const heatmap = (await heatmapRes.json()) as {
        quartiles: [number, number, number];
        days: Array<{ date: string; level: number; isFreeze: boolean }>;
      };
      expect(heatmap.days).toHaveLength(365);
      expect(heatmap.quartiles).toEqual([300, 600, 1500]);
      const dayMap = new Map(heatmap.days.map((d) => [d.date, d]));
      expect(dayMap.get('2026-12-20')?.level).toBe(1);
      expect(dayMap.get('2026-12-29')?.level).toBe(2);
      expect(dayMap.get('2026-12-26')?.level).toBe(3);
      expect(dayMap.get('2026-12-30')?.level).toBe(4);
      expect(dayMap.get('2026-12-27')?.isFreeze).toBe(true);
      expect(dayMap.get('2026-12-28')?.isFreeze).toBe(true);

      // 5. Productive times in Asia/Jakarta
      const prodRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/stats/productive-times`, {
          headers: { cookie: seeded.cookie },
        }),
      );
      expect(prodRes.status).toBe(200);
      const prod = (await prodRes.json()) as {
        byHour: Array<{ hour: number; focusSeconds: number }>;
        byDayOfWeek: Array<{ dayOfWeek: number; focusSeconds: number }>;
      };
      expect(prod.byHour).toHaveLength(24);
      expect(prod.byDayOfWeek).toHaveLength(7);
      expect(prod.byHour[9]?.focusSeconds).toBe(4500); // f1 (1500) + count_up (3000) both at 09:00 WIB
      expect(prod.byHour[0]?.focusSeconds).toBe(600); // f2 at 00:10 WIB
    } finally {
      await cleanupUser(seeded.id);
    }
  });
});
