import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import type { Pool } from 'pg';
import { createApp } from '../src/app.ts';
import { createDatabase, type Database } from '../src/db/client.ts';
import { account, session, user } from '../src/db/schema/index.ts';
import { SESSION_EXPIRES_IN_SECONDS, createAuth, type Auth } from '../src/modules/auth/auth.ts';
import { getAuthContext } from '../src/modules/auth/middleware.ts';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run auth middleware integration tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');
const TEST_SECRET = 'm4N9pQ2rS7tV1wX5yZ8bC3dF6gH0jK4u';
const TEST_PASSWORD = 'password123';
const TEST_BASE_URL = 'http://localhost:3000';
const TEST_WEB_ORIGIN = 'http://localhost:5173';

let nextIpOctet = 200;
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

describe('auth middleware guard (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: Database;
  let auth: Auth;
  let app: { handle: (request: Request) => Response | Promise<Response> };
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

    app = createApp({ auth }).get('/protected-probe', ({ request }) => {
      const ctx = getAuthContext(request);
      return {
        userId: ctx?.user.id ?? null,
        sessionId: ctx?.session.id ?? null,
      };
    });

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
    const username = `mw_${suffix}`;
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

  test('rejects missing, invalid, expired, and revoked sessions with 401 UNAUTHORIZED', async () => {
    const seeded = await seedUser({ emailVerified: true });

    try {
      const missingRes = await app.handle(new Request(`${TEST_BASE_URL}/api/settings`));
      expect(missingRes.status).toBe(401);
      expect(missingRes.headers.get('x-request-id')).toBeTruthy();
      expect(((await missingRes.json()) as { error: { code: string } }).error.code).toBe(
        'UNAUTHORIZED',
      );

      const tamperedRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/timer`, {
          headers: { cookie: 'better-auth.session_token=invalid.token' },
        }),
      );
      expect(tamperedRes.status).toBe(401);
      expect(((await tamperedRes.json()) as { error: { code: string } }).error.code).toBe(
        'UNAUTHORIZED',
      );

      const { cookie, body } = await signIn(seeded.email);
      await db
        .update(session)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(session.token, body.token));

      const expiredRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/streaks`, { headers: { cookie } }),
      );
      expect(expiredRes.status).toBe(401);
      expect(((await expiredRes.json()) as { error: { code: string } }).error.code).toBe(
        'UNAUTHORIZED',
      );

      const fresh = await signIn(seeded.email);
      await db.delete(session).where(eq(session.token, fresh.body.token));

      const revokedRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/labels`, { headers: { cookie: fresh.cookie } }),
      );
      expect(revokedRes.status).toBe(401);
      expect(((await revokedRes.json()) as { error: { code: string } }).error.code).toBe(
        'UNAUTHORIZED',
      );
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('rejects unverified users with 403 EMAIL_NOT_VERIFIED even if a session exists', async () => {
    const seeded = await seedUser({ emailVerified: true });

    try {
      const { cookie } = await signIn(seeded.email);
      await db.update(user).set({ emailVerified: false }).where(eq(user.id, seeded.id));

      const response = await app.handle(
        new Request(`${TEST_BASE_URL}/api/settings`, { headers: { cookie } }),
      );
      expect(response.status).toBe(403);
      expect(response.headers.get('x-request-id')).toBeTruthy();
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'EMAIL_NOT_VERIFIED',
      );
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('rejects pending-deletion users with 403 ACCOUNT_PENDING_DELETION even if a session exists', async () => {
    const seeded = await seedUser({ emailVerified: true });

    try {
      const { cookie } = await signIn(seeded.email);
      await db.update(user).set({ deletionRequestedAt: new Date() }).where(eq(user.id, seeded.id));

      const response = await app.handle(
        new Request(`${TEST_BASE_URL}/api/account/deletion-preview`, { headers: { cookie } }),
      );
      expect(response.status).toBe(403);
      expect(response.headers.get('x-request-id')).toBeTruthy();
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'ACCOUNT_PENDING_DELETION',
      );
    } finally {
      await cleanupUser(seeded.id);
    }
  });

  test('allows verified active users through and attaches auth context to the request', async () => {
    const seeded = await seedUser({ emailVerified: true });

    try {
      const { cookie } = await signIn(seeded.email);
      const response = await app.handle(
        new Request(`${TEST_BASE_URL}/api/protected-probe`, { headers: { cookie } }),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('x-request-id')).toBeTruthy();

      const payload = (await response.json()) as { userId: string; sessionId: string };
      expect(payload.userId).toBe(seeded.id);
      expect(typeof payload.sessionId).toBe('string');

      const [storedSession] = await db
        .select()
        .from(session)
        .where(eq(session.id, payload.sessionId));
      expect(storedSession?.expiresAt.getTime()).toBeGreaterThan(
        Date.now() + (SESSION_EXPIRES_IN_SECONDS - 60) * 1000,
      );
    } finally {
      await cleanupUser(seeded.id);
    }
  });
});
