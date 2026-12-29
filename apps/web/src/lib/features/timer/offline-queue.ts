// Offline timer action queue persisted in localStorage for replay upon reconnect (FR-006).

import { ApiClientError, apiFetch } from '#lib/api/http';

const STORAGE_KEY = 'pomoverse:offline-timer-queue:v1';

export interface QueuedTimerAction {
  endpoint: string;
  body: Record<string, unknown>;
}

export function readOfflineQueue(): QueuedTimerAction[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedTimerAction[]) : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(items: QueuedTimerAction[]): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

export function enqueueTimerAction(action: QueuedTimerAction): void {
  const queue = readOfflineQueue();
  queue.push(action);
  writeOfflineQueue(queue);
}

// Replays queued timer actions sequentially and drops conflicts/stale actions cleanly.
export async function flushOfflineQueue<T>(): Promise<{ replayed: number; latestState: T | null }> {
  const queue = readOfflineQueue();
  if (queue.length === 0) return { replayed: 0, latestState: null };

  let replayed = 0;
  let latestState: T | null = null;
  const remaining: QueuedTimerAction[] = [];

  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i]!;
    try {
      latestState = await apiFetch<T>(item.endpoint, {
        method: 'POST',
        body: JSON.stringify(item.body),
      });
      replayed += 1;
    } catch (error) {
      if (error instanceof ApiClientError && error.status >= 400 && error.status < 500) {
        // Server rejected stale/invalid transition; drop and let caller refetch authoritative state.
        continue;
      }
      remaining.push(...queue.slice(i));
      break;
    }
  }

  writeOfflineQueue(remaining);
  return { replayed, latestState };
}
