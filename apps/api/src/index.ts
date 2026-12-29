import { createApp } from './app.ts';
import { loadEnv } from './config/env.ts';
import { createDatabase } from './db/client.ts';
import { startAccountPurgeJob } from './jobs/purge-deleted-accounts.ts';
import { createLogger } from './lib/logger.ts';
import { createMailer } from './lib/mailer.ts';
import { createAccountService } from './modules/account/service.ts';
import {
  EMAIL_VERIFICATION_EXPIRES_IN_SECONDS,
  PASSWORD_RESET_EXPIRES_IN_SECONDS,
  createAuth,
} from './modules/auth/auth.ts';
import { createLabelsService } from './modules/labels/service.ts';
import { createPresetsService } from './modules/presets/service.ts';
import { createRewardsService } from './modules/rewards/service.ts';
import { createSessionsService } from './modules/sessions/service.ts';
import { createSettingsService } from './modules/settings/service.ts';
import { createStatsService } from './modules/stats/service.ts';
import { createStreaksService } from './modules/streaks/service.ts';
import { createTasksService } from './modules/tasks/service.ts';
import { createTimerService } from './modules/timer/service.ts';

// Bootstraps validated env, logger, SMTP mailer, database, Better Auth, and HTTP server.
const env = loadEnv();
const logger = createLogger({
  level: env.LOG_LEVEL,
  pretty: env.NODE_ENV === 'development',
});
const mailer = createMailer(env, logger);
const { db } = createDatabase(env.DATABASE_URL);
const auth = createAuth(db, {
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: [env.WEB_ORIGIN],
  sendVerificationEmail: async ({ user, url }) => {
    await mailer.sendVerificationEmail({
      to: user.email,
      name: user.name,
      url,
      expiresInMinutes: EMAIL_VERIFICATION_EXPIRES_IN_SECONDS / 60,
    });
  },
  sendResetPassword: async ({ user, url }) => {
    await mailer.sendPasswordResetEmail({
      to: user.email,
      name: user.name,
      url,
      expiresInMinutes: PASSWORD_RESET_EXPIRES_IN_SECONDS / 60,
    });
  },
});
const accountService = createAccountService({
  db,
  auth,
  mailer,
});
const settingsService = createSettingsService(db);
const presetsService = createPresetsService(db);
const labelsService = createLabelsService(db);
const tasksService = createTasksService(db);
const timerService = createTimerService(db);
const sessionsService = createSessionsService(db);
const rewardsService = createRewardsService(db);
const streaksService = createStreaksService(db);
const statsService = createStatsService(db);

startAccountPurgeJob(db, logger);

const app = createApp({
  logger,
  auth,
  accountService,
  settingsService,
  presetsService,
  labelsService,
  tasksService,
  timerService,
  sessionsService,
  rewardsService,
  streaksService,
  statsService,
}).listen(env.API_PORT);

logger.info(
  {
    port: app.server?.port ?? env.API_PORT,
    env: env.NODE_ENV,
  },
  'api_started',
);
