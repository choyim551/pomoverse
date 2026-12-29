import { describe, expect, test } from 'bun:test';
import { createApp } from '../src/app.ts';
import {
  EMAIL_VERIFICATION_EXPIRES_IN_SECONDS,
  MIN_PASSWORD_LENGTH,
  PASSWORD_RESET_EXPIRES_IN_SECONDS,
  SESSION_EXPIRES_IN_SECONDS,
  SESSION_UPDATE_AGE_SECONDS,
  SIGN_IN_RATE_LIMIT_MAX_ATTEMPTS,
  SIGN_IN_RATE_LIMIT_WINDOW_SECONDS,
  auth,
  isValidUsername,
} from '../src/modules/auth/auth.ts';
import { isPublicApiPath } from '../src/modules/auth/middleware.ts';

describe('username validator', () => {
  test('accepts lowercase alphanumeric, underscore, and dot with at least 3 chars', () => {
    expect(isValidUsername('abc')).toBe(true);
    expect(isValidUsername('pomo_user.1')).toBe(true);
  });

  test('rejects usernames shorter than 3 characters', () => {
    expect(isValidUsername('')).toBe(false);
    expect(isValidUsername('ab')).toBe(false);
  });

  test('rejects uppercase letters instead of silently lowercasing', () => {
    expect(isValidUsername('Alice')).toBe(false);
    expect(isValidUsername('UPPER')).toBe(false);
    expect(isValidUsername('userA')).toBe(false);
  });

  test('rejects unsupported characters and whitespace', () => {
    expect(isValidUsername('alice smith')).toBe(false);
    expect(isValidUsername('alice-1')).toBe(false);
    expect(isValidUsername('alice@mail')).toBe(false);
  });
});

describe('auth configuration for sign-in', () => {
  test('configures session lifetime, renewal interval, password policy, verification TTL, and rate limits', async () => {
    const ctx = await auth.$context;

    expect(ctx.sessionConfig.expiresIn).toBe(SESSION_EXPIRES_IN_SECONDS);
    expect(ctx.sessionConfig.expiresIn).toBe(60 * 60 * 24 * 30);
    expect(ctx.sessionConfig.updateAge).toBe(SESSION_UPDATE_AGE_SECONDS);
    expect(ctx.sessionConfig.updateAge).toBe(60 * 15);
    expect(ctx.password.config.minPasswordLength).toBe(MIN_PASSWORD_LENGTH);
    expect(ctx.password.config.minPasswordLength).toBe(8);
    expect(ctx.options.emailAndPassword?.requireEmailVerification).toBe(true);
    expect(ctx.options.emailAndPassword?.autoSignIn).toBe(false);
    expect(ctx.options.emailAndPassword?.resetPasswordTokenExpiresIn).toBe(
      PASSWORD_RESET_EXPIRES_IN_SECONDS,
    );
    expect(ctx.options.emailAndPassword?.resetPasswordTokenExpiresIn).toBe(60 * 5);
    expect(ctx.options.emailAndPassword?.revokeSessionsOnPasswordReset).toBe(true);
    expect(ctx.options.emailVerification?.expiresIn).toBe(EMAIL_VERIFICATION_EXPIRES_IN_SECONDS);
    expect(ctx.options.emailVerification?.expiresIn).toBe(60 * 30);
    expect(ctx.options.emailVerification?.sendOnSignUp).toBe(true);
    expect(ctx.options.emailVerification?.sendOnSignIn).toBe(true);
    expect(ctx.rateLimit.enabled).toBe(true);
    expect(ctx.rateLimit.customRules?.['/sign-in/email']).toEqual({
      window: SIGN_IN_RATE_LIMIT_WINDOW_SECONDS,
      max: SIGN_IN_RATE_LIMIT_MAX_ATTEMPTS,
    });
    expect(ctx.rateLimit.customRules?.['/sign-in/username']).toEqual({
      window: SIGN_IN_RATE_LIMIT_WINDOW_SECONDS,
      max: SIGN_IN_RATE_LIMIT_MAX_ATTEMPTS,
    });
  });
});

