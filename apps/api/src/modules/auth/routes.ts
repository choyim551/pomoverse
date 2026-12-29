import { Elysia } from 'elysia';
import type { Auth } from './auth.ts';

// Mounts Better Auth HTTP handlers under /api/auth while preserving cookies, status codes, and X-Request-Id.
export function createAuthRoutes(authInstance: Auth, getRequestId: (request: Request) => string) {
  return new Elysia({ name: 'auth-routes', prefix: '/auth' }).all(
    '/*',
    async ({ request, set }) => {
      const response = await authInstance.handler(request);
      set.status = response.status;
      const headers = new Headers(response.headers);
      headers.set('x-request-id', getRequestId(request));

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    },
    {
      parse: 'none',
    },
  );
}
