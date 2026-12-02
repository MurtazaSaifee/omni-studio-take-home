import type { Request } from '@prisma/client';
import type { RequestEvent } from '../contracts/notifications';
import type { RequestDto } from '../contracts/requests';

export function toDto(row: Request): RequestDto {
  return {
    id: row.id,
    location: row.locationId,
    requester: row.requesterId,
    status: row.status,
    local_time: row.localTime,
    zone: row.zone,
    offset: row.offset,
    utc: row.utc ? row.utc.toISOString() : null,
    time_status: row.timeStatus,
    decided_by: row.decidedBy,
    decided_at: row.decidedAt ? row.decidedAt.toISOString() : null,
    created_at: row.createdAt.toISOString(),
  };
}

export function toEvent(type: RequestEvent['type'], row: Request): RequestEvent {
  return {
    type,
    tenantId: row.tenantId,
    requestId: row.id,
    locationId: row.locationId,
    requesterId: row.requesterId,
    localTime: row.localTime,
    zone: row.zone,
    status: row.status,
  };
}
