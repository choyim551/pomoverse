import { describe, expect, test } from 'bun:test';
import { isValidUsername } from '../src/modules/auth/auth.ts';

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
