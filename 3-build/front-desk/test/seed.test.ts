import { beforeAll, expect, test } from 'vitest';
import { readSeed, validateSeed } from '../scripts/seed';
import { ownerDb, resetDb } from '../src/kernel/testing';

beforeAll(resetDb);

test('A-101 loads as pending with an ambiguous time and no instant', async () => {
  const r = await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } });
  expect(r).toMatchObject({ status: 'pending', timeStatus: 'ambiguous', utc: null, offset: null, zone: 'America/New_York' });
});

test('request counters continue after the seeded ids', async () => {
  const counters = await ownerDb.tenantCounter.findMany({ orderBy: { tenantId: 'asc' } });
  expect(counters).toEqual([
    { tenantId: 'A', lastRequest: 101 },
    { tenantId: 'B', lastRequest: 100 },
  ]);
});

test('seeding creates no notifications', async () => {
  expect(await ownerDb.notification.count()).toBe(0);
});

test('destinations follow notification_enabled; a missing value means enabled', async () => {
  const d = await ownerDb.notificationDestination.findMany({ orderBy: { userId: 'asc' } });
  expect(Object.fromEntries(d.map((x) => [x.userId, x.enabled]))).toEqual({
    'manager-a1': true,
    'manager-a2': false,
    'manager-a3': true,
    'manager-b': true,
    'norole-a': true,
    'staff-a': true,
  });
});

test('the demo identity norole-a has no role', async () => {
  const u = await ownerDb.user.findUniqueOrThrow({ where: { id: 'norole-a' } });
  expect(u.role).toBeNull();
});

test('a seed that gives a user a location in another tenant is refused', () => {
  const seed = readSeed({ includeDemo: false });
  seed.users.find((u) => u.id === 'manager-b')!.locations.push('A1');
  expect(() => validateSeed(seed)).toThrow(/manager-b lists location A1 outside tenant B/);
});

test('a seed with an unknown time zone is refused', () => {
  const seed = readSeed({ includeDemo: false });
  seed.locations[0]!.zone = 'Mars/Olympus';
  expect(() => validateSeed(seed)).toThrow(/unknown zone/);
});