describe('mounted sign-in routes (request guards)', () => {
  const app = createApp();

  test('POST /api/auth/sign-in/email rejects invalid email format and sets X-Request-Id', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.1',
        },
        body: JSON.stringify({ email: 'not-an-email', password: 'password123' }),
      }),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    const body = (await response.json()) as { code?: string; message?: string };
    expect(body.code).toBe('INVALID_EMAIL');
  });

  test('POST /api/auth/sign-in/username rejects uppercase username and sets X-Request-Id', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/auth/sign-in/username', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.2',
        },
        body: JSON.stringify({ username: 'Alice', password: 'password123' }),
      }),
    );

    expect(response.status).toBe(422);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    const body = (await response.json()) as { code?: string; message?: string };
    expect(body.code).toBe('INVALID_USERNAME');
  });

  test('POST /api/auth/sign-in/email rejects untrusted origin and sets X-Request-Id', async () => {
    const response = await app.handle(
      new Request('http://localhost:3000/api/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
          'x-forwarded-for': '198.51.100.3',
        },
        body: JSON.stringify({ email: 'alice@example.test', password: 'password123' }),
      }),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    const body = (await response.json()) as { code?: string; message?: string };
    expect(body.code).toBe('INVALID_ORIGIN');
  });

  test('POST /api/auth/sign-in/email rate limits repeated attempts', async () => {
    let lastResponse: Response | undefined;

    for (let attempt = 1; attempt <= SIGN_IN_RATE_LIMIT_MAX_ATTEMPTS + 1; attempt += 1) {
      lastResponse = await app.handle(
        new Request('http://localhost/api/auth/sign-in/email', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': '198.51.100.4',
          },
          body: JSON.stringify({ email: 'not-an-email', password: 'password123' }),
        }),
      );
    }

    expect(lastResponse?.status).toBe(429);
    expect(lastResponse?.headers.get('x-request-id')).toBeTruthy();
    expect(lastResponse?.headers.get('x-retry-after')).toBeTruthy();
  });

  test('POST /api/auth/sign-in/username rate limits repeated attempts', async () => {
    let lastResponse: Response | undefined;

    for (let attempt = 1; attempt <= SIGN_IN_RATE_LIMIT_MAX_ATTEMPTS + 1; attempt += 1) {
      lastResponse = await app.handle(
        new Request('http://localhost/api/auth/sign-in/username', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': '198.51.100.5',
          },
          body: JSON.stringify({ username: 'Alice', password: 'password123' }),
        }),
      );
    }

    expect(lastResponse?.status).toBe(429);
    expect(lastResponse?.headers.get('x-request-id')).toBeTruthy();
    expect(lastResponse?.headers.get('x-retry-after')).toBeTruthy();
  });

  test('POST /api/auth/sign-up/email rejects missing username with 400 USERNAME_REQUIRED', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/auth/sign-up/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.6',
        },
        body: JSON.stringify({
          name: 'No Username',
          email: 'nousername@example.test',
          password: 'password123',
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('USERNAME_REQUIRED');
  });

  test('POST /api/auth/is-username-available rejects invalid username with 422', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/auth/is-username-available', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.7',
        },
        body: JSON.stringify({ username: 'Alice' }),
      }),
    );

    expect(response.status).toBe(422);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('INVALID_USERNAME');
  });

  test('GET /api/auth/get-session returns null with no-store header when unauthenticated', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/auth/get-session', {
        method: 'GET',
        headers: { 'x-forwarded-for': '198.51.100.8' },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toBeNull();
  });

  test('POST /api/auth/sign-out succeeds cleanly when no session cookie is present', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/auth/sign-out', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.9',
        },
        body: JSON.stringify({}),
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    expect(await response.json()).toEqual({ success: true });
  });
});

describe('isPublicApiPath', () => {
  test('marks health, docs, auth, and account restore as public', () => {
    expect(isPublicApiPath('GET', '/api/health')).toBe(true);
    expect(isPublicApiPath('GET', '/api/health/')).toBe(true);
    expect(isPublicApiPath('GET', '/api/docs')).toBe(true);
    expect(isPublicApiPath('GET', '/api/docs/json')).toBe(true);
    expect(isPublicApiPath('POST', '/api/auth/sign-in/email')).toBe(true);
    expect(isPublicApiPath('GET', '/api/auth/get-session')).toBe(true);
    expect(isPublicApiPath('POST', '/api/account/restore')).toBe(true);
    expect(isPublicApiPath('POST', '/api/account/restore/')).toBe(true);
  });

  test('marks domain routes and wrong methods on public paths as protected', () => {
    expect(isPublicApiPath('GET', '/api/settings')).toBe(false);
    expect(isPublicApiPath('GET', '/api/timer')).toBe(false);
    expect(isPublicApiPath('GET', '/api/streaks')).toBe(false);
    expect(isPublicApiPath('POST', '/api/account/deletion-request')).toBe(false);
    expect(isPublicApiPath('GET', '/api/account/restore')).toBe(false);
    expect(isPublicApiPath('POST', '/api/health')).toBe(false);
  });
});
