// WP-08: clarifying an unresolved local time, against fakes of policy, time and notifications.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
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
  t.clock.set({ kind: 'resolved', utc: '2026-11-01T05:30:00.000Z', offset: '-04:00' });
  return t;
}

test('clarify A-101 with -04:00 stores the instant, enqueues one clarified event, and approve then succeeds', async () => {
  const t = await setup();

  const res = await t.post('/requests/A-101/clarify', 'manager-a2', { offset: '-04:00' });

  expect(res.statusCode).toBe(200);
  expect(res.json<RequestDto>()).toMatchObject({
    id: 'A-101',
    status: 'pending',
    time_status: 'resolved',
    offset: '-04:00',
    utc: '2026-11-01T05:30:00.000Z',
    zone: 'America/New_York',
  });
  expect(t.clock.calls).toEqual([{ localTime: '2026-11-01 01:30', zone: 'America/New_York', offset: '-04:00' }]);
  const stored = await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } });
  expect(stored.utc?.toISOString()).toBe('2026-11-01T05:30:00.000Z');
  expect(stored.offset).toBe('-04:00');
  expect(stored.timeStatus).toBe('resolved');
  expect(t.notes.calls.map((c) => (c.method === 'enqueueForEvent' ? [c.method, c.event.type, c.event.requestId] : [c.method, c.tenantId]))).toEqual([['enqueueForEvent', 'clarified', 'A-101'], ['deliverPending', 'A']]);

  const approve = await t.post('/requests/A-101/approve', 'manager-a2');
  expect(approve.statusCode).toBe(200);
  expect(approve.json<DecideResult>()).toMatchObject({ repeated: false, request: { status: 'approved' } });
});

test('clarifying again gives 409 not_clarifiable and does not call the resolver', async () => {
  const t = await setup();
  expect((await t.post('/requests/A-101/clarify', 'manager-a2', { offset: '-04:00' })).statusCode).toBe(200);
  t.clock.calls.length = 0;

  const res = await t.post('/requests/A-101/clarify', 'manager-a2', { offset: '-05:00' });

  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'not_clarifiable' });
  expect(t.clock.calls).toEqual([]);
  expect((await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } })).offset).toBe('-04:00');
});

test('clarifying a rejected request gives 409 not_clarifiable', async () => {
  const t = await setup();
  await t.post('/requests/A-101/reject', 'manager-a2');
  const res = await t.post('/requests/A-101/clarify', 'manager-a2', { offset: '-04:00' });
  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'not_clarifiable' });
});

test.each([
  ['no body', undefined],
  ['a bad offset', { offset: 'EST' }],
  ['an extra field', { offset: '-04:00', time_status: 'resolved' }],
])('clarify with %s gives 400 and changes nothing', async (_case, payload) => {
  const t = await setup();
  const res = await t.post('/requests/A-101/clarify', 'manager-a2', payload);
  expect(res.statusCode).toBe(400);
  expect((await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } })).timeStatus).toBe('ambiguous');
});

test('clarify is 404 from another tenant and passes a policy denial through', async () => {
  const t = await setup();
  expect((await t.post('/requests/A-101/clarify', 'manager-b', { offset: '-04:00' })).statusCode).toBe(404);
  await close?.();

  const denied = await setup({ policy: denyAll });
  expect((await denied.post('/requests/A-101/clarify', 'staff-a', { offset: '-04:00' })).statusCode).toBe(403);
  expect((await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } })).timeStatus).toBe('ambiguous');
  expect(denied.clock.calls).toEqual([]);
});

