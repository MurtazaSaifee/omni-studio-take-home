import type { Actor } from '../contracts/actor';
import type { LocationRef, NotificationRef, Policy, RequestRef } from '../contracts/policy';
import { AppError } from '../kernel/errors';

// Pure permission checks (WP-04). Every check runs in the same order:
// 1. another tenant: 404, so the resource's existence is not revealed;
// 2. no role: 403;
// 3. the rule for this action fails: 403.

const notFound = () => new AppError(404, 'not_found');
const forbidden = () => new AppError(403, 'forbidden');

type Rule = (actor: Actor) => boolean;

function check(actor: Actor, resourceTenantId: string, rule: Rule): void {
  if (actor.tenantId !== resourceTenantId) throw notFound();
  if (actor.role === null) throw forbidden();
  if (!rule(actor)) throw forbidden();
}

const managesLocation = (actor: Actor, locationId: string) =>
  actor.role === 'manager' && actor.locationIds.includes(locationId);

const isOwnRequest = (actor: Actor, request: RequestRef) =>
  actor.role === 'staff' && request.requesterId === actor.id;

const canReachNotification = (actor: Actor, n: NotificationRef) =>
  n.recipientId === actor.id || managesLocation(actor, n.locationId);

export const policy: Policy = {
  assertCanCreate(actor: Actor, location: LocationRef) {
    check(actor, location.tenantId, (a) => a.role === 'staff' && a.locationIds.includes(location.id));
  },

  assertCanView(actor: Actor, request: RequestRef) {
    check(actor, request.tenantId, (a) => isOwnRequest(a, request) || managesLocation(a, request.locationId));
  },

  assertCanDecide(actor: Actor, request: RequestRef) {
    check(actor, request.tenantId, (a) => managesLocation(a, request.locationId));
  },

  assertCanClarify(actor: Actor, request: RequestRef) {
    check(actor, request.tenantId, (a) => isOwnRequest(a, request) || managesLocation(a, request.locationId));
  },

  assertCanRetry(actor: Actor, notification: NotificationRef) {
    check(actor, notification.tenantId, (a) => canReachNotification(a, notification));
  },

  canSeeNotification(actor: Actor, notification: NotificationRef) {
    if (actor.tenantId !== notification.tenantId) return false;
    if (actor.role === null) return false;
    return canReachNotification(actor, notification);
  },

  // Own settings only: the route writes the actor's own row, so there is no tenant to compare.
  assertCanEditOwnSettings(actor: Actor) {
    if (actor.role === null) throw forbidden();
  },
};
