import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema } from '../../lib/schemas.ts';
import { requireAuthUser } from '../auth/middleware.ts';
import {
  StartTimerBodySchema,
  TimerActionMetaSchema,
  TimerStateResponseSchema,
  UpdateTimerTasksBodySchema,
} from './schema.ts';
import type { TimerService } from './service.ts';

const TimerActionErrors = {
  ...CommonErrorResponses,
  404: ErrorResponseSchema,
  409: ErrorResponseSchema,
} as const;

// Server-authoritative timer state machine and action routes (FR-003 to FR-006, FR-017).
export function createTimerRoutes(service?: TimerService) {
  return new Elysia({ prefix: '/timer', tags: ['Timer'] })
    .get(
      '/',
      async ({ request }) => {
        if (!service) return notImplemented('GET /api/timer');
        const user = requireAuthUser(request);
        return service.getTimer(user.id);
      },
      {
        response: {
          200: TimerStateResponseSchema,
          ...CommonErrorResponses,
        },
        detail: {
          summary: 'Get current timer state',
          description:
            'Re-evaluates server-authoritative timer state on read (24h idle cycle restart, 55+3 min check-in rollback, conventional completion while closed).',
        },
      },
    )
    .post(
      '/start',
      async ({ body, request }) => {
        if (!service) return notImplemented('POST /api/timer/start');
        const user = requireAuthUser(request);
        return service.startTimer(user.id, body);
      },
      {
        body: StartTimerBodySchema,
        response: {
          200: TimerStateResponseSchema,
          ...TimerActionErrors,
        },
        detail: {
          summary: 'Start or resume timer',
          description:
            'Starts a new segment from idle (locking label) or resumes a paused segment (FR-003, FR-004, FR-006).',
        },
      },
    )
    .post(
      '/pause',
      async ({ body, request }) => {
        if (!service) return notImplemented('POST /api/timer/pause');
        const user = requireAuthUser(request);
        return service.pauseTimer(user.id, body);
      },
      {
        body: TimerActionMetaSchema,
        response: {
          200: TimerStateResponseSchema,
          ...TimerActionErrors,
        },
        detail: {
          summary: 'Pause running timer',
          description: 'Transitions running timer to paused and accumulates elapsed seconds.',
        },
      },
    )
    .post(
      '/finish',
      async ({ body, request }) => {
        if (!service) return notImplemented('POST /api/timer/finish');
        const user = requireAuthUser(request);
        return service.finishTimer(user.id, body);
      },
      {
        body: TimerActionMetaSchema,
        response: {
          200: TimerStateResponseSchema,
          ...TimerActionErrors,
        },
        detail: {
          summary: 'Finish current phase or run',
          description:
            'Conventional: saves session and awards eligible XP/coins (early finish forfeits cycle bonus). Count up focus: saves session, awards rewards, adds focus/ratio to break balance, starts break. Count up break: ends run and clears break balance.',
        },
      },
    )
    .post(
      '/skip',
      async ({ body, request }) => {
        if (!service) return notImplemented('POST /api/timer/skip');
        const user = requireAuthUser(request);
        return service.skipTimer(user.id, body);
      },
      {
        body: TimerActionMetaSchema,
        response: {
          200: TimerStateResponseSchema,
          ...TimerActionErrors,
        },
        detail: {
          summary: 'Skip current conventional phase',
          description:
            'Conventional mode only. Saves focus time if in focus, awards eligible rewards, forfeits cycle bonus, and advances phase (FR-003).',
        },
      },
    )
    .post(
      '/reset',
      async ({ body, request }) => {
        if (!service) return notImplemented('POST /api/timer/reset');
        const user = requireAuthUser(request);
        return service.resetTimer(user.id, body);
      },
      {
        body: TimerActionMetaSchema,
        response: {
          200: TimerStateResponseSchema,
          ...TimerActionErrors,
        },
        detail: {
          summary: 'Reset current segment',
          description:
            'Discards current segment progress (conventional forfeits cycle bonus; count up focus keeps break balance).',
        },
      },
    )
    .post(
      '/continue-focus',
      async ({ body, request }) => {
        if (!service) return notImplemented('POST /api/timer/continue-focus');
        const user = requireAuthUser(request);
        return service.continueFocus(user.id, body);
      },
      {
        body: TimerActionMetaSchema,
        response: {
          200: TimerStateResponseSchema,
          ...TimerActionErrors,
        },
        detail: {
          summary: 'Continue focus from count up break',
          description:
            'Count up break only. Preserves remaining break balance and starts a new focus segment (FR-004).',
        },
      },
    )
    .post(
      '/check-in',
      async ({ body, request }) => {
        if (!service) return notImplemented('POST /api/timer/check-in');
        const user = requireAuthUser(request);
        return service.checkIn(user.id, body);
      },
      {
        body: TimerActionMetaSchema,
        response: {
          200: TimerStateResponseSchema,
          ...TimerActionErrors,
        },
        detail: {
          summary: 'Confirm count up active-user check-in',
          description:
            'Confirms the 55-minute check-in prompt within the 3-minute window and schedules the next check-in (FR-005).',
        },
      },
    )
    .put(
      '/tasks',
      async ({ body, request }) => {
        if (!service) return notImplemented('PUT /api/timer/tasks');
        const user = requireAuthUser(request);
        return service.updateTasks(user.id, body.taskIds);
      },
      {
        body: UpdateTimerTasksBodySchema,
        response: {
          200: TimerStateResponseSchema,
          ...CommonErrorResponses,
          404: ErrorResponseSchema,
        },
        detail: {
          summary: 'Update tasks attached to active timer',
          description: 'Replaces the task list attached to the active timer (FR-017).',
        },
      },
    );
}

export const timerRoutes = createTimerRoutes();
