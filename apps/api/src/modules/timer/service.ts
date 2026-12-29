import {
  CHECKIN_INTERVAL_SECONDS,
  CHECKIN_WINDOW_SECONDS,
  CYCLE_RESTART_IDLE_SECONDS,
  MIN_REWARD_SECONDS,
  POMODORO_CLASSIC_PRESET,
  addDecimal4,
  calculateCycleBonusXp,
  calculateSessionRewards,
  computeCountUpBreakEarned,
  computeElapsedSeconds,
  formatDisplayDecimal,
  getCrossedLevels,
  getLocalDateInTimeZone,
} from '@pomoverse/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import {
  focusSessions,
  labels,
  levelEvents,
  presets,
  rewardEvents,
  sessionTasks,
  tasks,
  timerStates,
  timerStateTasks,
  userSettings,
} from '../../db/schema/index.ts';
import { ApiError } from '../../lib/errors.ts';

type TimerMode = 'conventional' | 'count_up';
type TimerPhase = 'focus' | 'short_break' | 'long_break' | 'break';
type SessionOutcome = 'completed' | 'finished_early' | 'skipped' | 'reset';
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

interface PresetConfig {
  id: string | null;
  name: string;
  isBuiltIn: boolean;
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  sessionsBeforeLongBreak: number;
}

export interface ActionMeta {
  actionId: string;
  occurredAt: string;
}

export interface StartTimerInput extends ActionMeta {
  mode?: TimerMode;
  presetId?: string | null;
  ratio?: number;
  labelId?: string | null;
  taskIds?: string[];
}

export interface RecordedSessionEventDto {
  id: string;
  segmentId: string;
  mode: TimerMode;
  phase: TimerPhase;
  outcome: SessionOutcome;
  durationSeconds: number;
  localDate: string;
}

export interface RewardEventDto {
  id: string;
  sessionId: string;
  source: 'session' | 'cycle_bonus';
  xp: string;
  xpDisplay: string;
  coins: string;
  coinsDisplay: string;
}

export interface LevelUpEventDto {
  id: string;
  level: number;
  sessionId: string;
  reachedAt: string;
}

export interface TimerEventsCollector {
  recordedSessions: RecordedSessionEventDto[];
  rewards: RewardEventDto[];
  levelUps: LevelUpEventDto[];
  checkinRolledBack: boolean;
  cycleRestarted: boolean;
}

function emptyEvents(): TimerEventsCollector {
  return {
    recordedSessions: [],
    rewards: [],
    levelUps: [],
    checkinRolledBack: false,
    cycleRestarted: false,
  };
}

function plannedSecondsForConventionalPhase(preset: PresetConfig, phase: TimerPhase): number {
  if (phase === 'short_break') return preset.shortBreakMinutes * 60;
  if (phase === 'long_break') return preset.longBreakMinutes * 60;
  return preset.focusMinutes * 60;
}

