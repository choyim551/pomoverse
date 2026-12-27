import { describe, expect, test } from 'bun:test';
import { APP_NAME } from '../src/index.ts';

describe('shared package baseline', () => {
  test('exports application name', () => {
    expect(APP_NAME).toBe('Pomoverse');
  });
});
