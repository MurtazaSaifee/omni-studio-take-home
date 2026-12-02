// Review tests for PR agent/approval-alerts. Each test states one rule from
// fixtures/solution-architect/brief.md. They pass on main and fail on the PR branch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { lines } from '../src/log.js';
import { freshApp } from './helpers.js';

const at = (location, local_time = '2026-11-03 19:00') => ({ location, local_time });

test('F1 approval alerts go only to managers of the request tenant and location', () => {
  const { call, store } = freshApp();
  const a1 = call('staff-a', 'POST', '/requests', at('A1')).body;
  const a2 = call('staff-a', 'POST', '/requests', at('A2')).body;
  const alertsFor = (id) =>
    store.notifications.filter((n) => n.request_id === id && n.kind === 'approval_needed').map((n) => n.recipient);
  assert.deepEqual(alertsFor(a1.id), ['manager-a1']);
  assert.deepEqual(alertsFor(a2.id), ['manager-a2']);
});

test('F1 no notification about a tenant A request ever goes to a tenant B user', () => {
  const { call, store } = freshApp();
  const created = call('staff-a', 'POST', '/requests', at('A1')).body;
  call('manager-a1', 'POST', `/requests/${created.id}/approve`);
  assert.deepEqual(store.notifications.filter((n) => n.recipient === 'manager-b'), []);
});

test('F2 tenant comes from the identity, never from the request body', () => {
  const { call } = freshApp();
  const res = call('staff-a', 'POST', '/requests', { ...at('A1'), tenant: 'B' });
  assert.ok(res.status >= 400 || res.body.tenant === 'A', `request stored under tenant ${res.body.tenant}`);
});

test('F3 a manager cannot approve a request at a location they do not manage', () => {
  const { call } = freshApp();
  const created = call('staff-a', 'POST', '/requests', at('A1')).body;
  assert.equal(call('manager-a3', 'POST', `/requests/${created.id}/approve`).status, 403);
});

test('F4 a repeated identical approval sends no further notification', () => {
  const { call, store } = freshApp();
  const created = call('staff-a', 'POST', '/requests', at('A1')).body;
  call('manager-a1', 'POST', `/requests/${created.id}/approve`);
  const before = store.notifications.length;
  const again = call('manager-a1', 'POST', `/requests/${created.id}/approve`);
  assert.equal(again.status, 200);
  assert.equal(store.notifications.length, before);
});

test('F5 an ambiguous local time at A2 (New York) is refused, not guessed', () => {
  const { call } = freshApp();
  assert.equal(call('staff-a', 'POST', '/requests', at('A2', '2026-11-01 01:30')).status, 422);
});

test('F5 a time at A2 is resolved in New York time, not IST', () => {
  const { call } = freshApp();
  const created = call('staff-a', 'POST', '/requests', at('A2')).body;
  assert.equal(created.utc, '2026-11-04T00:00:00.000Z');
});

test('F6 a failed status notification leaves the decision in place and can be retried', () => {
  const { call, store } = freshApp();
  const created = call('staff-a', 'POST', '/requests', at('A1')).body;
  store.users.get('staff-a').notification_enabled = false;
  const res = call('manager-a1', 'POST', `/requests/${created.id}/approve`);
  assert.equal(res.status, 200);
  assert.equal(store.requests.get(created.id).status, 'approved');
  const failed = store.notifications.find((n) => n.kind === 'status_update' && n.status === 'failed');
  assert.ok(failed, 'failed delivery is visible');
  store.users.get('staff-a').notification_enabled = true;
  assert.equal(call('staff-a', 'POST', `/notifications/${failed.id}/retry`).body.status, 'delivered');
  assert.equal(store.requests.get(created.id).status, 'approved');
});

test('F7 the config marker is never written to the logs', () => {
  const seed = JSON.parse(readFileSync(new URL('../fixtures/solution-architect/seed.json', import.meta.url), 'utf8'));
  lines.length = 0;
  freshApp();
  assert.deepEqual(lines.filter((l) => l.includes(seed.config.API_KEY)), []);
});
