// Pure XP and coin reward calculations using exact BigInt fixed-point arithmetic (4 decimal places).

export const DECIMAL_SCALE = 10_000n;
export const MIN_REWARD_SECONDS = 600;

export interface SessionRewardResult {
  xp: string;
  coins: string;
  xpDisplay: string;
  coinsDisplay: string;
}

// Performs integer division rounded half up without binary floating point.
function roundDivHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error('Denominator must be positive.');
  }
  const isNegative = numerator < 0n;
  const absNum = isNegative ? -numerator : numerator;
  const quotient = absNum / denominator;
  const remainder = absNum % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  return isNegative ? -rounded : rounded;
}

// Parses a decimal string (up to 4 fractional digits) into a scaled BigInt.
export function parseDecimal4ToScaled(value: string): bigint {
  const trimmed = value.trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,4}))?$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid decimal(4) string: "${value}"`);
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = BigInt(match[2] ?? '0');
  const fraction = (match[3] ?? '').padEnd(4, '0');
  return sign * (whole * DECIMAL_SCALE + BigInt(fraction));
}

// Formats a scaled BigInt into a fixed 4-decimal string matching numeric(12,4).
export function formatScaledToDecimal4(scaled: bigint): string {
  const isNegative = scaled < 0n;
  const abs = isNegative ? -scaled : scaled;
  const whole = abs / DECIMAL_SCALE;
  const fraction = (abs % DECIMAL_SCALE).toString().padStart(4, '0');
  return `${isNegative && abs > 0n ? '-' : ''}${whole}.${fraction}`;
}

// Formats a 4-decimal string for display, rounded down to at most 2 decimal places.
export function formatDisplayDecimal(decimal4: string): string {
  const scaled = parseDecimal4ToScaled(decimal4);
  const isNegative = scaled < 0n;
  const abs = isNegative ? -scaled : scaled;
  const truncatedScaled2 = abs / 100n;
  const whole = truncatedScaled2 / 100n;
  const frac = (truncatedScaled2 % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  const prefix = isNegative && truncatedScaled2 > 0n ? '-' : '';
  return frac.length > 0 ? `${prefix}${whole}.${frac}` : `${prefix}${whole}`;
}

// Adds two exact 4-decimal strings.
export function addDecimal4(a: string, b: string): string {
  return formatScaledToDecimal4(parseDecimal4ToScaled(a) + parseDecimal4ToScaled(b));
}

// Subtracts b from a using exact 4-decimal arithmetic.
export function subtractDecimal4(a: string, b: string): string {
  return formatScaledToDecimal4(parseDecimal4ToScaled(a) - parseDecimal4ToScaled(b));
}

// Compares two exact 4-decimal strings (-1, 0, or 1).
export function compareDecimal4(a: string, b: string): -1 | 0 | 1 {
  const left = parseDecimal4ToScaled(a);
  const right = parseDecimal4ToScaled(b);
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

// Calculates session XP (seconds * 11 / 1200) rounded half up; 0 under 10 minutes (FR-007).
export function calculateSessionXp(focusSeconds: number): string {
  if (!Number.isFinite(focusSeconds) || focusSeconds < MIN_REWARD_SECONDS) {
    return '0.0000';
  }
  const seconds = BigInt(Math.floor(focusSeconds));
  return formatScaledToDecimal4(roundDivHalfUp(seconds * 11n * DECIMAL_SCALE, 1200n));
}

// Calculates session coins (seconds / 240) rounded half up; 0 under 10 minutes (FR-008).
export function calculateSessionCoins(focusSeconds: number): string {
  if (!Number.isFinite(focusSeconds) || focusSeconds < MIN_REWARD_SECONDS) {
    return '0.0000';
  }
  const seconds = BigInt(Math.floor(focusSeconds));
  return formatScaledToDecimal4(roundDivHalfUp(seconds * DECIMAL_SCALE, 240n));
}

// Calculates conventional cycle bonus XP (cycleSeconds / 200) rounded half up (FR-007).
export function calculateCycleBonusXp(cycleFocusSeconds: number): string {
  if (!Number.isFinite(cycleFocusSeconds) || cycleFocusSeconds <= 0) {
    return '0.0000';
  }
  const seconds = BigInt(Math.floor(cycleFocusSeconds));
  return formatScaledToDecimal4(roundDivHalfUp(seconds * DECIMAL_SCALE, 200n));
}

// Calculates both stored (4-decimal) and display (2-decimal rounded down) session rewards.
export function calculateSessionRewards(focusSeconds: number): SessionRewardResult {
  const xp = calculateSessionXp(focusSeconds);
  const coins = calculateSessionCoins(focusSeconds);
  return {
    xp,
    coins,
    xpDisplay: formatDisplayDecimal(xp),
    coinsDisplay: formatDisplayDecimal(coins),
  };
}
