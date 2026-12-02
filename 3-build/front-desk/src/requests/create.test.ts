// WP-06: creating and reading requests, against fakes of policy, time and notifications.
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { RequestDto } from '../contracts/requests';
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

const create = { location: 'A1', local_time: '2026-11-03 19:00' };

test('create returns 201 pending A-102, enqueues once inside the transaction, then delivers for tenant A', async () => {
  const notes = recordingNotifications({
    // Inside the transaction: the row is visible to tx but not yet committed.
    onEnqueue: async (tx, event) => {
      expect(await tx.request.findUnique({ where: { id: event.requestId } })).not.toBeNull();
      expect(await ownerDb.request.findUnique({ where: { id: event.requestId } })).toBeNull();
    },
    // After commit: the row is really there.
    onDeliver: async () => {
      expect(await ownerDb.request.findUnique({ where: { id: 'A-102' } })).not.toBeNull();
    },
  });
  const { post, clock } = await setup({ notes });

  const res = await post('/requests', 'staff-a', create);

  expect(res.statusCode).toBe(201);
  const body = res.json<RequestDto>();
  expect(body).toEqual({
    id: 'A-102',
    location: 'A1',
    requester: 'staff-a',
    status: 'pending',
    local_time: '2026-11-03 19:00',
    zone: 'Asia/Kolkata',
    offset: '+05:30',
    utc: '2026-11-03T13:30:00.000Z',
    time_status: 'resolved',
    decided_by: null,
    decided_at: null,
    created_at: expect.any(String),
  });
  expect(clock.calls).toEqual([{ localTime: '2026-11-03 19:00', zone: 'Asia/Kolkata', offset: undefined }]);

  expect(notes.calls.map((c) => c.method)).toEqual(['enqueueForEvent', 'deliverPending']);
  const [enq] = notes.enqueues();
  expect(enq?.event).toEqual({
    type: 'created',
    tenantId: 'A',
    requestId: 'A-102',
    locationId: 'A1',
    requesterId: 'staff-a',
    localTime: '2026-11-03 19:00',
    zone: 'Asia/Kolkata',
    status: 'pending',
  });
  expect(notes.deliveries()).toEqual([{ method: 'deliverPending', tenantId: 'A', ids: enq?.ids }]);

  const stored = await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-102' } });
  expect(stored.tenantId).toBe('A');
  expect(stored.utc?.toISOString()).toBe('2026-11-03T13:30:00.000Z');
});

test('ids keep counting per tenant', async () => {
  const { post } = await setup();
  expect((await post('/requests', 'staff-a', create)).json<RequestDto>().id).toBe('A-102');
  expect((await post('/requests', 'staff-a', create)).json<RequestDto>().id).toBe('A-103');
});

test.each([
  ['tenant', { ...create, tenant: 'B' }],
  ['requester', { ...create, requester: 'manager-a1' }],
  ['status', { ...create, status: 'approved' }],
  ['zone', { ...create, zone: 'UTC' }],
])('a body with an extra %s field gives 400 and writes nothing', async (_field, payload) => {
  const { post, notes } = await setup();
  const res = await post('/requests', 'staff-a', payload);
  expect(res.statusCode).toBe(400);
  expect(await ownerDb.request.count()).toBe(1);
  expect(notes.calls).toEqual([]);
});

test('an unknown location gives 404', async () => {
  const { post } = await setup();
  const res = await post('/requests', 'staff-a', { ...create, location: 'ZZ' });
  expect(res.statusCode).toBe(404);
  expect(await ownerDb.request.count()).toBe(1);
});

test('an ambiguous time gives 422 with candidates and writes nothing', async () => {
  const { post, clock, notes } = await setup();
  clock.set({ kind: 'ambiguous', candidates: ['-04:00', '-05:00'] });
  const res = await post('/requests', 'staff-a', { location: 'A2', local_time: '2026-11-01 01:30' });
  expect(res.statusCode).toBe(422);
  expect(res.json()).toMatchObject({ error: 'ambiguous_local_time', candidates: ['-04:00', '-05:00'] });
  expect(clock.calls).toEqual([{ localTime: '2026-11-01 01:30', zone: 'America/New_York', offset: undefined }]);
  expect(await ownerDb.request.count()).toBe(1);
  expect(notes.calls).toEqual([]);
});

test('a nonexistent time gives 422 and writes nothing', async () => {
  const { post, clock, notes } = await setup();
  clock.set({ kind: 'nonexistent' });
  const res = await post('/requests', 'staff-a', { location: 'A2', local_time: '2026-03-08 02:30' });
  expect(res.statusCode).toBe(422);
  expect(res.json()).toMatchObject({ error: 'nonexistent_local_time' });
  expect(await ownerDb.request.count()).toBe(1);
  expect(notes.calls).toEqual([]);
});

test('a policy denial on create gives 403, no row and no enqueue', async () => {
  const { post, notes, clock } = await setup({ policy: denyAll });
  const res = await post('/requests', 'staff-a', create);
  expect(res.statusCode).toBe(403);
  expect(await ownerDb.request.count()).toBe(1);
  expect(notes.calls).toEqual([]);
  expect(clock.calls).toEqual([]); // policy runs before time
});

test('GET /requests as a denied actor returns an empty list, not an error', async () => {
  const { get } = await setup({ policy: denyAll });
  const res = await get('/requests', 'norole-a');
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual([]);
});

test('GET /requests lists the tenant\'s requests when allowed, and none from another tenant', async () => {
  const { get } = await setup();
  expect((await get('/requests', 'manager-a2')).json<RequestDto[]>().map((r) => r.id)).toEqual(['A-101']);
  expect((await get('/requests', 'manager-b')).json()).toEqual([]);
});

test('GET /requests/:id returns the DTO, 404 from another tenant, and passes a policy denial through', async () => {
  const allowed = await setup();
  const ok = await allowed.get('/requests/A-101', 'manager-a2');
  expect(ok.statusCode).toBe(200);
  expect(ok.json()).toMatchObject({ id: 'A-101', time_status: 'ambiguous', utc: null, offset: null });
  expect((await allowed.get('/requests/A-101', 'manager-b')).statusCode).toBe(404);
  expect((await allowed.get('/requests/A-999', 'manager-a2')).statusCode).toBe(404);
  await close?.();

  const denied = await setup({ policy: denyAll });
  expect((await denied.get('/requests/A-101', 'staff-a')).statusCode).toBe(403);
});
