import { beforeAll, expect, test } from 'vitest';
import { readSeed, requestRows, reseed, validateSeed } from '../scripts/seed';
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

const rowCounts = async () => ({
  tenants: await ownerDb.tenant.count(),
  locations: await ownerDb.location.count(),
  users: await ownerDb.user.count(),
  destinations: await ownerDb.notificationDestination.count(),
  requests: await ownerDb.request.count(),
  counters: await ownerDb.tenantCounter.count(),
  notifications: await ownerDb.notification.count(),
});

test('a seed where an A2 request says Asia/Kolkata is refused, naming the request, both zones and the location', () => {
  const seed = readSeed({ includeDemo: false });
  seed.requests.find((r) => r.id === 'A-101')!.zone = 'Asia/Kolkata';
  expect(() => validateSeed(seed)).toThrow(
    'seed: request A-101 says zone Asia/Kolkata but location A2 is in America/New_York',
  );
});

test('the refused seed writes nothing: every row count is unchanged', async () => {
  const before = await rowCounts();
  expect(before.requests).toBe(1);

  // A copy of the real seed with the bad A2 request, plus one extra valid request,
  // so a load that slipped past validation would change the counts.
  const seed = readSeed({ includeDemo: true });
  const a101 = seed.requests.find((r) => r.id === 'A-101')!;
  a101.zone = 'Asia/Kolkata';
  seed.requests.push({ ...a101, id: 'A-102', zone: 'America/New_York', local_time: '2026-11-02 10:00' });

  await expect(reseed(ownerDb, { includeDemo: true }, seed)).rejects.toThrow(
    'seed: request A-101 says zone Asia/Kolkata but location A2 is in America/New_York',
  );
  expect(await rowCounts()).toEqual(before);
  const r = await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } });
  expect(r.zone).toBe('America/New_York');
});

test("the loader works out time with the venue register's zone and stores it, never the request's", () => {
  const seed = readSeed({ includeDemo: false });
  const a101 = seed.requests.find((r) => r.id === 'A-101')!;
  a101.zone = 'Asia/Kolkata';
  a101.local_time = '2026-11-02 10:00';
  // 10:00 in New York on 2 Nov 2026 is 15:00Z (EST, -05:00). In Kolkata it would be 04:30Z.
  expect(requestRows(seed)).toEqual([
    {
      id: 'A-101',
      tenantId: 'A',
      locationId: 'A2',
      requesterId: 'staff-a',
      status: 'pending',
      localTime: '2026-11-02 10:00',
      zone: 'America/New_York',
      timeStatus: 'resolved',
      utc: new Date('2026-11-02T15:00:00Z'),
      offset: '-05:00',
    },
  ]);
});

test("the venue register's zone decides an ambiguous wall time, even when the request names another zone", () => {
  // 01:30 on 1 Nov 2026 is ambiguous in New York (DST ends) but a plain time in Kolkata.
  const seed = readSeed({ includeDemo: false });
  seed.requests.find((r) => r.id === 'A-101')!.zone = 'Asia/Kolkata';
  expect(requestRows(seed)[0]).toMatchObject({
    zone: 'America/New_York',
    timeStatus: 'ambiguous',
    utc: null,
    offset: null,
  });
});
