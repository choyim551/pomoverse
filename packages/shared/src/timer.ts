// Pure timer constants, timestamp calculations, and IANA calendar date helpers (FR-003 to FR-006, FR-010).

export const CHECKIN_INTERVAL_SECONDS = 55 * 60;
export const CHECKIN_WINDOW_SECONDS = 3 * 60;
export const CYCLE_RESTART_IDLE_SECONDS = 24 * 60 * 60;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

const LOCAL_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseLocalDateToUtcMs(localDate: string): number {
  const match = LOCAL_DATE_PATTERN.exec(localDate);
  if (!match) {
    throw new Error(`Invalid local date (expected YYYY-MM-DD): "${localDate}"`);
  }
  const year = Number.parseInt(match[1] ?? '0', 10);
  const month = Number.parseInt(match[2] ?? '0', 10);
  const day = Number.parseInt(match[3] ?? '0', 10);
  return Date.UTC(year, month - 1, day, 12, 0, 0, 0);
}

function formatUtcMsToLocalDate(utcMs: number): string {
  const date = new Date(utcMs);
  const year = date.getUTCFullYear().toString().padStart(4, '0');
  const month = (date.getUTCMonth() + 1).toString().padStart(2, '0');
  const day = date.getUTCDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Formats a UTC timestamp as YYYY-MM-DD in the specified IANA time zone.
export function getLocalDateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;

  if (!year || !month || !day) {
    throw new Error(`Failed to format date in time zone "${timeZone}".`);
  }

  return `${year}-${month}-${day}`;
}

// Shifts a YYYY-MM-DD calendar date by the given number of days without DST drift.
export function addDaysToLocalDate(localDate: string, days: number): string {
  return formatUtcMsToLocalDate(parseLocalDateToUtcMs(localDate) + days * MS_PER_DAY);
}

// Computes the whole-day difference (toDate - fromDate) between two YYYY-MM-DD dates.
export function diffLocalDatesInDays(fromDate: string, toDate: string): number {
  return Math.round((parseLocalDateToUtcMs(toDate) - parseLocalDateToUtcMs(fromDate)) / MS_PER_DAY);
}

// Returns Monday-to-Sunday week bounds for a given YYYY-MM-DD local date (FR-010).
export function getWeekBoundsForDate(localDate: string): { weekStart: string; weekEnd: string } {
  const utcMs = parseLocalDateToUtcMs(localDate);
  const isoDay = new Date(utcMs).getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = isoDay === 0 ? 6 : isoDay - 1;
  const weekStart = formatUtcMsToLocalDate(utcMs - daysSinceMonday * MS_PER_DAY);
  const weekEnd = formatUtcMsToLocalDate(utcMs + (6 - daysSinceMonday) * MS_PER_DAY);
  return { weekStart, weekEnd };
}

// Computes elapsed timer seconds from timestamps, never from UI ticks (NFR-001).
export function computeElapsedSeconds(
  accumulatedSeconds: number,
  runningSince: Date | null,
  at: Date,
): number {
  const base = Math.max(0, Math.floor(accumulatedSeconds));
  if (!runningSince) return base;
  const delta = Math.floor((at.getTime() - runningSince.getTime()) / 1000);
  return base + Math.max(0, delta);
}

// Computes count-up break balance earned from focus seconds and ratio, rounded down to whole seconds (FR-004).
export function computeCountUpBreakEarned(focusSeconds: number, ratio: number): number {
  if (!Number.isFinite(focusSeconds) || focusSeconds <= 0) return 0;
  if (!Number.isInteger(ratio) || ratio < 1 || ratio > 5) {
    throw new Error(`Ratio must be an integer between 1 and 5, received ${ratio}.`);
  }
  return Math.floor(Math.floor(focusSeconds) / ratio);
}
