<script lang="ts">
  import { resolve } from '$app/paths';
  import Button from '#lib/components/ui/Button.svelte';
  import Card from '#lib/components/ui/Card.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { ApiClientError, apiFetch } from '#lib/api/http';

  let email = $state('');
  let loading = $state(false);
  let submitted = $state(false);
  let errorMessage = $state('');

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    errorMessage = '';
    loading = true;
    try {
      await apiFetch('/api/auth/request-password-reset', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          redirectTo: `${window.location.origin}/reset-password`,
        }),
      });
      submitted = true;
    } catch (error) {
      errorMessage = error instanceof ApiClientError ? error.message : 'Unable to send reset link.';
    } finally {
      loading = false;
    }
  }
</script>

<Card class="p-6">
  {#if submitted}
    <div class="space-y-3 text-center">
      <h1 class="text-xl font-semibold tracking-tight">Check your email</h1>
      <p class="text-muted-foreground text-sm">
        If an account exists for <span class="text-foreground font-medium">{email}</span>, a
        password reset link (valid for 5 minutes) has been sent.
      </p>
      <a
        href={resolve('/(auth)/login')}
        class="text-primary inline-block text-xs font-medium hover:underline"
      >
        Back to sign in
      </a>
    </div>
  {:else}
    <div class="mb-5">
      <h1 class="text-xl font-semibold tracking-tight">Reset password</h1>
      <p class="text-muted-foreground mt-1 text-sm">
        Enter your email to receive a 5-minute reset link
      </p>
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
        <label for="email" class="text-muted-foreground text-xs font-medium">Email</label>
        <Input id="email" type="email" bind:value={email} placeholder="you@example.com" required />
      </div>

      <Button type="submit" class="w-full" disabled={loading}>
        {loading ? 'Sending link...' : 'Send reset link'}
      </Button>
    </form>

    <p class="text-muted-foreground mt-5 text-center text-xs">
      <a href={resolve('/(auth)/login')} class="text-primary font-medium hover:underline">
        Back to sign in
      </a>
    </p>
  {/if}
</Card>
