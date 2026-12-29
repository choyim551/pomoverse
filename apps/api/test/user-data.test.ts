import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { POMODORO_CLASSIC_PRESET } from '@pomoverse/shared';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import type { Pool } from 'pg';
import { createApp } from '../src/app.ts';
import { createDatabase, type Database } from '../src/db/client.ts';
import {
  account,
  focusSessions,
  tasks,
  timerStates,
  timerStateTasks,
  user,
} from '../src/db/schema/index.ts';
import { createAuth, type Auth } from '../src/modules/auth/auth.ts';
import { createLabelsService } from '../src/modules/labels/service.ts';
import { createPresetsService } from '../src/modules/presets/service.ts';
import { createSettingsService } from '../src/modules/settings/service.ts';
import { createTasksService } from '../src/modules/tasks/service.ts';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const mainDatabaseUrl = process.env.DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must be set to run user data integration tests.');
}

if (mainDatabaseUrl && testDatabaseUrl === mainDatabaseUrl) {
  throw new Error('DATABASE_URL_TEST must point to a separate database from DATABASE_URL.');
}

const migrationsFolder = path.resolve(import.meta.dir, '../drizzle');
const TEST_SECRET = 'a2D5fG8hJ1kL4mN7pQ0rS3tV6wX9yZ2u';
const TEST_PASSWORD = 'password123';
const TEST_BASE_URL = 'http://localhost:3000';
const TEST_WEB_ORIGIN = 'http://localhost:5173';

let nextIpOctet = 100;
function uniqueClientIp(): string {
  const octet = nextIpOctet;
  nextIpOctet += 1;
  return `203.0.113.${octet}`;
}

function extractSessionCookiePair(response: Response): string {
  const raw = response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith('better-auth.session_token='));
  if (!raw) {
    throw new Error('Expected better-auth.session_token cookie in response.');
  }
  return raw.split(';')[0] ?? raw;
}

