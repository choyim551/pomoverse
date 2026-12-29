<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import Button from '#lib/components/ui/Button.svelte';
  import Card from '#lib/components/ui/Card.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { ApiClientError, apiFetch } from '#lib/api/http';

  let newPassword = $state('');
  let loading = $state(false);
  let success = $state(false);
  let errorMessage = $state('');

  const token = $derived(page.url.searchParams.get('token') ?? '');

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    errorMessage = '';

    if (!token) {
      errorMessage = 'Reset token is missing or invalid.';
      return;
    }
    if (newPassword.length < 8) {
      errorMessage = 'Password must be at least 8 characters long.';
      return;
    }

    loading = true;
    try {
      await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
      });
      success = true;
    } catch (error) {
      errorMessage = error instanceof ApiClientError ? error.message : 'Unable to reset password.';
    } finally {
      loading = false;
    }
  }
</script>

<Card class="p-6">
  {#if success}
    <div class="space-y-3 text-center">
      <h1 class="text-xl font-semibold tracking-tight">Password updated</h1>
      <p class="text-muted-foreground text-sm">
        Your password has been reset and all previous sessions were signed out.
      </p>
      <a
        href={resolve('/(auth)/login')}
        class="bg-primary text-primary-foreground inline-flex h-10 w-full items-center justify-center rounded-lg text-sm font-medium hover:opacity-90"
      >
        Sign in with new password
      </a>
    </div>
  {:else}
    <div class="mb-5">
      <h1 class="text-xl font-semibold tracking-tight">Choose new password</h1>
      <p class="text-muted-foreground mt-1 text-sm">Enter a password of at least 8 characters</p>
    </div>

    {#if errorMessage}
      <div
        class="border-destructive/30 bg-destructive/10 text-destructive mb-4 rounded-lg border px-3 py-2 text-xs"
      >
        {errorMessage}
      </div>
    {/if}

    <form onsubmit={handleSubmit} class="space-y-4">
      <div class="space-y-1.5">
        <label for="newPassword" class="text-muted-foreground text-xs font-medium">
          New password
        </label>
        <Input
          id="newPassword"
          type="password"
          bind:value={newPassword}
          placeholder="At least 8 characters"
          required
        />
      </div>

      <Button type="submit" class="w-full" disabled={loading}>
        {loading ? 'Updating...' : 'Update password'}
      </Button>
    </form>
  {/if}
</Card>
