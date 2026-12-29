import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import type { Pool } from 'pg';
import { createApp } from '../src/app.ts';
import { createDatabase, type Database } from '../src/db/client.ts';
import { session, user } from '../src/db/schema/index.ts';
import { createAuth, type Auth } from '../src/modules/auth/auth.ts';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run auth sign-up integration tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');
const TEST_SECRET = 'p9L4mQ8rT2vW6yZ1bC5dF7gH3jK0nS9u';
const TEST_PASSWORD = 'password123';
const TEST_BASE_URL = 'http://localhost:3000';
const TEST_WEB_ORIGIN = 'http://localhost:5173';

let nextIpOctet = 100;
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

describe('sign-up and username availability (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: Database;
  let auth: Auth;
  let app: ReturnType<typeof createApp>;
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
  });

  afterAll(async () => {
    await pool.end();
  });

  async function cleanupByEmail(email: string) {
    await db.delete(user).where(eq(user.email, email));
  }

  function uniqueIdentity() {
    const suffix = crypto.randomUUID().slice(0, 8);
    return {
      username: `su_${suffix}`,
      email: `su_${suffix}@example.test`,
      name: `User ${suffix}`,
    };
  }

  test('POST /api/auth/sign-up/email creates unverified user, sends verification email, and sets no session cookie', async () => {
    const id = uniqueIdentity();
    const countBefore = sentVerificationEmails.length;

    try {
      const response = await postJson(
        app,
        '/api/auth/sign-up/email',
        {
          name: id.name,
          username: id.username,
          email: id.email,
          password: TEST_PASSWORD,
        },
        uniqueClientIp(),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('x-request-id')).toBeTruthy();
      expect(
        response.headers.getSetCookie().some((c) => c.startsWith('better-auth.session_token=')),
      ).toBe(false);

      const body = (await response.json()) as {
        token: string | null;
        user: { id: string; email: string; username: string; emailVerified: boolean };
      };
      expect(body.token).toBeNull();
      expect(body.user.email).toBe(id.email);
      expect(body.user.username).toBe(id.username);
      expect(body.user.emailVerified).toBe(false);

      const sessions = await db.select().from(session).where(eq(session.userId, body.user.id));
      expect(sessions).toHaveLength(0);

      const newEmails = sentVerificationEmails
        .slice(countBefore)
        .filter((entry) => entry.email === id.email);
      expect(newEmails).toHaveLength(1);
      expect(newEmails[0]?.url).toContain('/api/auth/verify-email?token=');

      const verifyRes = await app.handle(
        new Request(
          `${TEST_BASE_URL}/api/auth/verify-email?token=${encodeURIComponent(newEmails[0]?.token ?? '')}`,
          { method: 'GET', headers: { origin: TEST_WEB_ORIGIN } },
        ),
      );
      expect(verifyRes.status).toBe(200);

      const [reloaded] = await db.select().from(user).where(eq(user.id, body.user.id));
      expect(reloaded?.emailVerified).toBe(true);
    } finally {
      await cleanupByEmail(id.email);
    }
  });

  test('rejects missing, short, uppercase username and short password', async () => {
    const id = uniqueIdentity();

    const missingUsername = await postJson(
      app,
      '/api/auth/sign-up/email',
      { name: id.name, email: id.email, password: TEST_PASSWORD },
      uniqueClientIp(),
    );
    expect(missingUsername.status).toBe(400);
    expect(((await missingUsername.json()) as { code?: string }).code).toBe('USERNAME_REQUIRED');

    const uppercaseUsername = await postJson(
      app,
      '/api/auth/sign-up/email',
      { name: id.name, username: 'Alice', email: id.email, password: TEST_PASSWORD },
      uniqueClientIp(),
    );
    expect(uppercaseUsername.status).toBe(400);

    const shortUsername = await postJson(
      app,
      '/api/auth/sign-up/email',
      { name: id.name, username: 'ab', email: id.email, password: TEST_PASSWORD },
      uniqueClientIp(),
    );
    expect(shortUsername.status).toBe(400);

    const shortPassword = await postJson(
      app,
      '/api/auth/sign-up/email',
      { name: id.name, username: id.username, email: id.email, password: 'short' },
      uniqueClientIp(),
    );
    expect(shortPassword.status).toBe(400);
  });

  test('rejects duplicate email and duplicate username', async () => {
    const first = uniqueIdentity();
    const second = uniqueIdentity();

    try {
      const created = await postJson(
        app,
        '/api/auth/sign-up/email',
        {
          name: first.name,
          username: first.username,
          email: first.email,
          password: TEST_PASSWORD,
        },
        uniqueClientIp(),
      );
      expect(created.status).toBe(200);

      const dupEmail = await postJson(
        app,
        '/api/auth/sign-up/email',
        {
          name: second.name,
          username: second.username,
          email: first.email,
          password: TEST_PASSWORD,
        },
        uniqueClientIp(),
      );
      expect(dupEmail.status).toBe(409);
      expect(((await dupEmail.json()) as { code?: string }).code).toBe('EMAIL_ALREADY_EXISTS');

      const dupUsername = await postJson(
        app,
        '/api/auth/sign-up/email',
        {
          name: second.name,
          username: first.username,
          email: second.email,
          password: TEST_PASSWORD,
        },
        uniqueClientIp(),
      );
      expect(dupUsername.status).toBe(409);
      expect(((await dupUsername.json()) as { code?: string }).code).toBe(
        'USERNAME_IS_ALREADY_TAKEN',
      );
    } finally {
      await cleanupByEmail(first.email);
      await cleanupByEmail(second.email);
    }
  });

  test('POST /api/auth/is-username-available reports available, taken, and invalid usernames', async () => {
    const id = uniqueIdentity();

    try {
      const beforeCreate = await postJson(
        app,
        '/api/auth/is-username-available',
        { username: id.username },
        uniqueClientIp(),
      );
      expect(beforeCreate.status).toBe(200);
      expect(await beforeCreate.json()).toEqual({ available: true });

      const created = await postJson(
        app,
        '/api/auth/sign-up/email',
        {
          name: id.name,
          username: id.username,
          email: id.email,
          password: TEST_PASSWORD,
        },
        uniqueClientIp(),
      );
      expect(created.status).toBe(200);

      const afterCreate = await postJson(
        app,
        '/api/auth/is-username-available',
        { username: id.username },
        uniqueClientIp(),
      );
      expect(afterCreate.status).toBe(200);
      expect(await afterCreate.json()).toEqual({ available: false });

      const invalid = await postJson(
        app,
        '/api/auth/is-username-available',
        { username: 'BadName' },
        uniqueClientIp(),
      );
      expect(invalid.status).toBe(422);
    } finally {
      await cleanupByEmail(id.email);
    }
  });

  test('POST /api/auth/send-verification-email resends verification link for unverified user', async () => {
    const id = uniqueIdentity();

    try {
      const created = await postJson(
        app,
        '/api/auth/sign-up/email',
        {
          name: id.name,
          username: id.username,
          email: id.email,
          password: TEST_PASSWORD,
        },
        uniqueClientIp(),
      );
      expect(created.status).toBe(200);

      const beforeResend = sentVerificationEmails.filter((e) => e.email === id.email).length;
      const resendRes = await postJson(
        app,
        '/api/auth/send-verification-email',
        { email: id.email },
        uniqueClientIp(),
      );
      expect(resendRes.status).toBe(200);
      expect(resendRes.headers.get('x-request-id')).toBeTruthy();

      const afterResend = sentVerificationEmails.filter((e) => e.email === id.email).length;
      expect(afterResend).toBe(beforeResend + 1);
    } finally {
      await cleanupByEmail(id.email);
    }
  });
});
