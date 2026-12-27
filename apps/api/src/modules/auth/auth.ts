import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { betterAuth } from 'better-auth';
import { openAPI } from 'better-auth/plugins/open-api';
import { username } from 'better-auth/plugins/username';
import { createDatabase, type Database } from '../../db/client.ts';

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_PATTERN = /^[a-z0-9_.]+$/;

export function isValidUsername(value: string): boolean {
  return value.length >= USERNAME_MIN_LENGTH && USERNAME_PATTERN.test(value);
}

export interface CreateAuthOptions {
  secret?: string;
  baseURL?: string;
  trustedOrigins?: string[];
}

export function createAuth(db: Database, options: CreateAuthOptions = {}) {
  return betterAuth({
    database: drizzleAdapter(db, {
      provider: 'pg',
    }),
    secret: options.secret,
    baseURL: options.baseURL,
    trustedOrigins: options.trustedOrigins,
    emailAndPassword: {
      enabled: true,
    },
    advanced: {
      database: {
        generateId: 'uuid',
      },
    },
    user: {
      additionalFields: {
        deletionRequestedAt: {
          type: 'date',
          required: false,
          input: false,
        },
      },
    },
    plugins: [
      username({
        displayUsername: false,
        minUsernameLength: USERNAME_MIN_LENGTH,
        usernameNormalization: false,
        usernameValidator: isValidUsername,
        immutableUsername: true,
      }),
      openAPI({
        disableDefaultReference: true,
      }),
    ],
  });
}

// Exported for the Better Auth CLI (`bun x auth@1.7.32 generate`).
const cliDatabaseUrl = process.env.DATABASE_URL;
export const auth = createAuth(
  cliDatabaseUrl ? createDatabase(cliDatabaseUrl).db : ({} as Database),
  {
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL,
  },
);
