// Test fakes for the ports the requests module depends on. Tests only; never import from app code.
import type { NotificationsPort, RequestEvent } from '../contracts/notifications';
import type { Policy } from '../contracts/policy';
import type { TimeResolution, TimeResolver } from '../contracts/time';
import type { Tx } from '../kernel/db';
import { AppError } from '../kernel/errors';
import { testApp } from '../kernel/testing';
import requests from './index';

export type PortCall =
  | { method: 'enqueueForEvent'; tx: Tx; event: RequestEvent; ids: string[] }
  | { method: 'deliverPending'; tenantId: string; ids: string[] };

// Records every call in order. onEnqueue and onDeliver let a test look at the database at that moment.
export function recordingNotifications(
  hooks: {
    onEnqueue?: (tx: Tx, event: RequestEvent) => Promise<void>;
    onDeliver?: (tenantId: string, ids: string[]) => Promise<void>;
  } = {},
) {
  const calls: PortCall[] = [];
  let next = 0;
  const port: NotificationsPort = {
    async enqueueForEvent(tx, event) {
      await hooks.onEnqueue?.(tx, event);
      const ids = [`fake-n-${++next}`];
      calls.push({ method: 'enqueueForEvent', tx, event, ids });
      return ids;
    },
    async deliverPending(tenantId, ids) {
      calls.push({ method: 'deliverPending', tenantId, ids });
      await hooks.onDeliver?.(tenantId, ids);
    },
  };
  const enqueues = () => calls.filter((c) => c.method === 'enqueueForEvent');
  const deliveries = () => calls.filter((c) => c.method === 'deliverPending');
  return { port, calls, enqueues, deliveries };
}

export const allowAll: Policy = {
  assertCanCreate() {},
  assertCanView() {},
  assertCanDecide() {},
  assertCanClarify() {},
  assertCanRetry() {},
  assertCanEditOwnSettings() {},
  canSeeNotification: () => true,
};

const deny = () => {
  throw new AppError(403, 'forbidden');
};

export const denyAll: Policy = {
  assertCanCreate: deny,
  assertCanView: deny,
  assertCanDecide: deny,
  assertCanClarify: deny,
  assertCanRetry: deny,
  assertCanEditOwnSettings: deny,
  canSeeNotification: () => false,
};

// Returns whatever the test sets, and records the arguments.
export function fakeTime(initial: TimeResolution) {
  let result: TimeResolution = initial;
  const calls: { localTime: string; zone: string; offset: string | undefined }[] = [];
  const time: TimeResolver = {
    resolveLocalTime(localTime, zone, offset) {
      calls.push({ localTime, zone, offset });
      return result;
    },
  };
  return {
    time,
    calls,
    set(next: TimeResolution) {
      result = next;
    },
  };
}

// A test app with only the requests routes, wired to fakes. Times resolve at A1 unless a test sets otherwise.
export async function requestsApp(opts: { policy?: Policy; notes?: ReturnType<typeof recordingNotifications> } = {}) {
  const notes = opts.notes ?? recordingNotifications();
  const clock = fakeTime({ kind: 'resolved', utc: '2026-11-03T13:30:00.000Z', offset: '+05:30' });
  const app = await testApp(async (a) => {
    await a.register(requests, { policy: opts.policy ?? allowAll, time: clock.time, notifications: notes.port });
  });
  const post = (url: string, user: string, payload?: object) =>
    app.inject({ method: 'POST', url, headers: { 'x-test-user': user }, payload });
  const get = (url: string, user: string) => app.inject({ method: 'GET', url, headers: { 'x-test-user': user } });
  return { app, notes, clock, post, get };
}
