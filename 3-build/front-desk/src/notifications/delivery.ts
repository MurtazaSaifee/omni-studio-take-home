import type { Notification } from '@prisma/client';
import { type Tx, withTenant } from '../kernel/db';
import { AppError } from '../kernel/errors';
import { loggerOptions } from '../kernel/logger';

// Local stub delivery: no network, no SMS or email. Sets status and reason only;
// attempts are changed by claims alone.
export async function deliveryStep(tx: Tx, row: Pick<Notification, 'id' | 'recipientId'>) {
  const destination = await tx.notificationDestination.findUnique({ where: { userId: row.recipientId } });
  const data = !destination
    ? { status: 'failed' as const, reason: 'no_destination' }
    : destination.enabled
      ? { status: 'delivered' as const, reason: null }
      : { status: 'failed' as const, reason: 'destination_disabled' };
  return tx.notification.update({ where: { id: row.id }, data });
}

// Only an id and an error code are ever logged: never the message, a body or config.
export interface DeliveryLog {
  error(entry: { notificationId: string; code: string }, msg: string): void;
}

// The kernel exposes logger options, not a logger instance. This default follows them:
// silent when logging is off (tests), one JSON line on stderr otherwise.
// src/app.ts can pass app.log instead through createNotifications({ log }).
export const defaultDeliveryLog: DeliveryLog =
  loggerOptions === false
    ? { error: () => {} }
    : {
        error: (entry, msg) =>
          process.stderr.write(
            `${JSON.stringify({ level: 50, time: Date.now(), msg, notificationId: entry.notificationId, code: entry.code })}\n`,
          ),
      };

type Step = (tx: Tx, row: Pick<Notification, 'id' | 'recipientId'>) => Promise<Notification>;

function errorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') return err.code;
  return err instanceof Error ? err.name : 'unknown';
}

// WP-10. After the caller commits. Each row is claimed (attempts 0 -> 1) and delivered in its
// own transaction, so one failing row cannot roll back the others. A row that throws is marked
// failed / delivery_error and stays retryable. Never touches requests and never throws.
export async function deliverPending(
  tenantId: string,
  ids: string[],
  opts: { log: DeliveryLog; step?: Step },
): Promise<void> {
  const step = opts.step ?? deliveryStep;
  for (const id of new Set(ids)) {
    try {
      await withTenant(tenantId, async (tx) => {
        const [claimed] = await tx.notification.updateManyAndReturn({
          where: { id, status: 'pending', attempts: 0 },
          data: { attempts: 1 },
        });
        if (claimed) await step(tx, claimed);
      });
    } catch (err) {
      opts.log.error({ notificationId: id, code: errorCode(err) }, 'notification delivery failed');
      await markDeliveryError(tenantId, id, opts.log);
    }
  }
}

export async function markDeliveryError(tenantId: string, id: string, log: DeliveryLog) {
  try {
    // Conditional: never overwrite a row that was delivered or superseded meanwhile.
    await withTenant(tenantId, (tx) =>
      tx.notification.updateMany({
        where: { id, status: { in: ['pending', 'failed'] } },
        data: { status: 'failed', reason: 'delivery_error' },
      }),
    );
  } catch (err) {
    log.error({ notificationId: id, code: errorCode(err) }, 'could not mark notification failed');
  }
}

// Retry: claim by moving attempts from the value read to that value + 1, then deliver.
// If another retry claimed first, return the row as it is now.
export async function retry(tenantId: string, id: string, check: (row: Notification) => void): Promise<Notification> {
  return withTenant(tenantId, async (tx) => {
    const row = await tx.notification.findUnique({ where: { id } });
    if (!row) throw new AppError(404, 'not_found', 'notification not found');
    check(row);
    assertRetryable(row);
    const claim = await tx.notification.updateMany({
      where: { id, attempts: row.attempts, status: { in: ['pending', 'failed'] } },
      data: { attempts: row.attempts + 1 },
    });
    if (claim.count === 0) {
      const current = await tx.notification.findUniqueOrThrow({ where: { id } });
      if (current.status === 'superseded') assertRetryable(current);
      return current;
    }
    return deliveryStep(tx, row);
  });
}

function assertRetryable(row: Notification) {
  if (row.status === 'superseded') throw new AppError(409, 'stale', 'notification is superseded');
  if (row.status === 'delivered') throw new AppError(409, 'not_retryable', 'notification is already delivered');
}
