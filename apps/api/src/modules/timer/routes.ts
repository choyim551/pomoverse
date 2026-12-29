import { Elysia } from 'elysia';
import { notImplemented } from '../../lib/errors.ts';
import { CommonErrorResponses, ErrorResponseSchema } from '../../lib/schemas.ts';
import {
  StartTimerBodySchema,
  TimerActionMetaSchema,
  TimerStateResponseSchema,
  UpdateTimerTasksBodySchema,
} from './schema.ts';

const TimerActionErrors = {
  ...CommonErrorResponses,
  409: ErrorResponseSchema,
} as const;

// Server-authoritative timer state machine and action routes (FR-003 to FR-006, FR-017).
export const timerRoutes = new Elysia({ prefix: '/timer', tags: ['Timer'] })
  .get('/', () => notImplemented('GET /api/timer'), {
    response: {
      200: TimerStateResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Get current timer state',
      description:
        'Re-evaluates server-authoritative timer state on read (24h idle cycle restart, 55+3 min check-in rollback, conventional completion while closed).',
    },
  })
  .post('/start', () => notImplemented('POST /api/timer/start'), {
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
  })
  .post('/pause', () => notImplemented('POST /api/timer/pause'), {
    body: TimerActionMetaSchema,
    response: {
      200: TimerStateResponseSchema,
      ...TimerActionErrors,
    },
    detail: {
      summary: 'Pause running timer',
      description: 'Transitions running timer to paused and accumulates elapsed seconds.',
    },
  })
  .post('/finish', () => notImplemented('POST /api/timer/finish'), {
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
  })
  .post('/skip', () => notImplemented('POST /api/timer/skip'), {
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
  })
  .post('/reset', () => notImplemented('POST /api/timer/reset'), {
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
  })
  .post('/continue-focus', () => notImplemented('POST /api/timer/continue-focus'), {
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
  })
  .post('/check-in', () => notImplemented('POST /api/timer/check-in'), {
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
  })
  .put('/tasks', () => notImplemented('PUT /api/timer/tasks'), {
    body: UpdateTimerTasksBodySchema,
    response: {
      200: TimerStateResponseSchema,
      ...CommonErrorResponses,
    },
    detail: {
      summary: 'Update tasks attached to active timer',
      description: 'Replaces the task list attached to the active timer (FR-017).',
    },
  });
