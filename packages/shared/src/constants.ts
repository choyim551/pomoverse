// Shared application constants and standard API error envelope types.
export const APP_NAME = 'Pomoverse';

export interface ApiErrorBody {
  code: string;
  message: string;
  requestId: string;
  fields?: Record<string, string>;
}

export interface ApiErrorResponse {
  error: ApiErrorBody;
}

// Built-in Pomodoro Classic preset (cannot be edited or deleted; FR-015).
export const POMODORO_CLASSIC_PRESET = {
  id: null,
  isBuiltIn: true,
  name: 'Pomodoro Classic',
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  sessionsBeforeLongBreak: 4,
  createdAt: null,
  updatedAt: null,
} as const;
