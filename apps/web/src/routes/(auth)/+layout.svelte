<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { APP_NAME } from '@pomoverse/shared';
  import { fetchCurrentSession } from '#lib/features/auth/session.svelte';

  let { children }: { children: Snippet } = $props();

  onMount(async () => {
    try {
      const session = await fetchCurrentSession();
      if (session?.user) {
        await goto(resolve('/(app)'));
      }
    } catch {
      // Remain on auth page when unauthenticated.
    }
  });
</script>

<div class="bg-background flex min-h-screen flex-col items-center justify-center px-4 py-10">
  <div class="mb-6 flex items-center gap-2.5">
    <div
      class="bg-primary text-primary-foreground flex h-9 w-9 items-center justify-center rounded-xl text-sm font-bold"
    >
      P
    </div>
    <span class="text-xl font-semibold tracking-tight">{APP_NAME}</span>
  </div>

  <div class="w-full max-w-sm">
    {@render children()}
  </div>
</div>
