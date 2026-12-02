// WP-07: approve and reject, against fakes of policy, time and notifications.
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { DecideResult, RequestDto } from '../contracts/requests';
import { ownerDb, resetDb } from '../kernel/testing';
import { denyAll, recordingNotifications, requestsApp } from './fakes';

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});
beforeEach(resetDb);

async function setup(opts: Parameters<typeof requestsApp>[0] = {}) {
  const t = await requestsApp(opts);
  close = () => t.app.close();
  return t;
}

// A resolved pending request at A1, made through the route. Clears the recorded calls afterwards.
async function resolvedRequest(t: Awaited<ReturnType<typeof setup>>) {
  const res = await t.post('/requests', 'staff-a', { location: 'A1', local_time: '2026-11-03 19:00' });
  expect(res.statusCode).toBe(201);
  t.notes.calls.length = 0;
  return res.json<RequestDto>().id;
}

const statusOf = async (id: string) => (await ownerDb.request.findUniqueOrThrow({ where: { id } })).status;

test('approve moves pending to approved and enqueues one decided event, then delivers', async () => {
  const t = await setup();
  const id = await resolvedRequest(t);

  const res = await t.post(`/requests/${id}/approve`, 'manager-a1');

  expect(res.statusCode).toBe(200);
  const body = res.json<DecideResult>();
  expect(body.repeated).toBe(false);
  expect(body.request).toMatchObject({ id, status: 'approved', decided_by: 'manager-a1' });
  expect(body.request.decided_at).toEqual(expect.any(String));
  expect(await statusOf(id)).toBe('approved');

  expect(t.notes.calls.map((c) => c.method)).toEqual(['enqueueForEvent', 'deliverPending']);
  expect(t.notes.enqueues()[0]?.event).toEqual({
    type: 'decided',
    tenantId: 'A',
    requestId: id,
    locationId: 'A1',
    requesterId: 'staff-a',
    localTime: '2026-11-03 19:00',
    zone: 'Asia/Kolkata',
    status: 'approved',
  });
  expect(t.notes.deliveries()[0]).toMatchObject({ tenantId: 'A', ids: t.notes.enqueues()[0]?.ids });
});

test('approving again gives 200 repeated: true and sends nothing more', async () => {
  const t = await setup();
  const id = await resolvedRequest(t);
  await t.post(`/requests/${id}/approve`, 'manager-a1');
  const first = await ownerDb.request.findUniqueOrThrow({ where: { id } });
  t.notes.calls.length = 0;

  const res = await t.post(`/requests/${id}/approve`, 'manager-a1');

  expect(res.statusCode).toBe(200);
  expect(res.json<DecideResult>()).toMatchObject({ repeated: true, request: { status: 'approved' } });
  expect(t.notes.calls).toEqual([]);
  expect((await ownerDb.request.findUniqueOrThrow({ where: { id } })).decidedAt).toEqual(first.decidedAt);
});

test('rejecting again gives 200 repeated: true and sends nothing more', async () => {
  const t = await setup();
  await t.post('/requests/A-101/reject', 'manager-a2');
  t.notes.calls.length = 0;
  const res = await t.post('/requests/A-101/reject', 'manager-a2');
  expect(res.statusCode).toBe(200);
  expect(res.json<DecideResult>()).toMatchObject({ repeated: true, request: { status: 'rejected' } });
  expect(t.notes.calls).toEqual([]);
});

test('two approvals started together give exactly one transition and one enqueue', async () => {
  const t = await setup();
  const id = await resolvedRequest(t);

  const results = await Promise.all([
    t.post(`/requests/${id}/approve`, 'manager-a1'),
    t.post(`/requests/${id}/approve`, 'manager-a1'),
  ]);

  expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
  expect(results.map((r) => r.json<DecideResult>().repeated).sort()).toEqual([false, true]);
  expect(t.notes.enqueues()).toHaveLength(1);
  expect(t.notes.deliveries()).toHaveLength(1);
});

