<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Button from '#lib/components/ui/Button.svelte';
  import Card from '#lib/components/ui/Card.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { ApiClientError, apiFetch } from '#lib/api/http';

  let identifier = $state('');
  let password = $state('');
  let loading = $state(false);
  let errorMessage = $state('');
  let errorCode = $state('');
  let infoMessage = $state('');
  let restoreToken = $state('');

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    errorMessage = '';
    errorCode = '';
    infoMessage = '';

    const trimmed = identifier.trim();
    if (!trimmed || !password) {
      errorMessage = 'Please enter your email or username and password.';
      return;
    }

    loading = true;
    try {
      const isEmail = trimmed.includes('@');
      if (isEmail) {
        await apiFetch('/api/auth/sign-in/email', {
          method: 'POST',
          body: JSON.stringify({ email: trimmed, password }),
        });
      } else {
        await apiFetch('/api/auth/sign-in/username', {
          method: 'POST',
          body: JSON.stringify({ username: trimmed, password }),
        });
      }
      await goto(resolve('/(app)'));
    } catch (error) {
      if (error instanceof ApiClientError) {
        errorCode = error.code;
        errorMessage = error.message;
      } else {
        errorMessage = 'Unable to sign in right now. Please try again.';
      }
    } finally {
      loading = false;
    }
  }

  async function handleResendVerification() {
    const trimmed = identifier.trim();
    if (!trimmed.includes('@')) {
      errorMessage = 'Enter your email address above to resend the verification link.';
      return;
    }
    loading = true;
    try {
      await apiFetch('/api/auth/send-verification-email', {
        method: 'POST',
        body: JSON.stringify({ email: trimmed }),
      });
      infoMessage = 'Verification email sent. Please check your inbox (valid for 30 minutes).';
    } catch (error) {
      errorMessage =
        error instanceof ApiClientError ? error.message : 'Failed to resend verification email.';
    } finally {
      loading = false;
    }
  }

  async function handleRestoreAccount() {
    if (!restoreToken.trim()) {
      errorMessage = 'Please enter your restore token.';
      return;
    }
    loading = true;
    try {
      await apiFetch('/api/account/restore', {
        method: 'POST',
        body: JSON.stringify({ restoreToken: restoreToken.trim() }),
      });
      errorCode = '';
      errorMessage = '';
      infoMessage = 'Account restored! You can sign in now.';
      restoreToken = '';
    } catch (error) {
      errorMessage = error instanceof ApiClientError ? error.message : 'Failed to restore account.';
    } finally {
      loading = false;
    }
  }
</script>

<Card class="p-6">
  <div class="mb-5">
    <h1 class="text-xl font-semibold tracking-tight">Welcome back</h1>
    <p class="text-muted-foreground mt-1 text-sm">Sign in with your email or username</p>
  </div>

  {#if infoMessage}
    <div
      class="border-break-accent/30 bg-break-accent/10 text-foreground mb-4 rounded-lg border px-3 py-2 text-xs"
    >
      {infoMessage}
    </div>
  {/if}

  {#if errorMessage}
    <div
      class="border-destructive/30 bg-destructive/10 text-destructive mb-4 rounded-lg border px-3 py-2 text-xs"
    >
      <p>{errorMessage}</p>
      {#if errorCode === 'EMAIL_NOT_VERIFIED'}
        <button
          type="button"
          onclick={handleResendVerification}
          class="mt-1.5 cursor-pointer font-medium underline"
        >
          Resend verification email
        </button>
      {/if}
    </div>
  {/if}

  {#if errorCode === 'ACCOUNT_PENDING_DELETION'}
    <div class="border-border bg-muted/40 mb-4 space-y-2 rounded-lg border p-3">
      <p class="text-xs font-medium">Restore your pending-deletion account</p>
      <Input bind:value={restoreToken} placeholder="Paste restore token" />
      <Button size="sm" variant="secondary" onclick={handleRestoreAccount} disabled={loading}>
        Restore account
      </Button>
    </div>
  {/if}

  <form onsubmit={handleSubmit} class="space-y-4">
    <div class="space-y-1.5">
      <label for="identifier" class="text-muted-foreground text-xs font-medium">
        Email or username
      </label>
      <Input
        id="identifier"
        bind:value={identifier}
        placeholder="you@example.com or username"
        autocomplete="username"
        required
      />
    </div>

    <div class="space-y-1.5">
      <div class="flex items-center justify-between">
        <label for="password" class="text-muted-foreground text-xs font-medium">Password</label>
        <a href={resolve('/(auth)/forgot-password')} class="text-primary text-xs hover:underline">
          Forgot password?
        </a>
      </div>
      <Input
        id="password"
        type="password"
        bind:value={password}
        placeholder="At least 8 characters"
        autocomplete="current-password"
        required
      />
    </div>

    <Button type="submit" class="w-full" disabled={loading}>
      {loading ? 'Signing in...' : 'Sign in'}
    </Button>
  </form>

  <p class="text-muted-foreground mt-5 text-center text-xs">
    Don&apos;t have an account?
    <a href={resolve('/(auth)/register')} class="text-primary font-medium hover:underline">
      Create one
    </a>
  </p>
</Card>
