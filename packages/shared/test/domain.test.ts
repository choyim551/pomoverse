import { describe, expect, test } from 'bun:test';
import {
  addDaysToLocalDate,
  addDecimal4,
  calculateCycleBonusXp,
  calculateSessionCoins,
  calculateSessionRewards,
  calculateSessionXp,
  compareDecimal4,
  computeCountUpBreakEarned,
  computeElapsedSeconds,
  cumulativeXpForLevel,
  diffLocalDatesInDays,
  evaluateStreaks,
  formatDisplayDecimal,
  getCrossedLevels,
  getLevelProgress,
  getLocalDateInTimeZone,
  getWeekBoundsForDate,
  subtractDecimal4,
  xpRequiredForNextLevel,
} from '../src/index.ts';

describe('rewards domain rules', () => {
  test('awards zero XP and coins under 10 minutes (600s)', () => {
    expect(calculateSessionXp(0)).toBe('0.0000');
    expect(calculateSessionXp(599)).toBe('0.0000');
    expect(calculateSessionCoins(599)).toBe('0.0000');
    expect(calculateSessionRewards(599)).toEqual({
      xp: '0.0000',
      coins: '0.0000',
      xpDisplay: '0',
      coinsDisplay: '0',
    });
  });

  test('matches TECH_STACK 645-second example with exact 4 decimals and truncated display', () => {
    expect(calculateSessionRewards(645)).toEqual({
      xp: '5.9125',
      coins: '2.6875',
      xpDisplay: '5.91',
      coinsDisplay: '2.68',
    });
  });

  test('matches PRD FR-007 example for four 25-minute sessions plus cycle bonus', () => {
    const perSessionXp = calculateSessionXp(1500);
    expect(perSessionXp).toBe('13.7500');
    expect(calculateSessionCoins(1500)).toBe('6.2500');

    let totalSessionXp = '0.0000';
    for (let i = 0; i < 4; i += 1) {
      totalSessionXp = addDecimal4(totalSessionXp, perSessionXp);
    }
    const bonusXp = calculateCycleBonusXp(6000);
    expect(totalSessionXp).toBe('55.0000');
    expect(bonusXp).toBe('30.0000');
    expect(addDecimal4(totalSessionXp, bonusXp)).toBe('85.0000');
  });

  test('avoids binary floating point drift in decimal helpers', () => {
    expect(addDecimal4('0.1000', '0.2000')).toBe('0.3000');
    expect(subtractDecimal4('5.9125', '2.6875')).toBe('3.2250');
    expect(compareDecimal4('5.9125', '5.9124')).toBe(1);
    expect(compareDecimal4('5.9125', '5.9125')).toBe(0);
    expect(compareDecimal4('5.9124', '5.9125')).toBe(-1);
    expect(formatDisplayDecimal('30.0000')).toBe('30');
    expect(formatDisplayDecimal('13.7000')).toBe('13.7');
    expect(formatDisplayDecimal('2.6899')).toBe('2.68');
  });
});

describe('level domain rules', () => {
  test('matches PRD FR-009 cumulative XP reference totals', () => {
    expect(xpRequiredForNextLevel(1)).toBe(50);
    expect(xpRequiredForNextLevel(29)).toBe(750);
    expect(xpRequiredForNextLevel(30)).toBe(800);

    expect(cumulativeXpForLevel(1)).toBe(0);
    expect(cumulativeXpForLevel(10)).toBe(1350);
    expect(cumulativeXpForLevel(30)).toBe(11600);
    expect(cumulativeXpForLevel(50)).toBe(37100);
  });

  test('computes progress and multi-level jumps accurately', () => {
    const progress = getLevelProgress('62.5000');
    expect(progress).toEqual({
      level: 2,
      totalXp: '62.5000',
      currentLevelStartXp: '50.0000',
      nextLevelRequiredXp: 75,
      xpIntoLevel: '12.5000',
      xpRemaining: '62.5000',
      progressPercent: 16,
    });

    expect(getCrossedLevels('45.0000', '130.0000')).toEqual([2, 3]);
    expect(getCrossedLevels('50.0000', '124.9999')).toEqual([]);
  });
});

