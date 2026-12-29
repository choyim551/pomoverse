import { openapi } from '@elysiajs/openapi';
import { APP_NAME } from '@pomoverse/shared';
import { Elysia, t } from 'elysia';
import type { Logger } from 'pino';
import { ApiError, buildErrorResponse } from './lib/errors.ts';
import { createLogger } from './lib/logger.ts';
import { createAccountRoutes } from './modules/account/routes.ts';
import type { AccountService } from './modules/account/service.ts';
import { auth, type Auth } from './modules/auth/auth.ts';
import { createAuthGuard } from './modules/auth/middleware.ts';
import { authOpenApi } from './modules/auth/openapi.ts';
import { createAuthRoutes } from './modules/auth/routes.ts';
import { createLabelsRoutes } from './modules/labels/routes.ts';
import type { LabelsService } from './modules/labels/service.ts';
import { createPresetsRoutes } from './modules/presets/routes.ts';
import type { PresetsService } from './modules/presets/service.ts';
import { createRewardsRoutes } from './modules/rewards/routes.ts';
import type { RewardsService } from './modules/rewards/service.ts';
import { createSessionsRoutes } from './modules/sessions/routes.ts';
import type { SessionsService } from './modules/sessions/service.ts';
import { createSettingsRoutes } from './modules/settings/routes.ts';
import type { SettingsService } from './modules/settings/service.ts';
import { createStatsRoutes } from './modules/stats/routes.ts';
import type { StatsService } from './modules/stats/service.ts';
import { createStreaksRoutes } from './modules/streaks/routes.ts';
import type { StreaksService } from './modules/streaks/service.ts';
import { createTasksRoutes } from './modules/tasks/routes.ts';
import type { TasksService } from './modules/tasks/service.ts';
import { createTimerRoutes } from './modules/timer/routes.ts';
import type { TimerService } from './modules/timer/service.ts';

export interface CreateAppOptions {
  logger?: Logger;
  auth?: Auth;
  accountService?: AccountService;
  settingsService?: SettingsService;
  presetsService?: PresetsService;
  labelsService?: LabelsService;
  tasksService?: TasksService;
  timerService?: TimerService;
  sessionsService?: SessionsService;
  rewardsService?: RewardsService;
  streaksService?: StreaksService;
  statsService?: StatsService;
}

const REQUEST_START_TIME = new WeakMap<Request, number>();
const REQUEST_IDS = new WeakMap<Request, string>();

// Retrieves or assigns a per-request correlation ID stored for headers and logs.
function getRequestId(request: Request): string {
  const existing = REQUEST_IDS.get(request);
  if (existing) return existing;
  const id = crypto.randomUUID();
  REQUEST_IDS.set(request, id);
  return id;
}

// Composes the Elysia API application with OpenAPI docs, logging, error mapping, and module routes.
export function createApp(options: CreateAppOptions = {}) {
  const logger = options.logger ?? createLogger({ level: 'silent' });
  const authInstance = options.auth ?? auth;

  return new Elysia({ prefix: '/api' })
    .use(
      openapi({
        path: '/docs',
        documentation: {
          info: {
            title: `${APP_NAME} API`,
            version: '0.1.0',
            description:
              'Pomoverse REST API. Authentication endpoints (/api/auth/*) are managed by Better Auth.',
          },
          tags: [
            { name: 'Health', description: 'Service health check' },
            {
              name: 'Auth',
              description: 'Better Auth registration, login, verification, and password reset',
            },
            { name: 'Settings', description: 'User preferences and theme' },
            { name: 'Account', description: 'Email change and 30-day pending deletion' },
            { name: 'Presets', description: 'Built-in Pomodoro Classic and custom presets' },
            { name: 'Labels', description: 'Focus labels and colors' },
            { name: 'Tasks', description: 'Task list attached to focus sessions' },
            { name: 'Timer', description: 'Server-authoritative timer state machine' },
            { name: 'Sessions', description: 'Paginated focus and break session history' },
            { name: 'Streaks', description: 'Daily streaks and weekly freezes' },
            { name: 'Rewards', description: 'XP, levels, and coins' },
            { name: 'Stats', description: 'Dashboard summaries, charts, and heatmap' },
          ],
          paths: authOpenApi.paths as never,
          components: {
            schemas: authOpenApi.schemas as never,
            securitySchemes: {
              sessionCookie: {
                type: 'apiKey',
                in: 'cookie',
                name: 'better-auth.session_token',
                description: 'Better Auth HTTP-only session cookie',
              },
            },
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
        detail: {
          tags: ['Health'],
          summary: 'Health check',
        },
        response: {
          200: t.Object({
            status: t.Literal('ok'),
            service: t.Literal('pomoverse-api'),
            timestamp: t.String(),
          }),
        },
      },
    )
    .use(createAuthRoutes(authInstance, getRequestId))
    .use(createAuthGuard(authInstance))
    .use(createSettingsRoutes(options.settingsService))
    .use(createAccountRoutes(options.accountService))
    .use(createPresetsRoutes(options.presetsService))
    .use(createLabelsRoutes(options.labelsService))
    .use(createTasksRoutes(options.tasksService))
    .use(createTimerRoutes(options.timerService))
    .use(createSessionsRoutes(options.sessionsService))
    .use(createStreaksRoutes(options.streaksService))
    .use(createRewardsRoutes(options.rewardsService))
    .use(createStatsRoutes(options.statsService));
}

export type App = ReturnType<typeof createApp>;
