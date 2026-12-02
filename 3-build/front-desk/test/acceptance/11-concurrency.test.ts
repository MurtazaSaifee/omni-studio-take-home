// Concurrency: racing decisions decide once, and parallel creates neither collide nor deadlock.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { RequestDto } from '../../src/contracts/requests';
import { ownerDb, resetDb } from '../../src/kernel/testing';
import { createAt } from './flows';
import { type App, type Client, allNotificationRows, requestRow, rowSummary, startApp } from './helpers';

let app: App;
let c: Client;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c } = await startApp());
});
afterEach(() => app.close());

describe('11. Concurrency', () => {
  test('approve and reject sent in parallel give exactly one 200 and one 409, and exactly one status update', async () => {
    const created = await createAt(c, 'staff-a', 'A1', '2026-11-03 19:00');
    expect(created.status).toBe(201);
    const id = created.body.id;

    const [approve, reject] = await Promise.all([
      c.post('manager-a1', `/requests/${id}/approve`),
      c.post('manager-a1', `/requests/${id}/reject`),
    ]);
    expect([approve.status, reject.status].sort()).toEqual([200, 409]);
    const [winner, loser] = approve.status === 200 ? [approve, reject] : [reject, approve];
    expect(winner.body.repeated).toBe(false);
    expect(loser.body.error).toBe('not_pending');

    const finalStatus = winner === approve ? 'approved' : 'rejected';
    expect(winner.body.request.status).toBe(finalStatus);
    expect((await requestRow(id))?.status).toBe(finalStatus);

    const statusUpdates = (await allNotificationRows()).filter((r) => r.kind === 'status_update').map(rowSummary);
    expect(statusUpdates).toEqual([
      {
        tenantId: 'A',
        kind: 'status_update',
        recipientId: 'staff-a',
        requestId: id,
        locationId: 'A1',
        status: 'delivered',
        reason: null,
        attempts: 1,
      },
    ]);
    expect(await ownerDb.notification.count()).toBe(2); // plus the one approval alert from the create
  });

  test('30 parallel creates at A1 all return 201 with unique ids', async () => {
    const before = await ownerDb.request.count();
    const results = await Promise.all(
      Array.from({ length: 30 }, () => createAt(c, 'staff-a', 'A1', '2026-11-03 19:00')),
    );
    expect(results.map((r) => r.status)).toEqual(Array(30).fill(201));
    const ids = results.map((r) => (r.body as RequestDto).id);
    expect(new Set(ids).size).toBe(30);
    expect(await ownerDb.request.count()).toBe(before + 30);

    // One approval alert per request, each to manager-a1 only.
    const alerts = (await allNotificationRows()).map((r) => [r.kind, r.recipientId, r.requestId]);
    expect(alerts.sort()).toEqual(ids.map((rid) => ['approval_needed', 'manager-a1', rid]).sort());
  });
});
