<script lang="ts">
  /**
   * Statistics Page: gamification summary, focus totals, 12-month heatmap,
   * series chart, label/preset breakdown, productive times, and session history.
   */
  import { onMount } from 'svelte';
  import { SvelteURLSearchParams } from 'svelte/reactivity';
  import {
    Award,
    Calendar,
    Clock,
    Coins,
    Filter,
    Flame,
    History,
    Layers,
    Snowflake,
    Sparkles,
    TrendingUp,
  } from '@lucide/svelte';
  import { addDaysToLocalDate, getLocalDateInTimeZone } from '@pomoverse/shared';
  import { apiFetch, formatDurationLabel } from '#lib/api/http';
  import Button from '#lib/components/ui/Button.svelte';
  import Card from '#lib/components/ui/Card.svelte';

  interface RewardsSummary {
    level: number;
    totalXp: number;
    totalXpDisplay: string;
    sessionXp: number;
    sessionXpDisplay: string;
    cycleBonusXp: number;
    cycleBonusXpDisplay: string;
    currentLevelXp: number;
    nextLevelRequiredXp: number;
    xpToNextLevel: number;
    xpToNextLevelDisplay: string;
    progressRatio: number;
    totalCoins: number;
    totalCoinsDisplay: string;
  }

  interface StreaksSummary {
    currentStreak: number;
    longestStreak: number;
    activeToday: boolean;
    timezone: string;
    weekStart: string;
    weekEnd: string;
    freezesAllowance: number;
    freezesUsedThisWeek: number;
    freezesRemainingThisWeek: number;
    recentFreezeDays: string[];
  }

  interface StatsTotalsBucket {
    focusSeconds: number;
    breakSeconds: number;
  }

  interface StatsSummary {
    totals: {
      today: StatsTotalsBucket;
      thisWeek: StatsTotalsBucket;
      thisMonth: StatsTotalsBucket;
      allTime: StatsTotalsBucket;
    };
    outcomes: {
      completed: number;
      finishedEarly: number;
      skipped: number;
      reset: number;
      fullCycles: number;
    };
    modes: {
      conventional: { focusSeconds: number; sessionCount: number };
      countUp: { focusSeconds: number; sessionCount: number };
    };
    completedTasks: number;
  }

  interface SeriesBucket {
    period: string;
    focusSeconds: number;
    breakSeconds: number;
    sessionCount: number;
    xp: number;
    xpDisplay: string;
    coins: number;
    coinsDisplay: string;
  }

  interface SeriesResponse {
    granularity: 'daily' | 'weekly' | 'monthly';
    buckets: SeriesBucket[];
  }

  interface BreakdownItem {
    key: string;
    name: string;
    color?: string | null;
    focusSeconds: number;
    sessionCount: number;
    percentage: number;
  }

  interface BreakdownResponse {
    groupBy: 'label' | 'preset';
    totalFocusSeconds: number;
    items: BreakdownItem[];
  }

  interface HeatmapDay {
    date: string;
    focusSeconds: number;
    level: 0 | 1 | 2 | 3 | 4;
    isFreeze: boolean;
    sessionCount: number;
    xp: number;
    xpDisplay: string;
    coins: number;
    coinsDisplay: string;
  }

  interface HeatmapResponse {
    startDate: string;
    endDate: string;
    quartiles: [number, number, number];
    days: HeatmapDay[];
  }

  interface ProductiveTimesResponse {
    byHour: Array<{ hour: number; focusSeconds: number; sessionCount: number }>;
    byDayOfWeek: Array<{ dayOfWeek: number; focusSeconds: number; sessionCount: number }>;
  }

  interface LabelItem {
    id: string;
    name: string;
    color: string;
  }

  interface SessionItem {
    id: string;
    mode: 'conventional' | 'count_up';
    phase: 'focus' | 'break';
    outcome: 'completed' | 'finished_early' | 'skipped' | 'reset';
    presetName: string | null;
    labelId: string | null;
    labelName: string | null;
    labelColor: string | null;
    elapsedSeconds: number;
    xpAwardedDisplay?: string;
    coinsAwardedDisplay?: string;
    startedAt: string;
    endedAt: string;
  }

  interface SessionListResponse {
    items: SessionItem[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }

  const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  let loading = $state(true);
  let errorMessage = $state('');

  let rewards = $state<RewardsSummary | null>(null);
  let streaks = $state<StreaksSummary | null>(null);
  let summary = $state<StatsSummary | null>(null);
  let heatmap = $state<HeatmapResponse | null>(null);
  let productive = $state<ProductiveTimesResponse | null>(null);
  let labels = $state<LabelItem[]>([]);

  let granularity = $state<'daily' | 'weekly' | 'monthly'>('daily');
  let series = $state<SeriesResponse | null>(null);
  let seriesLoading = $state(false);

  let groupBy = $state<'label' | 'preset'>('label');
  let breakdown = $state<BreakdownResponse | null>(null);
  let breakdownLoading = $state(false);

  let selectedDay = $state<HeatmapDay | null>(null);

  let historyMode = $state<string>('');
  let historyOutcome = $state<string>('');
  let historyLabelId = $state<string>('');
  let historyPage = $state(1);
  let history = $state<SessionListResponse | null>(null);
  let historyLoading = $state(false);

  const heatmapWeeks = $derived.by(() => {
    if (!heatmap) return [] as Array<Array<HeatmapDay | null>>;
    const days = heatmap.days;
    const firstDay = days[0];
    if (!firstDay) return [];
    const firstDate = new Date(`${firstDay.date}T00:00:00Z`);
    const jsDay = firstDate.getUTCDay();
    const mondayOffset = (jsDay + 6) % 7;
    const padded: Array<HeatmapDay | null> = [...Array(mondayOffset).fill(null), ...days];
    const weeks: Array<Array<HeatmapDay | null>> = [];
    for (let i = 0; i < padded.length; i += 7) {
      const slice = padded.slice(i, i + 7);
      while (slice.length < 7) slice.push(null);
      weeks.push(slice);
    }
    return weeks;
  });

  const maxSeriesSeconds = $derived.by(() => {
    if (!series || series.buckets.length === 0) return 1;
    return Math.max(1, ...series.buckets.map((b) => b.focusSeconds));
  });

  const maxHourSeconds = $derived.by(() => {
    if (!productive || productive.byHour.length === 0) return 1;
    return Math.max(1, ...productive.byHour.map((h) => h.focusSeconds));
  });

  const maxWeekdaySeconds = $derived.by(() => {
    if (!productive || productive.byDayOfWeek.length === 0) return 1;
    return Math.max(1, ...productive.byDayOfWeek.map((d) => d.focusSeconds));
  });

  function getSeriesRange(g: 'daily' | 'weekly' | 'monthly'): { from: string; to: string } {
    const tz = streaks?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const today = getLocalDateInTimeZone(new Date(), tz);
    if (g === 'daily') {
      return { from: addDaysToLocalDate(today, -13), to: today };
    }
    if (g === 'weekly') {
      return { from: addDaysToLocalDate(today, -77), to: today };
    }
    return { from: addDaysToLocalDate(today, -330), to: today };
  }

  async function loadSeries(g: 'daily' | 'weekly' | 'monthly') {
    granularity = g;
    seriesLoading = true;
    try {
      const { from, to } = getSeriesRange(g);
      series = await apiFetch<SeriesResponse>(
        `/api/stats/series?granularity=${g}&from=${from}&to=${to}`,
      );
    } finally {
      seriesLoading = false;
    }
  }

  async function loadBreakdown(nextGroupBy: 'label' | 'preset') {
    groupBy = nextGroupBy;
    breakdownLoading = true;
    try {
      breakdown = await apiFetch<BreakdownResponse>(`/api/stats/breakdown?groupBy=${nextGroupBy}`);
    } finally {
      breakdownLoading = false;
    }
  }

  async function loadHistory(page = 1) {
    historyPage = page;
    historyLoading = true;
    try {
      const params = new SvelteURLSearchParams({
        page: String(page),
        limit: '10',
      });
      if (historyMode) params.set('mode', historyMode);
      if (historyOutcome) params.set('outcome', historyOutcome);
      if (historyLabelId) params.set('labelId', historyLabelId);
      history = await apiFetch<SessionListResponse>(`/api/sessions?${params.toString()}`);
    } finally {
      historyLoading = false;
    }
  }

  async function loadAll() {
    loading = true;
    errorMessage = '';
    try {
      const [rewardsRes, streaksRes, summaryRes, heatmapRes, productiveRes, labelsRes] =
        await Promise.all([
          apiFetch<RewardsSummary>('/api/rewards/summary'),
          apiFetch<StreaksSummary>('/api/streaks'),
          apiFetch<StatsSummary>('/api/stats/summary'),
          apiFetch<HeatmapResponse>('/api/stats/heatmap'),
          apiFetch<ProductiveTimesResponse>('/api/stats/productive-times'),
          apiFetch<{ items: LabelItem[] }>('/api/labels'),
        ]);
      rewards = rewardsRes;
      streaks = streaksRes;
      summary = summaryRes;
      heatmap = heatmapRes;
      productive = productiveRes;
      labels = labelsRes.items;
      const lastDay = heatmapRes.days[heatmapRes.days.length - 1];
      if (lastDay) {
        selectedDay = lastDay;
      }
      await Promise.all([loadSeries(granularity), loadBreakdown(groupBy), loadHistory(1)]);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : 'Failed to load statistics.';
    } finally {
      loading = false;
    }
  }

  function heatCellClass(day: HeatmapDay): string {
    if (day.isFreeze && day.focusSeconds === 0) {
      return 'bg-sky-400/35 ring-1 ring-sky-400/60';
    }
    switch (day.level) {
      case 0:
        return 'bg-muted/70';
      case 1:
        return 'bg-emerald-500/25';
      case 2:
        return 'bg-emerald-500/45';
      case 3:
        return 'bg-emerald-500/70';
      case 4:
        return 'bg-emerald-500';
    }
  }

  function getBarHeightPct(value: number, max: number, minPct = 4): number {
    if (value <= 0) return minPct;
    return Math.max(minPct, Math.round((value / max) * 100));
  }

  function formatOutcome(outcome: SessionItem['outcome']): string {
    switch (outcome) {
      case 'completed':
        return 'Completed';
      case 'finished_early':
        return 'Finished early';
      case 'skipped':
        return 'Skipped';
      case 'reset':
        return 'Reset';
    }
  }

  function formatShortPeriod(period: string): string {
    if (granularity === 'monthly') return period.slice(2, 7);
    return period.slice(5);
  }

  onMount(() => {
    void loadAll();
  });
</script>

<div class="space-y-6">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div>
      <h1 class="text-2xl font-semibold tracking-tight">Statistics &amp; Progress</h1>
      <p class="text-muted-foreground text-sm">
        Focus consistency, rewards, streaks, and session history.
      </p>
    </div>
    <Button variant="outline" size="sm" onclick={() => void loadAll()} disabled={loading}>
      Refresh
    </Button>
  </div>

  {#if errorMessage}
    <div
      class="border-destructive/30 bg-destructive/10 text-destructive rounded-xl border px-4 py-3 text-sm"
    >
      {errorMessage}
    </div>
  {/if}

  {#if loading && !summary}
    <Card class="text-muted-foreground p-8 text-center text-sm">Loading statistics...</Card>
  {:else}
    <!-- Gamification Summary -->
    <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Card class="space-y-3 p-5">
        <div class="text-muted-foreground flex items-center justify-between text-xs font-medium">
          <span>Level &amp; XP</span>
          <Award class="text-primary size-4" />
        </div>
        {#if rewards}
          <div class="flex items-baseline justify-between">
            <span class="text-2xl font-semibold tabular-nums">Lv. {rewards.level}</span>
            <span class="text-muted-foreground text-xs tabular-nums">
              {rewards.totalXpDisplay} XP
            </span>
          </div>
          <div class="bg-muted h-2 w-full overflow-hidden rounded-full">
            <div
              class="bg-primary h-full rounded-full transition-all"
              style="width: {Math.min(100, Math.max(0, Math.round(rewards.progressRatio * 100)))}%"
            ></div>
          </div>
          <div class="text-muted-foreground flex justify-between text-[11px] tabular-nums">
            <span>{rewards.xpToNextLevelDisplay} XP to next</span>
            <span>Bonus {rewards.cycleBonusXpDisplay}</span>
          </div>
        {/if}
      </Card>

      <Card class="space-y-3 p-5">
        <div class="text-muted-foreground flex items-center justify-between text-xs font-medium">
          <span>Coins</span>
          <Coins class="size-4 text-amber-500" />
        </div>
        {#if rewards}
          <div class="text-2xl font-semibold tabular-nums">{rewards.totalCoinsDisplay}</div>
          <p class="text-muted-foreground text-xs">
            Session XP: <span class="text-foreground font-medium">{rewards.sessionXpDisplay}</span>
          </p>
        {/if}
      </Card>

      <Card class="space-y-3 p-5">
        <div class="text-muted-foreground flex items-center justify-between text-xs font-medium">
          <span>Streak</span>
          <Flame class="size-4 text-orange-500" />
        </div>
        {#if streaks}
          <div class="flex items-baseline gap-2">
            <span class="text-2xl font-semibold tabular-nums">{streaks.currentStreak}d</span>
            <span class="text-muted-foreground text-xs">
              Best {streaks.longestStreak}d
            </span>
          </div>
          <p class="text-muted-foreground text-xs">
            {streaks.activeToday ? 'Active today' : 'No focus logged today'} · {streaks.timezone}
          </p>
        {/if}
      </Card>

      <Card class="space-y-3 p-5">
        <div class="text-muted-foreground flex items-center justify-between text-xs font-medium">
          <span>Weekly Freezes</span>
          <Snowflake class="size-4 text-sky-500" />
        </div>
        {#if streaks}
          <div class="flex items-baseline gap-2">
            <span class="text-2xl font-semibold tabular-nums">
              {streaks.freezesRemainingThisWeek} / {streaks.freezesAllowance}
            </span>
            <span class="text-muted-foreground text-xs">remaining</span>
          </div>
          <p class="text-muted-foreground text-xs">
            Used this week: {streaks.freezesUsedThisWeek} ({streaks.weekStart} to {streaks.weekEnd})
          </p>
        {/if}
      </Card>
    </div>

    <!-- Focus Totals -->
    {#if summary}
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card class="p-4">
          <div class="text-muted-foreground text-xs">Today</div>
          <div class="mt-1 text-xl font-semibold tabular-nums">
            {formatDurationLabel(summary.totals.today.focusSeconds)}
          </div>
          <div class="text-muted-foreground mt-0.5 text-xs">
            Break {formatDurationLabel(summary.totals.today.breakSeconds)}
          </div>
        </Card>
        <Card class="p-4">
          <div class="text-muted-foreground text-xs">This Week</div>
          <div class="mt-1 text-xl font-semibold tabular-nums">
            {formatDurationLabel(summary.totals.thisWeek.focusSeconds)}
          </div>
          <div class="text-muted-foreground mt-0.5 text-xs">
            Break {formatDurationLabel(summary.totals.thisWeek.breakSeconds)}
          </div>
        </Card>
        <Card class="p-4">
          <div class="text-muted-foreground text-xs">This Month</div>
          <div class="mt-1 text-xl font-semibold tabular-nums">
            {formatDurationLabel(summary.totals.thisMonth.focusSeconds)}
          </div>
          <div class="text-muted-foreground mt-0.5 text-xs">
            Break {formatDurationLabel(summary.totals.thisMonth.breakSeconds)}
          </div>
        </Card>
        <Card class="p-4">
          <div class="text-muted-foreground text-xs">All Time</div>
          <div class="mt-1 text-xl font-semibold tabular-nums">
            {formatDurationLabel(summary.totals.allTime.focusSeconds)}
          </div>
          <div class="text-muted-foreground mt-0.5 text-xs">
            {summary.completedTasks} tasks completed · {summary.outcomes.fullCycles} full cycles
          </div>
        </Card>
      </div>
    {/if}

    <!-- 12-Month Heatmap -->
    {#if heatmap}
      <Card class="space-y-4 p-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <Calendar class="text-primary size-4" />
            <h2 class="text-sm font-semibold">12-Month Activity</h2>
          </div>
          <div class="text-muted-foreground flex items-center gap-1.5 text-[11px]">
            <span>Less</span>
            <span class="bg-muted/70 size-2.5 rounded-xs"></span>
            <span class="size-2.5 rounded-xs bg-emerald-500/25"></span>
            <span class="size-2.5 rounded-xs bg-emerald-500/45"></span>
            <span class="size-2.5 rounded-xs bg-emerald-500/70"></span>
            <span class="size-2.5 rounded-xs bg-emerald-500"></span>
            <span>More</span>
            <span class="ml-2 size-2.5 rounded-xs bg-sky-400/35 ring-1 ring-sky-400/60"></span>
            <span>Freeze</span>
          </div>
        </div>

        <div class="overflow-x-auto pb-1">
          <div class="inline-flex gap-1">
            {#each heatmapWeeks as week, wIdx (wIdx)}
              <div class="flex flex-col gap-1">
                {#each week as day, dIdx (day ? day.date : `${wIdx}-${dIdx}`)}
                  {#if day}
                    <button
                      type="button"
                      title="{day.date}: {formatDurationLabel(
                        day.focusSeconds,
                      )} ({day.sessionCount} sessions)"
                      aria-label="{day.date}: {formatDurationLabel(day.focusSeconds)}"
                      onclick={() => (selectedDay = day)}
                      class="size-3 rounded-[3px] transition-transform hover:scale-110 {heatCellClass(
                        day,
                      )} {selectedDay?.date === day.date
                        ? 'ring-foreground ring-offset-card ring-2 ring-offset-1'
                        : ''}"
                    ></button>
                  {:else}
                    <span class="size-3"></span>
                  {/if}
                {/each}
              </div>
            {/each}
          </div>
        </div>

        {#if selectedDay}
          <div
            class="bg-muted/40 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs"
          >
            <div class="font-medium">
              {selectedDay.date}
              {#if selectedDay.isFreeze}
                <span class="ml-1.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-500">
                  Freeze day
                </span>
              {/if}
            </div>
            <div class="text-muted-foreground flex flex-wrap gap-4 tabular-nums">
              <span>
                Focus: <strong class="text-foreground">
                  {formatDurationLabel(selectedDay.focusSeconds)}
                </strong>
              </span>
              <span>
                Sessions: <strong class="text-foreground">{selectedDay.sessionCount}</strong>
              </span>
              <span>XP: <strong class="text-foreground">{selectedDay.xpDisplay}</strong></span>
              <span>
                Coins: <strong class="text-foreground">{selectedDay.coinsDisplay}</strong>
              </span>
            </div>
          </div>
        {/if}
      </Card>
    {/if}

    <!-- Series & Breakdown -->
    <div class="grid gap-6 lg:grid-cols-12">
      <Card class="space-y-4 p-5 lg:col-span-7">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <TrendingUp class="text-primary size-4" />
            <h2 class="text-sm font-semibold">Focus Trend</h2>
          </div>
          <div class="border-border bg-muted/40 inline-flex rounded-lg border p-0.5 text-xs">
            {#each ['daily', 'weekly', 'monthly'] as g (g)}
              <button
                type="button"
                onclick={() => void loadSeries(g as 'daily' | 'weekly' | 'monthly')}
                class="rounded-md px-2.5 py-1 capitalize transition-colors {granularity === g
                  ? 'bg-card text-foreground font-medium shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'}"
              >
                {g}
              </button>
            {/each}
          </div>
        </div>

        {#if seriesLoading && !series}
          <p class="text-muted-foreground py-12 text-center text-xs">Loading chart...</p>
        {:else if !series || series.buckets.length === 0}
          <p class="text-muted-foreground py-12 text-center text-xs">
            No focus data in this range yet.
          </p>
        {:else}
          <div class="flex h-44 items-end gap-1.5 pt-4">
            {#each series.buckets as bucket (bucket.period)}
              <div class="group flex flex-1 flex-col items-center gap-1.5">
                <div class="relative flex h-32 w-full items-end justify-center">
                  <div
                    title="{bucket.period}: {formatDurationLabel(
                      bucket.focusSeconds,
                    )} · {bucket.xpDisplay} XP"
                    class="bg-primary/80 group-hover:bg-primary w-full max-w-8 rounded-t-md transition-all"
                    style="height: {bucket.focusSeconds > 0
                      ? getBarHeightPct(bucket.focusSeconds, maxSeriesSeconds)
                      : 3}%"
                  ></div>
                </div>
                <span class="text-muted-foreground text-[10px] tabular-nums">
                  {formatShortPeriod(bucket.period)}
                </span>
              </div>
            {/each}
          </div>
        {/if}
      </Card>

      <Card class="space-y-4 p-5 lg:col-span-5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <Layers class="text-primary size-4" />
            <h2 class="text-sm font-semibold">Breakdown</h2>
          </div>
          <div class="border-border bg-muted/40 inline-flex rounded-lg border p-0.5 text-xs">
            <button
              type="button"
              onclick={() => void loadBreakdown('label')}
              class="rounded-md px-2.5 py-1 transition-colors {groupBy === 'label'
                ? 'bg-card text-foreground font-medium shadow-xs'
                : 'text-muted-foreground hover:text-foreground'}"
            >
              Labels
            </button>
            <button
              type="button"
              onclick={() => void loadBreakdown('preset')}
              class="rounded-md px-2.5 py-1 transition-colors {groupBy === 'preset'
                ? 'bg-card text-foreground font-medium shadow-xs'
                : 'text-muted-foreground hover:text-foreground'}"
            >
              Presets
            </button>
          </div>
        </div>

        {#if breakdownLoading && !breakdown}
          <p class="text-muted-foreground py-12 text-center text-xs">Loading breakdown...</p>
        {:else if !breakdown || breakdown.items.length === 0}
          <p class="text-muted-foreground py-12 text-center text-xs">
            Complete a focus session to see your breakdown.
          </p>
        {:else}
          <div class="space-y-3">
            {#each breakdown.items as item (item.key)}
              <div class="space-y-1">
                <div class="flex items-center justify-between text-xs">
                  <div class="flex items-center gap-2 font-medium">
                    {#if item.color}
                      <span class="size-2.5 rounded-full" style="background-color: {item.color}"
                      ></span>
                    {/if}
                    <span>{item.name}</span>
                  </div>
                  <span class="text-muted-foreground tabular-nums">
                    {formatDurationLabel(item.focusSeconds)} ({Math.round(item.percentage)}%)
                  </span>
                </div>
                <div class="bg-muted h-1.5 w-full overflow-hidden rounded-full">
                  <div
                    class="h-full rounded-full transition-all"
                    style="width: {Math.min(
                      100,
                      Math.round(item.percentage),
                    )}%; background-color: {item.color ?? 'var(--color-primary)'}"
                  ></div>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </Card>
    </div>

    <!-- Productive Hours, Days & Modes -->
    {#if productive && summary}
      <div class="grid gap-6 lg:grid-cols-12">
        <Card class="space-y-4 p-5 lg:col-span-6">
          <div class="flex items-center gap-2">
            <Clock class="text-primary size-4" />
            <h2 class="text-sm font-semibold">Most Productive Hours</h2>
          </div>
          <div class="flex h-28 items-end gap-1">
            {#each productive.byHour as item (item.hour)}
              <div class="flex flex-1 flex-col items-center gap-1">
                <div class="flex h-20 w-full items-end">
                  <div
                    title="{String(item.hour).padStart(2, '0')}:00 — {formatDurationLabel(
                      item.focusSeconds,
                    )}"
                    class="w-full rounded-t-xs {item.focusSeconds > 0
                      ? 'bg-primary/75'
                      : 'bg-muted'}"
                    style="height: {item.focusSeconds > 0
                      ? getBarHeightPct(item.focusSeconds, maxHourSeconds)
                      : 6}%"
                  ></div>
                </div>
                {#if item.hour % 6 === 0}
                  <span class="text-muted-foreground text-[10px] tabular-nums">
                    {String(item.hour).padStart(2, '0')}
                  </span>
                {:else}
                  <span class="text-[10px] text-transparent">.</span>
                {/if}
              </div>
            {/each}
          </div>
        </Card>

        <Card class="space-y-4 p-5 lg:col-span-6">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <Sparkles class="text-primary size-4" />
              <h2 class="text-sm font-semibold">Days of Week &amp; Modes</h2>
            </div>
            <span class="text-muted-foreground text-xs">
              Conv {summary.modes.conventional.sessionCount} · Count Up {summary.modes.countUp
                .sessionCount}
            </span>
          </div>

          <div class="grid grid-cols-7 gap-2 pt-1">
            {#each productive.byDayOfWeek as day (day.dayOfWeek)}
              <div class="flex flex-col items-center gap-1.5">
                <div class="flex h-20 w-full items-end justify-center">
                  <div
                    title="{DAY_NAMES[day.dayOfWeek - 1]}: {formatDurationLabel(day.focusSeconds)}"
                    class="w-6 rounded-t-md {day.focusSeconds > 0 ? 'bg-primary/80' : 'bg-muted'}"
                    style="height: {day.focusSeconds > 0
                      ? getBarHeightPct(day.focusSeconds, maxWeekdaySeconds, 6)
                      : 8}%"
                  ></div>
                </div>
                <span class="text-muted-foreground text-[11px]">
                  {DAY_NAMES[day.dayOfWeek - 1]}
                </span>
              </div>
            {/each}
          </div>
        </Card>
      </div>
    {/if}

    <!-- Session History -->
    <Card class="space-y-4 p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <History class="text-primary size-4" />
          <h2 class="text-sm font-semibold">Session History</h2>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Filter class="text-muted-foreground size-3.5" />
          <select
            aria-label="Filter by mode"
            bind:value={historyMode}
            onchange={() => void loadHistory(1)}
            class="border-input bg-background h-8 rounded-lg border px-2 text-xs"
          >
            <option value="">All modes</option>
            <option value="conventional">Conventional</option>
            <option value="count_up">Count Up</option>
          </select>

          <select
            aria-label="Filter by outcome"
            bind:value={historyOutcome}
            onchange={() => void loadHistory(1)}
            class="border-input bg-background h-8 rounded-lg border px-2 text-xs"
          >
            <option value="">All outcomes</option>
            <option value="completed">Completed</option>
            <option value="finished_early">Finished early</option>
            <option value="skipped">Skipped</option>
            <option value="reset">Reset</option>
          </select>

          <select
            aria-label="Filter by label"
            bind:value={historyLabelId}
            onchange={() => void loadHistory(1)}
            class="border-input bg-background h-8 rounded-lg border px-2 text-xs"
          >
            <option value="">All labels</option>
            <option value="none">No label</option>
            {#each labels as label (label.id)}
              <option value={label.id}>{label.name}</option>
            {/each}
          </select>
        </div>
      </div>

      {#if historyLoading && !history}
        <p class="text-muted-foreground py-8 text-center text-xs">Loading session history...</p>
      {:else if !history || history.items.length === 0}
        <p class="text-muted-foreground py-8 text-center text-xs">
          No sessions match the selected filters.
        </p>
      {:else}
        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs">
            <thead>
              <tr class="border-border text-muted-foreground border-b">
                <th class="py-2 pr-3 font-medium">When</th>
                <th class="py-2 pr-3 font-medium">Phase</th>
                <th class="py-2 pr-3 font-medium">Mode</th>
                <th class="py-2 pr-3 font-medium">Label</th>
                <th class="py-2 pr-3 font-medium">Outcome</th>
                <th class="py-2 pr-3 text-right font-medium">Duration</th>
              </tr>
            </thead>
            <tbody class="divide-border/60 divide-y">
              {#each history.items as row (row.id)}
                <tr>
                  <td class="text-muted-foreground py-2.5 pr-3 tabular-nums">
                    {new Date(row.startedAt).toLocaleString()}
                  </td>
                  <td class="py-2.5 pr-3 capitalize">{row.phase}</td>
                  <td class="py-2.5 pr-3">
                    {row.mode === 'count_up' ? 'Count Up' : 'Conventional'}
                    {#if row.presetName}
                      <span class="text-muted-foreground">· {row.presetName}</span>
                    {/if}
                  </td>
                  <td class="py-2.5 pr-3">
                    {#if row.labelName}
                      <span class="inline-flex items-center gap-1.5">
                        <span
                          class="size-2 rounded-full"
                          style="background-color: {row.labelColor ?? '#64748b'}"
                        ></span>
                        <span>{row.labelName}</span>
                      </span>
                    {:else}
                      <span class="text-muted-foreground">No label</span>
                    {/if}
                  </td>
                  <td class="py-2.5 pr-3">{formatOutcome(row.outcome)}</td>
                  <td class="py-2.5 text-right font-medium tabular-nums">
                    {formatDurationLabel(row.elapsedSeconds)}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <div class="text-muted-foreground flex items-center justify-between pt-2 text-xs">
          <span>
            Page {history.pagination.page} of {Math.max(1, history.pagination.totalPages)} ({history
              .pagination.total} sessions)
          </span>
          <div class="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={historyPage <= 1 || historyLoading}
              onclick={() => void loadHistory(historyPage - 1)}
            >
              Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={historyPage >= history.pagination.totalPages || historyLoading}
              onclick={() => void loadHistory(historyPage + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      {/if}
    </Card>
  {/if}
</div>
