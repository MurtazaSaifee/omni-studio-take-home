import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Actor } from '../contracts/actor';
import type { NotificationDto, RequestEvent } from '../contracts/notifications';
import type { NotificationRef, Policy } from '../contracts/policy';
import { withTenant } from '../kernel/db';
import { AppError } from '../kernel/errors';
import { ownerDb, resetDb, testApp } from '../kernel/testing';
import notificationRoutes, { createNotifications } from './index';

const port = createNotifications();

// Fakes implementing the Policy contract. The real policy is Agent 1's and is wired in src/app.ts.
const permissive: Policy = {
  assertCanCreate: () => {},
  assertCanView: () => {},
  assertCanDecide: () => {},
  assertCanClarify: () => {},
  assertCanRetry: () => {},
  assertCanEditOwnSettings: () => {},
  canSeeNotification: () => true,
};
const forbid = () => {
  throw new AppError(403, 'forbidden');
};
const denying: Policy = {
  assertCanCreate: forbid,
  assertCanView: forbid,
  assertCanDecide: forbid,
  assertCanClarify: forbid,
  assertCanRetry: forbid,
  assertCanEditOwnSettings: forbid,
  // Sees only notifications addressed to the actor.
  canSeeNotification: (actor: Actor, n: NotificationRef) => n.recipientId === actor.id,
};

const created = (over: Partial<RequestEvent> = {}): RequestEvent => ({
  type: 'created',
  tenantId: 'A',
  requestId: 'A-200',
  locationId: 'A2',
  requesterId: 'staff-a',
  localTime: '2026-12-05 19:30',
  zone: 'America/New_York',
  status: 'pending',
  ...over,
});

const enqueue = (event: RequestEvent) => withTenant(event.tenantId, (tx) => port.enqueueForEvent(tx, event));
const row = (id: string) => ownerDb.notification.findUniqueOrThrow({ where: { id } });

let app: FastifyInstance;
const build = async (policy: Policy) => {
  app = await testApp(async (a) => {
    await a.register(notificationRoutes, { policy });
  });
};
const as = (user: string) => ({ 'x-test-user': user });
const retry = (user: string, id: string) =>
  app.inject({ method: 'POST', url: `/notifications/${id}/retry`, headers: as(user) });
const settings = (user: string, payload: unknown) =>
  app.inject({ method: 'PATCH', url: '/me/notification-settings', headers: as(user), payload: payload as object });

// A failed approval alert for manager-a2, whose destination is disabled in the seed.
async function failedAlert() {
  const [id] = await enqueue(created());
  await port.deliverPending('A', [id!]);
  return id!;
}

beforeEach(async () => {
  await resetDb();
});
afterEach(async () => {
  await app?.close();
});

describe('POST /notifications/:id/retry', () => {
  test('after manager-a2 enables their destination, retry delivers on the second attempt', async () => {
    await build(permissive);
    const id = await failedAlert();
    expect(await row(id)).toMatchObject({ status: 'failed', reason: 'destination_disabled', attempts: 1 });

    const patch = await settings('manager-a2', { enabled: true });
    expect(patch.statusCode).toBe(200);
    expect(patch.json()).toEqual({ enabled: true });

    const res = await retry('manager-a2', id);
    expect(res.statusCode).toBe(200);
    const body = res.json<NotificationDto>();
    const stored = await row(id);
    expect(body).toEqual({
      id,
      kind: 'approval_needed',
      recipient: 'manager-a2',
      request_id: 'A-200',
      location: 'A2',
      message: 'Booking change A-200 at A2 for 2026-12-05 19:30 (America/New_York) needs your approval.',
      status: 'delivered',
      reason: null,
      attempts: 2,
      created_at: stored.createdAt.toISOString(),
      updated_at: stored.updatedAt.toISOString(),
    });
  });

  test('retry while the destination is still disabled stays failed and counts the attempt', async () => {
    await build(permissive);
    const id = await failedAlert();
    const res = await retry('manager-a2', id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'failed', reason: 'destination_disabled', attempts: 2 });
  });

  test('two retries started together make exactly one more attempt', async () => {
    await build(permissive);
    const id = await failedAlert();
    // Hold the row lock so both retries read attempts = 1 and then race for the claim,
    // however the pool happens to schedule their connections.
    let release!: () => void;
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const hold = ownerDb.$transaction(
      async (tx) => {
        await tx.notification.update({ where: { id }, data: { reason: 'destination_disabled' } });
        locked();
        await new Promise<void>((r) => (release = r));
      },
      { timeout: 15_000 },
    );
    await isLocked;
    const both = Promise.all([retry('manager-a2', id), retry('manager-a2', id)]);
    await new Promise((r) => setTimeout(r, 500));
    release();
    await hold;
    const [a, b] = await both;
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect((await row(id)).attempts).toBe(2);
  });

  test('retrying a superseded row gives 409 stale and changes nothing', async () => {
    await build(permissive);
    const id = await failedAlert();
    await enqueue(created({ type: 'decided', status: 'approved' }));
    const before = await row(id);
    expect(before.status).toBe('superseded');
    const res = await retry('manager-a2', id);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'stale' });
    expect(await row(id)).toEqual(before);
  });

  test('retrying a delivered row gives 409 not_retryable and changes nothing', async () => {
    await build(permissive);
    const [id] = await enqueue(created({ locationId: 'A1' }));
    await port.deliverPending('A', [id!]);
    const before = await row(id!);
    expect(before.status).toBe('delivered');
    const res = await retry('manager-a1', id!);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'not_retryable' });
    expect(await row(id!)).toEqual(before);
  });

  test('a policy denial gives 403 and leaves the row unchanged', async () => {
    await build(denying);
    const id = await failedAlert();
    const before = await row(id);
    const res = await retry('manager-a2', id);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: 'forbidden' });
    expect(await row(id)).toEqual(before);
  });

  test('a row in another tenant is 404, even with a permissive policy', async () => {
    await build(permissive);
    const id = await failedAlert();
    const before = await row(id);
    const res = await retry('manager-b', id);
    expect(res.statusCode).toBe(404);
    expect(await row(id)).toEqual(before);
  });

  test('an unknown id is 404', async () => {
    await build(permissive);
    const res = await retry('manager-a2', '00000000-0000-0000-0000-000000000000');
    expect(res.statusCode).toBe(404);
  });

  test('retry is POST only', async () => {
    await build(permissive);
    const id = await failedAlert();
    const res = await app.inject({ method: 'GET', url: `/notifications/${id}/retry`, headers: as('manager-a2') });
    expect(res.statusCode).toBe(404);
    expect((await row(id)).attempts).toBe(1);
  });
});

