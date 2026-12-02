// Check 3: staff may create and view, never approve, even their own request.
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

describe('3. Staff cannot approve', () => {
  test('staff-a approving their own pending request gets 403 and it stays pending', async () => {
    const created = await createAt(c, 'staff-a', 'A1', '2026-11-03 19:00');
    expect(created.status).toBe(201);
    const id = created.body.id;

    const res = await c.post('staff-a', `/requests/${id}/approve`);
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
        recipientId: 'manager-a1',
        requestId: id,
        locationId: 'A1',
        status: 'delivered',
        reason: null,
        attempts: 1,
      },
    ]);
  });

  test('staff-a rejecting their own pending request gets 403 and it stays pending', async () => {
    const created = await createAt(c, 'staff-a', 'A1', '2026-11-03 19:00');
    expect(created.status).toBe(201);
    const id = created.body.id;

    const res = await c.post('staff-a', `/requests/${id}/reject`);
    expect(res.status).toBe(403);

    const row = await requestRow(id);
    expect(row?.status).toBe('pending');
    expect(row?.decidedBy).toBeNull();
    expect(row?.decidedAt).toBeNull();
    expect((await allNotificationRows()).map(rowSummary)).toEqual([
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
    ]);
  });
});