describe('timer and calendar date rules', () => {
  test('converts UTC timestamps into IANA local dates across midnight boundaries', () => {
    const instant = new Date('2026-12-27T18:30:00.000Z');
    expect(getLocalDateInTimeZone(instant, 'UTC')).toBe('2026-12-27');
    expect(getLocalDateInTimeZone(instant, 'Asia/Jakarta')).toBe('2026-12-28');
    expect(getLocalDateInTimeZone(instant, 'America/New_York')).toBe('2026-12-27');
  });

  test('computes Monday-Sunday week bounds and date shifts', () => {
    // 2026-12-28 is Monday, 2027-01-03 is Sunday.
    expect(getWeekBoundsForDate('2026-12-28')).toEqual({
      weekStart: '2026-12-28',
      weekEnd: '2027-01-03',
    });
    expect(getWeekBoundsForDate('2027-01-03')).toEqual({
      weekStart: '2026-12-28',
      weekEnd: '2027-01-03',
    });
    expect(addDaysToLocalDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(diffLocalDatesInDays('2026-12-28', '2027-01-03')).toBe(6);
  });

  test('computes elapsed time from timestamps and count-up break balance', () => {
    const start = new Date('2026-12-30T00:00:00.000Z');
    const later = new Date('2026-12-30T00:05:10.900Z');
    expect(computeElapsedSeconds(60, start, later)).toBe(370);
    expect(computeElapsedSeconds(60, null, later)).toBe(60);
    // Clamps negative clock skew cleanly.
    expect(computeElapsedSeconds(60, later, start)).toBe(60);

    // 50 minutes at 5:1 gives 10 minutes (600 seconds).
    expect(computeCountUpBreakEarned(50 * 60, 5)).toBe(600);
    expect(computeCountUpBreakEarned(601, 5)).toBe(120);
  });
});

describe('streak and weekly freeze rules', () => {
  test('returns empty streak state when there are no active days', () => {
    expect(evaluateStreaks({ activeDays: [], today: '2026-12-30' })).toEqual({
      currentStreak: 0,
      longestStreak: 0,
      activeToday: false,
      freezeDays: [],
      freezesUsedThisWeek: 0,
      freezesRemainingThisWeek: 2,
      weekStart: '2026-12-28',
      weekEnd: '2027-01-03',
    });
  });

  test('preserves streak on incomplete today without consuming a freeze', () => {
    const result = evaluateStreaks({
      activeDays: ['2026-12-28', '2026-12-29'],
      today: '2026-12-30',
    });
    expect(result.currentStreak).toBe(2);
    expect(result.activeToday).toBe(false);
    expect(result.freezeDays).toEqual([]);
    expect(result.freezesRemainingThisWeek).toBe(2);
  });

  test('applies up to 2 freezes per week and resets streak on the 3rd missed day', () => {
    // Week 2026-12-21..2026-12-27: active Mon, missed Tue+Wed (frozen), active Thu, missed Fri (reset).
    const preserved = evaluateStreaks({
      activeDays: ['2026-12-21', '2026-12-24'],
      today: '2026-12-24',
    });
    expect(preserved.currentStreak).toBe(2);
    expect(preserved.freezeDays).toEqual(['2026-12-22', '2026-12-23']);
    expect(preserved.freezesUsedThisWeek).toBe(2);
    expect(preserved.freezesRemainingThisWeek).toBe(0);

    const broken = evaluateStreaks({
      activeDays: ['2026-12-21', '2026-12-24'],
      today: '2026-12-26',
    });
    expect(broken.currentStreak).toBe(0);
    expect(broken.longestStreak).toBe(2);
    expect(broken.freezeDays).toEqual(['2026-12-22', '2026-12-23']);
  });

  test('allows up to 4 consecutive freezes across a Monday week boundary', () => {
    // Active Fri 2026-12-25; missed Sat 26, Sun 27 (week 1), Mon 28, Tue 29 (week 2); active Wed 30.
    const result = evaluateStreaks({
      activeDays: ['2026-12-25', '2026-12-30'],
      today: '2026-12-30',
    });
    expect(result.currentStreak).toBe(2);
    expect(result.freezeDays).toEqual(['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29']);
    expect(result.freezesUsedThisWeek).toBe(2);
    expect(result.freezesRemainingThisWeek).toBe(0);
  });
});
