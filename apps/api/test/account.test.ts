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
  presets,
  rewardEvents,
  session,
  tasks,
  timerStates,
  user,
  verification,
} from '../src/db/schema/index.ts';
import {
  ACCOUNT_DELETION_GRACE_MS,
  purgeExpiredAccounts,
} from '../src/jobs/purge-deleted-accounts.ts';
import { createLogger } from '../src/lib/logger.ts';
import type { Mailer } from '../src/lib/mailer.ts';
import { RESTORE_TOKEN_PREFIX, createAccountService } from '../src/modules/account/service.ts';
import { createAuth, type Auth } from '../src/modules/auth/auth.ts';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run account integration tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');
const TEST_SECRET = 'w5Y8bC1dF4gH7jK0mN3pQ6rS9tV2xZ5u';
const TEST_PASSWORD = 'password123';
const TEST_BASE_URL = 'http://localhost:3000';
const TEST_WEB_ORIGIN = 'http://localhost:5173';

let nextIpOctet = 50;
function uniqueClientIp(): string {
  const octet = nextIpOctet;
  nextIpOctet += 1;
  return `203.0.113.${octet}`;
}

// Extracts the signed session cookie pair (`name=value`) from Set-Cookie headers.
function extractSessionCookiePair(response: Response): string {
  const raw = response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith('better-auth.session_token='));
  if (!raw) {
    throw new Error('Expected better-auth.session_token cookie in response.');
  }
  return raw.split(';')[0] ?? raw;
}

