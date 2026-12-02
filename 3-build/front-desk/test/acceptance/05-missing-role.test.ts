// Check 5: a user with no role is denied everything; no identity at all is 401.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ownerDb, resetDb } from '../../src/kernel/testing';
import { createAt } from './flows';
import { type App, type Client, allNotificationRows, requestRow, startApp } from './helpers';

let app: App;
let c: Client;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c } = await startApp());
});
afterEach(() => app.close());

describe('5. Missing role', () => {
  test('norole-a gets 403 on view, create and approve', async () => {
    const requestsBefore = await ownerDb.request.count();

    const view = await c.get('norole-a', '/requests/A-101');
    expect(view.status).toBe(403);
    const create = await c.post('norole-a', '/requests', { location: 'A1', local_time: '2026-11-03 19:00' });
    expect(create.status).toBe(403);
    const approve = await c.post('norole-a', '/requests/A-101/approve');
    expect(approve.status).toBe(403);

    expect(await ownerDb.request.count()).toBe(requestsBefore);
    expect((await requestRow('A-101'))?.status).toBe('pending');
  });

  test('a request with no x-test-user header gets 401', async () => {
    const res = await c.get(null, '/requests');
    expect(res.status).toBe(401);
  });

  test('norole-a gets 403 on PATCH /me/notification-settings and sees no notifications', async () => {
    // A tenant A alert at A1, norole-a's own location, so an empty list means filtered, not just empty.
    const created = await createAt(c, 'staff-a', 'A1', '2026-11-03 19:00');
    expect(created.status).toBe(201);
    expect(await ownerDb.notification.count()).toBe(1);

    const destBefore = await ownerDb.notificationDestination.findUnique({ where: { userId: 'norole-a' } });
    const patch = await c.patch('norole-a', '/me/notification-settings', { enabled: !destBefore?.enabled });
    expect(patch.status).toBe(403);
    expect(await ownerDb.notificationDestination.findUnique({ where: { userId: 'norole-a' } })).toEqual(destBefore);

    const list = await c.get('norole-a', '/notifications');
    expect(list.status).toBe(200);
    expect(list.body).toEqual([]);
  });

  test('norole-a gets 403 on retry, clarify and reject', async () => {
    const created = await createAt(c, 'staff-a', 'A1', '2026-11-03 19:00');
    expect(created.status).toBe(201);
    const rowsBefore = await allNotificationRows();
    expect(rowsBefore).toHaveLength(1);

    const retry = await c.post('norole-a', `/notifications/${rowsBefore[0]!.id}/retry`);
    expect(retry.status).toBe(403);
    const clarify = await c.post('norole-a', '/requests/A-101/clarify', { offset: '-05:00' });
    expect(clarify.status).toBe(403);
    const reject = await c.post('norole-a', '/requests/A-101/reject');
    expect(reject.status).toBe(403);

    expect(await allNotificationRows()).toEqual(rowsBefore);
    const a101 = await requestRow('A-101');
    expect(a101?.status).toBe('pending');
    expect(a101?.offset).toBeNull();
    expect(a101?.utc).toBeNull();
    expect(a101?.decidedBy).toBeNull();
  });

  test('an unknown user id in x-test-user gets 401', async () => {
    const res = await c.get('nobody-a', '/requests');
    expect(res.status).toBe(401);
    const create = await c.post('nobody-a', '/requests', { location: 'A1', local_time: '2026-11-03 19:00' });
    expect(create.status).toBe(401);
    expect(await ownerDb.request.count()).toBe(1);
  });
});
