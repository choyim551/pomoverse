import { generateRandomString, signJWT } from 'better-auth/crypto';
import { and, count, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import {
  account,
  focusSessions,
  labels,
  presets,
  rewardEvents,
  session,
  tasks,
  timerStates,
  user,
  verification,
} from '../../db/schema/index.ts';
import { ACCOUNT_DELETION_GRACE_MS } from '../../jobs/purge-deleted-accounts.ts';
import { ApiError } from '../../lib/errors.ts';
import type { Mailer } from '../../lib/mailer.ts';
import { EMAIL_VERIFICATION_EXPIRES_IN_SECONDS, type Auth } from '../auth/auth.ts';

export const RESTORE_TOKEN_PREFIX = 'restore-account:';

export interface AccountServiceDeps {
  db: Database;
  auth: Auth;
  mailer?: Mailer;
  baseURL?: string;
}

export interface EmailChangeResult {
  status: 'verification_sent';
  pendingEmail: string;
  expiresAt: string;
}

export interface DeletionPreviewResult {
  sessionsCount: number;
  totalFocusSeconds: number;
  totalXp: string;
  totalCoins: string;
  presetsCount: number;
  labelsCount: number;
  tasksCount: number;
}

export interface DeletionRequestResult {
  deletionRequestedAt: string;
  permanentDeletionAt: string;
}

// Service handling email changes, deletion previews, soft deletion requests, and account restoration.
export function createAccountService(deps: AccountServiceDeps) {
  const { db, auth, mailer } = deps;

  async function verifyUserPassword(userId: string, candidatePassword: string): Promise<void> {
    const [credentialAccount] = await db
      .select({ password: account.password })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, 'credential')));

    if (!credentialAccount?.password) {
      throw new ApiError({
        status: 401,
        code: 'INVALID_PASSWORD',
        message: 'Current password is incorrect.',
      });
    }

    const ctx = await auth.$context;
    const isValid = await ctx.password.verify({
      hash: credentialAccount.password,
      password: candidatePassword,
    });

    if (!isValid) {
      throw new ApiError({
        status: 401,
        code: 'INVALID_PASSWORD',
        message: 'Current password is incorrect.',
      });
    }
  }

  return {
    async requestEmailChange(params: {
      userId: string;
      currentEmail: string;
      currentName: string;
      newEmail: string;
      currentPassword: string;
    }): Promise<EmailChangeResult> {
      const normalizedNewEmail = params.newEmail.trim().toLowerCase();
      const normalizedCurrentEmail = params.currentEmail.trim().toLowerCase();

      await verifyUserPassword(params.userId, params.currentPassword);

      if (normalizedNewEmail === normalizedCurrentEmail) {
        throw new ApiError({
          status: 409,
          code: 'CONFLICT',
          message: 'New email address must be different from your current email address.',
        });
      }

      const [existing] = await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, normalizedNewEmail));

      if (existing) {
        throw new ApiError({
          status: 409,
          code: 'EMAIL_ALREADY_EXISTS',
          message: 'An account with this email already exists.',
        });
      }

      const ctx = await auth.$context;
      const token = await signJWT(
        {
          email: normalizedCurrentEmail,
          updateTo: normalizedNewEmail,
          userId: params.userId,
        },
        ctx.secret,
        EMAIL_VERIFICATION_EXPIRES_IN_SECONDS,
      );

      const baseURL = deps.baseURL ?? ctx.baseURL;
      const verificationUrl = `${baseURL}/verify-email?token=${encodeURIComponent(token)}`;
      const expiresAt = new Date(
        Date.now() + EMAIL_VERIFICATION_EXPIRES_IN_SECONDS * 1000,
      ).toISOString();
      const expiresInMinutes = EMAIL_VERIFICATION_EXPIRES_IN_SECONDS / 60;

      if (mailer) {
        await Promise.all([
          mailer.sendEmailChangeVerification({
            to: normalizedNewEmail,
            name: params.currentName,
            url: verificationUrl,
            expiresInMinutes,
          }),
          mailer.sendEmailChangeNotice({
            to: normalizedCurrentEmail,
            name: params.currentName,
            newEmail: normalizedNewEmail,
            expiresInMinutes,
          }),
        ]);
      }

      return {
        status: 'verification_sent',
        pendingEmail: normalizedNewEmail,
        expiresAt,
      };
    },

    async getDeletionPreview(userId: string): Promise<DeletionPreviewResult> {
      const [[sessionsRow], [focusRow], [rewardsRow], [presetsRow], [labelsRow], [tasksRow]] =
        await Promise.all([
          db.select({ count: count() }).from(focusSessions).where(eq(focusSessions.userId, userId)),
          db
            .select({
              totalSeconds: sql<string>`COALESCE(SUM(${focusSessions.durationSeconds}), 0)::text`,
            })
            .from(focusSessions)
            .where(and(eq(focusSessions.userId, userId), eq(focusSessions.phase, 'focus'))),
          db
            .select({
              totalXp: sql<string>`COALESCE(SUM(${rewardEvents.xp}), 0)::numeric(12,4)::text`,
              totalCoins: sql<string>`COALESCE(SUM(${rewardEvents.coins}), 0)::numeric(12,4)::text`,
            })
            .from(rewardEvents)
            .where(eq(rewardEvents.userId, userId)),
          db.select({ count: count() }).from(presets).where(eq(presets.userId, userId)),
          db.select({ count: count() }).from(labels).where(eq(labels.userId, userId)),
          db
            .select({ count: count() })
            .from(tasks)
            .where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt))),
        ]);

      return {
        sessionsCount: Number(sessionsRow?.count ?? 0),
        totalFocusSeconds: Number.parseInt(focusRow?.totalSeconds ?? '0', 10),
        totalXp: rewardsRow?.totalXp ?? '0.0000',
        totalCoins: rewardsRow?.totalCoins ?? '0.0000',
        presetsCount: Number(presetsRow?.count ?? 0),
        labelsCount: Number(labelsRow?.count ?? 0),
        tasksCount: Number(tasksRow?.count ?? 0),
      };
    },

    async requestDeletion(params: {
      userId: string;
      currentEmail: string;
      currentName: string;
      password: string;
      now?: Date;
    }): Promise<DeletionRequestResult> {
      await verifyUserPassword(params.userId, params.password);

      const now = params.now ?? new Date();
      const permanentDeletionAt = new Date(now.getTime() + ACCOUNT_DELETION_GRACE_MS);
      const restoreToken = generateRandomString(32);

      await db.transaction(async (tx) => {
        await tx
          .update(user)
          .set({ deletionRequestedAt: now, updatedAt: now })
          .where(eq(user.id, params.userId));

        const [timer] = await tx
          .select({
            status: timerStates.status,
            runningSince: timerStates.runningSince,
            accumulatedSeconds: timerStates.accumulatedSeconds,
          })
          .from(timerStates)
          .where(eq(timerStates.userId, params.userId));

        if (timer?.status === 'running' && timer.runningSince) {
          const elapsed = Math.max(
            0,
            Math.floor((now.getTime() - timer.runningSince.getTime()) / 1000),
          );
          await tx
            .update(timerStates)
            .set({
              status: 'paused',
              runningSince: null,
              accumulatedSeconds: timer.accumulatedSeconds + elapsed,
              lastRunningAt: now,
              updatedAt: now,
            })
            .where(eq(timerStates.userId, params.userId));
        }

        await tx.delete(session).where(eq(session.userId, params.userId));

        await tx.insert(verification).values({
          identifier: `${RESTORE_TOKEN_PREFIX}${restoreToken}`,
          value: params.userId,
          expiresAt: permanentDeletionAt,
          createdAt: now,
          updatedAt: now,
        });
      });

      if (mailer) {
        await mailer.sendDeletionRequestedEmail({
          to: params.currentEmail,
          name: params.currentName,
          permanentDeletionAt: permanentDeletionAt.toISOString(),
        });
      }

      return {
        deletionRequestedAt: now.toISOString(),
        permanentDeletionAt: permanentDeletionAt.toISOString(),
      };
    },

    async restoreAccount(
      restoreToken: string,
      now: Date = new Date(),
    ): Promise<{ restored: true }> {
      const identifier = `${RESTORE_TOKEN_PREFIX}${restoreToken}`;

      return db.transaction(async (tx) => {
        const [record] = await tx
          .select()
          .from(verification)
          .where(eq(verification.identifier, identifier));

        if (!record || record.expiresAt.getTime() <= now.getTime()) {
          throw new ApiError({
            status: 401,
            code: 'INVALID_RESTORE_TOKEN',
            message: 'Restore token is invalid or has expired.',
          });
        }

        const [targetUser] = await tx
          .select({ id: user.id, deletionRequestedAt: user.deletionRequestedAt })
          .from(user)
          .where(eq(user.id, record.value));

        if (!targetUser || !targetUser.deletionRequestedAt) {
          throw new ApiError({
            status: 400,
            code: 'ACCOUNT_NOT_PENDING_DELETION',
            message: 'This account is not pending deletion.',
          });
        }

        const deadline = targetUser.deletionRequestedAt.getTime() + ACCOUNT_DELETION_GRACE_MS;
        if (now.getTime() >= deadline) {
          throw new ApiError({
            status: 401,
            code: 'INVALID_RESTORE_TOKEN',
            message: 'The 30-day account restoration window has expired.',
          });
        }

        await tx
          .update(user)
          .set({ deletionRequestedAt: null, updatedAt: now })
          .where(eq(user.id, targetUser.id));

        await tx.delete(verification).where(eq(verification.id, record.id));

        return { restored: true as const };
      });
    },
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
