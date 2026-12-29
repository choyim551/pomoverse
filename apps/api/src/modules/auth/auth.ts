import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, betterAuth } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';
import { openAPI } from 'better-auth/plugins/open-api';
import { username } from 'better-auth/plugins/username';
import { createDatabase, type Database } from '../../db/client.ts';

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_PATTERN = /^[a-z0-9_.]+$/;
export const MIN_PASSWORD_LENGTH = 8;
export const SESSION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 30;
export const SESSION_UPDATE_AGE_SECONDS = 60 * 15;
export const EMAIL_VERIFICATION_EXPIRES_IN_SECONDS = 60 * 30;
export const PASSWORD_RESET_EXPIRES_IN_SECONDS = 60 * 5;
export const SIGN_IN_RATE_LIMIT_WINDOW_SECONDS = 60;
export const SIGN_IN_RATE_LIMIT_MAX_ATTEMPTS = 5;

// Validates lowercase usernames containing letters, digits, underscores, or dots (min 3 chars).
export function isValidUsername(value: string): boolean {
  return value.length >= USERNAME_MIN_LENGTH && USERNAME_PATTERN.test(value);
}

export interface CreateAuthOptions {
  secret?: string;
  baseURL?: string;
  trustedOrigins?: string[];
  sendVerificationEmail?: (params: {
    user: { email: string; name: string };
    url: string;
    token: string;
  }) => Promise<void>;
  sendResetPassword?: (params: {
    user: { email: string; name: string };
    url: string;
    token: string;
  }) => Promise<void>;
}

// Configures Better Auth with Pomoverse session, verification, rate-limit, and sign-up/sign-in rules.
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
      autoSignIn: false,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      requireEmailVerification: true,
      resetPasswordTokenExpiresIn: PASSWORD_RESET_EXPIRES_IN_SECONDS,
      revokeSessionsOnPasswordReset: true,
      ...(options.sendResetPassword
        ? {
            sendResetPassword: async ({ user, url, token }) => {
              await options.sendResetPassword?.({ user, url, token });
            },
          }
        : {}),
    },
    emailVerification: {
      expiresIn: EMAIL_VERIFICATION_EXPIRES_IN_SECONDS,
      sendOnSignUp: true,
      sendOnSignIn: true,
      ...(options.sendVerificationEmail
        ? {
            sendVerificationEmail: async ({ user, url, token }) => {
              await options.sendVerificationEmail?.({ user, url, token });
            },
          }
        : {}),
    },
    session: {
      expiresIn: SESSION_EXPIRES_IN_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
    },
    rateLimit: {
      enabled: true,
      storage: 'memory',
      customRules: {
        '/sign-in/email': {
          window: SIGN_IN_RATE_LIMIT_WINDOW_SECONDS,
          max: SIGN_IN_RATE_LIMIT_MAX_ATTEMPTS,
        },
        '/sign-in/username': {
          window: SIGN_IN_RATE_LIMIT_WINDOW_SECONDS,
          max: SIGN_IN_RATE_LIMIT_MAX_ATTEMPTS,
        },
      },
    },
    // Enforces sign-up rules and always revokes other sessions on password change (FR-001, FR-019).
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/change-password' && ctx.body && typeof ctx.body === 'object') {
          (ctx.body as { revokeOtherSessions?: boolean }).revokeOtherSessions = true;
          return;
        }

        if (ctx.path !== '/sign-up/email') return;
        const body = ctx.body as { username?: unknown; email?: unknown } | undefined;
        const rawUsername = body?.username;
        if (typeof rawUsername !== 'string' || rawUsername.trim().length === 0) {
          throw new APIError('BAD_REQUEST', {
            code: 'USERNAME_REQUIRED',
            message: 'Username is required.',
          });
        }

        const rawEmail = body?.email;
        if (typeof rawEmail === 'string' && rawEmail.trim().length > 0) {
          const existingByEmail = await ctx.context.adapter.findOne<{ id: string }>({
            model: 'user',
            where: [{ field: 'email', value: rawEmail.toLowerCase() }],
          });
          if (existingByEmail) {
            throw new APIError('CONFLICT', {
              code: 'EMAIL_ALREADY_EXISTS',
              message: 'An account with this email already exists.',
            });
          }
        }

        const existingByUsername = await ctx.context.adapter.findOne<{ id: string }>({
          model: 'user',
          where: [{ field: 'username', value: rawUsername }],
        });
        if (existingByUsername) {
          throw new APIError('CONFLICT', {
            code: 'USERNAME_IS_ALREADY_TAKEN',
            message: 'Username is already taken. Please try another.',
          });
        }
      }),
    },
    // Blocks session creation for accounts scheduled for deletion (FR-020).
    databaseHooks: {
      session: {
        create: {
          before: async (sessionData, context) => {
            const existingUser = await context?.context.adapter.findOne<{
              id: string;
              deletionRequestedAt?: Date | string | null;
            }>({
              model: 'user',
              where: [{ field: 'id', value: sessionData.userId }],
            });

            if (existingUser?.deletionRequestedAt) {
              throw new APIError('FORBIDDEN', {
                code: 'ACCOUNT_PENDING_DELETION',
                message: 'Account is pending deletion. Restore your account to sign in.',
              });
            }

            return { data: sessionData };
          },
        },
      },
    },
    advanced: {
      disableOriginCheck: false,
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

export type Auth = ReturnType<typeof createAuth>;

// Exported for the Better Auth CLI (`bun x auth@1.7.32 generate`) and OpenAPI loader.
const cliDatabaseUrl = process.env.DATABASE_URL;
export const auth = createAuth(
  cliDatabaseUrl ? createDatabase(cliDatabaseUrl).db : ({} as Database),
  {
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL,
    trustedOrigins: process.env.WEB_ORIGIN ? [process.env.WEB_ORIGIN] : undefined,
  },
);
