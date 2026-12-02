// The flows of checks 1, 6 and 8, with their assertions. Check 9 runs them again through a log-capturing app.
import { expect } from 'vitest';
import type { NotificationDto, SettingsResponse } from '../../src/contracts/notifications';
import type { DecideResult, RequestDto } from '../../src/contracts/requests';
import { ownerDb } from '../../src/kernel/testing';
import { type Client, allNotificationRows, notificationCount, requestRow, rowSummary, sortSummaries } from './helpers';

// The request fields the client rules fix. id and created_at vary per run.
function requestFields(r: RequestDto) {
  return {
    location: r.location,
    requester: r.requester,
    status: r.status,
    local_time: r.local_time,
    zone: r.zone,
    offset: r.offset,
    utc: r.utc,
    time_status: r.time_status,
    decided_by: r.decided_by,
  };
}

// The notification fields the client rules fix. id, message and timestamps vary per run.
function notificationFields(n: NotificationDto) {
  return {
    kind: n.kind,
    recipient: n.recipient,
    request_id: n.request_id,
    location: n.location,
    status: n.status,
    reason: n.reason,
    attempts: n.attempts,
  };
}

export async function createAt(c: Client, user: string, location: string, localTime: string) {
  return c.post<RequestDto>(user, '/requests', { location, local_time: localTime });
}

