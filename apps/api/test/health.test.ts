import { describe, expect, test } from 'bun:test';
import { createApp } from '../src/app.ts';
import { maskEmail } from '../src/lib/logger.ts';

describe('API foundation', () => {
  const app = createApp();

  test('GET /api/health returns ok status and ISO UTC timestamp', async () => {
    const response = await app.handle(new Request('http://localhost/api/health'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBeTruthy();

    const body = (await response.json()) as {
      status: string;
      service: string;
      timestamp: string;
    };
    expect(body.status).toBe('ok');
    expect(body.service).toBe('pomoverse-api');
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });

  test('unknown route returns standard error envelope', async () => {
    const response = await app.handle(new Request('http://localhost/api/does-not-exist'));
    expect(response.status).toBe(404);

    const body = (await response.json()) as {
      error: { code: string; message: string; requestId: string };
    };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(typeof body.error.message).toBe('string');
    expect(typeof body.error.requestId).toBe('string');
  });

  test('maskEmail redacts local part', () => {
    expect(maskEmail('alice@example.com')).toBe('a***@example.com');
  });
});
