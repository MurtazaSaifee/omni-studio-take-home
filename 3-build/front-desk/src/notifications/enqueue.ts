import type { Prisma } from '@prisma/client';
import type { RequestEvent } from '../contracts/notifications';
import type { Tx } from '../kernel/db';
import { reference } from '../kernel/reference';
import { approvalNeededMessage, statusUpdateMessage } from './templates';

// WP-09. Runs inside the caller's transaction; every write goes through tx.
// Recipients come only from tenant, location and role (managers) or the requester.
export async function enqueueForEvent(tx: Tx, event: RequestEvent): Promise<string[]> {
  const rows = await rowsFor(tx, event);
  if (rows.length === 0) return [];
  // skipDuplicates (ON CONFLICT DO NOTHING) keeps a repeated event from inserting twice
  // without raising a unique-key error, which would abort the caller's transaction.
  const inserted = await tx.notification.createManyAndReturn({
    data: rows,
    skipDuplicates: true,
    select: { id: true },
  });
  return inserted.map((r) => r.id);
}

type Row = Prisma.NotificationCreateManyInput;

// created and clarified both mean the request can now be decided, so both alert the managers.
// The event type is the key segment, so a clarified alert never collides with a created one.
function rowsFor(tx: Tx, event: RequestEvent): Promise<Row[]> {
  switch (event.type) {
    case 'created':
    case 'clarified':
      return approvalRows(tx, event);
    case 'decided':
      return statusRows(tx, event);
  }
}

function row(event: RequestEvent, eventKey: string, recipientId: string, kind: Row['kind'], message: string): Row {
  return {
    tenantId: event.tenantId,
    key: `${event.requestId}:${eventKey}:${recipientId}`,
    kind,
    recipientId,
    requestId: event.requestId,
    locationId: event.locationId,
    message,
    status: 'pending',
    attempts: 0,
  };
}

async function approvalRows(tx: Tx, event: RequestEvent): Promise<Row[]> {
  // Through tx: the caller already holds a pool connection, so a second one can deadlock the pool.
  const managers = await reference.managersFor(event.tenantId, event.locationId, tx);
  const message = approvalNeededMessage(event);
  return managers.map((m) => row(event, event.type, m.id, 'approval_needed', message));
}

async function statusRows(tx: Tx, event: RequestEvent): Promise<Row[]> {
  if (event.status !== 'approved' && event.status !== 'rejected') {
    throw new Error('decided event must carry status approved or rejected');
  }
  // A decision makes any undelivered approval alert for this request stale.
  await tx.notification.updateMany({
    where: {
      tenantId: event.tenantId,
      requestId: event.requestId,
      kind: 'approval_needed',
      status: { in: ['pending', 'failed'] },
    },
    data: { status: 'superseded' },
  });
  return [row(event, `decided:${event.status}`, event.requesterId, 'status_update', statusUpdateMessage(event))];
}
