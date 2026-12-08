import { z } from 'zod';
import type { Tx } from '../kernel/db';
import type { Policy } from './policy';
import type { RequestStatus } from './requests';

// Routes and responses. Bodies are bare; every notification is returned as a NotificationDto.
//   GET   /notifications              200  NotificationDto[]   (filtered to what the actor may see)
//   POST  /notifications/:id/retry    200  NotificationDto
//   PATCH /me/notification-settings   200  SettingsResponse

export type NotificationKind = 'approval_needed' | 'status_update';
export type NotificationStatus = 'pending' | 'delivered' | 'failed' | 'superseded';

// Everything the notifications module needs about a request, so it never reads the requests table.
export interface RequestEvent {
  // clarified: an allowed actor fixed an ambiguous local time; the request is still pending.
  type: 'created' | 'clarified' | 'decided';
  tenantId: string;
  requestId: string;
  locationId: string;
  requesterId: string;
  localTime: string;
  zone: string;
  status: RequestStatus;
}

export interface NotificationsPort {
  // Runs inside the caller's transaction. Inserts pending rows, returns their ids.
  enqueueForEvent(tx: Tx, event: RequestEvent): Promise<string[]>;
  // Runs after the caller commits, in its own withTenant. Never throws on a failed delivery.
  deliverPending(tenantId: string, ids: string[]): Promise<void>;
}

export interface NotificationDto {
  id: string;
  kind: NotificationKind;
  recipient: string;
  request_id: string;
  location: string;
  message: string;
  status: NotificationStatus;
  reason: string | null;
  attempts: number;
  created_at: string;
  updated_at: string;
}

export const SettingsBody = z.strictObject({ enabled: z.boolean() });
export type SettingsBody = z.infer<typeof SettingsBody>;

export interface SettingsResponse {
  enabled: boolean;
}

export interface NotificationsDeps {
  policy: Policy;
}
