import { describe, expect, test } from 'bun:test';
import { createApp } from '../src/app.ts';

describe('OpenAPI specification', () => {
  const app = createApp();

  test('GET /api/docs serves OpenAPI UI', async () => {
    const response = await app.handle(new Request('http://localhost/api/docs'));
    expect(response.status).toBe(200);
    const contentType = response.headers.get('content-type') ?? '';
    expect(contentType).toContain('text/html');
  });

  test('GET /api/docs/json exposes all MVP domain paths and tags', async () => {
    const response = await app.handle(new Request('http://localhost/api/docs/json'));
    expect(response.status).toBe(200);

    const spec = (await response.json()) as {
      openapi: string;
      info: { title: string; version: string };
      tags: Array<{ name: string }>;
      paths: Record<string, Record<string, unknown>>;
    };

    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.info.title).toBe('Pomoverse API');

    const tagNames = spec.tags.map((tag) => tag.name);
    for (const expectedTag of [
      'Health',
      'Auth',
      'Settings',
      'Account',
      'Presets',
      'Labels',
      'Tasks',
      'Timer',
      'Sessions',
      'Streaks',
      'Rewards',
      'Stats',
    ]) {
      expect(tagNames).toContain(expectedTag);
    }

    const paths = Object.keys(spec.paths);
    for (const expectedPath of [
      '/api/health',
      '/api/auth/sign-up/email',
      '/api/auth/sign-in/email',
      '/api/auth/sign-in/username',
      '/api/auth/sign-out',
      '/api/auth/get-session',
      '/api/auth/verify-email',
      '/api/auth/request-password-reset',
      '/api/auth/reset-password',
      '/api/auth/change-password',
      '/api/settings/',
      '/api/account/email-change',
      '/api/account/deletion-preview',
      '/api/account/deletion-request',
      '/api/account/restore',
      '/api/presets/',
      '/api/presets/{id}',
      '/api/labels/',
      '/api/labels/{id}',
      '/api/tasks/',
      '/api/tasks/{id}',
      '/api/timer/',
      '/api/timer/start',
      '/api/timer/pause',
      '/api/timer/finish',
      '/api/timer/skip',
      '/api/timer/reset',
      '/api/timer/continue-focus',
      '/api/timer/check-in',
      '/api/timer/tasks',
      '/api/sessions/',
      '/api/sessions/{id}',
      '/api/streaks/',
      '/api/rewards/summary',
      '/api/rewards/level-events',
      '/api/stats/summary',
      '/api/stats/series',
      '/api/stats/breakdown',
      '/api/stats/heatmap',
      '/api/stats/productive-times',
    ]) {
      expect(paths).toContain(expectedPath);
    }
  });

  test('validates request payloads against Elysia t schemas', async () => {
    const badPreset = await app.handle(
      new Request('http://localhost/api/presets', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Too Long',
          focusMinutes: 181,
          shortBreakMinutes: 5,
          longBreakMinutes: 15,
        }),
      }),
    );
    expect(badPreset.status).toBe(400);
    const badPresetBody = (await badPreset.json()) as { error: { code: string } };
    expect(badPresetBody.error.code).toBe('VALIDATION_ERROR');

    const badSettings = await app.handle(
      new Request('http://localhost/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lastRatio: 6 }),
      }),
    );
    expect(badSettings.status).toBe(400);
    const badSettingsBody = (await badSettings.json()) as { error: { code: string } };
    expect(badSettingsBody.error.code).toBe('VALIDATION_ERROR');
  });

  test('protected stubbed endpoints reject unauthenticated requests with 401 UNAUTHORIZED', async () => {
    const response = await app.handle(new Request('http://localhost/api/streaks'));
    expect(response.status).toBe(401);
    const body = (await response.json()) as {
      error: { code: string; message: string; requestId: string };
    };
    expect(body.error.code).toBe('UNAUTHORIZED');
    expect(typeof body.error.requestId).toBe('string');
  });

  test('public stubbed endpoint returns 501 NOT_IMPLEMENTED in standard error envelope', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/account/restore', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ restoreToken: 'sample-restore-token' }),
      }),
    );
    expect(response.status).toBe(501);
    const body = (await response.json()) as {
      error: { code: string; message: string; requestId: string };
    };
    expect(body.error.code).toBe('NOT_IMPLEMENTED');
    expect(typeof body.error.requestId).toBe('string');
  });
});
