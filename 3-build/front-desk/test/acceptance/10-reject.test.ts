// Reject: tells only the requester, and a rejected request can no longer be approved.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { DecideResult } from '../../src/contracts/requests';
import { resetDb } from '../../src/kernel/testing';
import { createAt } from './flows';
import { type App, type Client, allNotificationRows, requestRow, rowSummary, sortSummaries, startApp } from './helpers';

let app: App;
let c: Client;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c } = await startApp());
});
afterEach(() => app.close());

describe('10. Reject flow', () => {
  test('manager-a1 rejects, only staff-a gets a status update, and a later approve is 409 not_pending', async () => {
    const created = await createAt(c, 'staff-a', 'A1', '2026-11-03 19:00');
    expect(created.status).toBe(201);
    const id = created.body.id;

    const rejected = await c.post<DecideResult>('manager-a1', `/requests/${id}/reject`);
    expect(rejected.status).toBe(200);
    expect(rejected.body.repeated).toBe(false);
    expect(rejected.body.request.id).toBe(id);
    expect(rejected.body.request.status).toBe('rejected');
    expect(rejected.body.request.decided_by).toBe('manager-a1');

    const rowsAfterReject = await allNotificationRows();
    expect(sortSummaries(rowsAfterReject.map(rowSummary))).toEqual(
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

    const approve = await c.post('manager-a1', `/requests/${id}/approve`);
    expect(approve.status).toBe(409);
    expect(approve.body.error).toBe('not_pending');

    const row = await requestRow(id);
    expect(row?.status).toBe('rejected');
    expect(row?.decidedBy).toBe('manager-a1');
    expect(row?.decidedAt?.toISOString()).toBe(rejected.body.request.decided_at);
    expect(await allNotificationRows()).toEqual(rowsAfterReject);
  });
});
