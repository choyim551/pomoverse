// Pure streak and weekly freeze evaluation rules (FR-010).

import { addDaysToLocalDate, getWeekBoundsForDate } from './timer.ts';

export const WEEKLY_FREEZE_ALLOWANCE = 2;

export interface EvaluateStreaksInput {
  activeDays: string[];
  today: string;
}

export interface StreakEvaluationResult {
  currentStreak: number;
  longestStreak: number;
  activeToday: boolean;
  freezeDays: string[];
  freezesUsedThisWeek: number;
  freezesRemainingThisWeek: number;
  weekStart: string;
  weekEnd: string;
}

// Evaluates current/longest streaks and automatic Monday-Sunday weekly freezes (FR-010).
export function evaluateStreaks(input: EvaluateStreaksInput): StreakEvaluationResult {
  const { weekStart, weekEnd } = getWeekBoundsForDate(input.today);
  const activeSet = new Set(input.activeDays.filter((day) => day <= input.today));
  const activeToday = activeSet.has(input.today);

  if (activeSet.size === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      activeToday: false,
      freezeDays: [],
      freezesUsedThisWeek: 0,
      freezesRemainingThisWeek: WEEKLY_FREEZE_ALLOWANCE,
      weekStart,
      weekEnd,
    };
  }

  const sortedActive = [...activeSet].sort();
  const firstActiveDay = sortedActive[0]!;

  let streak = 0;
  let longestStreak = 0;
  const freezeDays: string[] = [];
  const freezesByWeek = new Map<string, number>();

  for (let day = firstActiveDay; day <= input.today; day = addDaysToLocalDate(day, 1)) {
    if (activeSet.has(day)) {
      streak += 1;
      if (streak > longestStreak) {
        longestStreak = streak;
      }
      continue;
    }

    // Do not consume a freeze or break the streak on an incomplete current day.
    if (day === input.today) {
      continue;
    }

    if (streak === 0) {
      continue;
    }

    const { weekStart: dayWeekStart } = getWeekBoundsForDate(day);
    const usedInWeek = freezesByWeek.get(dayWeekStart) ?? 0;

    if (usedInWeek < WEEKLY_FREEZE_ALLOWANCE) {
      freezesByWeek.set(dayWeekStart, usedInWeek + 1);
      freezeDays.push(day);
    } else {
      streak = 0;
    }
  }

  const freezesUsedThisWeek = freezesByWeek.get(weekStart) ?? 0;

  return {
    currentStreak: streak,
    longestStreak,
    activeToday,
    freezeDays,
    freezesUsedThisWeek,
    freezesRemainingThisWeek: Math.max(0, WEEKLY_FREEZE_ALLOWANCE - freezesUsedThisWeek),
    weekStart,
    weekEnd,
  };
}
