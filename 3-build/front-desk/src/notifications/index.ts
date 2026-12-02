import type { FastifyPluginAsync } from 'fastify';
import {
  type NotificationsDeps,
  type NotificationsPort,
  SettingsBody,
  type SettingsResponse,
} from '../contracts/notifications';
import { withTenant } from '../kernel/db';
import { type DeliveryLog, defaultDeliveryLog, deliverPending, retry } from './delivery';
import { toDto } from './dto';
import { enqueueForEvent } from './enqueue';

export function createNotifications(deps: { log?: DeliveryLog } = {}): NotificationsPort {
  const log = deps.log ?? defaultDeliveryLog;
  return {
    enqueueForEvent,
    deliverPending: (tenantId, ids) => deliverPending(tenantId, ids, { log }),
  };
}

// Tenant, role and locations come only from request.actor. Permission checks only through policy.
const notifications: FastifyPluginAsync<NotificationsDeps> = async (app, { policy }) => {
  const ref = (row: { tenantId: string; locationId: string; recipientId: string }) => ({
    tenantId: row.tenantId,
    locationId: row.locationId,
    recipientId: row.recipientId,
  });

  app.get('/notifications', async (req) => {
    const actor = req.actor;
    const rows = await withTenant(actor.tenantId, (tx) =>
      tx.notification.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    );
    return rows.filter((row) => policy.canSeeNotification(actor, ref(row))).map(toDto);
  });

  app.post<{ Params: { id: string } }>('/notifications/:id/retry', async (req) => {
    const actor = req.actor;
    const row = await retry(actor.tenantId, req.params.id, (found) => policy.assertCanRetry(actor, ref(found)));
    return toDto(row);
  });

  // Only the actor's own destination. There is no route that changes another user's.
  app.patch('/me/notification-settings', async (req): Promise<SettingsResponse> => {
    const actor = req.actor;
    policy.assertCanEditOwnSettings(actor);
    const { enabled } = SettingsBody.parse(req.body);
    const saved = await withTenant(actor.tenantId, (tx) =>
      tx.notificationDestination.upsert({
        where: { userId: actor.id },
        update: { enabled },
        create: { userId: actor.id, tenantId: actor.tenantId, enabled },
      }),
    );
    return { enabled: saved.enabled };
  });
};

export default notifications;
