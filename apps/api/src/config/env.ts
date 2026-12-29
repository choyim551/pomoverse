export interface Env {
  NODE_ENV: 'development' | 'test' | 'production';
  API_PORT: number;
  WEB_ORIGIN: string;
  LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  DATABASE_URL: string;
  DATABASE_URL_TEST?: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_SECURE: boolean;
  SMTP_USER: string;
  SMTP_PASS: string;
  SMTP_FROM: string;
}

const VALID_NODE_ENVS = new Set(['development', 'test', 'production']);
const VALID_LOG_LEVELS = new Set(['fatal', 'error', 'warn', 'info', 'debug', 'trace']);

function requireString(source: Record<string, string | undefined>, key: string): string {
  const value = source[key]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function parsePort(
  source: Record<string, string | undefined>,
  key: string,
  fallback?: number,
): number {
  const raw = source[key]?.trim();
  if (!raw) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required environment variable: ${key}`);
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid port for ${key}: "${raw}"`);
  }
  return parsed;
}

function parseUrl(source: Record<string, string | undefined>, key: string): string {
  const value = requireString(source, key);
  try {
    new URL(value);
  } catch {
    throw new Error(`Invalid URL for ${key}: "${value}"`);
  }
  return value;
}

// Parses and validates required server, database, auth, and SMTP environment variables at startup.
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const nodeEnv = source.NODE_ENV?.trim() || 'development';
  if (!VALID_NODE_ENVS.has(nodeEnv)) {
    throw new Error(`Invalid NODE_ENV: "${nodeEnv}"`);
  }

  const logLevel = source.LOG_LEVEL?.trim() || (nodeEnv === 'development' ? 'debug' : 'info');
  if (!VALID_LOG_LEVELS.has(logLevel)) {
    throw new Error(`Invalid LOG_LEVEL: "${logLevel}"`);
  }

  const authSecret = requireString(source, 'BETTER_AUTH_SECRET');
  if (authSecret.length < 32) {
    throw new Error('BETTER_AUTH_SECRET must be at least 32 characters long.');
  }

  const smtpSecureRaw = source.SMTP_SECURE?.trim().toLowerCase() ?? 'false';
  if (smtpSecureRaw !== 'true' && smtpSecureRaw !== 'false') {
    throw new Error(`Invalid boolean for SMTP_SECURE: "${smtpSecureRaw}"`);
  }

  return {
    NODE_ENV: nodeEnv as Env['NODE_ENV'],
    API_PORT: parsePort(source, 'API_PORT', 3000),
    WEB_ORIGIN: parseUrl(source, 'WEB_ORIGIN'),
    LOG_LEVEL: logLevel as Env['LOG_LEVEL'],
    DATABASE_URL: parseUrl(source, 'DATABASE_URL'),
    DATABASE_URL_TEST: source.DATABASE_URL_TEST?.trim() || undefined,
    BETTER_AUTH_SECRET: authSecret,
    BETTER_AUTH_URL: parseUrl(source, 'BETTER_AUTH_URL'),
    SMTP_HOST: requireString(source, 'SMTP_HOST'),
    SMTP_PORT: parsePort(source, 'SMTP_PORT', 1025),
    SMTP_SECURE: smtpSecureRaw === 'true',
    SMTP_USER: source.SMTP_USER?.trim() ?? '',
    SMTP_PASS: source.SMTP_PASS?.trim() ?? '',
    SMTP_FROM: requireString(source, 'SMTP_FROM'),
  };
}
