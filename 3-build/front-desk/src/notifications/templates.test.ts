import { expect, test } from 'vitest';
import type { RequestEvent } from '../contracts/notifications';
import { approvalNeededMessage, statusUpdateMessage } from './templates';

const event: RequestEvent = {
  type: 'created',
  tenantId: 'A',
  requestId: 'A-123',
  locationId: 'A2',
  requesterId: 'staff-a',
  localTime: '2026-12-05 19:30',
  zone: 'America/New_York',
  status: 'pending',
};

test('approval_needed message is exactly the template', () => {
  expect(approvalNeededMessage(event)).toBe(
    'Booking change A-123 at A2 for 2026-12-05 19:30 (America/New_York) needs your approval.',
  );
});

test('status_update message is exactly the template', () => {
  expect(statusUpdateMessage({ ...event, status: 'approved' })).toBe('Your booking change A-123 was approved.');
  expect(statusUpdateMessage({ ...event, status: 'rejected' })).toBe('Your booking change A-123 was rejected.');
});

test('messages carry no other fields', () => {
  const approval = approvalNeededMessage(event);
  const update = statusUpdateMessage({ ...event, status: 'approved' });
  for (const msg of [approval, update]) {
    expect(msg).not.toContain(event.requesterId);
  }
  expect(update).not.toContain(event.locationId);
  expect(update).not.toContain(event.zone);
});
