// Check 2: tenant B can neither read, change nor be told about tenant A's records.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { NotificationDto } from '../../src/contracts/notifications';
import type { RequestDto } from '../../src/contracts/requests';
import { ownerDb, resetDb } from '../../src/kernel/testing';
import { happyPathFlow } from './flows';
import { type App, type Client, allNotificationRows, requestRow, startApp } from './helpers';

let app: App;
let c: Client;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c } = await startApp());
});
afterEach(() => app.close());

describe('2. Cross-tenant denials', () => {
  test('read: manager-b gets 404 on A-101 and no tenant A rows from the list', async () => {
    const one = await c.get('manager-b', '/requests/A-101');
    expect(one.status).toBe(404);

    const list = await c.get<RequestDto[]>('manager-b', '/requests');
    expect(list.status).toBe(200);
    expect(list.body).toEqual([]); // tenant B has no requests, so any row here is a leak
  });

  test('write: manager-b approve, reject and clarify on A-101 give 404 and change nothing', async () => {
    const approve = await c.post('manager-b', '/requests/A-101/approve');
    expect(approve.status).toBe(404);
    const reject = await c.post('manager-b', '/requests/A-101/reject');
    expect(reject.status).toBe(404);
    const clarify = await c.post('manager-b', '/requests/A-101/clarify', { offset: '-05:00' });
    expect(clarify.status).toBe(404);

    const row = await requestRow('A-101');
    expect(row?.status).toBe('pending');
    expect(row?.offset).toBeNull();
    expect(row?.utc).toBeNull();
    expect(row?.decidedBy).toBeNull();
    expect(await ownerDb.notification.count()).toBe(0);
  });

  test('write: staff-a creating at B1 gives 404 and creates nothing', async () => {
    const before = await ownerDb.request.count();
    const res = await c.post('staff-a', '/requests', { location: 'B1', local_time: '2026-11-03 19:00' });
    expect(res.status).toBe(404);
    expect(await ownerDb.request.count()).toBe(before);
  });

  test('write: a create body claiming tenant B gives 400 and creates nothing', async () => {
    const before = await ownerDb.request.count();
    const res = await c.post('staff-a', '/requests', { location: 'A1', local_time: '2026-11-03 19:00', tenant: 'B' });
    expect(res.status).toBe(400);
    expect(await ownerDb.request.count()).toBe(before);
  });

  test('notification: manager-b sees no tenant A notifications, cannot retry one, and was never a recipient', async () => {
    const { requestId } = await happyPathFlow(c);
    const tenantARows = (await allNotificationRows()).filter((r) => r.tenantId === 'A');
    expect(tenantARows).toHaveLength(2);

    const list = await c.get<NotificationDto[]>('manager-b', '/notifications');
    expect(list.status).toBe(200);
    expect(list.body).toEqual([]);

    for (const row of tenantARows) {
      const retry = await c.post('manager-b', `/notifications/${row.id}/retry`);
      expect(retry.status).toBe(404);
    }
    const after = await allNotificationRows();
    expect(after.map((r) => [r.id, r.status, r.attempts])).toEqual(
      tenantARows.map((r) => [r.id, r.status, r.attempts]),
    );

    const toManagerB = after.filter((r) => r.recipientId === 'manager-b');
    expect(toManagerB).toEqual([]);
    expect(after.filter((r) => r.requestId === requestId).map((r) => r.tenantId)).toEqual(['A', 'A']);
  });
});
