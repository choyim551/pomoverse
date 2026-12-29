// Pure level progression rules derived from exact 4-decimal XP totals (FR-009).

import { DECIMAL_SCALE, formatScaledToDecimal4, parseDecimal4ToScaled } from './rewards.ts';

export interface LevelProgress {
  level: number;
  totalXp: string;
  currentLevelStartXp: string;
  nextLevelRequiredXp: number;
  xpIntoLevel: string;
  xpRemaining: string;
  progressPercent: number;
}

// Returns the XP needed to advance from the given level L to L+1 (FR-009).
export function xpRequiredForNextLevel(level: number): number {
  if (!Number.isInteger(level) || level < 1) {
    throw new Error(`Level must be a positive integer, received ${level}.`);
  }
  if (level <= 29) {
    return 50 + (level - 1) * 25;
  }
  return 750 + (level - 29) * 50;
}

// Returns cumulative whole XP required to reach the specified level from level 1.
export function cumulativeXpForLevel(targetLevel: number): number {
  if (!Number.isInteger(targetLevel) || targetLevel < 1) {
    throw new Error(`Level must be a positive integer, received ${targetLevel}.`);
  }
  let total = 0;
  for (let level = 1; level < targetLevel; level += 1) {
    total += xpRequiredForNextLevel(level);
  }
  return total;
}

// Computes the current level and exact progress toward the next level from total XP.
export function getLevelProgress(totalXp: string): LevelProgress {
  const totalScaled = parseDecimal4ToScaled(totalXp);
  const safeTotal = totalScaled < 0n ? 0n : totalScaled;

  let level = 1;
  let startScaled = 0n;

  while (true) {
    const requiredScaled = BigInt(xpRequiredForNextLevel(level)) * DECIMAL_SCALE;
    if (safeTotal < startScaled + requiredScaled) {
      const intoScaled = safeTotal - startScaled;
      const remainingScaled = requiredScaled - intoScaled;
      const percentScaled = (intoScaled * 100n) / requiredScaled;

      return {
        level,
        totalXp: formatScaledToDecimal4(safeTotal),
        currentLevelStartXp: formatScaledToDecimal4(startScaled),
        nextLevelRequiredXp: xpRequiredForNextLevel(level),
        xpIntoLevel: formatScaledToDecimal4(intoScaled),
        xpRemaining: formatScaledToDecimal4(remainingScaled),
        progressPercent: Number(percentScaled),
      };
    }

    startScaled += requiredScaled;
    level += 1;
  }
}

// Returns all newly reached levels between previousXp and newXp in ascending order.
export function getCrossedLevels(previousXp: string, newXp: string): number[] {
  const prevLevel = getLevelProgress(previousXp).level;
  const nextLevel = getLevelProgress(newXp).level;
  const crossed: number[] = [];

  for (let level = prevLevel + 1; level <= nextLevel; level += 1) {
    crossed.push(level);
  }

  return crossed;
}
