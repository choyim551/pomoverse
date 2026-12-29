import { and, isNotNull, lte } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { Database } from '../db/client.ts';
import { user } from '../db/schema/index.ts';

export const ACCOUNT_DELETION_GRACE_DAYS = 30;
export const ACCOUNT_DELETION_GRACE_MS = ACCOUNT_DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000;
const DEFAULT_PURGE_INTERVAL_MS = 60 * 60 * 1000;

// Permanently deletes accounts whose 30-day pending-deletion grace period has elapsed.
export async function purgeExpiredAccounts(
  db: Database,
  logger: Logger,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - ACCOUNT_DELETION_GRACE_MS);

  const deleted = await db
    .delete(user)
    .where(and(isNotNull(user.deletionRequestedAt), lte(user.deletionRequestedAt, cutoff)))
    .returning({ id: user.id });

  if (deleted.length > 0) {
    logger.info({ purgedCount: deleted.length }, 'expired_accounts_purged');
  }

  return deleted.length;
}

// Runs account purge immediately on API startup and on a fixed periodic interval.
export function startAccountPurgeJob(
  db: Database,
  logger: Logger,
  intervalMs: number = DEFAULT_PURGE_INTERVAL_MS,
): () => void {
  const runSafe = async () => {
    try {
      await purgeExpiredAccounts(db, logger);
    } catch (err) {
      logger.error({ err }, 'account_purge_failed');
    }
  };

  void runSafe();
  const timer = setInterval(() => {
    void runSafe();
  }, intervalMs);

  return () => clearInterval(timer);
}
