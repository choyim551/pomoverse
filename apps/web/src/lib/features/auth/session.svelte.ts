// Theme and Better Auth session helpers for the SvelteKit SPA.

import { apiFetch } from '#lib/api/http';

export type ThemeMode = 'light' | 'dark' | 'system';

export interface AuthSessionUser {
  id: string;
  email: string;
  name: string;
  username?: string | null;
  emailVerified: boolean;
}

export interface AuthSessionPayload {
  user: AuthSessionUser;
  session: {
    id: string;
    expiresAt: string;
  };
}

const THEME_STORAGE_KEY = 'pomoverse:theme';

// Applies light, dark, or system theme class onto <html> and stores it locally.
export function applyTheme(theme: ThemeMode): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(THEME_STORAGE_KEY, theme);
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const useDark = theme === 'dark' || (theme === 'system' && prefersDark);
  document.documentElement.classList.toggle('dark', useDark);
}

export function getSavedTheme(): ThemeMode {
  if (typeof localStorage === 'undefined') return 'system';
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  return 'system';
}

export function fetchCurrentSession(): Promise<AuthSessionPayload | null> {
  return apiFetch<AuthSessionPayload | null>('/api/auth/get-session', { method: 'GET' });
}

export function signOutSession(): Promise<{ success: boolean }> {
  return apiFetch<{ success: boolean }>('/api/auth/sign-out', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}
