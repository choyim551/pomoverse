import { createApp } from './app.ts';
import { loadEnv } from './config/env.ts';
import { createDatabase } from './db/client.ts';
import { createLogger } from './lib/logger.ts';
import { createAuth } from './modules/auth/auth.ts';

const env = loadEnv();
const logger = createLogger({
  level: env.LOG_LEVEL,
  pretty: env.NODE_ENV === 'development',
});
const { db } = createDatabase(env.DATABASE_URL);
const auth = createAuth(db, {
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: [env.WEB_ORIGIN],
});

const app = createApp({ logger, auth }).listen(env.API_PORT);

logger.info(
  {
    port: app.server?.port ?? env.API_PORT,
    env: env.NODE_ENV,
  },
  'api_started',
);
