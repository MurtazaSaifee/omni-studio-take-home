import type { Notification } from '@prisma/client';
import type { NotificationDto } from '../contracts/notifications';

// Never return raw Prisma rows: map to the contract's snake_case shape.
export function toDto(row: Notification): NotificationDto {
  return {
    id: row.id,
    kind: row.kind,
    recipient: row.recipientId,
    request_id: row.requestId,
    location: row.locationId,
    message: row.message,
    status: row.status,
    reason: row.reason,
    attempts: row.attempts,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}
