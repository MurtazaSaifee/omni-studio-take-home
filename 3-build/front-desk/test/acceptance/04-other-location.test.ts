// Check 4: a manager approves only at their assigned locations.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { resetDb } from '../../src/kernel/testing';
import { createAt } from './flows';
import { type App, type Client, allNotificationRows, requestRow, rowSummary, startApp } from './helpers';

let app: App;
let c: Client;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c } = await startApp());
});
afterEach(() => app.close());

describe('4. Manager cannot approve another location', () => {
  test('manager-a1 approving a pending A2 request gets 403 and it stays pending', async () => {
    const created = await createAt(c, 'staff-a', 'A2', '2026-11-03 19:00');
    expect(created.status).toBe(201);
    const id = created.body.id;

    const res = await c.post('manager-a1', `/requests/${id}/approve`);
    expect(res.status).toBe(403);

    const row = await requestRow(id);
    expect(row?.status).toBe('pending');
    expect(row?.decidedBy).toBeNull();
    expect(row?.decidedAt).toBeNull();
    // Exactly the approval alert from the create: no status update, no extra alert.
    expect((await allNotificationRows()).map(rowSummary)).toEqual([
      {
        tenantId: 'A',
        kind: 'approval_needed',
        recipientId: 'manager-a2',
        requestId: id,
        locationId: 'A2',
        status: 'failed',
        reason: 'destination_disabled',
        attempts: 1,
      },
    ]);
  });

  test('manager-a1 rejecting a pending A2 request gets 403 and it stays pending', async () => {
    const created = await createAt(c, 'staff-a', 'A2', '2026-11-03 19:00');
    expect(created.status).toBe(201);
    const id = created.body.id;

    const res = await c.post('manager-a1', `/requests/${id}/reject`);
    expect(res.status).toBe(403);

    const row = await requestRow(id);
    expect(row?.status).toBe('pending');
    expect(row?.decidedBy).toBeNull();
    expect(row?.decidedAt).toBeNull();
    expect((await allNotificationRows()).map(rowSummary)).toEqual([
      {
        tenantId: 'A',
        kind: 'approval_needed',
        recipientId: 'manager-a2',
        requestId: id,
        locationId: 'A2',
        status: 'failed',
        reason: 'destination_disabled',
        attempts: 1,
      },
    ]);
  });
});
