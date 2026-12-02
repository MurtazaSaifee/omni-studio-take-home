import { beforeAll, describe, expect, test } from 'vitest';
import type { Actor } from '../contracts/actor';
import type { LocationRef, NotificationRef, RequestRef } from '../contracts/policy';
import { AppError } from '../kernel/errors';
import { actorFor } from '../kernel/testing';
import { policy } from './index';

let staffA: Actor;
let otherStaffA: Actor;
let managerA1: Actor;
let managerA2: Actor;
let managerB: Actor;
let noroleA: Actor;

beforeAll(async () => {
  staffA = await actorFor('staff-a');
  managerA1 = await actorFor('manager-a1');
  managerA2 = await actorFor('manager-a2');
  managerB = await actorFor('manager-b');
  noroleA = await actorFor('norole-a');
  // A second staff member in tenant A, so "someone else's request" is tested with a real staff role.
  otherStaffA = { ...staffA, id: 'staff-a-other' };
});

const locA1: LocationRef = { id: 'A1', tenantId: 'A' };
const locA3: LocationRef = { id: 'A3', tenantId: 'A' };
const reqA1: RequestRef = { tenantId: 'A', locationId: 'A1', requesterId: 'staff-a' };
const reqA2: RequestRef = { tenantId: 'A', locationId: 'A2', requesterId: 'staff-a' };
const notifToStaffA1: NotificationRef = { tenantId: 'A', locationId: 'A1', recipientId: 'staff-a' };
const notifToManagerA2: NotificationRef = { tenantId: 'A', locationId: 'A2', recipientId: 'manager-a2' };

function expectError(fn: () => void, status: number, code: string) {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(AppError);
  expect((caught as AppError).status).toBe(status);
  expect((caught as AppError).code).toBe(code);
}
const expect403 = (fn: () => void) => expectError(fn, 403, 'forbidden');
const expect404 = (fn: () => void) => expectError(fn, 404, 'not_found');

describe('assertCanCreate', () => {
  test('staff at one of their locations may create; elsewhere or as manager is 403', () => {
    expect(() => policy.assertCanCreate(staffA, locA1)).not.toThrow();
    expect(() => policy.assertCanCreate(staffA, { id: 'A2', tenantId: 'A' })).not.toThrow();
    expect403(() => policy.assertCanCreate(staffA, locA3));
    expect403(() => policy.assertCanCreate(managerA1, locA1));
  });
});

describe('assertCanView', () => {
  test('staff sees only their own request; manager sees requests at their location', () => {
    expect(() => policy.assertCanView(staffA, reqA1)).not.toThrow();
    expect403(() => policy.assertCanView(otherStaffA, reqA1));
    expect(() => policy.assertCanView(managerA1, reqA1)).not.toThrow();
    expect403(() => policy.assertCanView(managerA1, reqA2));
  });

  test('a manager is not treated as requester just because the ids match', () => {
    const managerOwn: RequestRef = { tenantId: 'A', locationId: 'A2', requesterId: 'manager-a1' };
    expect403(() => policy.assertCanView(managerA1, managerOwn));
  });
});

describe('assertCanDecide', () => {
  test('manager of the location may decide', () => {
    expect(() => policy.assertCanDecide(managerA1, reqA1)).not.toThrow();
    expect(() => policy.assertCanDecide(managerA2, reqA2)).not.toThrow();
  });

  test('manager-a1 deciding an A2 request gets 403', () => {
    expect403(() => policy.assertCanDecide(managerA1, reqA2));
  });

  test('staff-a deciding gets 403, even on their own request at their own location', () => {
    expect403(() => policy.assertCanDecide(staffA, reqA1));
  });
});

describe('assertCanClarify', () => {
  test('the requesting staff member or a manager of the location may clarify', () => {
    expect(() => policy.assertCanClarify(staffA, reqA1)).not.toThrow();
    expect(() => policy.assertCanClarify(managerA1, reqA1)).not.toThrow();
    expect403(() => policy.assertCanClarify(otherStaffA, reqA1));
    expect403(() => policy.assertCanClarify(managerA1, reqA2));
  });
});

