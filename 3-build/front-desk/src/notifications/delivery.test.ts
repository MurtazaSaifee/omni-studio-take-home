import { beforeEach, describe, expect, test } from 'vitest';
import type { RequestEvent } from '../contracts/notifications';
import { withTenant } from '../kernel/db';
import { ownerDb, resetDb } from '../kernel/testing';
import { type DeliveryLog, deliverPending, deliveryStep, markDeliveryError, retry } from './delivery';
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

const enqueue = (event: RequestEvent) => withTenant(event.tenantId, (tx) => port.enqueueForEvent(tx, event));
const row = (id: string) => ownerDb.notification.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetDb();
});

test('deliverPending to manager-a2 (destination disabled) fails with destination_disabled after one attempt', async () => {
  const [id] = await enqueue(created());
  await port.deliverPending('A', [id!]);
  expect(await row(id!)).toMatchObject({
    recipientId: 'manager-a2',
    status: 'failed',
    reason: 'destination_disabled',
    attempts: 1,
  });
});

test('a recipient with no destination row fails with no_destination', async () => {
  const [id] = await enqueue(created({ locationId: 'A1' }));
  await ownerDb.notificationDestination.delete({ where: { userId: 'manager-a1' } });
  await port.deliverPending('A', [id!]);
  expect(await row(id!)).toMatchObject({ recipientId: 'manager-a1', status: 'failed', reason: 'no_destination', attempts: 1 });
});

test('deliverPending to manager-a1 (destination enabled) delivers after one attempt', async () => {
  const [id] = await enqueue(created({ locationId: 'A1' }));
  await port.deliverPending('A', [id!]);
  expect(await row(id!)).toMatchObject({ recipientId: 'manager-a1', status: 'delivered', reason: null, attempts: 1 });
});

test('deliverPending claims each row once, even when called twice or concurrently', async () => {
  const [id] = await enqueue(created({ locationId: 'A1' }));
  await Promise.all([port.deliverPending('A', [id!]), port.deliverPending('A', [id!])]);
  await port.deliverPending('A', [id!]);
  expect((await row(id!)).attempts).toBe(1);
});

test('deliverPending skips rows that are no longer pending', async () => {
  const [id] = await enqueue(created({ locationId: 'A1' }));
  await ownerDb.notification.update({ where: { id: id! }, data: { status: 'superseded' } });
  await port.deliverPending('A', [id!]);
  expect(await row(id!)).toMatchObject({ status: 'superseded', attempts: 0 });
});

test('deliverPending in another tenant sees nothing and changes nothing', async () => {
  const [id] = await enqueue(created({ locationId: 'A1' }));
  await port.deliverPending('B', [id!]);
  expect(await row(id!)).toMatchObject({ status: 'pending', attempts: 0 });
});

test('deliverPending never touches requests and never throws', async () => {
  const before = await ownerDb.request.findMany({ orderBy: { id: 'asc' } });
  const [id] = await enqueue(created());
  await expect(port.deliverPending('A', [id!, 'no-such-id'])).resolves.toBeUndefined();
  expect(await ownerDb.request.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
});

describe('one row failing during delivery', () => {
  test('marks only that row failed / delivery_error, keeps the others delivered, logs id and code only', async () => {
    const [good] = await enqueue(created({ locationId: 'A1' }));
    const [bad] = await enqueue(created({ locationId: 'A1', requestId: 'A-201' }));
    const logs: unknown[] = [];
    const log: DeliveryLog = { error: (entry, msg) => logs.push({ entry, msg }) };
    const step: typeof deliveryStep = async (tx, r) => {
      if (r.id === bad) throw Object.assign(new Error('boom with private detail'), { code: 'E_TEST' });
      return deliveryStep(tx, r);
    };

    // The failing row comes first, so a shared transaction would also lose the good row.
    await expect(deliverPending('A', [bad!, good!], { log, step })).resolves.toBeUndefined();

    expect(await row(good!)).toMatchObject({ status: 'delivered', reason: null, attempts: 1 });
    // The claim rolled back with the failed delivery, so attempts is unchanged.
    expect(await row(bad!)).toMatchObject({ status: 'failed', reason: 'delivery_error', attempts: 0 });
    expect(logs).toEqual([{ entry: { notificationId: bad, code: 'E_TEST' }, msg: 'notification delivery failed' }]);
    const logged = JSON.stringify(logs);
    expect(logged).not.toContain('boom');
    expect(logged).not.toContain('Booking change');

    // Still retryable: a retry with the real delivery step delivers it.
    const retried = await retry('A', bad!, () => {});
    expect(retried).toMatchObject({ status: 'delivered', reason: null, attempts: 1 });
  });

  test('marking delivery_error never overwrites a delivered or superseded row', async () => {
    const log: DeliveryLog = { error: () => {} };
    const [delivered] = await enqueue(created({ locationId: 'A1' }));
    const [superseded] = await enqueue(created({ locationId: 'A1', requestId: 'A-201' }));
    await ownerDb.notification.update({ where: { id: delivered! }, data: { status: 'delivered', attempts: 1 } });
    await ownerDb.notification.update({ where: { id: superseded! }, data: { status: 'superseded' } });
    const before = await ownerDb.notification.findMany({ orderBy: { id: 'asc' } });

    await markDeliveryError('A', delivered!, log);
    await markDeliveryError('A', superseded!, log);

    expect(await ownerDb.notification.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
  });
});