// F1: a clarified time alerts the managers. Enqueue runs in the clarify transaction; delivery after it commits.
test('clarify enqueues one clarified event in its transaction, then delivers those ids after commit', async () => {
  const seen: { inTx?: string | null; committed?: string | null } = {};
  const notes = recordingNotifications({
    async onEnqueue(tx) {
      seen.inTx = (await tx.request.findUniqueOrThrow({ where: { id: 'A-101' } })).timeStatus;
      seen.committed = (await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } })).timeStatus;
    },
    async onDeliver() {
      expect((await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } })).timeStatus).toBe('resolved');
    },
  });
  const t = await setup({ notes });

  const res = await t.post('/requests/A-101/clarify', 'staff-a', { offset: '-04:00' });

  expect(res.statusCode).toBe(200);
  expect(notes.calls.map((c) => c.method)).toEqual(['enqueueForEvent', 'deliverPending']);
  const [enqueue] = notes.enqueues();
  expect(enqueue?.method === 'enqueueForEvent' && enqueue.event).toEqual({
    type: 'clarified',
    tenantId: 'A',
    requestId: 'A-101',
    locationId: 'A2',
    requesterId: 'staff-a',
    localTime: '2026-11-01 01:30',
    zone: 'America/New_York',
    status: 'pending',
  });
  expect(notes.deliveries()).toEqual([{ method: 'deliverPending', tenantId: 'A', ids: ['fake-n-1'] }]);
  // The enqueue saw the new time inside the transaction, before anything was committed.
  expect(seen).toEqual({ inTx: 'resolved', committed: 'ambiguous' });
});

test('if the enqueue fails, the time is not saved and nothing is delivered', async () => {
  const notes = recordingNotifications({
    async onEnqueue() {
      throw new Error('enqueue failed');
    },
  });
  const t = await setup({ notes });

  const res = await t.post('/requests/A-101/clarify', 'staff-a', { offset: '-04:00' });

  expect(res.statusCode).toBe(500);
  const stored = await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } });
  expect(stored).toMatchObject({ timeStatus: 'ambiguous', offset: null, utc: null, status: 'pending' });
  expect(notes.deliveries()).toEqual([]);
});

test('a failed delivery does not change the clarify response or the saved time', async () => {
  const notes = recordingNotifications({
    async onDeliver() {
      throw new Error('delivery failed');
    },
  });
  const t = await setup({ notes });

  const res = await t.post('/requests/A-101/clarify', 'staff-a', { offset: '-04:00' });

  expect(res.statusCode).toBe(200);
  expect(res.json<RequestDto>()).toMatchObject({ time_status: 'resolved', offset: '-04:00' });
  expect((await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } })).timeStatus).toBe('resolved');
});

test('a refused clarify enqueues and delivers nothing', async () => {
  const t = await setup();
  expect((await t.post('/requests/A-101/clarify', 'staff-a', { offset: '-04:00' })).statusCode).toBe(200);
  t.notes.calls.length = 0;

  expect((await t.post('/requests/A-101/clarify', 'staff-a', { offset: '-05:00' })).statusCode).toBe(409);
  expect((await t.post('/requests/A-101/clarify', 'manager-b', { offset: '-05:00' })).statusCode).toBe(404);
  expect((await t.post('/requests/A-101/clarify', 'staff-a', { offset: 'EST' })).statusCode).toBe(400);
  expect(t.notes.calls).toEqual([]);
  await close?.();

  const denied = await setup({ policy: denyAll });
  expect((await denied.post('/requests/A-101/clarify', 'staff-a', { offset: '-04:00' })).statusCode).toBe(403);
  expect(denied.notes.calls).toEqual([]);
});

test('two clarifies that both pass the status check: the guarded update lets only one enqueue', async () => {
  let t!: Awaited<ReturnType<typeof setup>>;
  let second: ReturnType<typeof t.post> | undefined;
  const notes = recordingNotifications({
    async onEnqueue() {
      if (second) return;
      // The first clarify holds the row lock here. Start the second and let it read the still-ambiguous
      // committed row, pass the status check, and block on its update.
      second = t.post('/requests/A-101/clarify', 'manager-a2', { offset: '-04:00' });
      await vi.waitFor(() => expect(t.clock.calls).toHaveLength(2));
      await new Promise((resolve) => setTimeout(resolve, 200));
    },
  });
  t = await setup({ notes });

  const first = await t.post('/requests/A-101/clarify', 'staff-a', { offset: '-04:00' });
  const other = await second!;

  expect(first.statusCode).toBe(200);
  expect(other.statusCode).toBe(409);
  expect(other.json()).toMatchObject({ error: 'not_clarifiable' });
  expect(notes.enqueues()).toHaveLength(1);
  expect(notes.deliveries()).toHaveLength(1);
});
