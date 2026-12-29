<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { APP_NAME } from '@pomoverse/shared';
  import { BarChart3, Clock, LogOut, Monitor, Moon, Sun } from '@lucide/svelte';
  import { apiFetch } from '#lib/api/http';
  import {
    applyTheme,
    fetchCurrentSession,
    getSavedTheme,
    signOutSession,
    type AuthSessionUser,
    type ThemeMode,
  } from '#lib/features/auth/session.svelte';

  let { children }: { children: Snippet } = $props();

  let ready = $state(false);
  let user = $state<AuthSessionUser | null>(null);
  let theme = $state<ThemeMode>(getSavedTheme());

  const currentPath = $derived(page.url.pathname);

  onMount(async () => {
    try {
      const session = await fetchCurrentSession();
      if (!session?.user) {
        await goto(resolve('/(auth)/login'));
        return;
      }
      user = session.user;

      const settings = await apiFetch<{ theme: ThemeMode; timezone: string }>('/api/settings');
      theme = settings.theme;
      applyTheme(settings.theme);

      const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (settings.timezone === 'UTC' && browserTz && browserTz !== 'UTC') {
        void apiFetch('/api/settings', {
          method: 'PATCH',
          body: JSON.stringify({ timezone: browserTz }),
        });
      }

      ready = true;
    } catch {
      await goto(resolve('/(auth)/login'));
    }
  });

  async function cycleTheme() {
    const order: ThemeMode[] = ['system', 'light', 'dark'];
    const next = order[(order.indexOf(theme) + 1) % order.length] ?? 'system';
    theme = next;
    applyTheme(next);
    try {
      await apiFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ theme: next }),
      });
    } catch {
      // Keep local theme even if settings sync fails temporarily.
    }
  }

  async function handleSignOut() {
    try {
      await signOutSession();
    } finally {
      await goto(resolve('/(auth)/login'));
    }
  }
</script>

{#if !ready}
  <div class="bg-background flex min-h-screen items-center justify-center">
    <p class="text-muted-foreground text-sm">Loading {APP_NAME}...</p>
  </div>
{:else}
  <div class="bg-background text-foreground min-h-screen">
    <header class="border-border bg-background/85 sticky top-0 z-20 border-b backdrop-blur-md">
      <div class="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
        <div class="flex items-center gap-6">
          <a href={resolve('/(app)')} class="flex items-center gap-2 font-semibold tracking-tight">
            <span
              class="bg-primary text-primary-foreground flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold"
            >
              P
            </span>
            <span class="hidden sm:inline">{APP_NAME}</span>
          </a>

          <nav class="flex items-center gap-1">
            <a
              href={resolve('/(app)')}
              class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors {currentPath ===
              '/'
                ? 'bg-secondary text-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'}"
            >
              <Clock class="h-4 w-4" />
              <span>Timer</span>
            </a>
            <a
              href={resolve('/(app)/statistics')}
              class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors {currentPath.startsWith(
                '/statistics',
              )
                ? 'bg-secondary text-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'}"
            >
              <BarChart3 class="h-4 w-4" />
              <span>Statistics</span>
            </a>
          </nav>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            onclick={cycleTheme}
            title="Theme: {theme}"
            class="border-border text-muted-foreground hover:bg-muted hover:text-foreground inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors"
          >
            {#if theme === 'light'}
              <Sun class="h-3.5 w-3.5" />
            {:else if theme === 'dark'}
              <Moon class="h-3.5 w-3.5" />
            {:else}
              <Monitor class="h-3.5 w-3.5" />
            {/if}
            <span class="hidden capitalize sm:inline">{theme}</span>
          </button>

          {#if user}
            <span class="bg-muted hidden rounded-lg px-2.5 py-1 text-xs font-medium sm:inline">
              @{user.username ?? user.name}
            </span>
          {/if}

          <button
            type="button"
            onclick={handleSignOut}
            title="Sign out"
            class="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors"
          >
            <LogOut class="h-3.5 w-3.5" />
            <span class="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </div>
    </header>

    <main class="mx-auto max-w-5xl px-4 py-6">
      {@render children()}
    </main>
  </div>
{/if}