test('an approve and a reject started together: one wins, the other gets not_pending, one enqueue', async () => {
  const t = await setup();
  const id = await resolvedRequest(t);

  const results = await Promise.all([
    t.post(`/requests/${id}/approve`, 'manager-a1'),
    t.post(`/requests/${id}/reject`, 'manager-a1'),
  ]);

  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(t.notes.enqueues()).toHaveLength(1);
});

test('approve on seeded A-101 (unresolved time) gives 409 time_unresolved and changes nothing', async () => {
  const t = await setup();
  const res = await t.post('/requests/A-101/approve', 'manager-a2');
  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'time_unresolved' });
  expect(await statusOf('A-101')).toBe('pending');
  expect(t.notes.calls).toEqual([]);
});

test('reject on seeded A-101 (unresolved time) gives 200 rejected', async () => {
  const t = await setup();
  const res = await t.post('/requests/A-101/reject', 'manager-a2');
  expect(res.statusCode).toBe(200);
  expect(res.json<DecideResult>()).toMatchObject({ repeated: false, request: { id: 'A-101', status: 'rejected' } });
  expect(await statusOf('A-101')).toBe('rejected');
  expect(t.notes.enqueues().map((c) => c.event.status)).toEqual(['rejected']);
});

test('on a resolved request, approve after reject gives 409 not_pending', async () => {
  const t = await setup();
  const id = await resolvedRequest(t);
  expect((await t.post(`/requests/${id}/reject`, 'manager-a1')).statusCode).toBe(200);
  t.notes.calls.length = 0;

  const res = await t.post(`/requests/${id}/approve`, 'manager-a1');

  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'not_pending' });
  expect(await statusOf(id)).toBe('rejected');
  expect(t.notes.calls).toEqual([]);
});

test('on A-101, approve after reject gives not_pending, not time_unresolved', async () => {
  const t = await setup();
  await t.post('/requests/A-101/reject', 'manager-a2');
  const res = await t.post('/requests/A-101/approve', 'manager-a2');
  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'not_pending' });
});

test('if deliverPending throws, the approval still stands and the response is 200', async () => {
  const notes = recordingNotifications({
    onDeliver: async () => {
      throw new Error('delivery exploded');
    },
  });
  const t = await setup({ notes });
  const id = await resolvedRequest(t);

  const res = await t.post(`/requests/${id}/approve`, 'manager-a1');

  expect(res.statusCode).toBe(200);
  expect(res.json<DecideResult>()).toMatchObject({ repeated: false, request: { status: 'approved' } });
  expect(await statusOf(id)).toBe('approved');
  expect(t.notes.deliveries()).toHaveLength(1);
});

test('a policy denial on approve or reject gives 403 and changes nothing', async () => {
  const t = await setup({ policy: denyAll });
  for (const action of ['approve', 'reject']) {
    const res = await t.post(`/requests/A-101/${action}`, 'staff-a');
    expect(res.statusCode).toBe(403);
  }
  expect(await statusOf('A-101')).toBe('pending');
  expect(t.notes.calls).toEqual([]);
});

test('a request in another tenant is 404, and a body cannot change the decision', async () => {
  const t = await setup();
  expect((await t.post('/requests/A-101/approve', 'manager-b')).statusCode).toBe(404);
  expect((await t.post('/requests/A-404/reject', 'manager-a2')).statusCode).toBe(404);

  const res = await t.post('/requests/A-101/reject', 'manager-a2', { status: 'approved', tenant: 'B' });
  expect(res.json<DecideResult>().request.status).toBe('rejected');
});

test('approve and reject are POST only', async () => {
  const t = await setup();
  const res = await t.get('/requests/A-101/approve', 'manager-a2');
  expect(res.statusCode).toBe(404);
  expect(await statusOf('A-101')).toBe('pending');
});
