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
  SESSION_UPDATE_AGE_SECONDS,
  createAuth,
  type Auth,
} from '../src/modules/auth/auth.ts';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run auth session integration tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');
const TEST_SECRET = 'r7K2mP9sT4vW8yZ1bC3dF6gH0jL5nQ2x';
const TEST_PASSWORD = 'password123';
const TEST_BASE_URL = 'http://localhost:3000';
const TEST_WEB_ORIGIN = 'http://localhost:5173';

let nextIpOctet = 150;
function uniqueClientIp(): string {
  const octet = nextIpOctet;
  nextIpOctet += 1;
  return `198.51.100.${octet}`;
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

describe('sign-out and get-session endpoints (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: Database;
  let auth: Auth;
  let app: ReturnType<typeof createApp>;
  let passwordHash: string;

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
    app = createApp({ auth });

    const ctx = await auth.$context;
    passwordHash = await ctx.password.hash(TEST_PASSWORD);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function seedVerifiedUser() {
    const now = new Date();
    const id = crypto.randomUUID();
    const suffix = id.slice(0, 8);
    const username = `ses_${suffix}`;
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
    return {
      cookie: extractSessionCookiePair(response),
      body: (await response.json()) as { token: string },
    };
  }

  async function cleanupUser(userId: string) {
    await db.delete(user).where(eq(user.id, userId));
  }

  test('GET /api/auth/get-session returns current user and session for a valid cookie', async () => {
    const seeded = await seedVerifiedUser();

    try {
      const { cookie, body: signInBody } = await signIn(seeded.email);

      const response = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/get-session`, {
          method: 'GET',
          headers: { cookie, 'x-forwarded-for': uniqueClientIp() },
        }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('x-request-id')).toBeTruthy();
      expect(response.headers.get('cache-control')).toBe('no-store');

      const payload = (await response.json()) as {
        session: { token: string; userId: string; expiresAt: string };
        user: { id: string; email: string; username: string; password?: string };
      };
      expect(payload.session.token).toBe(signInBody.token);
      expect(payload.session.userId).toBe(seeded.id);
      expect(payload.user.id).toBe(seeded.id);
      expect(payload.user.email).toBe(seeded.email);
      expect(payload.user.username).toBe(seeded.username);
      expect(payload.user.password).toBeUndefined();
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('GET /api/auth/get-session returns null for invalid cookie or expired session', async () => {
    const seeded = await seedVerifiedUser();

    try {
      const invalidRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/get-session`, {
          method: 'GET',
          headers: {
            cookie: 'better-auth.session_token=tampered.signature',
            'x-forwarded-for': uniqueClientIp(),
          },
        }),
      );
      expect(invalidRes.status).toBe(200);
      expect(await invalidRes.json()).toBeNull();

      const { cookie, body: signInBody } = await signIn(seeded.email);
      await db
        .update(session)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(session.token, signInBody.token));

      const expiredRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/get-session`, {
          method: 'GET',
          headers: { cookie, 'x-forwarded-for': uniqueClientIp() },
        }),
      );
      expect(expiredRes.status).toBe(200);
      expect(await expiredRes.json()).toBeNull();
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('GET /api/auth/get-session renews session expiry after the 15-minute updateAge window', async () => {
    const seeded = await seedVerifiedUser();

    try {
      const { cookie, body: signInBody } = await signIn(seeded.email);
      const staleExpiry = new Date(
        Date.now() + (SESSION_EXPIRES_IN_SECONDS - SESSION_UPDATE_AGE_SECONDS - 60) * 1000,
      );
      await db
        .update(session)
        .set({ expiresAt: staleExpiry })
        .where(eq(session.token, signInBody.token));

      const beforeRefresh = Date.now();
      const response = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/get-session`, {
          method: 'GET',
          headers: { cookie, 'x-forwarded-for': uniqueClientIp() },
        }),
      );
      expect(response.status).toBe(200);

      const [reloaded] = await db.select().from(session).where(eq(session.token, signInBody.token));
      const expectedMs = SESSION_EXPIRES_IN_SECONDS * 1000;
      const refreshedDurationMs = (reloaded?.expiresAt.getTime() ?? 0) - beforeRefresh;
      expect(refreshedDurationMs).toBeGreaterThan(expectedMs - 60_000);
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('POST /api/auth/sign-out revokes only the current session and clears its cookie', async () => {
    const seeded = await seedVerifiedUser();

    try {
      const deviceA = await signIn(seeded.email);
      const deviceB = await signIn(seeded.email);

      const signOutRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/sign-out`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_WEB_ORIGIN,
            cookie: deviceA.cookie,
            'x-forwarded-for': uniqueClientIp(),
          },
          body: JSON.stringify({}),
        }),
      );

      expect(signOutRes.status).toBe(200);
      expect(signOutRes.headers.get('x-request-id')).toBeTruthy();
      expect(await signOutRes.json()).toEqual({ success: true });

      const clearedCookie = signOutRes.headers
        .getSetCookie()
        .find((c) => c.startsWith('better-auth.session_token='));
      expect(clearedCookie).toBeDefined();
      expect(clearedCookie).toContain('Max-Age=0');

      const deviceASessions = await db
        .select()
        .from(session)
        .where(eq(session.token, deviceA.body.token));
      expect(deviceASessions).toHaveLength(0);

      const deviceASessionCheck = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/get-session`, {
          method: 'GET',
          headers: { cookie: deviceA.cookie, 'x-forwarded-for': uniqueClientIp() },
        }),
      );
      expect(await deviceASessionCheck.json()).toBeNull();

      const deviceBSessionCheck = await app.handle(
        new Request(`${TEST_BASE_URL}/api/auth/get-session`, {
          method: 'GET',
          headers: { cookie: deviceB.cookie, 'x-forwarded-for': uniqueClientIp() },
        }),
      );
      const deviceBPayload = (await deviceBSessionCheck.json()) as {
        session: { token: string };
      } | null;
      expect(deviceBPayload?.session.token).toBe(deviceB.body.token);
    } finally {
      await cleanupUser(seeded.id);
    }
  });
});
