<script lang="ts">
  import { resolve } from '$app/paths';
  import Button from '#lib/components/ui/Button.svelte';
  import Card from '#lib/components/ui/Card.svelte';
  import Input from '#lib/components/ui/Input.svelte';
  import { ApiClientError, apiFetch } from '#lib/api/http';

  let name = $state('');
  let username = $state('');
  let email = $state('');
  let password = $state('');
  let loading = $state(false);
  let errorMessage = $state('');
  let registeredEmail = $state('');
  let usernameStatus = $state<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
  let checkTimer: ReturnType<typeof setTimeout> | undefined;

  function onUsernameInput() {
    const val = username.trim();
    if (checkTimer) clearTimeout(checkTimer);
    if (val.length === 0) {
      usernameStatus = 'idle';
      return;
    }
    if (val.length < 3 || !/^[a-z0-9_.]+$/.test(val)) {
      usernameStatus = 'invalid';
      return;
    }
    usernameStatus = 'checking';
    checkTimer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ available: boolean }>('/api/auth/is-username-available', {
          method: 'POST',
          body: JSON.stringify({ username: val }),
        });
        usernameStatus = res.available ? 'available' : 'taken';
      } catch {
        usernameStatus = 'invalid';
      }
    }, 300);
  }

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    errorMessage = '';

    if (password.length < 8) {
      errorMessage = 'Password must be at least 8 characters long.';
      return;
    }

    loading = true;
    try {
      await apiFetch('/api/auth/sign-up/email', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim() || username.trim(),
          username: username.trim(),
          email: email.trim(),
          password,
        }),
      });
      registeredEmail = email.trim();
    } catch (error) {
      errorMessage =
        error instanceof ApiClientError ? error.message : 'Unable to create account right now.';
    } finally {
      loading = false;
    }
  }
</script>

<Card class="p-6">
  {#if registeredEmail}
    <div class="space-y-3 text-center">
      <h1 class="text-xl font-semibold tracking-tight">Verify your email</h1>
      <p class="text-muted-foreground text-sm">
        We sent a 30-minute verification link to <span class="text-foreground font-medium">
          {registeredEmail}
        </span>. Open the link to activate your account, then sign in.
      </p>
      <a
        href={resolve('/(auth)/login')}
        class="bg-primary text-primary-foreground inline-flex h-10 w-full items-center justify-center rounded-lg text-sm font-medium hover:opacity-90"
      >
        Go to sign in
      </a>
    </div>
  {:else}
    <div class="mb-5">
      <h1 class="text-xl font-semibold tracking-tight">Create account</h1>
      <p class="text-muted-foreground mt-1 text-sm">Start tracking your focus &amp; XP</p>
    </div>

    {#if errorMessage}
      <div
        class="border-destructive/30 bg-destructive/10 text-destructive mb-4 rounded-lg border px-3 py-2 text-xs"
      >
        {errorMessage}
      </div>
    {/if}

    <form onsubmit={handleSubmit} class="space-y-3.5">
      <div class="space-y-1.5">
        <label for="name" class="text-muted-foreground text-xs font-medium">Display name</label>
        <Input id="name" bind:value={name} placeholder="Your name" required />
      </div>

      <div class="space-y-1.5">
        <div class="flex items-center justify-between">
          <label for="username" class="text-muted-foreground text-xs font-medium">Username</label>
          {#if usernameStatus === 'available'}
            <span class="text-break-accent text-[11px] font-medium">Available</span>
          {:else if usernameStatus === 'taken'}
            <span class="text-destructive text-[11px] font-medium">Already taken</span>
          {:else if usernameStatus === 'invalid'}
            <span class="text-destructive text-[11px]">3+ lowercase, digits, _ or .</span>
          {:else if usernameStatus === 'checking'}
            <span class="text-muted-foreground text-[11px]">Checking...</span>
          {/if}
        </div>
        <Input
          id="username"
          bind:value={username}
          oninput={onUsernameInput}
          placeholder="lowercase_username"
          autocomplete="username"
          required
        />
      </div>

      <div class="space-y-1.5">
        <label for="email" class="text-muted-foreground text-xs font-medium">Email</label>
        <Input
          id="email"
          type="email"
          bind:value={email}
          placeholder="you@example.com"
          autocomplete="email"
          required
        />
      </div>

      <div class="space-y-1.5">
        <label for="password" class="text-muted-foreground text-xs font-medium">Password</label>
        <Input
          id="password"
          type="password"
          bind:value={password}
          placeholder="At least 8 characters"
          autocomplete="new-password"
          required
        />
      </div>

      <Button type="submit" class="w-full" disabled={loading || usernameStatus === 'taken'}>
        {loading ? 'Creating account...' : 'Create account'}
      </Button>
    </form>

    <p class="text-muted-foreground mt-5 text-center text-xs">
      Already have an account?
      <a href={resolve('/(auth)/login')} class="text-primary font-medium hover:underline">
        Sign in
      </a>
    </p>
  {/if}
</Card>