describe('settings, presets, labels, and tasks modules (PostgreSQL integration)', () => {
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
    app = createApp({
      auth,
      settingsService: createSettingsService(db),
      presetsService: createPresetsService(db),
      labelsService: createLabelsService(db),
      tasksService: createTasksService(db),
    });

    const ctx = await auth.$context;
    passwordHash = await ctx.password.hash(TEST_PASSWORD);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function seedUser() {
    const now = new Date();
    const id = crypto.randomUUID();
    const suffix = id.slice(0, 8);
    const username = `ud_${suffix}`;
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

    const signInRes = await app.handle(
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
    expect(signInRes.status).toBe(200);

    return { id, email, username, cookie: extractSessionCookiePair(signInRes) };
  }

  async function cleanupUser(userId: string) {
    await db.delete(user).where(eq(user.id, userId));
  }

  test('settings: returns defaults, updates partially, validates timezone and preset ownership', async () => {
    const userA = await seedUser();
    const userB = await seedUser();

    try {
      const initialRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/settings`, { headers: { cookie: userA.cookie } }),
      );
      expect(initialRes.status).toBe(200);
      const initial = (await initialRes.json()) as {
        theme: string;
        timezone: string;
        lastMode: string;
        lastPresetId: string | null;
        lastRatio: number;
      };
      expect(initial).toMatchObject({
        theme: 'system',
        timezone: 'UTC',
        lastMode: 'conventional',
        lastPresetId: null,
        lastRatio: 5,
      });

      const presetBRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/presets`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: userB.cookie },
          body: JSON.stringify({
            name: 'B Preset',
            focusMinutes: 40,
            shortBreakMinutes: 8,
            longBreakMinutes: 20,
          }),
        }),
      );
      const presetB = (await presetBRes.json()) as { id: string };

      const badTz = await app.handle(
        new Request(`${TEST_BASE_URL}/api/settings`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: userA.cookie },
          body: JSON.stringify({ timezone: 'Mars/Olympus' }),
        }),
      );
      expect(badTz.status).toBe(400);

      const foreignPreset = await app.handle(
        new Request(`${TEST_BASE_URL}/api/settings`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: userA.cookie },
          body: JSON.stringify({ lastPresetId: presetB.id }),
        }),
      );
      expect(foreignPreset.status).toBe(404);

      const patchRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/settings`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: userA.cookie },
          body: JSON.stringify({
            theme: 'dark',
            timezone: 'Asia/Jakarta',
            autoStartBreak: true,
            lastMode: 'count_up',
            lastRatio: 3,
          }),
        }),
      );
      expect(patchRes.status).toBe(200);
      expect(await patchRes.json()).toMatchObject({
        theme: 'dark',
        timezone: 'Asia/Jakarta',
        autoStartBreak: true,
        autoStartFocus: false,
        lastMode: 'count_up',
        lastPresetId: null,
        lastRatio: 3,
      });
    } finally {
      await cleanupUser(userA.id);
      await cleanupUser(userB.id);
    }
  });

  test('presets: lists built-in classic first, supports CRUD, enforces bounds and user isolation', async () => {
    const userA = await seedUser();
    const userB = await seedUser();

    try {
      const listInitial = await app.handle(
        new Request(`${TEST_BASE_URL}/api/presets`, { headers: { cookie: userA.cookie } }),
      );
      expect(listInitial.status).toBe(200);
      expect(await listInitial.json()).toEqual({ items: [{ ...POMODORO_CLASSIC_PRESET }] });

      const createRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/presets`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: userA.cookie },
          body: JSON.stringify({
            name: '  Deep Work  ',
            focusMinutes: 50,
            shortBreakMinutes: 10,
            longBreakMinutes: 20,
            sessionsBeforeLongBreak: 3,
          }),
        }),
      );
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { id: string; name: string; isBuiltIn: boolean };
      expect(created.name).toBe('Deep Work');
      expect(created.isBuiltIn).toBe(false);

      const blankName = await app.handle(
        new Request(`${TEST_BASE_URL}/api/presets`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: userA.cookie },
          body: JSON.stringify({
            name: '   ',
            focusMinutes: 25,
            shortBreakMinutes: 5,
            longBreakMinutes: 15,
          }),
        }),
      );
      expect(blankName.status).toBe(400);

      const crossUpdate = await app.handle(
        new Request(`${TEST_BASE_URL}/api/presets/${created.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: userB.cookie },
          body: JSON.stringify({ name: 'Hijacked' }),
        }),
      );
      expect(crossUpdate.status).toBe(404);

      const updateRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/presets/${created.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: userA.cookie },
          body: JSON.stringify({ focusMinutes: 60 }),
        }),
      );
      expect(updateRes.status).toBe(200);
      expect((await updateRes.json()) as { focusMinutes: number }).toMatchObject({
        focusMinutes: 60,
      });

      const deleteRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/presets/${created.id}`, {
          method: 'DELETE',
          headers: { cookie: userA.cookie },
        }),
      );
      expect(deleteRes.status).toBe(204);

      const afterDelete = await app.handle(
        new Request(`${TEST_BASE_URL}/api/presets`, { headers: { cookie: userA.cookie } }),
      );
      expect(await afterDelete.json()).toEqual({ items: [{ ...POMODORO_CLASSIC_PRESET }] });
    } finally {
      await cleanupUser(userA.id);
      await cleanupUser(userB.id);
    }
  });

  test('labels: supports CRUD, enforces isolation, and moves sessions and timer to No label on delete', async () => {
    const userA = await seedUser();
    const userB = await seedUser();
    const now = new Date();

    try {
      const createRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/labels`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: userA.cookie },
          body: JSON.stringify({ name: 'Coding', color: '#3b82f6' }),
        }),
      );
      expect(createRes.status).toBe(201);
      const label = (await createRes.json()) as { id: string; color: string };
      expect(label.color).toBe('#3B82F6');

      const [savedSession] = await db
        .insert(focusSessions)
        .values({
          userId: userA.id,
          segmentId: crypto.randomUUID(),
          mode: 'conventional',
          phase: 'focus',
          outcome: 'completed',
          durationSeconds: 1500,
          labelId: label.id,
          startedAt: now,
          endedAt: new Date(now.getTime() + 1_500_000),
          localDate: '2026-12-30',
        })
        .returning();

      await db.insert(timerStates).values({
        userId: userA.id,
        mode: 'conventional',
        phase: 'focus',
        status: 'paused',
        labelId: label.id,
      });

      const crossDelete = await app.handle(
        new Request(`${TEST_BASE_URL}/api/labels/${label.id}`, {
          method: 'DELETE',
          headers: { cookie: userB.cookie },
        }),
      );
      expect(crossDelete.status).toBe(404);

      const updateRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/labels/${label.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: userA.cookie },
          body: JSON.stringify({ name: 'Engineering', color: '#10b981' }),
        }),
      );
      expect(updateRes.status).toBe(200);
      expect(await updateRes.json()).toMatchObject({ name: 'Engineering', color: '#10B981' });

      const deleteRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/labels/${label.id}`, {
          method: 'DELETE',
          headers: { cookie: userA.cookie },
        }),
      );
      expect(deleteRes.status).toBe(204);

      const [reloadedSession] = await db
        .select()
        .from(focusSessions)
        .where(eq(focusSessions.id, savedSession?.id ?? ''));
      const [reloadedTimer] = await db
        .select()
        .from(timerStates)
        .where(eq(timerStates.userId, userA.id));
      expect(reloadedSession?.labelId).toBeNull();
      expect(reloadedTimer?.labelId).toBeNull();
    } finally {
      await cleanupUser(userA.id);
      await cleanupUser(userB.id);
    }
  });

  test('tasks: filters by status, toggles completion, and soft-deletes from list and active timer', async () => {
    const userA = await seedUser();
    const userB = await seedUser();

    try {
      const createRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/tasks`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: userA.cookie },
          body: JSON.stringify({ title: 'Write unit tests' }),
        }),
      );
      expect(createRes.status).toBe(201);
      const task = (await createRes.json()) as { id: string; completedAt: string | null };
      expect(task.completedAt).toBeNull();

      await db.insert(timerStates).values({
        userId: userA.id,
        mode: 'conventional',
        phase: 'focus',
        status: 'paused',
      });
      await db.insert(timerStateTasks).values({
        userId: userA.id,
        taskId: task.id,
      });

      const crossPatch = await app.handle(
        new Request(`${TEST_BASE_URL}/api/tasks/${task.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: userB.cookie },
          body: JSON.stringify({ completed: true }),
        }),
      );
      expect(crossPatch.status).toBe(404);

      const completeRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/tasks/${task.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: userA.cookie },
          body: JSON.stringify({ title: 'Write integration tests', completed: true }),
        }),
      );
      expect(completeRes.status).toBe(200);
      const completed = (await completeRes.json()) as {
        title: string;
        completedAt: string | null;
      };
      expect(completed.title).toBe('Write integration tests');
      expect(completed.completedAt).toBeTruthy();

      const activeList = await app.handle(
        new Request(`${TEST_BASE_URL}/api/tasks?status=active`, {
          headers: { cookie: userA.cookie },
        }),
      );
      expect(((await activeList.json()) as { items: unknown[] }).items).toHaveLength(0);

      const completedList = await app.handle(
        new Request(`${TEST_BASE_URL}/api/tasks?status=completed`, {
          headers: { cookie: userA.cookie },
        }),
      );
      expect(((await completedList.json()) as { items: unknown[] }).items).toHaveLength(1);

      const deleteRes = await app.handle(
        new Request(`${TEST_BASE_URL}/api/tasks/${task.id}`, {
          method: 'DELETE',
          headers: { cookie: userA.cookie },
        }),
      );
      expect(deleteRes.status).toBe(204);

      const allList = await app.handle(
        new Request(`${TEST_BASE_URL}/api/tasks?status=all`, {
          headers: { cookie: userA.cookie },
        }),
      );
      expect(((await allList.json()) as { items: unknown[] }).items).toHaveLength(0);

      const [softDeleted] = await db.select().from(tasks).where(eq(tasks.id, task.id));
      expect(softDeleted?.deletedAt).toBeTruthy();
      expect(softDeleted?.completedAt).toBeTruthy();

      const timerLinks = await db
        .select()
        .from(timerStateTasks)
        .where(eq(timerStateTasks.userId, userA.id));
      expect(timerLinks).toHaveLength(0);
    } finally {
      await cleanupUser(userA.id);
      await cleanupUser(userB.id);
    }
  });
});
