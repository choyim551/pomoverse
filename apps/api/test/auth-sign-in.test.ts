import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import type { Pool } from 'pg';
import { createApp } from '../src/app.ts';
import { createDatabase, type Database } from '../src/db/client.ts';
import { account, session, user } from '../src/db/schema/index.ts';
import {
  SESSION_EXPIRES_IN_SECONDS,
  SIGN_IN_RATE_LIMIT_MAX_ATTEMPTS,
  createAuth,
  type Auth,
} from '../src/modules/auth/auth.ts';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run auth sign-in integration tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');
const TEST_SECRET = 'k8P3mR7tW2xY5zB9cD4fG6hJ1nQ0sV8u';
const TEST_PASSWORD = 'password123';
const TEST_BASE_URL = 'http://localhost:3000';
const TEST_WEB_ORIGIN = 'http://localhost:5173';

let nextIpOctet = 10;
function uniqueClientIp(): string {
  const octet = nextIpOctet;
  nextIpOctet += 1;
  return `198.51.100.${octet}`;
}

function postJson(app: ReturnType<typeof createApp>, routePath: string, body: unknown, ip: string) {
  return app.handle(
    new Request(`${TEST_BASE_URL}${routePath}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: TEST_WEB_ORIGIN,
        'x-forwarded-for': ip,
      },
      body: JSON.stringify(body),
    }),
  );
}

describe('sign-in endpoints (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: Database;
  let auth: Auth;
  let app: ReturnType<typeof createApp>;
  let passwordHash: string;
  const sentVerificationEmails: Array<{ email: string; name: string; url: string; token: string }> =
    [];

  beforeAll(async () => {
    const connection = createDatabase(testDatabaseUrl);
    pool = connection.pool;
    db = connection.db;
    await migrate(db, { migrationsFolder });

    auth = createAuth(db, {
      secret: TEST_SECRET,
      baseURL: TEST_BASE_URL,
      trustedOrigins: [TEST_WEB_ORIGIN],
      sendVerificationEmail: async ({ user: targetUser, url, token }) => {
        sentVerificationEmails.push({
          email: targetUser.email,
          name: targetUser.name,
          url,
          token,
        });
      },
    });
    app = createApp({ auth });

    const ctx = await auth.$context;
    passwordHash = await ctx.password.hash(TEST_PASSWORD);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function seedUser(overrides: { emailVerified?: boolean; deletionRequestedAt?: Date } = {}) {
    const now = new Date();
    const id = crypto.randomUUID();
    const suffix = id.slice(0, 8);
    const username = `u_${suffix}`;
    const email = `${username}@example.test`;

    await db.insert(user).values({
      id,
      name: username,
      username,
      email,
      emailVerified: overrides.emailVerified ?? true,
      deletionRequestedAt: overrides.deletionRequestedAt ?? null,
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

  async function cleanupUser(userId: string) {
    await db.delete(user).where(eq(user.id, userId));
  }

  function expectSessionCookie(response: Response) {
    const cookies = response.headers.getSetCookie();
    const sessionCookie = cookies.find((cookie) => cookie.startsWith('better-auth.session_token='));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Lax');
    expect(sessionCookie).toContain(`Max-Age=${SESSION_EXPIRES_IN_SECONDS}`);
  }

  test('POST /api/auth/sign-in/email signs in a verified user and creates a 30-day session', async () => {
    const seeded = await seedUser({ emailVerified: true });

    try {
      const before = Date.now();
      const response = await postJson(
        app,
        '/api/auth/sign-in/email',
        { email: seeded.email, password: TEST_PASSWORD },
        uniqueClientIp(),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('x-request-id')).toBeTruthy();
      expectSessionCookie(response);

      const body = (await response.json()) as {
        redirect: boolean;
        token: string;
        user: { id: string; email: string; username: string; password?: string };
      };
      expect(body.redirect).toBe(false);
      expect(typeof body.token).toBe('string');
      expect(body.user.id).toBe(seeded.id);
      expect(body.user.email).toBe(seeded.email);
      expect(body.user.username).toBe(seeded.username);
      expect(body.user.password).toBeUndefined();

      const sessions = await db.select().from(session).where(eq(session.userId, seeded.id));
      expect(sessions).toHaveLength(1);
      const expiresInMs = (sessions[0]?.expiresAt.getTime() ?? 0) - before;
      const expectedMs = SESSION_EXPIRES_IN_SECONDS * 1000;
      expect(expiresInMs).toBeGreaterThan(expectedMs - 60_000);
      expect(expiresInMs).toBeLessThan(expectedMs + 60_000);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('POST /api/auth/sign-in/username signs in a verified user and creates a 30-day session', async () => {
    const seeded = await seedUser({ emailVerified: true });

    try {
      const response = await postJson(
        app,
        '/api/auth/sign-in/username',
        { username: seeded.username, password: TEST_PASSWORD },
        uniqueClientIp(),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('x-request-id')).toBeTruthy();
      expectSessionCookie(response);

      const body = (await response.json()) as {
        redirect: boolean;
        token: string;
        user: { id: string; email: string; username: string };
      };
      expect(body.redirect).toBe(false);
      expect(typeof body.token).toBe('string');
      expect(body.user.id).toBe(seeded.id);
      expect(body.user.username).toBe(seeded.username);

      const sessions = await db.select().from(session).where(eq(session.userId, seeded.id));
      expect(sessions).toHaveLength(1);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('rejects wrong password and unknown account with 401', async () => {
    const seeded = await seedUser({ emailVerified: true });

    try {
      const wrongEmailPw = await postJson(
        app,
        '/api/auth/sign-in/email',
        { email: seeded.email, password: 'wrong-password' },
        uniqueClientIp(),
      );
      expect(wrongEmailPw.status).toBe(401);
      expect(((await wrongEmailPw.json()) as { code?: string }).code).toBe(
        'INVALID_EMAIL_OR_PASSWORD',
      );

      const unknownEmail = await postJson(
        app,
        '/api/auth/sign-in/email',
        { email: 'nobody@example.test', password: TEST_PASSWORD },
        uniqueClientIp(),
      );
      expect(unknownEmail.status).toBe(401);
      expect(((await unknownEmail.json()) as { code?: string }).code).toBe(
        'INVALID_EMAIL_OR_PASSWORD',
      );

      const wrongUsernamePw = await postJson(
        app,
        '/api/auth/sign-in/username',
        { username: seeded.username, password: 'wrong-password' },
        uniqueClientIp(),
      );
      expect(wrongUsernamePw.status).toBe(401);
      expect(((await wrongUsernamePw.json()) as { code?: string }).code).toBe(
        'INVALID_USERNAME_OR_PASSWORD',
      );

      const sessions = await db.select().from(session).where(eq(session.userId, seeded.id));
      expect(sessions).toHaveLength(0);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('blocks unverified email accounts with 403 EMAIL_NOT_VERIFIED and sends verification email on sign-in', async () => {
    const seeded = await seedUser({ emailVerified: false });
    const countBefore = sentVerificationEmails.length;

    try {
      const emailRes = await postJson(
        app,
        '/api/auth/sign-in/email',
        { email: seeded.email, password: TEST_PASSWORD },
        uniqueClientIp(),
      );
      expect(emailRes.status).toBe(403);
      expect(((await emailRes.json()) as { code?: string }).code).toBe('EMAIL_NOT_VERIFIED');

      const usernameRes = await postJson(
        app,
        '/api/auth/sign-in/username',
        { username: seeded.username, password: TEST_PASSWORD },
        uniqueClientIp(),
      );
      expect(usernameRes.status).toBe(403);
      expect(((await usernameRes.json()) as { code?: string }).code).toBe('EMAIL_NOT_VERIFIED');

      const sessions = await db.select().from(session).where(eq(session.userId, seeded.id));
      expect(sessions).toHaveLength(0);

      const newEmails = sentVerificationEmails
        .slice(countBefore)
        .filter((entry) => entry.email === seeded.email);
      expect(newEmails.length).toBeGreaterThanOrEqual(1);
      const latest = newEmails.at(-1);
      expect(latest?.url).toContain('/api/auth/verify-email?token=');
      expect(typeof latest?.token).toBe('string');

      const verifyRes = await app.handle(
        new Request(
          `${TEST_BASE_URL}/api/auth/verify-email?token=${encodeURIComponent(latest?.token ?? '')}`,
          {
            method: 'GET',
            headers: { origin: TEST_WEB_ORIGIN },
          },
        ),
      );
      expect(verifyRes.status).toBe(200);

      const verifiedSignIn = await postJson(
        app,
        '/api/auth/sign-in/email',
        { email: seeded.email, password: TEST_PASSWORD },
        uniqueClientIp(),
      );
      expect(verifiedSignIn.status).toBe(200);
      expectSessionCookie(verifiedSignIn);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('blocks pending-deletion accounts with 403 ACCOUNT_PENDING_DELETION on both sign-in endpoints', async () => {
    const seeded = await seedUser({
      emailVerified: true,
      deletionRequestedAt: new Date(),
    });

    try {
      const emailRes = await postJson(
        app,
        '/api/auth/sign-in/email',
        { email: seeded.email, password: TEST_PASSWORD },
        uniqueClientIp(),
      );
      expect(emailRes.status).toBe(403);
      expect(((await emailRes.json()) as { code?: string }).code).toBe('ACCOUNT_PENDING_DELETION');

      const usernameRes = await postJson(
        app,
        '/api/auth/sign-in/username',
        { username: seeded.username, password: TEST_PASSWORD },
        uniqueClientIp(),
      );
      expect(usernameRes.status).toBe(403);
      expect(((await usernameRes.json()) as { code?: string }).code).toBe(
        'ACCOUNT_PENDING_DELETION',
      );

      const sessions = await db.select().from(session).where(eq(session.userId, seeded.id));
      expect(sessions).toHaveLength(0);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('rate limits repeated failed sign-in attempts with 429', async () => {
    const seeded = await seedUser({ emailVerified: true });
    const ip = uniqueClientIp();

    try {
      let lastResponse: Response | undefined;
      for (let attempt = 1; attempt <= SIGN_IN_RATE_LIMIT_MAX_ATTEMPTS + 1; attempt += 1) {
        lastResponse = await postJson(
          app,
          '/api/auth/sign-in/email',
          { email: seeded.email, password: 'wrong-password' },
          ip,
        );
      }

      expect(lastResponse?.status).toBe(429);
      expect(lastResponse?.headers.get('x-retry-after')).toBeTruthy();
      expect(lastResponse?.headers.get('x-request-id')).toBeTruthy();
    } finally {
      await cleanupUser(seeded.id);
    }
  });
});