// Server-authoritative timer state machine handling persistence, rewards, levels, and sync (FR-003 to FR-009).
export function createTimerService(db: Database, nowFn: () => Date = () => new Date()) {
  async function loadUserSettings(tx: Tx, userId: string) {
    await tx.insert(userSettings).values({ userId }).onConflictDoNothing();
    const [row] = await tx.select().from(userSettings).where(eq(userSettings.userId, userId));
    if (!row) {
      throw new ApiError({
        status: 500,
        code: 'INTERNAL_ERROR',
        message: 'Failed to load user settings.',
      });
    }
    return row;
  }

  async function resolvePresetConfig(
    tx: Tx,
    userId: string,
    presetId: string | null,
    requireOwnedWhenPresent: boolean,
  ): Promise<PresetConfig> {
    if (!presetId) {
      return {
        id: null,
        name: POMODORO_CLASSIC_PRESET.name,
        isBuiltIn: true,
        focusMinutes: POMODORO_CLASSIC_PRESET.focusMinutes,
        shortBreakMinutes: POMODORO_CLASSIC_PRESET.shortBreakMinutes,
        longBreakMinutes: POMODORO_CLASSIC_PRESET.longBreakMinutes,
        sessionsBeforeLongBreak: POMODORO_CLASSIC_PRESET.sessionsBeforeLongBreak,
      };
    }

    const [custom] = await tx
      .select()
      .from(presets)
      .where(and(eq(presets.id, presetId), eq(presets.userId, userId)));

    if (!custom) {
      if (requireOwnedWhenPresent) {
        throw new ApiError({
          status: 404,
          code: 'NOT_FOUND',
          message: 'Preset not found.',
        });
      }
      return {
        id: null,
        name: POMODORO_CLASSIC_PRESET.name,
        isBuiltIn: true,
        focusMinutes: POMODORO_CLASSIC_PRESET.focusMinutes,
        shortBreakMinutes: POMODORO_CLASSIC_PRESET.shortBreakMinutes,
        longBreakMinutes: POMODORO_CLASSIC_PRESET.longBreakMinutes,
        sessionsBeforeLongBreak: POMODORO_CLASSIC_PRESET.sessionsBeforeLongBreak,
      };
    }

    return {
      id: custom.id,
      name: custom.name,
      isBuiltIn: false,
      focusMinutes: custom.focusMinutes,
      shortBreakMinutes: custom.shortBreakMinutes,
      longBreakMinutes: custom.longBreakMinutes,
      sessionsBeforeLongBreak: custom.sessionsBeforeLongBreak,
    };
  }

  async function ensureLockedTimerRow(
    tx: Tx,
    userId: string,
    settings: typeof userSettings.$inferSelect,
  ) {
    const defaultPreset = await resolvePresetConfig(tx, userId, settings.lastPresetId, false);
    const initialMode = settings.lastMode;
    await tx
      .insert(timerStates)
      .values({
        userId,
        mode: initialMode,
        phase: 'focus',
        status: 'idle',
        presetId: initialMode === 'conventional' ? defaultPreset.id : null,
        presetName: initialMode === 'conventional' ? defaultPreset.name : null,
        plannedSeconds: initialMode === 'conventional' ? defaultPreset.focusMinutes * 60 : null,
        ratio: initialMode === 'count_up' ? settings.lastRatio : null,
      })
      .onConflictDoNothing();

    await tx.execute(
      sql`SELECT 1 FROM ${timerStates} WHERE ${timerStates.userId} = ${userId} FOR UPDATE`,
    );
    const [row] = await tx.select().from(timerStates).where(eq(timerStates.userId, userId));
    if (!row) {
      throw new ApiError({
        status: 500,
        code: 'INTERNAL_ERROR',
        message: 'Failed to lock timer state.',
      });
    }
    return row;
  }

  async function replaceAttachedTasks(tx: Tx, userId: string, rawTaskIds: string[]) {
    const uniqueIds = [...new Set(rawTaskIds)];
    if (uniqueIds.length > 0) {
      const owned = await tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(
          and(eq(tasks.userId, userId), isNull(tasks.deletedAt), inArray(tasks.id, uniqueIds)),
        );
      if (owned.length !== uniqueIds.length) {
        throw new ApiError({
          status: 404,
          code: 'NOT_FOUND',
          message: 'One or more tasks were not found.',
        });
      }
    }

    await tx.delete(timerStateTasks).where(eq(timerStateTasks.userId, userId));
    if (uniqueIds.length > 0) {
      await tx.insert(timerStateTasks).values(uniqueIds.map((taskId) => ({ userId, taskId })));
    }
  }

  // Persists a completed/skipped/reset segment along with rewards and level-ups atomically.
  async function recordSegmentAndRewards(params: {
    tx: Tx;
    userId: string;
    timeZone: string;
    segmentId: string;
    cycleId: string | null;
    mode: TimerMode;
    phase: TimerPhase;
    outcome: SessionOutcome;
    durationSeconds: number;
    ratio: number | null;
    labelId: string | null;
    presetName: string | null;
    startedAt: Date;
    endedAt: Date;
    awardCycleBonusSeconds?: number;
    events: TimerEventsCollector;
  }) {
    const { tx, userId, events } = params;
    const localDate = getLocalDateInTimeZone(params.endedAt, params.timeZone);

    const attachedTasks = await tx
      .select({ taskId: timerStateTasks.taskId })
      .from(timerStateTasks)
      .where(eq(timerStateTasks.userId, userId));

    const [priorXpRow] = await tx
      .select({
        totalXp: sql<string>`COALESCE(SUM(${rewardEvents.xp}), 0)::numeric(12,4)::text`,
      })
      .from(rewardEvents)
      .where(eq(rewardEvents.userId, userId));
    let runningTotalXp = priorXpRow?.totalXp ?? '0.0000';
    const previousTotalXp = runningTotalXp;

    const [insertedSession] = await tx
      .insert(focusSessions)
      .values({
        userId,
        segmentId: params.segmentId,
        cycleId: params.cycleId,
        mode: params.mode,
        phase: params.phase,
        outcome: params.outcome,
        durationSeconds: params.durationSeconds,
        ratio: params.ratio,
        labelId: params.labelId,
        presetName: params.presetName,
        startedAt: params.startedAt,
        endedAt: params.endedAt,
        localDate,
      })
      .returning();

    if (!insertedSession) {
      throw new ApiError({
        status: 500,
        code: 'INTERNAL_ERROR',
        message: 'Failed to record timer session.',
      });
    }

    if (attachedTasks.length > 0) {
      await tx
        .insert(sessionTasks)
        .values(
          attachedTasks.map((link) => ({
            sessionId: insertedSession.id,
            taskId: link.taskId,
          })),
        )
        .onConflictDoNothing();
    }

    events.recordedSessions.push({
      id: insertedSession.id,
      segmentId: insertedSession.segmentId,
      mode: insertedSession.mode,
      phase: insertedSession.phase,
      outcome: insertedSession.outcome,
      durationSeconds: insertedSession.durationSeconds,
      localDate: insertedSession.localDate,
    });

    if (
      params.phase === 'focus' &&
      params.outcome !== 'reset' &&
      params.durationSeconds >= MIN_REWARD_SECONDS
    ) {
      const reward = calculateSessionRewards(params.durationSeconds);
      const [insertedReward] = await tx
        .insert(rewardEvents)
        .values({
          userId,
          sessionId: insertedSession.id,
          source: 'session',
          xp: reward.xp,
          coins: reward.coins,
        })
        .returning();

      if (insertedReward) {
        runningTotalXp = addDecimal4(runningTotalXp, insertedReward.xp);
        events.rewards.push({
          id: insertedReward.id,
          sessionId: insertedReward.sessionId,
          source: 'session',
          xp: insertedReward.xp,
          xpDisplay: formatDisplayDecimal(insertedReward.xp),
          coins: insertedReward.coins,
          coinsDisplay: formatDisplayDecimal(insertedReward.coins),
        });
      }
    }

    if (params.awardCycleBonusSeconds && params.awardCycleBonusSeconds > 0) {
      const bonusXp = calculateCycleBonusXp(params.awardCycleBonusSeconds);
      if (bonusXp !== '0.0000') {
        const [bonusRow] = await tx
          .insert(rewardEvents)
          .values({
            userId,
            sessionId: insertedSession.id,
            source: 'cycle_bonus',
            xp: bonusXp,
            coins: '0.0000',
          })
          .returning();

        if (bonusRow) {
          runningTotalXp = addDecimal4(runningTotalXp, bonusRow.xp);
          events.rewards.push({
            id: bonusRow.id,
            sessionId: bonusRow.sessionId,
            source: 'cycle_bonus',
            xp: bonusRow.xp,
            xpDisplay: formatDisplayDecimal(bonusRow.xp),
            coins: bonusRow.coins,
            coinsDisplay: formatDisplayDecimal(bonusRow.coins),
          });
        }
      }
    }

    const crossedLevels = getCrossedLevels(previousTotalXp, runningTotalXp);
    for (const level of crossedLevels) {
      const [insertedLevel] = await tx
        .insert(levelEvents)
        .values({
          userId,
          level,
          sessionId: insertedSession.id,
          reachedAt: params.endedAt,
        })
        .onConflictDoNothing()
        .returning();

      if (insertedLevel) {
        events.levelUps.push({
          id: insertedLevel.id,
          level: insertedLevel.level,
          sessionId: insertedLevel.sessionId,
          reachedAt: insertedLevel.reachedAt.toISOString(),
        });
      }
    }
  }

  // Re-evaluates passive time-driven rules (24h idle cycle restart, 55+3m check-in rollback, phase completion).
  async function evaluatePassiveTransitions(
    tx: Tx,
    row: typeof timerStates.$inferSelect,
    settings: typeof userSettings.$inferSelect,
    evalAt: Date,
    events: TimerEventsCollector,
  ): Promise<typeof timerStates.$inferSelect> {
    let state = { ...row };
    let mutated = false;
    const preset = await resolvePresetConfig(tx, state.userId, state.presetId, false);

    // 1. 24-hour cycle restart when no timer is running (FR-007).
    const hasCycleProgress =
      state.cycleId !== null ||
      state.cycleFocusCount > 0 ||
      state.cycleFocusSeconds > 0 ||
      state.cycleBonusForfeited;
    if (state.status !== 'running' && hasCycleProgress) {
      const idleSince = state.lastRunningAt ?? state.updatedAt;
      if (evalAt.getTime() - idleSince.getTime() >= CYCLE_RESTART_IDLE_SECONDS * 1000) {
        state.cycleId = null;
        state.cycleFocusCount = 0;
        state.cycleFocusSeconds = 0;
        state.cycleBonusForfeited = false;
        if (state.mode === 'conventional' && state.status === 'idle') {
          state.phase = 'focus';
          state.plannedSeconds = plannedSecondsForConventionalPhase(preset, 'focus');
        }
        events.cycleRestarted = true;
        mutated = true;
      }
    }

    // 2. Count-up focus 55+3 minute check-in rollback (FR-005).
    if (
      state.mode === 'count_up' &&
      state.phase === 'focus' &&
      state.status === 'running' &&
      state.runningSince &&
      state.nextCheckinSeconds !== null
    ) {
      const elapsed = computeElapsedSeconds(state.accumulatedSeconds, state.runningSince, evalAt);
      const dueSeconds = state.nextCheckinSeconds;
      if (elapsed >= dueSeconds + CHECKIN_WINDOW_SECONDS) {
        const deltaToDueMs = Math.max(0, dueSeconds - state.accumulatedSeconds) * 1000;
        const dueAt = new Date(state.runningSince.getTime() + deltaToDueMs);
        state.status = 'paused';
        state.runningSince = null;
        state.accumulatedSeconds = dueSeconds;
        state.nextCheckinSeconds = dueSeconds + CHECKIN_INTERVAL_SECONDS;
        state.lastRunningAt = dueAt;
        events.checkinRolledBack = true;
        mutated = true;
      }
    }

    // 3. Count-up break balance depletion while running (FR-004).
    if (
      state.mode === 'count_up' &&
      state.phase === 'break' &&
      state.status === 'running' &&
      state.runningSince &&
      state.segmentId &&
      state.startedAt
    ) {
      const planned = state.plannedSeconds ?? state.breakBalanceSeconds;
      const elapsed = computeElapsedSeconds(state.accumulatedSeconds, state.runningSince, evalAt);
      if (elapsed >= planned) {
        const deltaMs = Math.max(0, planned - state.accumulatedSeconds) * 1000;
        const endedAt = new Date(state.runningSince.getTime() + deltaMs);
        await recordSegmentAndRewards({
          tx,
          userId: state.userId,
          timeZone: settings.timezone,
          segmentId: state.segmentId,
          cycleId: null,
          mode: 'count_up',
          phase: 'break',
          outcome: 'completed',
          durationSeconds: planned,
          ratio: state.ratio,
          labelId: state.labelId,
          presetName: null,
          startedAt: state.startedAt,
          endedAt,
          events,
        });
        state.phase = 'focus';
        state.status = 'idle';
        state.segmentId = null;
        state.startedAt = null;
        state.runningSince = null;
        state.accumulatedSeconds = 0;
        state.plannedSeconds = null;
        state.breakBalanceSeconds = 0;
        state.nextCheckinSeconds = null;
        state.lastRunningAt = endedAt;
        mutated = true;
      }
    }

    // 4. Conventional phase completion while closed; next phase stays idle (FR-006).
    if (
      state.mode === 'conventional' &&
      state.status === 'running' &&
      state.runningSince &&
      state.segmentId &&
      state.startedAt &&
      state.plannedSeconds !== null
    ) {
      const elapsed = computeElapsedSeconds(state.accumulatedSeconds, state.runningSince, evalAt);
      if (elapsed >= state.plannedSeconds) {
        const planned = state.plannedSeconds;
        const deltaMs = Math.max(0, planned - state.accumulatedSeconds) * 1000;
        const endedAt = new Date(state.runningSince.getTime() + deltaMs);

        let nextPhase: TimerPhase = 'focus';
        let cycleId = state.cycleId;
        let cycleFocusCount = state.cycleFocusCount;
        let cycleFocusSeconds = state.cycleFocusSeconds;
        let cycleBonusForfeited = state.cycleBonusForfeited;
        let awardCycleBonusSeconds = 0;

        if (state.phase === 'focus') {
          cycleId = cycleId ?? crypto.randomUUID();
          cycleFocusCount += 1;
          cycleFocusSeconds += planned;
          if (cycleFocusCount >= preset.sessionsBeforeLongBreak) {
            nextPhase = 'long_break';
            if (!cycleBonusForfeited) {
              awardCycleBonusSeconds = cycleFocusSeconds;
            }
          } else {
            nextPhase = 'short_break';
          }
        }

        await recordSegmentAndRewards({
          tx,
          userId: state.userId,
          timeZone: settings.timezone,
          segmentId: state.segmentId,
          cycleId,
          mode: 'conventional',
          phase: state.phase,
          outcome: 'completed',
          durationSeconds: planned,
          ratio: null,
          labelId: state.labelId,
          presetName: state.presetName ?? preset.name,
          startedAt: state.startedAt,
          endedAt,
          awardCycleBonusSeconds,
          events,
        });

        if (nextPhase === 'long_break') {
          cycleId = null;
          cycleFocusCount = 0;
          cycleFocusSeconds = 0;
          cycleBonusForfeited = false;
        }

        state.phase = nextPhase;
        state.status = 'idle';
        state.segmentId = null;
        state.startedAt = null;
        state.runningSince = null;
        state.accumulatedSeconds = 0;
        state.plannedSeconds = plannedSecondsForConventionalPhase(preset, nextPhase);
        state.cycleId = cycleId;
        state.cycleFocusCount = cycleFocusCount;
        state.cycleFocusSeconds = cycleFocusSeconds;
        state.cycleBonusForfeited = cycleBonusForfeited;
        state.lastRunningAt = endedAt;
        mutated = true;
      }
    }

    if (mutated) {
      const [saved] = await tx
        .update(timerStates)
        .set({
          mode: state.mode,
          phase: state.phase,
          status: state.status,
          segmentId: state.segmentId,
          startedAt: state.startedAt,
          runningSince: state.runningSince,
          accumulatedSeconds: state.accumulatedSeconds,
          plannedSeconds: state.plannedSeconds,
          presetId: state.presetId,
          presetName: state.presetName,
          ratio: state.ratio,
          breakBalanceSeconds: state.breakBalanceSeconds,
          nextCheckinSeconds: state.nextCheckinSeconds,
          cycleId: state.cycleId,
          cycleFocusCount: state.cycleFocusCount,
          cycleFocusSeconds: state.cycleFocusSeconds,
          cycleBonusForfeited: state.cycleBonusForfeited,
          lastRunningAt: state.lastRunningAt,
          updatedAt: evalAt,
        })
        .where(eq(timerStates.userId, state.userId))
        .returning();
      if (saved) state = saved;
    }

    return state;
  }

  async function buildResponse(
    tx: Tx,
    state: typeof timerStates.$inferSelect,
    serverNow: Date,
    events: TimerEventsCollector,
  ) {
    const preset =
      state.mode === 'conventional'
        ? await resolvePresetConfig(tx, state.userId, state.presetId, false)
        : null;

    let labelDto: { id: string; name: string; color: string } | null = null;
    if (state.labelId) {
      const [labelRow] = await tx
        .select({ id: labels.id, name: labels.name, color: labels.color })
        .from(labels)
        .where(and(eq(labels.id, state.labelId), eq(labels.userId, state.userId)));
      if (labelRow) labelDto = labelRow;
    }

    const attachedTaskRows = await tx
      .select({
        id: tasks.id,
        title: tasks.title,
        completedAt: tasks.completedAt,
      })
      .from(timerStateTasks)
      .innerJoin(tasks, eq(timerStateTasks.taskId, tasks.id))
      .where(and(eq(timerStateTasks.userId, state.userId), isNull(tasks.deletedAt)))
      .orderBy(asc(tasks.createdAt));

    const elapsedSeconds = computeElapsedSeconds(
      state.accumulatedSeconds,
      state.runningSince,
      serverNow,
    );

    let checkinStatus: 'none' | 'pending' = 'none';
    let checkinDueAt: string | null = null;
    let checkinExpiresAt: string | null = null;

    if (
      state.mode === 'count_up' &&
      state.phase === 'focus' &&
      state.status === 'running' &&
      state.runningSince &&
      state.nextCheckinSeconds !== null
    ) {
      const dueDeltaMs = (state.nextCheckinSeconds - state.accumulatedSeconds) * 1000;
      const dueDate = new Date(state.runningSince.getTime() + dueDeltaMs);
      const expiresDate = new Date(dueDate.getTime() + CHECKIN_WINDOW_SECONDS * 1000);
      checkinDueAt = dueDate.toISOString();
      checkinExpiresAt = expiresDate.toISOString();
      if (
        elapsedSeconds >= state.nextCheckinSeconds &&
        elapsedSeconds < state.nextCheckinSeconds + CHECKIN_WINDOW_SECONDS
      ) {
        checkinStatus = 'pending';
      }
    }

    return {
      serverNow: serverNow.toISOString(),
      timer: {
        mode: state.mode,
        phase: state.phase,
        status: state.status,
        segmentId: state.segmentId,
        startedAt: state.startedAt ? state.startedAt.toISOString() : null,
        runningSince: state.runningSince ? state.runningSince.toISOString() : null,
        accumulatedSeconds: state.accumulatedSeconds,
        elapsedSeconds,
        plannedSeconds: state.plannedSeconds,
        preset: preset
          ? {
              id: preset.id,
              name: state.presetName ?? preset.name,
              isBuiltIn: preset.isBuiltIn,
            }
          : null,
        ratio: state.mode === 'count_up' ? state.ratio : null,
        breakBalanceSeconds: state.breakBalanceSeconds,
        nextCheckinSeconds: state.nextCheckinSeconds,
        checkin: {
          status: checkinStatus,
          dueAt: checkinDueAt,
          expiresAt: checkinExpiresAt,
        },
        label: labelDto,
        labelLocked: state.segmentId !== null,
        tasks: attachedTaskRows.map((item) => ({
          id: item.id,
          title: item.title,
          completedAt: item.completedAt ? item.completedAt.toISOString() : null,
        })),
        cycle: {
          cycleId: state.cycleId,
          focusCount: state.cycleFocusCount,
          focusTarget: preset ? preset.sessionsBeforeLongBreak : null,
          focusSeconds: state.cycleFocusSeconds,
          bonusForfeited: state.cycleBonusForfeited,
        },
        lastActionId: state.lastActionId,
        lastActionAt: state.lastActionAt ? state.lastActionAt.toISOString() : null,
      },
      events,
    };
  }

  function resolveEffectiveActionTime(
    state: typeof timerStates.$inferSelect,
    meta: ActionMeta,
    serverNow: Date,
  ): { isDuplicate: boolean; effectiveAt: Date } {
    if (state.lastActionId === meta.actionId) {
      return { isDuplicate: true, effectiveAt: serverNow };
    }

    const parsed = new Date(meta.occurredAt);
    if (Number.isNaN(parsed.getTime())) {
      throw new ApiError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Invalid occurredAt timestamp.',
      });
    }

    // Clamp future client timestamps to authoritative server time.
    const effectiveAt = parsed.getTime() > serverNow.getTime() ? serverNow : parsed;

    if (state.lastActionAt && effectiveAt.getTime() < state.lastActionAt.getTime()) {
      throw new ApiError({
        status: 409,
        code: 'TIMER_STALE_ACTION',
        message: 'Action timestamp is older than the latest applied timer action.',
      });
    }

    return { isDuplicate: false, effectiveAt };
  }

  return {
    async getTimer(userId: string) {
      const serverNow = nowFn();
      return db.transaction(async (tx) => {
        const settings = await loadUserSettings(tx, userId);
        const locked = await ensureLockedTimerRow(tx, userId, settings);
        const events = emptyEvents();
        const evaluated = await evaluatePassiveTransitions(tx, locked, settings, serverNow, events);
        return buildResponse(tx, evaluated, serverNow, events);
      });
    },

    async startTimer(userId: string, input: StartTimerInput) {
      const serverNow = nowFn();
      return db.transaction(async (tx) => {
        const settings = await loadUserSettings(tx, userId);
        const locked = await ensureLockedTimerRow(tx, userId, settings);
        const events = emptyEvents();
        const { isDuplicate, effectiveAt } = resolveEffectiveActionTime(locked, input, serverNow);
        if (isDuplicate) {
          const evaluated = await evaluatePassiveTransitions(
            tx,
            locked,
            settings,
            serverNow,
            events,
          );
          return buildResponse(tx, evaluated, serverNow, events);
        }

        const state = await evaluatePassiveTransitions(tx, locked, settings, effectiveAt, events);

        if (state.status === 'running') {
          throw new ApiError({
            status: 409,
            code: 'TIMER_INVALID_TRANSITION',
            message: 'Timer is already running.',
          });
        }

        if (state.status === 'paused') {
          if (input.labelId !== undefined && input.labelId !== state.labelId) {
            throw new ApiError({
              status: 409,
              code: 'TIMER_LABEL_LOCKED',
              message: 'Label cannot be changed while a timer segment is active.',
            });
          }
          if (
            (input.mode !== undefined && input.mode !== state.mode) ||
            (input.presetId !== undefined && input.presetId !== state.presetId) ||
            (input.ratio !== undefined && input.ratio !== state.ratio)
          ) {
            throw new ApiError({
              status: 409,
              code: 'TIMER_INVALID_TRANSITION',
              message: 'Mode, preset, or ratio cannot be changed while paused.',
            });
          }

          if (input.taskIds !== undefined) {
            await replaceAttachedTasks(tx, userId, input.taskIds);
          }

          const [resumed] = await tx
            .update(timerStates)
            .set({
              status: 'running',
              runningSince: effectiveAt,
              lastRunningAt: effectiveAt,
              lastActionId: input.actionId,
              lastActionAt: effectiveAt,
              updatedAt: serverNow,
            })
            .where(eq(timerStates.userId, userId))
            .returning();

          return buildResponse(tx, resumed ?? state, serverNow, events);
        }

        // Starting a new segment from idle.
        let resolvedLabelId = state.labelId;
        if (input.labelId !== undefined) {
          if (input.labelId === null) {
            resolvedLabelId = null;
          } else {
            const [ownedLabel] = await tx
              .select({ id: labels.id })
              .from(labels)
              .where(and(eq(labels.id, input.labelId), eq(labels.userId, userId)));
            if (!ownedLabel) {
              throw new ApiError({
                status: 404,
                code: 'NOT_FOUND',
                message: 'Label not found.',
              });
            }
            resolvedLabelId = ownedLabel.id;
          }
        }

        if (input.taskIds !== undefined) {
          await replaceAttachedTasks(tx, userId, input.taskIds);
        }

        const nextMode = input.mode ?? state.mode;
        const modeChanged = nextMode !== state.mode;

        if (nextMode === 'conventional') {
          const targetPresetId =
            input.presetId !== undefined
              ? input.presetId
              : modeChanged
                ? settings.lastPresetId
                : state.presetId;
          const preset = await resolvePresetConfig(tx, userId, targetPresetId, true);
          const nextPhase: TimerPhase = modeChanged ? 'focus' : state.phase;
          const plannedSeconds = plannedSecondsForConventionalPhase(preset, nextPhase);

          const [started] = await tx
            .update(timerStates)
            .set({
              mode: 'conventional',
              phase: nextPhase,
              status: 'running',
              segmentId: crypto.randomUUID(),
              startedAt: effectiveAt,
              runningSince: effectiveAt,
              accumulatedSeconds: 0,
              plannedSeconds,
              presetId: preset.id,
              presetName: preset.name,
              ratio: null,
              breakBalanceSeconds: modeChanged ? 0 : state.breakBalanceSeconds,
              nextCheckinSeconds: null,
              labelId: resolvedLabelId,
              lastRunningAt: effectiveAt,
              lastActionId: input.actionId,
              lastActionAt: effectiveAt,
              updatedAt: serverNow,
            })
            .where(eq(timerStates.userId, userId))
            .returning();

          await tx
            .update(userSettings)
            .set({
              lastMode: 'conventional',
              lastPresetId: preset.id,
              updatedAt: serverNow,
            })
            .where(eq(userSettings.userId, userId));

          return buildResponse(tx, started ?? state, serverNow, events);
        }

        // Count-up mode start from idle.
        const ratio = input.ratio ?? state.ratio ?? settings.lastRatio;
        const [started] = await tx
          .update(timerStates)
          .set({
            mode: 'count_up',
            phase: 'focus',
            status: 'running',
            segmentId: crypto.randomUUID(),
            startedAt: effectiveAt,
            runningSince: effectiveAt,
            accumulatedSeconds: 0,
            plannedSeconds: null,
            presetId: null,
            presetName: null,
            ratio,
            nextCheckinSeconds: CHECKIN_INTERVAL_SECONDS,
            labelId: resolvedLabelId,
            cycleId: modeChanged ? null : state.cycleId,
            cycleFocusCount: modeChanged ? 0 : state.cycleFocusCount,
            cycleFocusSeconds: modeChanged ? 0 : state.cycleFocusSeconds,
            cycleBonusForfeited: modeChanged ? false : state.cycleBonusForfeited,
            lastRunningAt: effectiveAt,
            lastActionId: input.actionId,
            lastActionAt: effectiveAt,
            updatedAt: serverNow,
          })
          .where(eq(timerStates.userId, userId))
          .returning();

        await tx
          .update(userSettings)
          .set({
            lastMode: 'count_up',
            lastRatio: ratio,
            updatedAt: serverNow,
          })
          .where(eq(userSettings.userId, userId));

        return buildResponse(tx, started ?? state, serverNow, events);
      });
    },

    async pauseTimer(userId: string, meta: ActionMeta) {
      const serverNow = nowFn();
      return db.transaction(async (tx) => {
        const settings = await loadUserSettings(tx, userId);
        const locked = await ensureLockedTimerRow(tx, userId, settings);
        const events = emptyEvents();
        const { isDuplicate, effectiveAt } = resolveEffectiveActionTime(locked, meta, serverNow);
        if (isDuplicate) {
          const evaluated = await evaluatePassiveTransitions(
            tx,
            locked,
            settings,
            serverNow,
            events,
          );
          return buildResponse(tx, evaluated, serverNow, events);
        }

        const state = await evaluatePassiveTransitions(tx, locked, settings, effectiveAt, events);
        if (state.status !== 'running' || !state.runningSince) {
          throw new ApiError({
            status: 409,
            code: 'TIMER_INVALID_TRANSITION',
            message: 'Timer can only be paused while running.',
          });
        }

        const elapsed = computeElapsedSeconds(
          state.accumulatedSeconds,
          state.runningSince,
          effectiveAt,
        );

        const [paused] = await tx
          .update(timerStates)
          .set({
            status: 'paused',
            runningSince: null,
            accumulatedSeconds: elapsed,
            lastRunningAt: effectiveAt,
            lastActionId: meta.actionId,
            lastActionAt: effectiveAt,
            updatedAt: serverNow,
          })
          .where(eq(timerStates.userId, userId))
          .returning();

        return buildResponse(tx, paused ?? state, serverNow, events);
      });
    },

    async finishTimer(userId: string, meta: ActionMeta) {
      const serverNow = nowFn();
      return db.transaction(async (tx) => {
        const settings = await loadUserSettings(tx, userId);
        const locked = await ensureLockedTimerRow(tx, userId, settings);
        const events = emptyEvents();
        const { isDuplicate, effectiveAt } = resolveEffectiveActionTime(locked, meta, serverNow);
        if (isDuplicate) {
          const evaluated = await evaluatePassiveTransitions(
            tx,
            locked,
            settings,
            serverNow,
            events,
          );
          return buildResponse(tx, evaluated, serverNow, events);
        }

        if (locked.status === 'idle' || !locked.segmentId || !locked.startedAt) {
          throw new ApiError({
            status: 409,
            code: 'TIMER_INVALID_TRANSITION',
            message: 'No active timer segment to finish.',
          });
        }

        const state = await evaluatePassiveTransitions(tx, locked, settings, effectiveAt, events);

        // If the segment already reached planned duration at or before effectiveAt, record action metadata and honor auto-start.
        if (state.status === 'idle' || !state.segmentId || !state.startedAt) {
          const autoStart =
            state.mode === 'conventional' &&
            (state.phase === 'focus' ? settings.autoStartFocus : settings.autoStartBreak);
          const [recorded] = await tx
            .update(timerStates)
            .set({
              status: autoStart ? 'running' : state.status,
              segmentId: autoStart ? crypto.randomUUID() : state.segmentId,
              startedAt: autoStart ? effectiveAt : state.startedAt,
              runningSince: autoStart ? effectiveAt : state.runningSince,
              lastRunningAt: effectiveAt,
              lastActionId: meta.actionId,
              lastActionAt: effectiveAt,
              updatedAt: serverNow,
            })
            .where(eq(timerStates.userId, userId))
            .returning();

          return buildResponse(tx, recorded ?? state, serverNow, events);
        }

        const rawElapsed = computeElapsedSeconds(
          state.accumulatedSeconds,
          state.runningSince,
          effectiveAt,
        );

        if (state.mode === 'conventional') {
          const preset = await resolvePresetConfig(tx, userId, state.presetId, false);
          const planned =
            state.plannedSeconds ?? plannedSecondsForConventionalPhase(preset, state.phase);
          const duration = Math.min(rawElapsed, planned);
          const isFullCompletion = rawElapsed >= planned;
          const outcome: SessionOutcome = isFullCompletion ? 'completed' : 'finished_early';

          let nextPhase: TimerPhase = 'focus';
          let cycleId = state.cycleId;
          let cycleFocusCount = state.cycleFocusCount;
          let cycleFocusSeconds = state.cycleFocusSeconds;
          let cycleBonusForfeited = state.cycleBonusForfeited;
          let awardCycleBonusSeconds = 0;

          if (state.phase === 'focus') {
            cycleId = cycleId ?? crypto.randomUUID();
            cycleFocusCount += 1;
            cycleFocusSeconds += duration;
            if (!isFullCompletion) {
              cycleBonusForfeited = true;
            }
            if (cycleFocusCount >= preset.sessionsBeforeLongBreak) {
              nextPhase = 'long_break';
              if (isFullCompletion && !cycleBonusForfeited) {
                awardCycleBonusSeconds = cycleFocusSeconds;
              }
            } else {
              nextPhase = 'short_break';
            }
          }

          await recordSegmentAndRewards({
            tx,
            userId,
            timeZone: settings.timezone,
            segmentId: state.segmentId,
            cycleId,
            mode: 'conventional',
            phase: state.phase,
            outcome,
            durationSeconds: duration,
            ratio: null,
            labelId: state.labelId,
            presetName: state.presetName ?? preset.name,
            startedAt: state.startedAt,
            endedAt: effectiveAt,
            awardCycleBonusSeconds,
            events,
          });

          if (nextPhase === 'long_break') {
            cycleId = null;
            cycleFocusCount = 0;
            cycleFocusSeconds = 0;
            cycleBonusForfeited = false;
          }

          const nextPlanned = plannedSecondsForConventionalPhase(preset, nextPhase);
          const autoStart =
            nextPhase === 'focus' ? settings.autoStartFocus : settings.autoStartBreak;

          const [updated] = await tx
            .update(timerStates)
            .set({
              phase: nextPhase,
              status: autoStart ? 'running' : 'idle',
              segmentId: autoStart ? crypto.randomUUID() : null,
              startedAt: autoStart ? effectiveAt : null,
              runningSince: autoStart ? effectiveAt : null,
              accumulatedSeconds: 0,
              plannedSeconds: nextPlanned,
              presetName: preset.name,
              cycleId,
              cycleFocusCount,
              cycleFocusSeconds,
              cycleBonusForfeited,
              lastRunningAt: effectiveAt,
              lastActionId: meta.actionId,
              lastActionAt: effectiveAt,
              updatedAt: serverNow,
            })
            .where(eq(timerStates.userId, userId))
            .returning();

          return buildResponse(tx, updated ?? state, serverNow, events);
        }

        // Count-up finish.
        if (state.phase === 'focus') {
          const ratio = state.ratio ?? settings.lastRatio;
          const earnedBreak = computeCountUpBreakEarned(rawElapsed, ratio);
          const totalBreakBalance = state.breakBalanceSeconds + earnedBreak;

          await recordSegmentAndRewards({
            tx,
            userId,
            timeZone: settings.timezone,
            segmentId: state.segmentId,
            cycleId: null,
            mode: 'count_up',
            phase: 'focus',
            outcome: 'completed',
            durationSeconds: rawElapsed,
            ratio,
            labelId: state.labelId,
            presetName: null,
            startedAt: state.startedAt,
            endedAt: effectiveAt,
            events,
          });

          const startsBreak = totalBreakBalance > 0;
          const [updated] = await tx
            .update(timerStates)
            .set({
              phase: startsBreak ? 'break' : 'focus',
              status: startsBreak ? 'running' : 'idle',
              segmentId: startsBreak ? crypto.randomUUID() : null,
              startedAt: startsBreak ? effectiveAt : null,
              runningSince: startsBreak ? effectiveAt : null,
              accumulatedSeconds: 0,
              plannedSeconds: startsBreak ? totalBreakBalance : null,
              breakBalanceSeconds: totalBreakBalance,
              nextCheckinSeconds: null,
              lastRunningAt: effectiveAt,
              lastActionId: meta.actionId,
              lastActionAt: effectiveAt,
              updatedAt: serverNow,
            })
            .where(eq(timerStates.userId, userId))
            .returning();

          return buildResponse(tx, updated ?? state, serverNow, events);
        }

        // Count-up break finish clears remaining break balance and ends the run (FR-004).
        const usedBreak = Math.min(rawElapsed, state.breakBalanceSeconds);
        await recordSegmentAndRewards({
          tx,
          userId,
          timeZone: settings.timezone,
          segmentId: state.segmentId,
          cycleId: null,
          mode: 'count_up',
          phase: 'break',
          outcome: 'completed',
          durationSeconds: usedBreak,
          ratio: state.ratio,
          labelId: state.labelId,
          presetName: null,
          startedAt: state.startedAt,
          endedAt: effectiveAt,
          events,
        });

        const [updated] = await tx
          .update(timerStates)
          .set({
            phase: 'focus',
            status: 'idle',
            segmentId: null,
            startedAt: null,
            runningSince: null,
            accumulatedSeconds: 0,
            plannedSeconds: null,
            breakBalanceSeconds: 0,
            nextCheckinSeconds: null,
            lastRunningAt: effectiveAt,
            lastActionId: meta.actionId,
            lastActionAt: effectiveAt,
            updatedAt: serverNow,
          })
          .where(eq(timerStates.userId, userId))
          .returning();

        return buildResponse(tx, updated ?? state, serverNow, events);
      });
    },

    async skipTimer(userId: string, meta: ActionMeta) {
      const serverNow = nowFn();
      return db.transaction(async (tx) => {
        const settings = await loadUserSettings(tx, userId);
        const locked = await ensureLockedTimerRow(tx, userId, settings);
        const events = emptyEvents();
        const { isDuplicate, effectiveAt } = resolveEffectiveActionTime(locked, meta, serverNow);
        if (isDuplicate) {
          const evaluated = await evaluatePassiveTransitions(
            tx,
            locked,
            settings,
            serverNow,
            events,
          );
          return buildResponse(tx, evaluated, serverNow, events);
        }

        const state = await evaluatePassiveTransitions(tx, locked, settings, effectiveAt, events);
        if (state.mode !== 'conventional') {
          throw new ApiError({
            status: 409,
            code: 'TIMER_INVALID_TRANSITION',
            message: 'Skip is only available in conventional mode.',
          });
        }

        const preset = await resolvePresetConfig(tx, userId, state.presetId, false);
        const planned =
          state.plannedSeconds ?? plannedSecondsForConventionalPhase(preset, state.phase);
        const elapsed =
          state.segmentId && state.startedAt
            ? Math.min(
                computeElapsedSeconds(state.accumulatedSeconds, state.runningSince, effectiveAt),
                planned,
              )
            : 0;

        let nextPhase: TimerPhase = 'focus';
        let cycleId = state.cycleId;
        let cycleFocusCount = state.cycleFocusCount;
        let cycleFocusSeconds = state.cycleFocusSeconds;
        let cycleBonusForfeited = state.cycleBonusForfeited;

        if (state.phase === 'focus') {
          cycleId = cycleId ?? crypto.randomUUID();
          cycleFocusCount += 1;
          cycleFocusSeconds += elapsed;
          cycleBonusForfeited = true;
          nextPhase =
            cycleFocusCount >= preset.sessionsBeforeLongBreak ? 'long_break' : 'short_break';
        }

        if (state.segmentId && state.startedAt) {
          await recordSegmentAndRewards({
            tx,
            userId,
            timeZone: settings.timezone,
            segmentId: state.segmentId,
            cycleId,
            mode: 'conventional',
            phase: state.phase,
            outcome: 'skipped',
            durationSeconds: elapsed,
            ratio: null,
            labelId: state.labelId,
            presetName: state.presetName ?? preset.name,
            startedAt: state.startedAt,
            endedAt: effectiveAt,
            events,
          });
        }

        if (nextPhase === 'long_break') {
          cycleId = null;
          cycleFocusCount = 0;
          cycleFocusSeconds = 0;
          cycleBonusForfeited = false;
        }

        const [updated] = await tx
          .update(timerStates)
          .set({
            phase: nextPhase,
            status: 'idle',
            segmentId: null,
            startedAt: null,
            runningSince: null,
            accumulatedSeconds: 0,
            plannedSeconds: plannedSecondsForConventionalPhase(preset, nextPhase),
            presetName: preset.name,
            cycleId,
            cycleFocusCount,
            cycleFocusSeconds,
            cycleBonusForfeited,
            lastRunningAt: effectiveAt,
            lastActionId: meta.actionId,
            lastActionAt: effectiveAt,
            updatedAt: serverNow,
          })
          .where(eq(timerStates.userId, userId))
          .returning();

        return buildResponse(tx, updated ?? state, serverNow, events);
      });
    },

    async resetTimer(userId: string, meta: ActionMeta) {
      const serverNow = nowFn();
      return db.transaction(async (tx) => {
        const settings = await loadUserSettings(tx, userId);
        const locked = await ensureLockedTimerRow(tx, userId, settings);
        const events = emptyEvents();
        const { isDuplicate, effectiveAt } = resolveEffectiveActionTime(locked, meta, serverNow);
        if (isDuplicate) {
          const evaluated = await evaluatePassiveTransitions(
            tx,
            locked,
            settings,
            serverNow,
            events,
          );
          return buildResponse(tx, evaluated, serverNow, events);
        }

        const state = await evaluatePassiveTransitions(tx, locked, settings, effectiveAt, events);
        if (state.status === 'idle' || !state.segmentId || !state.startedAt) {
          throw new ApiError({
            status: 409,
            code: 'TIMER_INVALID_TRANSITION',
            message: 'No active timer segment to reset.',
          });
        }

        if (state.mode === 'count_up' && state.phase === 'break') {
          throw new ApiError({
            status: 409,
            code: 'TIMER_INVALID_TRANSITION',
            message:
              'Reset is not available during a count-up break; use finish or continue-focus.',
          });
        }

        await recordSegmentAndRewards({
          tx,
          userId,
          timeZone: settings.timezone,
          segmentId: state.segmentId,
          cycleId: state.cycleId,
          mode: state.mode,
          phase: state.phase,
          outcome: 'reset',
          durationSeconds: 0,
          ratio: state.mode === 'count_up' ? state.ratio : null,
          labelId: state.labelId,
          presetName: state.mode === 'conventional' ? state.presetName : null,
          startedAt: state.startedAt,
          endedAt: effectiveAt,
          events,
        });

        const preset =
          state.mode === 'conventional'
            ? await resolvePresetConfig(tx, userId, state.presetId, false)
            : null;

        const [updated] = await tx
          .update(timerStates)
          .set({
            status: 'idle',
            segmentId: null,
            startedAt: null,
            runningSince: null,
            accumulatedSeconds: 0,
            plannedSeconds: preset ? plannedSecondsForConventionalPhase(preset, state.phase) : null,
            nextCheckinSeconds: null,
            cycleBonusForfeited:
              state.mode === 'conventional' && state.phase === 'focus'
                ? true
                : state.cycleBonusForfeited,
            lastRunningAt: effectiveAt,
            lastActionId: meta.actionId,
            lastActionAt: effectiveAt,
            updatedAt: serverNow,
          })
          .where(eq(timerStates.userId, userId))
          .returning();

        return buildResponse(tx, updated ?? state, serverNow, events);
      });
    },

    async continueFocus(userId: string, meta: ActionMeta) {
      const serverNow = nowFn();
      return db.transaction(async (tx) => {
        const settings = await loadUserSettings(tx, userId);
        const locked = await ensureLockedTimerRow(tx, userId, settings);
        const events = emptyEvents();
        const { isDuplicate, effectiveAt } = resolveEffectiveActionTime(locked, meta, serverNow);
        if (isDuplicate) {
          const evaluated = await evaluatePassiveTransitions(
            tx,
            locked,
            settings,
            serverNow,
            events,
          );
          return buildResponse(tx, evaluated, serverNow, events);
        }

        const state = await evaluatePassiveTransitions(tx, locked, settings, effectiveAt, events);
        if (
          state.mode !== 'count_up' ||
          state.phase !== 'break' ||
          state.status === 'idle' ||
          !state.segmentId ||
          !state.startedAt
        ) {
          throw new ApiError({
            status: 409,
            code: 'TIMER_INVALID_TRANSITION',
            message: 'Continue focus is only valid during an active count-up break.',
          });
        }

        const usedBreak = Math.min(
          computeElapsedSeconds(state.accumulatedSeconds, state.runningSince, effectiveAt),
          state.breakBalanceSeconds,
        );
        const remainingBreak = Math.max(0, state.breakBalanceSeconds - usedBreak);

        await recordSegmentAndRewards({
          tx,
          userId,
          timeZone: settings.timezone,
          segmentId: state.segmentId,
          cycleId: null,
          mode: 'count_up',
          phase: 'break',
          outcome: 'finished_early',
          durationSeconds: usedBreak,
          ratio: state.ratio,
          labelId: state.labelId,
          presetName: null,
          startedAt: state.startedAt,
          endedAt: effectiveAt,
          events,
        });

        const [updated] = await tx
          .update(timerStates)
          .set({
            phase: 'focus',
            status: 'running',
            segmentId: crypto.randomUUID(),
            startedAt: effectiveAt,
            runningSince: effectiveAt,
            accumulatedSeconds: 0,
            plannedSeconds: null,
            breakBalanceSeconds: remainingBreak,
            nextCheckinSeconds: CHECKIN_INTERVAL_SECONDS,
            lastRunningAt: effectiveAt,
            lastActionId: meta.actionId,
            lastActionAt: effectiveAt,
            updatedAt: serverNow,
          })
          .where(eq(timerStates.userId, userId))
          .returning();

        return buildResponse(tx, updated ?? state, serverNow, events);
      });
    },

    async checkIn(userId: string, meta: ActionMeta) {
      const serverNow = nowFn();
      return db.transaction(async (tx) => {
        const settings = await loadUserSettings(tx, userId);
        const locked = await ensureLockedTimerRow(tx, userId, settings);
        const events = emptyEvents();
        const { isDuplicate, effectiveAt } = resolveEffectiveActionTime(locked, meta, serverNow);
        if (isDuplicate) {
          const evaluated = await evaluatePassiveTransitions(
            tx,
            locked,
            settings,
            serverNow,
            events,
          );
          return buildResponse(tx, evaluated, serverNow, events);
        }

        const state = await evaluatePassiveTransitions(tx, locked, settings, effectiveAt, events);
        if (
          state.mode !== 'count_up' ||
          state.phase !== 'focus' ||
          state.status !== 'running' ||
          !state.runningSince ||
          state.nextCheckinSeconds === null
        ) {
          throw new ApiError({
            status: 409,
            code: 'TIMER_INVALID_TRANSITION',
            message: 'No active check-in prompt to confirm.',
          });
        }

        const elapsed = computeElapsedSeconds(
          state.accumulatedSeconds,
          state.runningSince,
          effectiveAt,
        );
        if (
          elapsed < state.nextCheckinSeconds ||
          elapsed >= state.nextCheckinSeconds + CHECKIN_WINDOW_SECONDS
        ) {
          throw new ApiError({
            status: 409,
            code: 'TIMER_INVALID_TRANSITION',
            message: 'Check-in is outside the 3-minute confirmation window.',
          });
        }

        const [updated] = await tx
          .update(timerStates)
          .set({
            nextCheckinSeconds: state.nextCheckinSeconds + CHECKIN_INTERVAL_SECONDS,
            lastActionId: meta.actionId,
            lastActionAt: effectiveAt,
            updatedAt: serverNow,
          })
          .where(eq(timerStates.userId, userId))
          .returning();

        return buildResponse(tx, updated ?? state, serverNow, events);
      });
    },

    async updateTasks(userId: string, taskIds: string[]) {
      const serverNow = nowFn();
      return db.transaction(async (tx) => {
        const settings = await loadUserSettings(tx, userId);
        const locked = await ensureLockedTimerRow(tx, userId, settings);
        const events = emptyEvents();
        const state = await evaluatePassiveTransitions(tx, locked, settings, serverNow, events);
        await replaceAttachedTasks(tx, userId, taskIds);
        return buildResponse(tx, state, serverNow, events);
      });
    },
  };
}

export type TimerService = ReturnType<typeof createTimerService>;
