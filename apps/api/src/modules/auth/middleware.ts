import { Elysia } from 'elysia';
import { ApiError } from '../../lib/errors.ts';
import type { Auth } from './auth.ts';

type SessionResult = NonNullable<Awaited<ReturnType<Auth['api']['getSession']>>>;

export interface AuthContext {
  user: SessionResult['user'];
  session: SessionResult['session'];
}

const REQUEST_AUTH = new WeakMap<Request, AuthContext>();

function normalizePathname(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

// Returns true for API routes that do not require an authenticated session.
export function isPublicApiPath(method: string, pathname: string): boolean {
  const upperMethod = method.toUpperCase();
  const normalized = normalizePathname(pathname);

  if (normalized === '/api/auth' || normalized.startsWith('/api/auth/')) {
    return true;
  }

  if (upperMethod === 'GET' && normalized === '/api/health') {
    return true;
  }

  if (
    upperMethod === 'GET' &&
    (normalized === '/api/docs' || normalized.startsWith('/api/docs/'))
  ) {
    return true;
  }

  if (upperMethod === 'POST' && normalized === '/api/account/restore') {
    return true;
  }

  return false;
}

// Validates the current Better Auth session and enforces verified, active account rules.
export async function resolveAuthenticatedSession(
  authInstance: Auth,
  headers: Headers,
): Promise<AuthContext> {
  const result = await authInstance.api.getSession({ headers });

  if (!result?.session || !result?.user) {
    throw new ApiError({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  }

  if (!result.user.emailVerified) {
    throw new ApiError({
      status: 403,
      code: 'EMAIL_NOT_VERIFIED',
      message: 'Please verify your email address before accessing this resource.',
    });
  }

  if (result.user.deletionRequestedAt) {
    throw new ApiError({
      status: 403,
      code: 'ACCOUNT_PENDING_DELETION',
      message: 'Account is pending deletion. Restore your account to continue.',
    });
  }

  return {
    user: result.user,
    session: result.session,
  };
}

// Retrieves the authenticated user and session attached by the auth guard for a request.
export function getAuthContext(request: Request): AuthContext | undefined {
  return REQUEST_AUTH.get(request);
}

// Returns the authenticated user or throws 401 when auth context is missing.
export function requireAuthUser(request: Request): AuthContext['user'] {
  const ctx = getAuthContext(request);
  if (!ctx) {
    throw new ApiError({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  }
  return ctx.user;
}

// Elysia guard plugin that protects all non-public /api routes using Better Auth sessions.
export function createAuthGuard(authInstance: Auth) {
  return new Elysia({ name: 'auth-guard' }).onBeforeHandle(
    { as: 'scoped' },
    async ({ request }) => {
      const { pathname } = new URL(request.url);
      if (isPublicApiPath(request.method, pathname)) {
        return;
      }

      const authContext = await resolveAuthenticatedSession(authInstance, request.headers);
      REQUEST_AUTH.set(request, authContext);
    },
  );
}
