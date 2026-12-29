// Typed HTTP helper for Pomoverse and Better Auth /api endpoints.

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

// Performs a credentialed JSON request against /api and normalizes error payloads.
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get('content-type') ?? '';
  const payload = contentType.includes('application/json')
    ? ((await response.json()) as Record<string, unknown> | null)
    : null;

  if (!response.ok) {
    const envelope = payload?.error as
      { code?: string; message?: string; fields?: Record<string, string> } | undefined;
    const code =
      envelope?.code ??
      (typeof payload?.code === 'string' ? payload.code : undefined) ??
      (response.status === 429 ? 'RATE_LIMITED' : 'REQUEST_FAILED');
    const message =
      envelope?.message ??
      (typeof payload?.message === 'string' ? payload.message : undefined) ??
      `Request failed (${response.status}).`;
    throw new ApiClientError(response.status, code, message, envelope?.fields);
  }

  return payload as T;
}

// Formats a duration in seconds as MM:SS or HH:MM:SS.
export function formatClockSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = minutes.toString().padStart(2, '0');
  const ss = seconds.toString().padStart(2, '0');
  if (hours > 0) {
    return `${hours.toString().padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

// Formats seconds into a concise human-readable summary such as "2h 15m".
export function formatDurationLabel(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  if (safe < 60) return `${safe}s`;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${minutes}m`;
}
