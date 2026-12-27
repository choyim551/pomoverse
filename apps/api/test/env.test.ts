import { describe, expect, test } from 'bun:test';
import { loadEnv } from '../src/config/env.ts';

const validEnv = {
  NODE_ENV: 'test',
  API_PORT: '3000',
  WEB_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'error',
  DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/pomoverse_test',
  BETTER_AUTH_SECRET: 'a-very-long-test-secret-that-is-32-chars-minimum',
  BETTER_AUTH_URL: 'http://localhost:3000',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
  SMTP_SECURE: 'false',
  SMTP_FROM: 'Pomoverse <noreply@pomoverse.local>',
};

describe('env validation', () => {
  test('parses a valid environment', () => {
    const env = loadEnv(validEnv);
    expect(env.API_PORT).toBe(3000);
    expect(env.SMTP_PORT).toBe(1025);
    expect(env.SMTP_SECURE).toBe(false);
  });

  test('fails fast when required secret is missing or short', () => {
    expect(() => loadEnv({ ...validEnv, BETTER_AUTH_SECRET: '' })).toThrow();
    expect(() => loadEnv({ ...validEnv, BETTER_AUTH_SECRET: 'short' })).toThrow();
  });

  test('fails fast when DATABASE_URL is invalid', () => {
    expect(() => loadEnv({ ...validEnv, DATABASE_URL: 'not-a-url' })).toThrow();
  });
});
