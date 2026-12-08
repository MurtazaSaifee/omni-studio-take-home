import { beforeEach, expect, test, vi } from 'vitest';
import type { RequestEvent } from '../contracts/notifications';
import { withTenant } from '../kernel/db';
import { reference } from '../kernel/reference';
import { ownerDb, resetDb } from '../kernel/testing';
import { createNotifications } from './index';

const port = createNotifications();

const created = (over: Partial<RequestEvent> = {}): RequestEvent => ({
  type: 'created',
  tenantId: 'A',
  requestId: 'A-200',
  locationId: 'A2',
  requesterId: 'staff-a',
  localTime: '2026-12-05 19:30',
  zone: 'America/New_York',
  status: 'pending',
  ...over,
});

const decided = (status: 'approved' | 'rejected', over: Partial<RequestEvent> = {}): RequestEvent =>
  created({ type: 'decided', status, ...over });

const enqueue = (event: RequestEvent) => withTenant(event.tenantId, (tx) => port.enqueueForEvent(tx, event));

const allRows = () => ownerDb.notification.findMany({ orderBy: [{ createdAt: 'asc' }, { recipientId: 'asc' }] });

beforeEach(async () => {
  await resetDb();
});

test('created at A2 makes exactly one approval_needed row, for manager-a2', async () => {
  const ids = await enqueue(created());
  const rows = await allRows();
  expect(rows).toHaveLength(1);
  expect(ids).toEqual([rows[0]!.id]);
  expect(rows[0]).toMatchObject({
    tenantId: 'A',
    kind: 'approval_needed',
    recipientId: 'manager-a2',
    requestId: 'A-200',
    locationId: 'A2',
    status: 'pending',
    attempts: 0,
    reason: null,
    key: 'A-200:created:manager-a2',
    message: 'Booking change A-200 at A2 for 2026-12-05 19:30 (America/New_York) needs your approval.',
  });
});

test('created at A1 makes exactly one row, for manager-a1', async () => {
  await enqueue(created({ locationId: 'A1', zone: 'Asia/Kolkata' }));
  const rows = await allRows();
  expect(rows.map((r) => [r.kind, r.recipientId])).toEqual([['approval_needed', 'manager-a1']]);
});

test('manager-b never gets a row for a tenant A event', async () => {
  for (const loc of ['A1', 'A2', 'A3']) {
    const id = `A-2${loc}`;
    await enqueue(created({ requestId: id, locationId: loc }));
    await enqueue(decided('approved', { requestId: id, locationId: loc }));
  }
  const rows = await allRows();
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r.tenantId === 'A')).toBe(true);
  expect(rows.map((r) => r.recipientId)).not.toContain('manager-b');
});

test('the same created event enqueued twice makes one row per recipient', async () => {
  const first = await enqueue(created());
  const second = await enqueue(created());
  expect(first).toHaveLength(1);
  expect(second).toEqual([]);
  expect(await allRows()).toHaveLength(1);
});

test('decided:approved makes one status_update for the requester and supersedes undelivered alerts', async () => {
  await enqueue(created());
  const [alert] = await allRows();
  // A failed alert is also undelivered and must be superseded; a delivered one must not change.
  await enqueue(created({ locationId: 'A1' }));
  await ownerDb.notification.update({ where: { id: alert!.id }, data: { status: 'failed', reason: 'destination_disabled' } });
  await ownerDb.notification.updateMany({ where: { recipientId: 'manager-a1' }, data: { status: 'delivered' } });

  const ids = await enqueue(decided('approved'));

  const rows = await allRows();
  const updates = rows.filter((r) => r.kind === 'status_update');
  expect(updates).toHaveLength(1);
  expect(ids).toEqual([updates[0]!.id]);
  expect(updates[0]).toMatchObject({
    recipientId: 'staff-a',
    requestId: 'A-200',
    status: 'pending',
    attempts: 0,
    key: 'A-200:decided:approved:staff-a',
    message: 'Your booking change A-200 was approved.',
  });
  const byRecipient = Object.fromEntries(rows.filter((r) => r.kind === 'approval_needed').map((r) => [r.recipientId, r.status]));
  expect(byRecipient).toEqual({ 'manager-a2': 'superseded', 'manager-a1': 'delivered' });
});

