import { openapi } from '@elysiajs/openapi';
import { APP_NAME } from '@pomoverse/shared';
import { Elysia, t } from 'elysia';
import type { Logger } from 'pino';
import { ApiError, buildErrorResponse } from './lib/errors.ts';
import { createLogger } from './lib/logger.ts';

export interface CreateAppOptions {
  logger?: Logger;
}

const REQUEST_START_TIME = new WeakMap<Request, number>();
const REQUEST_IDS = new WeakMap<Request, string>();

function getRequestId(request: Request): string {
  const existing = REQUEST_IDS.get(request);
  if (existing) return existing;
  const id = crypto.randomUUID();
  REQUEST_IDS.set(request, id);
  return id;
}

export function createApp(options: CreateAppOptions = {}) {
  const logger = options.logger ?? createLogger({ level: 'silent' });

  return new Elysia({ prefix: '/api' })
    .use(
      openapi({
        path: '/docs',
        documentation: {
          info: {
            title: `${APP_NAME} API`,
            version: '0.0.0',
          },
        },
      }),
    )
    .onRequest(({ request, set }) => {
      const requestId = getRequestId(request);
      REQUEST_START_TIME.set(request, performance.now());
      set.headers['x-request-id'] = requestId;
    })
    .onAfterResponse(({ request, set }) => {
      const requestId = getRequestId(request);
      const startedAt = REQUEST_START_TIME.get(request);
      const durationMs =
        startedAt !== undefined ? Math.round((performance.now() - startedAt) * 100) / 100 : 0;
      const url = new URL(request.url);
      logger.info(
        {
          requestId,
          method: request.method,
          path: url.pathname,
          status: typeof set.status === 'number' ? set.status : 200,
          durationMs,
        },
        'http_request',
      );
    })
    .onError(({ error, code, request, set }) => {
      const requestId = getRequestId(request);
      set.headers['x-request-id'] = requestId;

      if (error instanceof ApiError) {
        set.status = error.status;
        return buildErrorResponse(error.code, error.message, requestId, error.fields);
      }

      if (code === 'VALIDATION') {
        set.status = 400;
        return buildErrorResponse('VALIDATION_ERROR', 'Invalid request payload.', requestId);
      }

      if (code === 'NOT_FOUND') {
        set.status = 404;
        return buildErrorResponse('NOT_FOUND', 'Resource not found.', requestId);
      }

      if (code === 'PARSE') {
        set.status = 400;
        return buildErrorResponse('INVALID_BODY', 'Malformed request body.', requestId);
      }

      logger.error({ requestId, err: error }, 'unhandled_error');
      set.status = 500;
      return buildErrorResponse('INTERNAL_ERROR', 'An unexpected error occurred.', requestId);
    })
    .get(
      '/health',
      () => ({
        status: 'ok' as const,
        service: 'pomoverse-api' as const,
        timestamp: new Date().toISOString(),
      }),
      {
        response: {
          200: t.Object({
            status: t.Literal('ok'),
            service: t.Literal('pomoverse-api'),
            timestamp: t.String(),
          }),
        },
      },
    );
}

export type App = ReturnType<typeof createApp>;