describe('account management endpoints and purge job (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: Database;
  let auth: Auth;
  let app: ReturnType<typeof createApp>;
  let passwordHash: string;

  const sentVerificationChanges: Array<{ to: string; url: string }> = [];
  const sentChangeNotices: Array<{ to: string; newEmail: string }> = [];
  const sentDeletionEmails: Array<{ to: string; permanentDeletionAt: string }> = [];

  const fakeMailer: Mailer = {
    async sendVerificationEmail() {},
    async sendPasswordResetEmail() {},
    async sendEmailChangeVerification(input) {
      sentVerificationChanges.push({ to: input.to, url: input.url });
    },
    async sendEmailChangeNotice(input) {
      sentChangeNotices.push({ to: input.to, newEmail: input.newEmail });
    },
    async sendDeletionRequestedEmail(input) {
      sentDeletionEmails.push({ to: input.to, permanentDeletionAt: input.permanentDeletionAt });
    },
  };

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
    const accountService = createAccountService({
      db,
      auth,
      mailer: fakeMailer,
    });
    app = createApp({ auth, accountService });

    const ctx = await auth.$context;
    passwordHash = await ctx.password.hash(TEST_PASSWORD);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function seedVerifiedUser(deletionRequestedAt: Date | null = null) {
    const now = new Date();
    const id = crypto.randomUUID();
    const suffix = id.slice(0, 8);
    const username = `ac_${suffix}`;
    const email = `${username}@example.test`;

    await db.insert(user).values({
      id,
      name: username,
      username,
      email,
      emailVerified: true,
      deletionRequestedAt,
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

    return { id, username, email };
  }

  async function signIn(email: string) {
    const response = await app.handle(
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
    expect(response.status).toBe(200);
    return extractSessionCookiePair(response);
  }

  async function cleanupUser(userId: string) {
    await db.delete(user).where(eq(user.id, userId));
  }

  test('POST /api/account/email-change verifies password, notifies old email, and updates email only after verification', async () => {
    const seeded = await seedVerifiedUser();
    const other = await seedVerifiedUser();
    const newEmail = `new_${seeded.username}@example.test`;

    try {
      const cookie = await signIn(seeded.email);

      const wrongPw = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/email-change`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ newEmail, currentPassword: 'wrong-password' }),
        }),
      );
      expect(wrongPw.status).toBe(401);

      const sameEmail = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/email-change`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ newEmail: seeded.email, currentPassword: TEST_PASSWORD }),
        }),
      );
      expect(sameEmail.status).toBe(409);

      const takenEmail = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/email-change`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ newEmail: other.email, currentPassword: TEST_PASSWORD }),
        }),
      );
      expect(takenEmail.status).toBe(409);

      const okRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/email-change`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ newEmail, currentPassword: TEST_PASSWORD }),
        }),
      );
      expect(okRes.status).toBe(200);
      const body = (await okRes.json()) as {
        status: string;
        pendingEmail: string;
        expiresAt: string;
      };
      expect(body.status).toBe('verification_sent');
      expect(body.pendingEmail).toBe(newEmail);

      // Old email must remain active until verification completes.
      const [beforeVerify] = await db.select().from(user).where(eq(user.id, seeded.id));
      expect(beforeVerify?.email).toBe(seeded.email);

      const verificationEmail = sentVerificationChanges.find((e) => e.to === newEmail);
      const noticeEmail = sentChangeNotices.find(
        (e) => e.to === seeded.email && e.newEmail === newEmail,
      );
      expect(verificationEmail).toBeDefined();
      expect(noticeEmail).toBeDefined();

      const verifyRes = await app.handle(
        new Request(verificationEmail?.url ?? '', {
          method: 'GET',
          headers: { origin: TEST_WEB_ORIGIN },
        }),
      );
      expect(verifyRes.status).toBe(200);

      const [afterVerify] = await db.select().from(user).where(eq(user.id, seeded.id));
      expect(afterVerify?.email).toBe(newEmail);
    } finally {
      await cleanupUser(seeded.id);
      await cleanupUser(other.id);
    }
  });

  test('GET /api/account/deletion-preview returns exact counts and decimal totals', async () => {
    const seeded = await seedVerifiedUser();
    const now = new Date();

    try {
      const cookie = await signIn(seeded.email);
      await db.insert(presets).values({
        userId: seeded.id,
        name: 'Deep Work',
        focusMinutes: 50,
        shortBreakMinutes: 10,
        longBreakMinutes: 20,
        sessionsBeforeLongBreak: 4,
      });
      await db.insert(labels).values({ userId: seeded.id, name: 'Study', color: '#3B82F6' });
      await db.insert(tasks).values([
        { userId: seeded.id, title: 'Active task' },
        { userId: seeded.id, title: 'Deleted task', deletedAt: now },
      ]);

      const [focusSession] = await db
        .insert(focusSessions)
        .values({
          userId: seeded.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 645,
          startedAt: now,
          endedAt: new Date(now.getTime() + 645_000),
          localDate: '2026-12-30',
        })
        .returning();
      if (!focusSession) throw new Error('Failed to insert session');

      await db.insert(rewardEvents).values({
        userId: seeded.id,
        sessionId: focusSession.id,
        source: 'session',
        xp: '5.9125',
        coins: '2.6875',
      });

      const res = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/deletion-preview`, { headers: { cookie } }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        sessionsCount: 1,
        totalFocusSeconds: 645,
        totalXp: '5.9125',
        totalCoins: '2.6875',
        presetsCount: 1,
        labelsCount: 1,
        tasksCount: 1,
      });
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('deletion-request pauses timer, revokes sessions, emails date, and restore recovers account', async () => {
    const seeded = await seedVerifiedUser();
    const startedAt = new Date(Date.now() - 120_000);

    try {
      const cookieA = await signIn(seeded.email);
      await signIn(seeded.email);

      await db.insert(timerStates).values({
        userId: seeded.id,
        mode: 'count_up',
        phase: 'focus',
        status: 'running',
        segmentId: crypto.randomUUID(),
        startedAt,
        runningSince: startedAt,
        accumulatedSeconds: 60,
      });

      const wrongPw = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/deletion-request`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: cookieA },
          body: JSON.stringify({ password: 'wrong-password' }),
        }),
      );
      expect(wrongPw.status).toBe(401);

      const delRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/deletion-request`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: cookieA },
          body: JSON.stringify({ password: TEST_PASSWORD }),
        }),
      );
      expect(delRes.status).toBe(200);
      const delBody = (await delRes.json()) as {
        deletionRequestedAt: string;
        permanentDeletionAt: string;
      };
      expect(
        Date.parse(delBody.permanentDeletionAt) - Date.parse(delBody.deletionRequestedAt),
      ).toBe(ACCOUNT_DELETION_GRACE_MS);

      const [pausedTimer] = await db
        .select()
        .from(timerStates)
        .where(eq(timerStates.userId, seeded.id));
      expect(pausedTimer?.status).toBe('paused');
      expect(pausedTimer?.runningSince).toBeNull();
      expect(pausedTimer?.accumulatedSeconds).toBeGreaterThanOrEqual(170);

      const activeSessions = await db.select().from(session).where(eq(session.userId, seeded.id));
      expect(activeSessions).toHaveLength(0);

      expect(sentDeletionEmails.some((e) => e.to === seeded.email)).toBe(true);

      const [tokenRow] = await db
        .select()
        .from(verification)
        .where(eq(verification.value, seeded.id));
      expect(tokenRow?.identifier.startsWith(RESTORE_TOKEN_PREFIX)).toBe(true);
      const restoreToken = tokenRow?.identifier.slice(RESTORE_TOKEN_PREFIX.length) ?? '';

      const badRestore = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/restore`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ restoreToken: 'invalid-token' }),
        }),
      );
      expect(badRestore.status).toBe(401);

      const restoreRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/restore`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ restoreToken }),
        }),
      );
      expect(restoreRes.status).toBe(200);
      expect(await restoreRes.json()).toEqual({ restored: true });

      const [restoredUser] = await db.select().from(user).where(eq(user.id, seeded.id));
      expect(restoredUser?.deletionRequestedAt).toBeNull();

      // Reusing restore token fails after restoration.
      const reuseRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/restore`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ restoreToken }),
        }),
      );
      expect(reuseRes.status).toBe(401);

      // Sign-in works again after restoration.
      await signIn(seeded.email);
    } finally {
      await db.delete(verification).where(eq(verification.value, seeded.id));
      await cleanupUser(seeded.id);
    }
  });

  test('purgeExpiredAccounts deletes only accounts past the 30-day grace period', async () => {
    const expiredAt = new Date(Date.now() - ACCOUNT_DELETION_GRACE_MS - 60_000);
    const recentAt = new Date(Date.now() - ACCOUNT_DELETION_GRACE_MS + 60_000);

    const expiredUser = await seedVerifiedUser(expiredAt);
    const recentUser = await seedVerifiedUser(recentAt);
    const activeUser = await seedVerifiedUser(null);

    try {
      const purgedCount = await purgeExpiredAccounts(db, createLogger({ level: 'silent' }));
      expect(purgedCount).toBeGreaterThanOrEqual(1);

      expect(await db.select().from(user).where(eq(user.id, expiredUser.id))).toHaveLength(0);
      expect(await db.select().from(user).where(eq(user.id, recentUser.id))).toHaveLength(1);
      expect(await db.select().from(user).where(eq(user.id, activeUser.id))).toHaveLength(1);
    } finally {
      await cleanupUser(expiredUser.id);
      await cleanupUser(recentUser.id);
      await cleanupUser(activeUser.id);
    }
  });
});
