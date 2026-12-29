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
  freezeDays,
  levelEvents,
  rewardEvents,
  user,
  userSettings,
} from '../src/db/schema/index.ts';
import { createAuth, type Auth } from '../src/modules/auth/auth.ts';
import { createRewardsService } from '../src/modules/rewards/service.ts';
import { createStreaksService } from '../src/modules/streaks/service.ts';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run rewards and streaks tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');
const TEST_SECRET = 'q8S1uW4yZ7bC0dF3gH6jK9mN2pR5tV8x';
const TEST_PASSWORD = 'password123';
const TEST_BASE_URL = 'http://localhost:3000';
const TEST_WEB_ORIGIN = 'http://localhost:5173';

let nextIpOctet = 200;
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

describe('rewards and streaks modules (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: Database;
  let auth: Auth;
  let app: ReturnType<typeof createApp>;
  let passwordHash: string;
  const fixedNow = new Date('2026-12-30T10:00:00.000Z'); // Wednesday 2026-12-30 in Asia/Jakarta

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
      rewardsService: createRewardsService(db),
      streaksService: createStreaksService(db, () => fixedNow),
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
    const username = `rs_${suffix}`;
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

  test('GET /api/rewards/summary returns exact session vs cycle bonus XP, coins, level, and display strings', async () => {
    const seeded = await seedUser();
    const now = new Date();

    try {
      const [s1] = await db
        .insert(focusSessions)
        .values({
          userId: seeded.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 1500,
          startedAt: now,
          endedAt: new Date(now.getTime() + 1_500_000),
          localDate: '2026-12-30',
        })
        .returning();
      if (!s1) throw new Error('Failed to insert session');

      await db.insert(rewardEvents).values([
        {
          userId: seeded.id,
          sessionId: s1.id,
          source: 'session',
          xp: '55.9125',
          coins: '25.6875',
        },
        {
          userId: seeded.id,
          sessionId: s1.id,
          source: 'cycle_bonus',
          xp: '30.0000',
          coins: '0.0000',
        },
      ]);

      const res = await app.handle(
        new Request(`${TEST_BASE_URL}/api/rewards/summary`, {
          headers: { cookie: seeded.cookie },
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        level: 2,
        totalXp: '85.9125',
        totalXpDisplay: '85.91',
        sessionXp: '55.9125',
        sessionXpDisplay: '55.91',
        cycleBonusXp: '30.0000',
        cycleBonusXpDisplay: '30',
        currentLevelXp: '35.9125',
        nextLevelRequiredXp: '75.0000',
        xpToNextLevel: '39.0875',
        xpToNextLevelDisplay: '39.08',
        progressRatio: 0.47,
        totalCoins: '25.6875',
        totalCoinsDisplay: '25.68',
      });
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('GET /api/rewards/level-events paginates user-scoped level-up history', async () => {
    const seeded = await seedUser();
    const now = new Date();

    try {
      const [s1] = await db
        .insert(focusSessions)
        .values({
          userId: seeded.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 1500,
          startedAt: now,
          endedAt: new Date(now.getTime() + 1_500_000),
          localDate: '2026-12-30',
        })
        .returning();
      if (!s1) throw new Error('Failed to insert session');

      await db.insert(levelEvents).values([
        {
          userId: seeded.id,
          level: 2,
          sessionId: s1.id,
          reachedAt: new Date('2026-12-28T10:00:00Z'),
        },
        {
          userId: seeded.id,
          level: 3,
          sessionId: s1.id,
          reachedAt: new Date('2026-12-29T10:00:00Z'),
        },
        {
          userId: seeded.id,
          level: 4,
          sessionId: s1.id,
          reachedAt: new Date('2026-12-30T10:00:00Z'),
        },
      ]);

      const res = await app.handle(
        new Request(`${TEST_BASE_URL}/api/rewards/level-events?page=1&limit=2`, {
          headers: { cookie: seeded.cookie },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        items: Array<{ level: number }>;
        pagination: { page: number; limit: number; total: number; totalPages: number };
      };
      expect(body.items.map((i) => i.level)).toEqual([4, 3]);
      expect(body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('GET /api/streaks evaluates active days, ignores sub-10m sessions, and persists cross-week freezes', async () => {
    const seeded = await seedUser('Asia/Jakarta');

    try {
      const insertSession = (
        localDate: string,
        durationSeconds: number,
        outcome: 'completed' | 'reset' = 'completed',
      ) => {
        const ts = new Date(`${localDate}T10:00:00.000Z`);
        return db.insert(focusSessions).values({
          userId: seeded.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome,
          durationSeconds,
          startedAt: ts,
          endedAt: new Date(ts.getTime() + durationSeconds * 1000),
          localDate,
        });
      };

      // Active Fri 2026-12-25; missed Sat 26, Sun 27 (week 1), Mon 28, Tue 29 (week 2); active Wed 30.
      await insertSession('2026-12-25', 1500);
      await insertSession('2026-12-26', 300); // under 10m -> does not count
      await insertSession('2026-12-28', 0, 'reset'); // reset -> does not count
      await insertSession('2026-12-30', 600);

      const res = await app.handle(
        new Request(`${TEST_BASE_URL}/api/streaks`, { headers: { cookie: seeded.cookie } }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        currentStreak: number;
        longestStreak: number;
        activeToday: boolean;
        timezone: string;
        weekStart: string;
        weekEnd: string;
        freezesAllowance: number;
        freezesUsedThisWeek: number;
        freezesRemainingThisWeek: number;
        recentFreezeDays: string[];
      };

      expect(body).toEqual({
        currentStreak: 2,
        longestStreak: 2,
        activeToday: true,
        timezone: 'Asia/Jakarta',
        weekStart: '2026-12-28',
        weekEnd: '2027-01-03',
        freezesAllowance: 2,
        freezesUsedThisWeek: 2,
        freezesRemainingThisWeek: 0,
        recentFreezeDays: ['2026-12-29', '2026-12-28', '2026-12-27', '2026-12-26'],
      });

      const persisted = await db.select().from(freezeDays).where(eq(freezeDays.userId, seeded.id));
      expect(persisted.map((r) => r.day).sort()).toEqual([
        '2026-12-26',
        '2026-12-27',
        '2026-12-28',
        '2026-12-29',
      ]);
    } finally {
      await cleanupUser(seeded.id);
    }
  });
});
