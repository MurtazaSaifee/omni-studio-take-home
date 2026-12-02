import type { RequestEvent } from '../contracts/notifications';

// Fixed message templates. Only the fields named here go into a message: no free text,
// no model calls, nothing read from the requests table.

export function approvalNeededMessage(e: Pick<RequestEvent, 'requestId' | 'locationId' | 'localTime' | 'zone'>) {
  return `Booking change ${e.requestId} at ${e.locationId} for ${e.localTime} (${e.zone}) needs your approval.`;
}

export function statusUpdateMessage(e: Pick<RequestEvent, 'requestId' | 'status'>) {
  return `Your booking change ${e.requestId} was ${e.status}.`;
}
