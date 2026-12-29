<script lang="ts">
  import { onMount } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { computeElapsedSeconds } from '@pomoverse/shared';
  import {
    Bell,
    Check,
    Flame,
    Lock,
    Pause,
    Play,
    Plus,
    RotateCcw,
    SkipForward,
    Sparkles,
    Square,
    Trash2,
    WifiOff,
    X,
  } from '@lucide/svelte';
  import Button from '#lib/components/ui/Button.svelte';
  import Card from '#lib/components/ui/Card.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { ApiClientError, apiFetch, formatClockSeconds } from '#lib/api/http';
  import {
    enqueueTimerAction,
    flushOfflineQueue,
    readOfflineQueue,
  } from '#lib/features/timer/offline-queue';
  import {
    getNotificationPermission,
    playSoundEvent,
    showBrowserNotification,
  } from '#lib/features/timer/sounds';

  interface PresetItem {
    id: string | null;
    isBuiltIn: boolean;
    name: string;
    focusMinutes: number;
    shortBreakMinutes: number;
    longBreakMinutes: number;
    sessionsBeforeLongBreak: number;
  }

  interface LabelItem {
    id: string;
    name: string;
    color: string;
  }

  interface TaskItem {
    id: string;
    title: string;
    completedAt: string | null;
  }

  interface TimerStatePayload {
    serverNow: string;
    timer: {
      mode: 'conventional' | 'count_up';
      phase: 'focus' | 'short_break' | 'long_break' | 'break';
      status: 'idle' | 'running' | 'paused';
      segmentId: string | null;
      startedAt: string | null;
      runningSince: string | null;
      accumulatedSeconds: number;
      elapsedSeconds: number;
      plannedSeconds: number | null;
      preset: { id: string | null; name: string; isBuiltIn: boolean } | null;
      ratio: number | null;
      breakBalanceSeconds: number;
      nextCheckinSeconds: number | null;
      checkin: {
        status: 'none' | 'pending';
        dueAt: string | null;
        expiresAt: string | null;
      };
      label: LabelItem | null;
      labelLocked: boolean;
      tasks: TaskItem[];
      cycle: {
        cycleId: string | null;
        focusCount: number;
        focusTarget: number | null;
        focusSeconds: number;
        bonusForfeited: boolean;
      };
    };
    events: {
      recordedSessions: Array<{ phase: string; outcome: string; durationSeconds: number }>;
      rewards: Array<{ source: string; xpDisplay: string; coinsDisplay: string }>;
      levelUps: Array<{ level: number }>;
      checkinRolledBack: boolean;
      cycleRestarted: boolean;
    };
  }

  let timerData = $state<TimerStatePayload | null>(null);
  let presets = $state<PresetItem[]>([]);
  let labels = $state<LabelItem[]>([]);
  let tasks = $state<TaskItem[]>([]);
  let streaks = $state<{ currentStreak: number; activeToday: boolean } | null>(null);

  let selectedMode = $state<'conventional' | 'count_up'>('conventional');
  let selectedPresetId = $state<string | null>(null);
  let selectedRatio = $state(5);
  let selectedLabelId = $state<string | null>(null);

  let serverOffsetMs = $state(0);
  let nowTickMs = $state(Date.now());
  let busy = $state(false);
  let errorBanner = $state('');
  let rewardToast = $state<{ xp: string; coins: string; levelUps: number[] } | null>(null);
  let offlineCount = $state(readOfflineQueue().length);
  let notificationPerm = $state(getNotificationPermission());

  let newTaskTitle = $state('');
  let showNewLabel = $state(false);
  let newLabelName = $state('');
  let newLabelColor = $state('#6366F1');
  let showNewPreset = $state(false);
  let newPresetName = $state('');
  let newPresetFocus = $state('25');
  let newPresetShort = $state('5');
  let newPresetLong = $state('15');
  let lastCheckinNotifiedDue = $state<string | null>(null);

  const timer = $derived(timerData?.timer ?? null);
  const isBreakPhase = $derived(timer ? timer.phase !== 'focus' : false);

  const liveElapsedSeconds = $derived.by(() => {
    if (!timer) return 0;
    const serverNow = new Date(nowTickMs + serverOffsetMs);
    const runningSince = timer.runningSince ? new Date(timer.runningSince) : null;
    return computeElapsedSeconds(timer.accumulatedSeconds, runningSince, serverNow);
  });

  const displayClockSeconds = $derived.by(() => {
    if (!timer) return 0;
    if (timer.mode === 'conventional') {
      const planned = timer.plannedSeconds ?? 25 * 60;
      return Math.max(0, planned - liveElapsedSeconds);
    }
    if (timer.phase === 'break') {
      const planned = timer.plannedSeconds ?? timer.breakBalanceSeconds;
      return Math.max(0, planned - liveElapsedSeconds);
    }
    return liveElapsedSeconds;
  });

  const ringProgress = $derived.by(() => {
    if (!timer) return 0;
    if (timer.mode === 'conventional') {
      const planned = timer.plannedSeconds ?? 1;
      return Math.min(1, Math.max(0, liveElapsedSeconds / planned));
    }
    if (timer.phase === 'break') {
      const planned = Math.max(1, timer.plannedSeconds ?? 1);
      return Math.min(1, Math.max(0, liveElapsedSeconds / planned));
    }
    // Count-up focus: subtle 60-minute cycle visual ring.
    return (liveElapsedSeconds % 3600) / 3600;
  });

  const attachedTaskIds = $derived(new Set((timer?.tasks ?? []).map((t) => t.id)));

  const phaseTitle = $derived.by(() => {
    if (!timer) return 'Focus';
    if (timer.phase === 'short_break') return 'Short Break';
    if (timer.phase === 'long_break') return 'Long Break';
    if (timer.phase === 'break') return 'Count Up Break';
    return 'Focus';
  });

  function applyTimerPayload(payload: TimerStatePayload) {
    serverOffsetMs = Date.parse(payload.serverNow) - Date.now();
    timerData = payload;
    selectedMode = payload.timer.mode;
    if (payload.timer.preset) selectedPresetId = payload.timer.preset.id;
    if (payload.timer.ratio) selectedRatio = payload.timer.ratio;
    selectedLabelId = payload.timer.label?.id ?? null;

    if (payload.events.recordedSessions.length > 0) {
      const lastSession = payload.events.recordedSessions.at(-1);
      if (lastSession?.phase === 'focus') {
        playSoundEvent('focusEnd');
        showBrowserNotification('Focus complete', 'Great session! Time for a break.');
      } else if (lastSession) {
        playSoundEvent('breakEnd');
        showBrowserNotification('Break complete', 'Ready to start focusing again.');
      }
    }

    if (payload.events.rewards.length > 0 || payload.events.levelUps.length > 0) {
      if (payload.events.levelUps.length > 0) {
        playSoundEvent('levelUp');
      }
      const totalXp = payload.events.rewards
        .reduce((sum, r) => sum + Number.parseFloat(r.xpDisplay), 0)
        .toFixed(2)
        .replace(/\.?0+$/, '');
      const totalCoins = payload.events.rewards
        .reduce((sum, r) => sum + Number.parseFloat(r.coinsDisplay), 0)
        .toFixed(2)
        .replace(/\.?0+$/, '');
      rewardToast = {
        xp: totalXp,
        coins: totalCoins,
        levelUps: payload.events.levelUps.map((l) => l.level),
      };
    }
  }

  async function refreshAll() {
    const [timerRes, presetsRes, labelsRes, tasksRes, streaksRes] = await Promise.all([
      apiFetch<TimerStatePayload>('/api/timer'),
      apiFetch<{ items: PresetItem[] }>('/api/presets'),
      apiFetch<{ items: LabelItem[] }>('/api/labels'),
      apiFetch<{ items: TaskItem[] }>('/api/tasks?status=all'),
      apiFetch<{ currentStreak: number; activeToday: boolean }>('/api/streaks'),
    ]);
    applyTimerPayload(timerRes);
    presets = presetsRes.items;
    labels = labelsRes.items;
    tasks = tasksRes.items;
    streaks = streaksRes;
  }

  async function sendTimerAction(endpoint: string, body: Record<string, unknown> = {}) {
    const payload = {
      actionId: crypto.randomUUID(),
      occurredAt: new Date(Date.now() + serverOffsetMs).toISOString(),
      ...body,
    };

    busy = true;
    errorBanner = '';
    try {
      const res = await apiFetch<TimerStatePayload>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      applyTimerPayload(res);
      if (res.events.recordedSessions.length > 0) {
        const streaksRes = await apiFetch<{ currentStreak: number; activeToday: boolean }>(
          '/api/streaks',
        );
        streaks = streaksRes;
      }
    } catch (error) {
      if (error instanceof ApiClientError) {
        errorBanner = error.message;
        await refreshAll();
      } else {
        enqueueTimerAction({ endpoint, body: payload });
        offlineCount = readOfflineQueue().length;
        errorBanner = 'Connection offline — action queued and will sync automatically.';
      }
    } finally {
      busy = false;
    }
  }

  async function syncOnReconnect() {
    const flushed = await flushOfflineQueue<TimerStatePayload>();
    offlineCount = readOfflineQueue().length;
    if (flushed.latestState) {
      applyTimerPayload(flushed.latestState);
    }
    await refreshAll();
  }

  onMount(() => {
    void refreshAll();

    const clockInterval = setInterval(() => {
      nowTickMs = Date.now();
      // Trigger check-in alert right when 55m is reached in count-up focus.
      if (
        timer?.mode === 'count_up' &&
        timer.phase === 'focus' &&
        timer.status === 'running' &&
        timer.nextCheckinSeconds !== null &&
        liveElapsedSeconds >= timer.nextCheckinSeconds &&
        lastCheckinNotifiedDue !== timer.checkin.dueAt
      ) {
        lastCheckinNotifiedDue = timer.checkin.dueAt;
        playSoundEvent('checkin');
        showBrowserNotification(
          'Still focusing?',
          'Confirm your 55-minute check-in within 3 minutes.',
        );
        void refreshAll();
      }
      // Refetch when conventional or count-up break reaches 0 locally.
      if (
        timer?.status === 'running' &&
        (timer.mode === 'conventional' || timer.phase === 'break') &&
        timer.plannedSeconds !== null &&
        liveElapsedSeconds >= timer.plannedSeconds
      ) {
        void refreshAll();
      }
    }, 500);

    const syncInterval = setInterval(() => {
      void refreshAll();
    }, 30_000);

    const onFocus = () => void syncOnReconnect();
    const onOnline = () => void syncOnReconnect();
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);

    return () => {
      clearInterval(clockInterval);
      clearInterval(syncInterval);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  });

  async function requestNotifications() {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    await Notification.requestPermission();
    notificationPerm = getNotificationPermission();
  }

  async function handleAddTask(event: SubmitEvent) {
    event.preventDefault();
    const title = newTaskTitle.trim();
    if (!title) return;
    const created = await apiFetch<TaskItem>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title }),
    });
    tasks = [...tasks, created];
    newTaskTitle = '';
  }

  async function handleToggleTask(task: TaskItem) {
    const updated = await apiFetch<TaskItem>(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ completed: task.completedAt === null }),
    });
    tasks = tasks.map((t) => (t.id === updated.id ? updated : t));
  }

  async function handleDeleteTask(taskId: string) {
    await apiFetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
    tasks = tasks.filter((t) => t.id !== taskId);
    if (attachedTaskIds.has(taskId)) {
      const next = [...attachedTaskIds].filter((id) => id !== taskId);
      const res = await apiFetch<TimerStatePayload>('/api/timer/tasks', {
        method: 'PUT',
        body: JSON.stringify({ taskIds: next }),
      });
      applyTimerPayload(res);
    }
  }

  async function toggleAttachTask(taskId: string) {
    const next = new SvelteSet(attachedTaskIds);
    if (next.has(taskId)) next.delete(taskId);
    else next.add(taskId);
    const res = await apiFetch<TimerStatePayload>('/api/timer/tasks', {
      method: 'PUT',
      body: JSON.stringify({ taskIds: [...next] }),
    });
    applyTimerPayload(res);
  }

  async function handleCreateLabel(event: SubmitEvent) {
    event.preventDefault();
    if (!newLabelName.trim()) return;
    const created = await apiFetch<LabelItem>('/api/labels', {
      method: 'POST',
      body: JSON.stringify({ name: newLabelName.trim(), color: newLabelColor }),
    });
    labels = [...labels, created];
    selectedLabelId = created.id;
    newLabelName = '';
    showNewLabel = false;
  }

  async function handleCreatePreset(event: SubmitEvent) {
    event.preventDefault();
    if (!newPresetName.trim()) return;
    const created = await apiFetch<PresetItem>('/api/presets', {
      method: 'POST',
      body: JSON.stringify({
        name: newPresetName.trim(),
        focusMinutes: Number.parseInt(newPresetFocus, 10) || 25,
        shortBreakMinutes: Number.parseInt(newPresetShort, 10) || 5,
        longBreakMinutes: Number.parseInt(newPresetLong, 10) || 15,
      }),
    });
    presets = [...presets, created];
    selectedPresetId = created.id;
    newPresetName = '';
    showNewPreset = false;
  }

  const RING_CIRCUMFERENCE = 2 * Math.PI * 108;
