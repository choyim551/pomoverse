import { Elysia } from 'elysia';
import { ApiError, notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema } from '../../lib/schemas.ts';
import { getAuthContext } from '../auth/middleware.ts';
import {
  DeletionPreviewResponseSchema,
  DeletionRequestBodySchema,
  DeletionRequestResponseSchema,
  EmailChangeBodySchema,
  EmailChangeResponseSchema,
  RestoreAccountBodySchema,
  RestoreAccountResponseSchema,
} from './schema.ts';
import type { AccountService } from './service.ts';

function requireAuthUser(request: Request) {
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

// Account management routes (email change, deletion preview/request, and grace-period restore).
export function createAccountRoutes(service?: AccountService) {
  return new Elysia({ prefix: '/account', tags: ['Account'] })
    .post(
      '/email-change',
      async ({ body, request }) => {
        if (!service) return notImplemented('POST /api/account/email-change');
        const user = requireAuthUser(request);
        return service.requestEmailChange({
          userId: user.id,
          currentEmail: user.email,
          currentName: user.name,
          newEmail: body.newEmail,
          currentPassword: body.currentPassword,
        });
      },
      {
        body: EmailChangeBodySchema,
        response: {
          200: EmailChangeResponseSchema,
          ...CommonErrorResponses,
          409: ErrorResponseSchema,
        },
        detail: {
          summary: 'Request email address change',
          description:
            'Verifies current password, sends a 30-minute verification link to the new address, and notifies the current address (FR-019).',
        },
      },
    )
    .get(
      '/deletion-preview',
      async ({ request }) => {
        if (!service) return notImplemented('GET /api/account/deletion-preview');
        const user = requireAuthUser(request);
        return service.getDeletionPreview(user.id);
      },
      {
        response: {
          200: DeletionPreviewResponseSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'Preview data lost on account deletion',
          description:
            'Returns counts and totals of user data that will be permanently deleted (FR-020).',
        },
      },
    )
    .post(
      '/deletion-request',
      async ({ body, request }) => {
        if (!service) return notImplemented('POST /api/account/deletion-request');
        const user = requireAuthUser(request);
        return service.requestDeletion({
          userId: user.id,
          currentEmail: user.email,
          currentName: user.name,
          password: body.password,
        });
      },
      {
        body: DeletionRequestBodySchema,
        response: {
          200: DeletionRequestResponseSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'Request 30-day pending account deletion',
          description:
            'Confirms password, sets deletionRequestedAt, pauses active timer, revokes all sessions, and emails the permanent deletion date (FR-020).',
        },
      },
    )
    .post(
      '/restore',
      async ({ body }) => {
        if (!service) return notImplemented('POST /api/account/restore');
        return service.restoreAccount(body.restoreToken);
      },
      {
        body: RestoreAccountBodySchema,
        response: {
          200: RestoreAccountResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          500: ErrorResponseSchema,
        },
        detail: {
          summary: 'Restore pending-deletion account',
          description:
            'Restores an account within the 30-day grace period using a short-lived restoreToken (FR-020).',
        },
      },
    );
}

export const accountRoutes = createAccountRoutes();