describe('assertCanRetry', () => {
  test('the recipient or a manager of the location may retry', () => {
    expect(() => policy.assertCanRetry(staffA, notifToStaffA1)).not.toThrow();
    expect(() => policy.assertCanRetry(managerA1, notifToStaffA1)).not.toThrow();
    expect(() => policy.assertCanRetry(managerA2, notifToManagerA2)).not.toThrow();
    expect403(() => policy.assertCanRetry(staffA, notifToManagerA2));
    expect403(() => policy.assertCanRetry(managerA1, notifToManagerA2));
  });
});

describe('canSeeNotification', () => {
  test('true for the recipient or a manager of the location, false otherwise', () => {
    expect(policy.canSeeNotification(staffA, notifToStaffA1)).toBe(true);
    expect(policy.canSeeNotification(managerA1, notifToStaffA1)).toBe(true);
    expect(policy.canSeeNotification(managerA2, notifToManagerA2)).toBe(true);
    expect(policy.canSeeNotification(staffA, notifToManagerA2)).toBe(false);
    expect(policy.canSeeNotification(managerA1, notifToManagerA2)).toBe(false);
  });
});

describe('assertCanEditOwnSettings', () => {
  test('any role may edit their own settings', () => {
    expect(() => policy.assertCanEditOwnSettings(staffA)).not.toThrow();
    expect(() => policy.assertCanEditOwnSettings(managerA1)).not.toThrow();
    expect(() => policy.assertCanEditOwnSettings(managerB)).not.toThrow();
  });

  test('norole-a gets 403', () => {
    expect403(() => policy.assertCanEditOwnSettings(noroleA));
  });
});

describe('cross-tenant: manager-b against tenant A resources', () => {
  test('every assert function gives 404', () => {
    expect404(() => policy.assertCanCreate(managerB, locA1));
    expect404(() => policy.assertCanView(managerB, reqA1));
    expect404(() => policy.assertCanDecide(managerB, reqA1));
    expect404(() => policy.assertCanClarify(managerB, reqA1));
    expect404(() => policy.assertCanRetry(managerB, notifToStaffA1));
  });

  test('404 wins even when the ids and locations would otherwise match', () => {
    // A tenant A resource that names manager-b and B1: tenant is still checked first.
    const spoofReq: RequestRef = { tenantId: 'A', locationId: 'B1', requesterId: 'manager-b' };
    const spoofNotif: NotificationRef = { tenantId: 'A', locationId: 'B1', recipientId: 'manager-b' };
    expect404(() => policy.assertCanCreate(managerB, { id: 'B1', tenantId: 'A' }));
    expect404(() => policy.assertCanDecide(managerB, spoofReq));
    expect404(() => policy.assertCanRetry(managerB, spoofNotif));
    expect(policy.canSeeNotification(managerB, spoofNotif)).toBe(false);
  });

  test('canSeeNotification returns false', () => {
    expect(policy.canSeeNotification(managerB, notifToStaffA1)).toBe(false);
  });
});

describe('missing role: norole-a', () => {
  test('every assert function gives 403, even at its own location', () => {
    expect(noroleA.role).toBeNull();
    const ownReq: RequestRef = { tenantId: 'A', locationId: 'A1', requesterId: 'norole-a' };
    const ownNotif: NotificationRef = { tenantId: 'A', locationId: 'A1', recipientId: 'norole-a' };
    expect403(() => policy.assertCanCreate(noroleA, locA1));
    expect403(() => policy.assertCanView(noroleA, ownReq));
    expect403(() => policy.assertCanDecide(noroleA, ownReq));
    expect403(() => policy.assertCanClarify(noroleA, ownReq));
    expect403(() => policy.assertCanRetry(noroleA, ownNotif));
  });

  test('canSeeNotification returns false, even for its own notification', () => {
    const ownNotif: NotificationRef = { tenantId: 'A', locationId: 'A1', recipientId: 'norole-a' };
    expect(policy.canSeeNotification(noroleA, ownNotif)).toBe(false);
  });

  test('a role-less actor in another tenant still gets 404, not 403', () => {
    const noroleInB: Actor = { ...noroleA, tenantId: 'B' };
    expect404(() => policy.assertCanView(noroleInB, reqA1));
  });
});
