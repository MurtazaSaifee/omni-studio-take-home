import { z } from 'zod';
import type { NotificationsPort } from './notifications';
import type { Policy } from './policy';
import type { TimeResolver } from './time';

// Routes and responses. Bodies are bare (no wrapper object). Errors are { error, message, ...extra }.
//   POST /requests                 201  RequestDto
//   GET  /requests                 200  RequestDto[]   (filtered to what the actor may view)
//   GET  /requests/:id             200  RequestDto
//   POST /requests/:id/approve     200  DecideResult
//   POST /requests/:id/reject      200  DecideResult
//   POST /requests/:id/clarify     200  RequestDto

const Offset = z.string().regex(/^[+-]\d{2}:\d{2}$/);

// Strict: any other field (tenant, requester, status, zone) is a 400.
export const CreateRequestBody = z.strictObject({
  location: z.string().min(1),
  local_time: z.string().min(1),
  offset: Offset.optional(),
});
export type CreateRequestBody = z.infer<typeof CreateRequestBody>;

export const ClarifyBody = z.strictObject({ offset: Offset });
export type ClarifyBody = z.infer<typeof ClarifyBody>;

export type RequestStatus = 'pending' | 'approved' | 'rejected';
export type TimeStatus = 'resolved' | 'ambiguous' | 'nonexistent';

export interface RequestDto {
  id: string;
  location: string;
  requester: string;
  status: RequestStatus;
  local_time: string;
  zone: string;
  offset: string | null;
  utc: string | null; // ISO instant, null until the time is resolved
  time_status: TimeStatus;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface DecideResult {
  request: RequestDto;
  repeated: boolean;
}

// Passed in by src/app.ts. The requests module never imports these modules directly.
export interface RequestsDeps {
  policy: Policy;
  time: TimeResolver;
  notifications: NotificationsPort;
}
