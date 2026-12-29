import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema } from '../../lib/schemas.ts';
import {
  DeletionPreviewResponseSchema,
  DeletionRequestBodySchema,
  DeletionRequestResponseSchema,
  EmailChangeBodySchema,
  EmailChangeResponseSchema,
  RestoreAccountBodySchema,
  RestoreAccountResponseSchema,
} from './schema.ts';

// Account management routes (email change, deletion preview/request, and grace-period restore).
export const accountRoutes = new Elysia({ prefix: '/account', tags: ['Account'] })
  .post('/email-change', () => notImplemented('POST /api/account/email-change'), {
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
  })
  .get('/deletion-preview', () => notImplemented('GET /api/account/deletion-preview'), {
    response: {
      200: DeletionPreviewResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Preview data lost on account deletion',
      description:
        'Returns counts and totals of user data that will be permanently deleted (FR-020).',
    },
  })
  .post('/deletion-request', () => notImplemented('POST /api/account/deletion-request'), {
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
  })
  .post('/restore', () => notImplemented('POST /api/account/restore'), {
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
  });