test('decided supersedes only that request\'s alerts', async () => {
  await enqueue(created());
  await enqueue(created({ requestId: 'A-201' }));
  await enqueue(decided('rejected'));
  const rows = await allRows();
  const other = rows.find((r) => r.requestId === 'A-201');
  expect(other?.status).toBe('pending');
  const update = rows.find((r) => r.kind === 'status_update');
  expect(update?.message).toBe('Your booking change A-200 was rejected.');
});

test('a repeated decided event inserts nothing', async () => {
  await enqueue(decided('approved'));
  expect(await enqueue(decided('approved'))).toEqual([]);
  expect(await allRows()).toHaveLength(1);
});

test('rows are written through the caller transaction and roll back with it', async () => {
  await expect(
    withTenant('A', async (tx) => {
      await port.enqueueForEvent(tx, created());
      throw new Error('caller failed');
    }),
  ).rejects.toThrow('caller failed');
  expect(await allRows()).toHaveLength(0);
});

test('managers are looked up through the caller transaction, not a second pool connection', async () => {
  const spy = vi.spyOn(reference, 'managersFor');
  try {
    await withTenant('A', async (tx) => {
      await port.enqueueForEvent(tx, created());
      expect(spy).toHaveBeenCalledWith('A', 'A2', tx);
    });
  } finally {
    spy.mockRestore();
  }
});

test('many creates in parallel transactions all succeed (no pool deadlock)', async () => {
  const ids = Array.from({ length: 60 }, (_, i) => `A-${300 + i}`);
  const results = await Promise.allSettled(ids.map((requestId) => enqueue(created({ requestId }))));
  expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
  expect(await allRows()).toHaveLength(ids.length);
}, 60_000);

const clarified = (over: Partial<RequestEvent> = {}): RequestEvent => created({ type: 'clarified', ...over });

test('clarified at A2 makes exactly one approval_needed row, for manager-a2, with its own key', async () => {
  const ids = await enqueue(clarified());
  const rows = await allRows();
  expect(rows).toHaveLength(1);
  expect(ids).toEqual([rows[0]!.id]);
  expect(rows[0]).toMatchObject({
    tenantId: 'A',
    kind: 'approval_needed',
    recipientId: 'manager-a2',
    requestId: 'A-200',
    locationId: 'A2',
    status: 'pending',
    attempts: 0,
    reason: null,
    key: 'A-200:clarified:manager-a2',
    message: 'Booking change A-200 at A2 for 2026-12-05 19:30 (America/New_York) needs your approval.',
  });
});

test('clarified goes only to the managers of that tenant and location', async () => {
  await enqueue(clarified({ requestId: 'A-201', locationId: 'A1', zone: 'Asia/Kolkata' }));
  await enqueue(clarified({ requestId: 'A-203', locationId: 'A3' }));
  const rows = await allRows();
  expect(rows.map((r) => [r.requestId, r.kind, r.recipientId]).sort()).toEqual([
    ['A-201', 'approval_needed', 'manager-a1'],
    ['A-203', 'approval_needed', 'manager-a3'],
  ]);
});

test('the same clarified event enqueued twice makes one row per recipient', async () => {
  expect(await enqueue(clarified())).toHaveLength(1);
  expect(await enqueue(clarified())).toEqual([]);
  expect(await allRows()).toHaveLength(1);
});

test('decided supersedes an undelivered clarified alert', async () => {
  await enqueue(clarified());
  await enqueue(decided('approved'));
  const rows = await allRows();
  expect(rows.map((r) => [r.kind, r.recipientId, r.status])).toEqual([
    ['approval_needed', 'manager-a2', 'superseded'],
    ['status_update', 'staff-a', 'pending'],
  ]);
});
