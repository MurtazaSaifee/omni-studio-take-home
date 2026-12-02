// Check 7: approving twice is safe and tells nobody a second time.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { DecideResult } from '../../src/contracts/requests';
import { resetDb } from '../../src/kernel/testing';
import { createAt } from './flows';
import { type App, type Client, allNotificationRows, rowSummary, sortSummaries, startApp } from './helpers';

let app: App;
let c: Client;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c } = await startApp());
});
afterEach(() => app.close());

describe('7. Repeated approval sends nothing', () => {
  test('a second identical approve gives 200 repeated true and adds no notification rows', async () => {
    const created = await createAt(c, 'staff-a', 'A1', '2026-11-03 19:00');
    expect(created.status).toBe(201);
    const id = created.body.id;

    const first = await c.post<DecideResult>('manager-a1', `/requests/${id}/approve`);
    expect(first.status).toBe(200);
    expect(first.body.repeated).toBe(false);
    expect(first.body.request.status).toBe('approved');

    const rowsAfterFirst = (await allNotificationRows()).map((r) => ({ id: r.id, ...rowSummary(r) }));
    expect(sortSummaries(rowsAfterFirst.map(({ id: _id, ...rest }) => rest))).toEqual(
      sortSummaries([
        {
          tenantId: 'A',
          kind: 'approval_needed',
          recipientId: 'manager-a1',
          requestId: id,
          locationId: 'A1',
          status: 'delivered',
          reason: null,
          attempts: 1,
        },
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
      ]),
    );

    const second = await c.post<DecideResult>('manager-a1', `/requests/${id}/approve`);
    expect(second.status).toBe(200);
    expect(second.body.repeated).toBe(true);
    expect(second.body.request.status).toBe('approved');
    expect(second.body.request.decided_by).toBe(first.body.request.decided_by);
    expect(second.body.request.decided_at).toBe(first.body.request.decided_at);
    // Same rows, same ids, same status and attempts: nothing was sent or re-sent.
    expect((await allNotificationRows()).map((r) => ({ id: r.id, ...rowSummary(r) }))).toEqual(rowsAfterFirst);
  });
});
