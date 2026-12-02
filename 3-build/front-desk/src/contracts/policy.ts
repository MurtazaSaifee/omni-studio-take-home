import type { Actor } from './actor';

export interface LocationRef {
  id: string;
  tenantId: string;
}

export interface RequestRef {
  tenantId: string;
  locationId: string;
  requesterId: string;
}

export interface NotificationRef {
  tenantId: string;
  locationId: string;
  recipientId: string;
}

// Pure permission checks. Each assert throws AppError 404 when the resource is in
// another tenant, and 403 for a missing role or a wrong role or location inside the tenant.
export interface Policy {
  assertCanCreate(actor: Actor, location: LocationRef): void;
  assertCanView(actor: Actor, request: RequestRef): void;
  assertCanDecide(actor: Actor, request: RequestRef): void;
  assertCanClarify(actor: Actor, request: RequestRef): void;
  assertCanRetry(actor: Actor, notification: NotificationRef): void;
  canSeeNotification(actor: Actor, notification: NotificationRef): boolean;
  // Own notification settings: any role may, a missing role is 403.
  assertCanEditOwnSettings(actor: Actor): void;
}
