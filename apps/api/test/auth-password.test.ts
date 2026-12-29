import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import type { Pool } from 'pg';
import { createApp } from '../src/app.ts';
import { createDatabase, type Database } from '../src/db/client.ts';
import { account, session, user, verification } from '../src/db/schema/index.ts';
import {
  PASSWORD_RESET_EXPIRES_IN_SECONDS,
  createAuth,
  type Auth,
} from '../src/modules/auth/auth.ts';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run auth password integration tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');
const TEST_SECRET = 'z3C6vB9nM2kL5jH8gF1dS4aP7oI0uY3x';
const INITIAL_PASSWORD = 'password123';
const NEW_PASSWORD = 'newpassword456';
const TEST_BASE_URL = 'http://localhost:3000';
const TEST_WEB_ORIGIN = 'http://localhost:5173';

let nextIpOctet = 10;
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

describe('password reset and change password (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: Database;
  let auth: Auth;
  let app: ReturnType<typeof createApp>;
  let initialPasswordHash: string;
  const sentResetEmails: Array<{ email: string; name: string; url: string; token: string }> = [];

  beforeAll(async () => {
    const connection = createDatabase(testDatabaseUrl);
    pool = connection.pool;
    db = connection.db;
    await migrate(db, { migrationsFolder });

    auth = createAuth(db, {
      secret: TEST_SECRET,
      baseURL: TEST_BASE_URL,
      trustedOrigins: [TEST_WEB_ORIGIN],
      sendResetPassword: async ({ user: targetUser, url, token }) => {
        sentResetEmails.push({
          email: targetUser.email,
          name: targetUser.name,
          url,
          token,
        });
      },
    });
    app = createApp({ auth });

    const ctx = await auth.$context;
    initialPasswordHash = await ctx.password.hash(INITIAL_PASSWORD);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function seedVerifiedUser() {
    const now = new Date();
    const id = crypto.randomUUID();
    const suffix = id.slice(0, 8);
    const username = `pw_${suffix}`;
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
      password: initialPasswordHash,
      createdAt: now,
      updatedAt: now,
    });

    return { id, username, email };
  }

  async function signIn(email: string, password: string) {
    const response = await app.handle(
      new Request(`${TEST_BASE_URL}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: TEST_WEB_ORIGIN,
          'x-forwarded-for': uniqueClientIp(),
        },
        body: JSON.stringify({ email, password }),
      }),
    );
    return response;
  }

  async function cleanupUser(userId: string) {
    await db.delete(user).where(eq(user.id, userId));
  }

  test('request-password-reset sends a 5-minute reset token and returns generic 200 for unknown emails', async () => {
    const seeded = await seedVerifiedUser();
    const countBefore = sentResetEmails.length;

    try {
      const before = Date.now();
      const response = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/request-password-reset`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_WEB_ORIGIN,
            'x-forwarded-for': uniqueClientIp(),
          },
          body: JSON.stringify({
            email: seeded.email,
            redirectTo: `${TEST_WEB_ORIGIN}/reset-password`,
          }),
        }),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('x-request-id')).toBeTruthy();

      const sent = sentResetEmails.slice(countBefore).find((e) => e.email === seeded.email);
      expect(sent).toBeDefined();
      expect(typeof sent?.token).toBe('string');

      const [row] = await db
        .select()
        .from(verification)
        .where(eq(verification.identifier, `reset-password:${sent?.token ?? ''}`));
      expect(row).toBeDefined();
      const ttlMs = (row?.expiresAt.getTime() ?? 0) - before;
      const expectedMs = PASSWORD_RESET_EXPIRES_IN_SECONDS * 1000;
      expect(ttlMs).toBeGreaterThan(expectedMs - 15_000);
      expect(ttlMs).toBeLessThan(expectedMs + 15_000);

      const unknownBefore = sentResetEmails.length;
      const unknownRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/request-password-reset`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_WEB_ORIGIN,
            'x-forwarded-for': uniqueClientIp(),
          },
          body: JSON.stringify({ email: 'missing@example.test' }),
        }),
      );
      expect(unknownRes.status).toBe(200);
      expect(sentResetEmails.length).toBe(unknownBefore);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('reset-password rejects invalid/expired token and short password, and revokes all sessions on success', async () => {
    const seeded = await seedVerifiedUser();
    const countBefore = sentResetEmails.length;

    try {
      const deviceARes = await signIn(seeded.email, INITIAL_PASSWORD);
      const deviceBRes = await signIn(seeded.email, INITIAL_PASSWORD);
      expect(deviceARes.status).toBe(200);
      expect(deviceBRes.status).toBe(200);

      await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/request-password-reset`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_WEB_ORIGIN,
            'x-forwarded-for': uniqueClientIp(),
          },
          body: JSON.stringify({ email: seeded.email }),
        }),
      );
      const sent = sentResetEmails.slice(countBefore).find((e) => e.email === seeded.email);
      const token = sent?.token ?? '';

      const invalidTokenRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/reset-password`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_WEB_ORIGIN,
            'x-forwarded-for': uniqueClientIp(),
          },
          body: JSON.stringify({ token: 'invalid-token', newPassword: NEW_PASSWORD }),
        }),
      );
      expect(invalidTokenRes.status).toBe(400);

      const shortPasswordRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/reset-password`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_WEB_ORIGIN,
            'x-forwarded-for': uniqueClientIp(),
          },
          body: JSON.stringify({ token, newPassword: 'short' }),
        }),
      );
      expect(shortPasswordRes.status).toBe(400);

      const resetRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/reset-password`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_WEB_ORIGIN,
            'x-forwarded-for': uniqueClientIp(),
          },
          body: JSON.stringify({ token, newPassword: NEW_PASSWORD }),
        }),
      );
      expect(resetRes.status).toBe(200);

      const remainingSessions = await db
        .select()
        .from(session)
        .where(eq(session.userId, seeded.id));
      expect(remainingSessions).toHaveLength(0);

      const reusedTokenRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/reset-password`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_WEB_ORIGIN,
            'x-forwarded-for': uniqueClientIp(),
          },
          body: JSON.stringify({ token, newPassword: 'anotherpassword' }),
        }),
      );
      expect(reusedTokenRes.status).toBe(400);

      expect((await signIn(seeded.email, INITIAL_PASSWORD)).status).toBe(401);
      expect((await signIn(seeded.email, NEW_PASSWORD)).status).toBe(200);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('change-password requires current password and always revokes other device sessions', async () => {
    const seeded = await seedVerifiedUser();

    try {
      const deviceARes = await signIn(seeded.email, INITIAL_PASSWORD);
      const deviceBRes = await signIn(seeded.email, INITIAL_PASSWORD);
      const deviceACookie = extractSessionCookiePair(deviceARes);
      const deviceBCookie = extractSessionCookiePair(deviceBRes);

      const wrongCurrentRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/change-password`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_WEB_ORIGIN,
            cookie: deviceACookie,
            'x-forwarded-for': uniqueClientIp(),
          },
          body: JSON.stringify({
            currentPassword: 'wrong-password',
            newPassword: NEW_PASSWORD,
          }),
        }),
      );
      expect(wrongCurrentRes.status).toBe(400);

      const changeRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/change-password`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_WEB_ORIGIN,
            cookie: deviceACookie,
            'x-forwarded-for': uniqueClientIp(),
          },
          body: JSON.stringify({
            currentPassword: INITIAL_PASSWORD,
            newPassword: NEW_PASSWORD,
            revokeOtherSessions: false,
          }),
        }),
      );
      expect(changeRes.status).toBe(200);
      const rotatedCookie = extractSessionCookiePair(changeRes);

      const deviceASession = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/get-session`, {
          method: 'GET',
          headers: { cookie: rotatedCookie, 'x-forwarded-for': uniqueClientIp() },
        }),
      );
      expect((await deviceASession.json()) as { user?: { id: string } } | null).toMatchObject({
        user: { id: seeded.id },
      });

      const deviceBSession = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/get-session`, {
          method: 'GET',
          headers: { cookie: deviceBCookie, 'x-forwarded-for': uniqueClientIp() },
        }),
      );
      expect(await deviceBSession.json()).toBeNull();
    } finally {
      await cleanupUser(seeded.id);
    }
  });
});
