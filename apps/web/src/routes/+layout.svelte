<script lang="ts">
  import '../app.css';
  import { onMount, type Snippet } from 'svelte';
  import { applyTheme, getSavedTheme } from '#lib/features/auth/session.svelte';

  let { children }: { children: Snippet } = $props();

  onMount(() => {
    applyTheme(getSavedTheme());
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (getSavedTheme() === 'system') {
        applyTheme('system');
      }
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  });
</script>

{@render children()}