describe('GET /notifications', () => {
  test('returns only rows the policy allows, as DTOs', async () => {
    await build(denying);
    await enqueue(created());
    await enqueue(created({ requestId: 'A-201', locationId: 'A1' }));
    await enqueue(created({ type: 'decided', status: 'approved' }));

    const res = await app.inject({ method: 'GET', url: '/notifications', headers: as('manager-a1') });
    expect(res.statusCode).toBe(200);
    const body = res.json<NotificationDto[]>();
    expect(body.map((n) => [n.recipient, n.request_id, n.kind])).toEqual([['manager-a1', 'A-201', 'approval_needed']]);
    expect(Object.keys(body[0]!).sort()).toEqual(
      ['attempts', 'created_at', 'id', 'kind', 'location', 'message', 'reason', 'recipient', 'request_id', 'status', 'updated_at'],
    );
  });

  test('never returns another tenant\'s rows, even with a permissive policy', async () => {
    await build(permissive);
    await enqueue(created());
    const res = await app.inject({ method: 'GET', url: '/notifications', headers: as('manager-b') });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
    const own = await app.inject({ method: 'GET', url: '/notifications', headers: as('manager-a1') });
    expect(own.json()).toHaveLength(1);
  });
});

describe('PATCH /me/notification-settings', () => {
  // Mirrors the contract: an actor with no role may not edit settings.
  const roleRequired: Policy = {
    ...permissive,
    assertCanEditOwnSettings: (actor: Actor) => {
      if (actor.role === null) forbid();
    },
  };

  test('an actor the policy denies (norole-a) gets 403 and nothing is written', async () => {
    await build(roleRequired);
    const before = await ownerDb.notificationDestination.findMany({ orderBy: { userId: 'asc' } });
    const res = await settings('norole-a', { enabled: false });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: 'forbidden' });
    // Checked before the body is parsed: a bad body is still 403, not 400.
    expect((await settings('norole-a', { enabled: 'yes' })).statusCode).toBe(403);
    expect(await ownerDb.notificationDestination.findMany({ orderBy: { userId: 'asc' } })).toEqual(before);
  });

  test('a staff user the policy allows gets 200', async () => {
    await build(roleRequired);
    const res = await settings('staff-a', { enabled: false });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ enabled: false });
    const dest = await ownerDb.notificationDestination.findUniqueOrThrow({ where: { userId: 'staff-a' } });
    expect(dest.enabled).toBe(false);
  });

  test('sets only the actor\'s own destination', async () => {
    await build(permissive);
    const res = await settings('manager-a1', { enabled: false });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ enabled: false });
    const rows = await ownerDb.notificationDestination.findMany({ orderBy: { userId: 'asc' } });
    expect(Object.fromEntries(rows.map((d) => [d.userId, d.enabled]))).toMatchObject({
      'manager-a1': false,
      'manager-a2': false,
      'manager-a3': true,
      'manager-b': true,
      'staff-a': true,
    });
  });

  test('a body naming another user is 400 and changes nothing', async () => {
    await build(permissive);
    const before = await ownerDb.notificationDestination.findMany({ orderBy: { userId: 'asc' } });
    const res = await settings('manager-a2', { enabled: true, userId: 'manager-a1' });
    expect(res.statusCode).toBe(400);
    expect(await ownerDb.notificationDestination.findMany({ orderBy: { userId: 'asc' } })).toEqual(before);
  });

  test('a non-boolean enabled is 400', async () => {
    await build(permissive);
    const res = await settings('manager-a2', { enabled: 'yes' });
    expect(res.statusCode).toBe(400);
  });
});