// Check 1. Returns the created request id for later checks.
export async function happyPathFlow(c: Client) {
  const created = await createAt(c, 'staff-a', 'A1', '2026-11-03 19:00');
  expect(created.status).toBe(201);
  expect(requestFields(created.body)).toEqual({
    location: 'A1',
    requester: 'staff-a',
    status: 'pending',
    local_time: '2026-11-03 19:00',
    zone: 'Asia/Kolkata',
    offset: '+05:30',
    utc: '2026-11-03T13:30:00.000Z',
    time_status: 'resolved',
    decided_by: null,
  });
  const id = created.body.id;

  const approved = await c.post<DecideResult>('manager-a1', `/requests/${id}/approve`);
  expect(approved.status).toBe(200);
  expect(approved.body.repeated).toBe(false);
  expect(approved.body.request.id).toBe(id);
  expect(approved.body.request.status).toBe('approved');
  expect(approved.body.request.decided_by).toBe('manager-a1');

  const rows = (await allNotificationRows()).map(rowSummary);
  expect(sortSummaries(rows)).toEqual(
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
  return { requestId: id };
}

// Check 6, end to end: refused while ambiguous, accepted once clarified.
export async function ambiguousTimeFlow(c: Client) {
  const early = await c.post('manager-a2', '/requests/A-101/approve');
  expect(early.status).toBe(409);
  expect(early.body.error).toBe('time_unresolved');
  expect((await requestRow('A-101'))?.status).toBe('pending');

  const requestsBefore = await countRequests();
  const refused = await c.post('staff-a', '/requests', { location: 'A2', local_time: '2026-11-01 01:30' });
  expect(refused.status).toBe(422);
  expect(refused.body.candidates).toEqual(['-04:00', '-05:00']);
  expect(await countRequests()).toBe(requestsBefore);

  const clarified = await c.post<RequestDto>('staff-a', '/requests/A-101/clarify', { offset: '-05:00' });
  expect(clarified.status).toBe(200);
  expect(requestFields(clarified.body)).toEqual({
    location: 'A2',
    requester: 'staff-a',
    status: 'pending',
    local_time: '2026-11-01 01:30',
    zone: 'America/New_York',
    offset: '-05:00',
    utc: '2026-11-01T06:30:00.000Z',
    time_status: 'resolved',
    decided_by: null,
  });

  const approved = await c.post<DecideResult>('manager-a2', '/requests/A-101/approve');
  expect(approved.status).toBe(200);
  expect(approved.body.repeated).toBe(false);
  expect(approved.body.request.status).toBe('approved');
  expect(approved.body.request.decided_by).toBe('manager-a2');
}

function countRequests() {
  return ownerDb.request.count();
}

// Check 8, first half: an approval alert to a disabled destination fails visibly, and a retry delivers it
// without touching the request.
export async function disabledApprovalAlertFlow(c: Client) {
  const created = await createAt(c, 'staff-a', 'A2', '2026-11-03 19:00');
  expect(created.status).toBe(201);
  expect(created.body.utc).toBe('2026-11-04T00:00:00.000Z');
  const id = created.body.id;

  const seen = await c.get<NotificationDto[]>('manager-a2', '/notifications');
  expect(seen.status).toBe(200);
  expect(seen.body.map(notificationFields)).toEqual([
    {
      kind: 'approval_needed',
      recipient: 'manager-a2',
      request_id: id,
      location: 'A2',
      status: 'failed',
      reason: 'destination_disabled',
      attempts: 1,
    },
  ]);
  const failed = seen.body[0]!;

  const enabled = await c.patch<SettingsResponse>('manager-a2', '/me/notification-settings', { enabled: true });
  expect(enabled.status).toBe(200);
  expect(enabled.body).toEqual({ enabled: true });

  const rowsBefore = await notificationCount();
  const retried = await c.post<NotificationDto>('manager-a2', `/notifications/${failed.id}/retry`);
  expect(retried.status).toBe(200);
  expect(retried.body.id).toBe(failed.id);
  expect(notificationFields(retried.body)).toEqual({
    ...notificationFields(failed),
    status: 'delivered',
    reason: null,
    attempts: 2,
  });
  expect(await notificationCount()).toBe(rowsBefore);

  const after = await c.get<RequestDto>('staff-a', `/requests/${id}`);
  expect(after.status).toBe(200);
  expect(after.body.status).toBe('pending');
  expect(after.body.utc).toBe(created.body.utc);
  expect(after.body.decided_by).toBeNull();
  expect(after.body.decided_at).toBeNull();
}

// Check 8, second half: a status update to a disabled destination fails visibly, and a retry delivers it
// without repeating the decision.
export async function disabledStatusUpdateFlow(c: Client) {
  const disabled = await c.patch<SettingsResponse>('staff-a', '/me/notification-settings', { enabled: false });
  expect(disabled.status).toBe(200);
  expect(disabled.body).toEqual({ enabled: false });

  const created = await createAt(c, 'staff-a', 'A1', '2026-11-03 19:00');
  expect(created.status).toBe(201);
  const id = created.body.id;

  const approved = await c.post<DecideResult>('manager-a1', `/requests/${id}/approve`);
  expect(approved.status).toBe(200);
  expect(approved.body.request.status).toBe('approved');

  const statusRows = (await allNotificationRows())
    .filter((r) => r.requestId === id && r.kind === 'status_update')
    .map(rowSummary);
  expect(statusRows).toEqual([
    {
      tenantId: 'A',
      kind: 'status_update',
      recipientId: 'staff-a',
      requestId: id,
      locationId: 'A1',
      status: 'failed',
      reason: 'destination_disabled',
      attempts: 1,
    },
  ]);

  const seen = await c.get<NotificationDto[]>('staff-a', '/notifications');
  expect(seen.status).toBe(200);
  // staff-a's whole list: only their own status update, never a manager's approval alert.
  const mine = seen.body;
  expect(mine.map(notificationFields)).toEqual([
    {
      kind: 'status_update',
      recipient: 'staff-a',
      request_id: id,
      location: 'A1',
      status: 'failed',
      reason: 'destination_disabled',
      attempts: 1,
    },
  ]);
  const failed = mine[0]!;

  const enabled = await c.patch<SettingsResponse>('staff-a', '/me/notification-settings', { enabled: true });
  expect(enabled.status).toBe(200);
  expect(enabled.body).toEqual({ enabled: true });

  const rowsBefore = await notificationCount();
  const retried = await c.post<NotificationDto>('staff-a', `/notifications/${failed.id}/retry`);
  expect(retried.status).toBe(200);
  expect(retried.body.id).toBe(failed.id);
  expect(notificationFields(retried.body)).toEqual({
    ...notificationFields(failed),
    status: 'delivered',
    reason: null,
    attempts: 2,
  });
  expect(await notificationCount()).toBe(rowsBefore);

  const after = await c.get<RequestDto>('staff-a', `/requests/${id}`);
  expect(after.status).toBe(200);
  expect(after.body.status).toBe('approved');
  expect(after.body.decided_by).toBe(approved.body.request.decided_by);
  expect(after.body.decided_at).toBe(approved.body.request.decided_at);
}
