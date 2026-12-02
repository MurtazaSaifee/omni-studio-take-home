// WP-01: tenant isolation holds in Postgres itself, even for queries that skip withTenant.
import { beforeEach, expect, test } from 'vitest';
import { prisma, withTenant } from '../../src/kernel/db';
import { ownerDb, resetDb } from '../../src/kernel/testing';

beforeEach(resetDb);

test('without a tenant set, the app role sees no tenant rows', async () => {
  expect(await ownerDb.request.count()).toBe(1); // A-101 is really there
  expect(await prisma.request.count()).toBe(0);
  expect(await prisma.notificationDestination.count()).toBe(0);
});

test('tenant A sees its own row; tenant B cannot read it by id', async () => {
  expect(await withTenant('A', (tx) => tx.request.findUnique({ where: { id: 'A-101' } }))).not.toBeNull();
  expect(await withTenant('B', (tx) => tx.request.findUnique({ where: { id: 'A-101' } }))).toBeNull();
});

test('tenant B cannot update a tenant A row', async () => {
  const res = await withTenant('B', (tx) =>
    tx.request.updateMany({ where: { id: 'A-101' }, data: { status: 'approved' } }),
  );
  expect(res.count).toBe(0);
  expect((await ownerDb.request.findUniqueOrThrow({ where: { id: 'A-101' } })).status).toBe('pending');
});

test('tenant B cannot insert a row tagged with tenant A', async () => {
  await expect(
    withTenant('B', (tx) =>
      tx.request.create({
        data: {
          id: 'A-999',
          tenantId: 'A',
          locationId: 'A1',
          requesterId: 'staff-a',
          localTime: '2026-11-03 19:00',
          zone: 'Asia/Kolkata',
          timeStatus: 'resolved',
        },
      }),
    ),
  ).rejects.toThrow(/row-level security/);
});

test('the tenant setting does not outlive its transaction', async () => {
  await withTenant('A', (tx) => tx.request.count());
  expect(await prisma.request.count()).toBe(0);
});

test('the app role cannot switch row-level security off or delete rows', async () => {
  await expect(prisma.$executeRawUnsafe('ALTER TABLE requests DISABLE ROW LEVEL SECURITY')).rejects.toThrow();
  await expect(withTenant('A', (tx) => tx.request.deleteMany({}))).rejects.toThrow();
});