</script>

{#if !timer}
  <div class="flex h-64 items-center justify-center">
    <p class="text-muted-foreground text-sm">Loading timer...</p>
  </div>
{:else}
  {#if errorBanner}
    <div
      class="border-destructive/30 bg-destructive/10 text-destructive mb-4 flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs"
    >
      <span>{errorBanner}</span>
      <button type="button" onclick={() => (errorBanner = '')} class="cursor-pointer">
        <X class="h-3.5 w-3.5" />
      </button>
    </div>
  {/if}

  {#if offlineCount > 0}
    <div
      class="border-border bg-muted/60 text-muted-foreground mb-4 flex items-center gap-2 rounded-xl border px-4 py-2 text-xs"
    >
      <WifiOff class="h-3.5 w-3.5" />
      <span>{offlineCount} offline action(s) queued for sync.</span>
    </div>
  {/if}

  {#if timer.checkin.status === 'pending'}
    <div
      class="border-primary/40 bg-primary/10 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
    >
      <div>
        <p class="text-sm font-semibold">Still focusing?</p>
        <p class="text-muted-foreground text-xs">
          Confirm within 3 minutes to keep your count-up session running.
        </p>
      </div>
      <Button size="sm" onclick={() => sendTimerAction('/api/timer/check-in')} disabled={busy}>
        <Check class="h-4 w-4" />
        Yes, still focusing
      </Button>
    </div>
  {/if}

  {#if rewardToast}
    <div
      class="border-break-accent/30 bg-break-accent/10 mb-4 flex items-center justify-between rounded-2xl border px-4 py-3"
    >
      <div class="flex items-center gap-2.5">
        <Sparkles class="text-break-accent h-4 w-4" />
        <div class="text-sm">
          <span class="font-semibold">+{rewardToast.xp || '0'} XP</span>
          <span class="text-muted-foreground mx-1.5">·</span>
          <span class="font-semibold">+{rewardToast.coins || '0'} Coins</span>
          {#if rewardToast.levelUps.length > 0}
            <span
              class="bg-primary text-primary-foreground ml-2 rounded-full px-2 py-0.5 text-xs font-semibold"
            >
              Level {rewardToast.levelUps.at(-1)}!
            </span>
          {/if}
        </div>
      </div>
      <button
        type="button"
        onclick={() => (rewardToast = null)}
        class="text-muted-foreground cursor-pointer"
      >
        <X class="h-4 w-4" />
      </button>
    </div>
  {/if}

  <div class="grid gap-6 lg:grid-cols-[1.25fr_0.95fr]">
    <!-- Timer Card -->
    <Card class="flex flex-col items-center p-6 sm:p-8">
      <div class="mb-4 flex w-full items-center justify-between">
        <div class="bg-muted inline-flex rounded-xl p-1">
          <button
            type="button"
            disabled={timer.status !== 'idle'}
            onclick={() => (selectedMode = 'conventional')}
            class="cursor-pointer rounded-lg px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 {selectedMode ===
            'conventional'
              ? 'bg-card text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'}"
          >
            Conventional
          </button>
          <button
            type="button"
            disabled={timer.status !== 'idle'}
            onclick={() => (selectedMode = 'count_up')}
            class="cursor-pointer rounded-lg px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 {selectedMode ===
            'count_up'
              ? 'bg-card text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'}"
          >
            Count Up
          </button>
        </div>

        <div class="flex items-center gap-2">
          {#if streaks}
            <span
              class="bg-muted inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium"
              title="Current daily streak"
            >
              <Flame class="h-3.5 w-3.5 text-amber-500" />
              {streaks.currentStreak}d
            </span>
          {/if}
          {#if notificationPerm === 'default'}
            <button
              type="button"
              onclick={requestNotifications}
              class="border-border text-muted-foreground hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs"
            >
              <Bell class="h-3 w-3" />
              Notify
            </button>
          {:else if notificationPerm === 'denied'}
            <span class="text-muted-foreground text-[11px]" title="Browser notifications blocked">
              Sound only
            </span>
          {/if}
        </div>
      </div>

      <!-- Progress Ring -->
      <div class="relative my-4 flex h-60 w-60 items-center justify-center">
        <svg class="h-full w-full -rotate-90" viewBox="0 0 240 240">
          <circle
            cx="120"
            cy="120"
            r="108"
            fill="none"
            stroke="currentColor"
            stroke-width="8"
            class="text-muted/60"
          />
          <circle
            cx="120"
            cy="120"
            r="108"
            fill="none"
            stroke="currentColor"
            stroke-width="8"
            stroke-linecap="round"
            stroke-dasharray={RING_CIRCUMFERENCE}
            stroke-dashoffset={RING_CIRCUMFERENCE * (1 - ringProgress)}
            class="transition-all duration-300 {isBreakPhase
              ? 'text-break-accent'
              : 'text-focus-accent'}"
          />
        </svg>

        <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span
            class="mb-1 text-xs font-medium tracking-wider uppercase {isBreakPhase
              ? 'text-break-accent'
              : 'text-muted-foreground'}"
          >
            {phaseTitle}
          </span>
          <span class="font-mono text-5xl font-semibold tracking-tight tabular-nums">
            {formatClockSeconds(displayClockSeconds)}
          </span>
          {#if selectedMode === 'conventional' && timer.cycle.focusTarget}
            <span class="text-muted-foreground mt-2 text-xs">
              Cycle {timer.cycle.focusCount}/{timer.cycle.focusTarget}
              {#if timer.cycle.bonusForfeited}
                · Bonus forfeited
              {/if}
            </span>
          {:else if selectedMode === 'count_up'}
            <span class="text-muted-foreground mt-2 text-xs">
              Ratio {selectedRatio}:1 · Break bank {formatClockSeconds(timer.breakBalanceSeconds)}
            </span>
          {/if}
        </div>
      </div>

      <!-- Primary Controls -->
      <div class="mt-2 flex flex-wrap items-center justify-center gap-2.5">
        {#if timer.status === 'idle'}
          <Button
            size="lg"
            disabled={busy}
            onclick={() =>
              sendTimerAction('/api/timer/start', {
                mode: selectedMode,
                presetId: selectedMode === 'conventional' ? selectedPresetId : undefined,
                ratio: selectedMode === 'count_up' ? selectedRatio : undefined,
                labelId: selectedLabelId,
              })}
          >
            <Play class="h-4 w-4" />
            Start
          </Button>
          {#if timer.mode === 'conventional' && timer.phase !== 'focus'}
            <Button
              size="lg"
              variant="outline"
              disabled={busy}
              onclick={() => sendTimerAction('/api/timer/skip')}
            >
              <SkipForward class="h-4 w-4" />
              Skip Break
            </Button>
          {/if}
        {:else if timer.status === 'running'}
          <Button
            size="lg"
            variant="secondary"
            disabled={busy}
            onclick={() => sendTimerAction('/api/timer/pause')}
          >
            <Pause class="h-4 w-4" />
            Pause
          </Button>
          <Button size="lg" disabled={busy} onclick={() => sendTimerAction('/api/timer/finish')}>
            <Square class="h-4 w-4" />
            Finish
          </Button>
        {:else}
          <Button size="lg" disabled={busy} onclick={() => sendTimerAction('/api/timer/start')}>
            <Play class="h-4 w-4" />
            Resume
          </Button>
          <Button
            size="lg"
            variant="secondary"
            disabled={busy}
            onclick={() => sendTimerAction('/api/timer/finish')}
          >
            <Square class="h-4 w-4" />
            Finish
          </Button>
        {/if}

        {#if timer.status !== 'idle' && timer.mode === 'conventional'}
          <Button
            size="md"
            variant="outline"
            disabled={busy}
            onclick={() => sendTimerAction('/api/timer/skip')}
          >
            <SkipForward class="h-4 w-4" />
            Skip
          </Button>
        {/if}

        {#if timer.status !== 'idle' && timer.phase === 'break' && timer.mode === 'count_up'}
          <Button
            size="md"
            variant="outline"
            disabled={busy}
            onclick={() => sendTimerAction('/api/timer/continue-focus')}
          >
            <Play class="h-4 w-4" />
            Continue Focus
          </Button>
        {/if}

        {#if timer.status !== 'idle' && !(timer.mode === 'count_up' && timer.phase === 'break')}
          <Button
            size="md"
            variant="ghost"
            disabled={busy}
            onclick={() => sendTimerAction('/api/timer/reset')}
          >
            <RotateCcw class="h-4 w-4" />
            Reset
          </Button>
        {/if}
      </div>

      <!-- Preset / Ratio + Label Pickers -->
      <div class="border-border mt-6 grid w-full gap-4 border-t pt-5 sm:grid-cols-2">
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-muted-foreground text-xs font-medium">
              {selectedMode === 'conventional' ? 'Preset' : 'Focus-to-Break Ratio'}
            </span>
            {#if selectedMode === 'conventional' && timer.status === 'idle'}
              <button
                type="button"
                onclick={() => (showNewPreset = !showNewPreset)}
                class="text-primary cursor-pointer text-xs hover:underline"
              >
                {showNewPreset ? 'Cancel' : '+ Custom'}
              </button>
            {/if}
          </div>

          {#if selectedMode === 'conventional'}
            <select
              disabled={timer.status !== 'idle'}
              bind:value={selectedPresetId}
              class="border-border bg-background h-9 w-full rounded-lg border px-3 text-sm disabled:opacity-60"
            >
              {#each presets as preset (preset.id ?? 'classic')}
                <option value={preset.id}>
                  {preset.name} ({preset.focusMinutes}/{preset.shortBreakMinutes}/{preset.longBreakMinutes})
                </option>
              {/each}
            </select>

            {#if showNewPreset}
              <form
                onsubmit={handleCreatePreset}
                class="border-border space-y-2 rounded-xl border p-2.5"
              >
                <Input bind:value={newPresetName} placeholder="Preset name" required />
                <div class="grid grid-cols-3 gap-1.5">
                  <Input
                    type="number"
                    min="1"
                    max="180"
                    bind:value={newPresetFocus}
                    placeholder="Focus"
                  />
                  <Input
                    type="number"
                    min="1"
                    max="45"
                    bind:value={newPresetShort}
                    placeholder="Short"
                  />
                  <Input
                    type="number"
                    min="1"
                    max="60"
                    bind:value={newPresetLong}
                    placeholder="Long"
                  />
                </div>
                <Button type="submit" size="sm" class="w-full">Save preset</Button>
              </form>
            {/if}
          {:else}
            <div class="grid grid-cols-5 gap-1.5">
              {#each [1, 2, 3, 4, 5] as r (r)}
                <button
                  type="button"
                  disabled={timer.status !== 'idle'}
                  onclick={() => (selectedRatio = r)}
                  class="h-9 cursor-pointer rounded-lg border text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 {selectedRatio ===
                  r
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border hover:bg-muted'}"
                >
                  {r}:1
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-muted-foreground inline-flex items-center gap-1 text-xs font-medium">
              Label
              {#if timer.labelLocked}
                <Lock class="h-3 w-3" />
              {/if}
            </span>
            {#if !timer.labelLocked}
              <button
                type="button"
                onclick={() => (showNewLabel = !showNewLabel)}
                class="text-primary cursor-pointer text-xs hover:underline"
              >
                {showNewLabel ? 'Cancel' : '+ New'}
              </button>
            {/if}
          </div>

          <div class="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={timer.labelLocked}
              onclick={() => (selectedLabelId = null)}
              class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 {selectedLabelId ===
              null
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border text-muted-foreground hover:text-foreground'}"
            >
              <span class="bg-muted-foreground/50 h-2 w-2 rounded-full"></span>
              No label
            </button>
            {#each labels as lbl (lbl.id)}
              <button
                type="button"
                disabled={timer.labelLocked}
                onclick={() => (selectedLabelId = lbl.id)}
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 {selectedLabelId ===
                lbl.id
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border text-muted-foreground hover:text-foreground'}"
              >
                <span class="h-2 w-2 rounded-full" style="background-color: {lbl.color}"></span>
                {lbl.name}
              </button>
            {/each}
          </div>

          {#if showNewLabel}
            <form onsubmit={handleCreateLabel} class="flex items-center gap-2">
              <input
                type="color"
                bind:value={newLabelColor}
                class="border-border bg-background h-9 w-10 cursor-pointer rounded-lg border p-1"
              />
              <Input bind:value={newLabelName} placeholder="Label name" required />
              <Button type="submit" size="sm">Add</Button>
            </form>
          {/if}
        </div>
      </div>
    </Card>

    <!-- Tasks Panel -->
    <Card class="flex flex-col p-6">
      <div class="mb-4 flex items-center justify-between">
        <div>
          <h2 class="text-base font-semibold tracking-tight">Session Tasks</h2>
          <p class="text-muted-foreground text-xs">Attach tasks to your current focus session</p>
        </div>
        <span class="bg-muted rounded-full px-2.5 py-0.5 text-xs font-medium">
          {attachedTaskIds.size} attached
        </span>
      </div>

      <form onsubmit={handleAddTask} class="mb-4 flex gap-2">
        <Input bind:value={newTaskTitle} placeholder="Add a task..." />
        <Button type="submit" size="icon" aria-label="Add task">
          <Plus class="h-4 w-4" />
        </Button>
      </form>

      {#if tasks.length === 0}
        <p class="text-muted-foreground py-10 text-center text-xs">
          No tasks yet. Add one above to track it during focus.
        </p>
      {:else}
        <ul class="space-y-2">
          {#each tasks as task (task.id)}
            <li
              class="border-border flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm"
            >
              <div class="flex min-w-0 items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={task.completedAt !== null}
                  onchange={() => handleToggleTask(task)}
                  class="accent-primary h-4 w-4 cursor-pointer"
                />
                <span
                  class="truncate {task.completedAt
                    ? 'text-muted-foreground line-through'
                    : 'text-foreground'}"
                >
                  {task.title}
                </span>
              </div>

              <div class="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onclick={() => toggleAttachTask(task.id)}
                  class="cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-colors {attachedTaskIds.has(
                    task.id,
                  )
                    ? 'bg-primary/15 text-primary'
                    : 'bg-muted text-muted-foreground hover:text-foreground'}"
                >
                  {attachedTaskIds.has(task.id) ? 'Attached' : 'Attach'}
                </button>
                <button
                  type="button"
                  onclick={() => handleDeleteTask(task.id)}
                  aria-label="Delete task"
                  class="text-muted-foreground hover:bg-muted hover:text-destructive cursor-pointer rounded-md p-1"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </Card>
  </div>
{/if}
