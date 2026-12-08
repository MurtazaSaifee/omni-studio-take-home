// Check 12 (F1): once A-101's time is clarified, the location's managers are told it can be decided.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { NotificationDto, SettingsResponse } from '../../src/contracts/notifications';
import type { DecideResult, RequestDto } from '../../src/contracts/requests';
import { resetDb } from '../../src/kernel/testing';
import { type App, type Client, allNotificationRows, notificationCount, requestRow, rowSummary, startApp } from './helpers';

let app: App;
let c: Client;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c } = await startApp());
});
afterEach(() => app.close());

// A-101 at 01:30 on 2026-11-01 in New York with -05:00 is 06:30 UTC.
const UTC = '2026-11-01T06:30:00.000Z';

// manager-a2 has notifications switched off in the seed, so delivery fails at once.
const failedAlert = {
  tenantId: 'A',
  kind: 'approval_needed',
  recipientId: 'manager-a2',
  requestId: 'A-101',
  locationId: 'A2',
  status: 'failed',
  reason: 'destination_disabled',
  attempts: 1,
};

const clarify = (user: string, payload: unknown = { offset: '-05:00' }) =>
  c.post(user, '/requests/A-101/clarify', payload);

async function expectA101Unresolved() {
  const row = await requestRow('A-101');
  expect(row?.status).toBe('pending');
  expect(row?.timeStatus).toBe('ambiguous');
  expect(row?.offset).toBeNull();
  expect(row?.utc).toBeNull();
}

describe('12. Clarify alerts the location managers', () => {
  test.each(['staff-a', 'manager-a2'])(
    'clarify as %s saves the instant and makes exactly one approval_needed row, for manager-a2',
    async (user) => {
      expect(await notificationCount()).toBe(0);

      const res = await clarify(user);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: 'A-101', status: 'pending', offset: '-05:00', utc: UTC, time_status: 'resolved' });
      const row = await requestRow('A-101');
      expect(row?.utc?.toISOString()).toBe(UTC);
      expect(row?.offset).toBe('-05:00');
      expect(row?.timeStatus).toBe('resolved');

      const rows = await allNotificationRows();
      expect(rows.map(rowSummary)).toEqual([failedAlert]);
      expect(rows.map((r) => r.recipientId)).toEqual(['manager-a2']);
      expect(rows[0]!.message).toBe(
        'Booking change A-101 at A2 for 2026-11-01 01:30 (America/New_York) needs your approval.',
      );
    },
  );

  test('a second clarify is 409 not_clarifiable and makes no row', async () => {
    expect((await clarify('staff-a')).status).toBe(200);
    const before = await allNotificationRows();

    const again = await clarify('manager-a2', { offset: '-04:00' });

    expect(again.status).toBe(409);
    expect(again.body.error).toBe('not_clarifiable');
    expect(await allNotificationRows()).toEqual(before);
    expect((await requestRow('A-101'))?.offset).toBe('-05:00');
  });

  test('two clarifies at the same moment make one set of alerts', async () => {
    const results = await Promise.all([clarify('staff-a'), clarify('manager-a2', { offset: '-04:00' })]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const loser = results.find((r) => r.status === 409)!;
    expect(loser.body.error).toBe('not_clarifiable');
    expect((await allNotificationRows()).map(rowSummary)).toEqual([failedAlert]);
  });

  test.each([
    ['another tenant', 'manager-b', { offset: '-05:00' }, 404],
    ['a manager of another location (A1)', 'manager-a1', { offset: '-05:00' }, 403],
    ['a manager of another location (A3)', 'manager-a3', { offset: '-05:00' }, 403],
    ['a user with no role', 'norole-a', { offset: '-05:00' }, 403],
    ['a malformed offset', 'staff-a', { offset: 'EST' }, 400],
    ['an offset New York does not have at that time', 'staff-a', { offset: '-06:00' }, 422],
    ['no offset', 'staff-a', {}, 400],
  ])('a clarify from %s is refused and makes no row', async (_case, user, payload, status) => {
    const res = await clarify(user, payload);

    expect(res.status).toBe(status);
    expect(await notificationCount()).toBe(0);
    await expectA101Unresolved();
  });

  test('the failed alert is visible to manager-a2, and a retry after enabling delivers the same row without clarifying again', async () => {
    const clarified = await clarify('staff-a');
    expect(clarified.status).toBe(200);

    const seen = await c.get<NotificationDto[]>('manager-a2', '/notifications');
    expect(seen.status).toBe(200);
    expect(seen.body.map((n) => [n.kind, n.recipient, n.request_id, n.location, n.status, n.reason, n.attempts])).toEqual([
      ['approval_needed', 'manager-a2', 'A-101', 'A2', 'failed', 'destination_disabled', 1],
    ]);
    const failed = seen.body[0]!;

    const pending = await c.get<RequestDto>('staff-a', '/requests/A-101');
    expect(pending.body).toMatchObject({ status: 'pending', time_status: 'resolved', offset: '-05:00', utc: UTC });

    const enabled = await c.patch<SettingsResponse>('manager-a2', '/me/notification-settings', { enabled: true });
    expect(enabled.status).toBe(200);
    expect(enabled.body).toEqual({ enabled: true });

    const requestBefore = await requestRow('A-101');
    const retried = await c.post<NotificationDto>('manager-a2', `/notifications/${failed.id}/retry`);

    expect(retried.status).toBe(200);
    expect(retried.body.id).toBe(failed.id);
    expect(retried.body).toMatchObject({ status: 'delivered', reason: null, attempts: 2 });
    expect((await allNotificationRows()).map(rowSummary)).toEqual([
      { ...failedAlert, status: 'delivered', reason: null, attempts: 2 },
    ]);
    expect(await requestRow('A-101')).toEqual(requestBefore);
  });

  test.each([
    ['approve', 'approved'],
    ['reject', 'rejected'],
  ] as const)('a %s before the alert is delivered supersedes it', async (action, status) => {
    expect((await clarify('staff-a')).status).toBe(200);

    const decided = await c.post<DecideResult>('manager-a2', `/requests/A-101/${action}`);

    expect(decided.status).toBe(200);
    expect(decided.body.request.status).toBe(status);
    const alerts = (await allNotificationRows()).filter((r) => r.kind === 'approval_needed').map(rowSummary);
    expect(alerts).toEqual([{ ...failedAlert, status: 'superseded' }]);

    // A superseded alert is not retried into a delivery.
    await c.patch('manager-a2', '/me/notification-settings', { enabled: true });
    const [alert] = (await allNotificationRows()).filter((r) => r.kind === 'approval_needed');
    const retried = await c.post('manager-a2', `/notifications/${alert!.id}/retry`);
    expect(retried.status).toBe(409);
    expect(retried.body.error).toBe('stale');
    expect((await allNotificationRows()).find((r) => r.id === alert!.id)?.status).toBe('superseded');
  });
});
