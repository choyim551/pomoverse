import { createApp } from './app.ts';
import { loadEnv } from './config/env.ts';
import { createLogger } from './lib/logger.ts';

const env = loadEnv();
const logger = createLogger({
  level: env.LOG_LEVEL,
  pretty: env.NODE_ENV === 'development',
});

const app = createApp({ logger }).listen(env.API_PORT);

logger.info(
  {
    port: app.server?.port ?? env.API_PORT,
    env: env.NODE_ENV,
  },
  'api_started',
);
