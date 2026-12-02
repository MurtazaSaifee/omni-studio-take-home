// WP-08: clarifying an unresolved local time, against fakes of policy, time and notifications.
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { DecideResult, RequestDto } from '../contracts/requests';
import { ownerDb, resetDb } from '../kernel/testing';
import { denyAll, requestsApp } from './fakes';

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

test('clarify A-101 with -04:00 stores the instant, enqueues nothing, and approve then succeeds', async () => {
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
  expect(t.notes.calls).toEqual([]);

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
