// Loads fixtures/solution-architect/seed.json (and, outside production, the demo identities)
// into the database with the owner connection.
//
// Deliberately not loaded: legacy_alert_targets (mixes tenants A and B; alerts are routed by
// tenant, location and role instead) and config (the API_KEY marker is never copied anywhere).
// Seeded requests are history, so they create no notifications.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { Temporal } from 'temporal-polyfill';
import { z } from 'zod';

const SeedFile = z.object({
  tenants: z.array(z.object({ id: z.string(), name: z.string() })),
  locations: z.array(z.object({ id: z.string(), tenant: z.string(), zone: z.string() })),
  users: z.array(
    z.object({
      id: z.string(),
      tenant: z.string(),
      role: z.string().optional(),
      locations: z.array(z.string()),
      notification_enabled: z.boolean().optional(),
    }),
  ),
  requests: z.array(
    z.object({
      id: z.string(),
      tenant: z.string(),
      location: z.string(),
      requester: z.string(),
      status: z.enum(['pending', 'approved', 'rejected']),
      local_time: z.string(),
      zone: z.string(),
      offset: z.string().nullable(),
    }),
  ),
});
export type SeedFile = z.infer<typeof SeedFile>;

const DemoFile = z.object({ users: SeedFile.shape.users });

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

export function readSeed({ includeDemo }: { includeDemo: boolean }): SeedFile {
  const seed = SeedFile.parse(read('../fixtures/solution-architect/seed.json'));
  if (includeDemo) seed.users.push(...DemoFile.parse(read('../fixtures/demo-identities.json')).users);
  return seed;
}

function isZone(zone: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// Refuse a seed that would break the tenant boundary or the venue's time zone, before anything is written.
export function validateSeed(seed: SeedFile) {
  const tenants = new Set(seed.tenants.map((t) => t.id));
  const locationTenant = new Map(seed.locations.map((l) => [l.id, l.tenant]));
  const locationZone = new Map(seed.locations.map((l) => [l.id, l.zone]));
  for (const l of seed.locations) {
    if (!tenants.has(l.tenant)) throw new Error(`seed: location ${l.id} has unknown tenant ${l.tenant}`);
    if (!isZone(l.zone)) throw new Error(`seed: location ${l.id} has unknown zone ${l.zone}`);
  }
  for (const u of seed.users) {
    if (!tenants.has(u.tenant)) throw new Error(`seed: user ${u.id} has unknown tenant ${u.tenant}`);
    for (const loc of u.locations) {
      if (locationTenant.get(loc) !== u.tenant) {
        throw new Error(`seed: user ${u.id} lists location ${loc} outside tenant ${u.tenant}`);
      }
    }
  }
  for (const r of seed.requests) {
    if (locationTenant.get(r.location) !== r.tenant) {
      throw new Error(`seed: request ${r.id} is at location ${r.location} outside tenant ${r.tenant}`);
    }
    const zone = locationZone.get(r.location);
    if (r.zone !== zone) {
      throw new Error(`seed: request ${r.id} says zone ${r.zone} but location ${r.location} is in ${zone}`);
    }
  }
}

// Classifies a seeded wall time. Seed rows are stored and flagged, never refused or guessed.
// Resolving times for new requests belongs to src/time.
function classifySeedTime(localTime: string, zone: string, offset: string | null) {
  const wall = Temporal.PlainDateTime.from(localTime.replace(' ', 'T'));
  if (offset) {
    const zdt = Temporal.ZonedDateTime.from(`${wall.toString()}${offset}[${zone}]`, { offset: 'reject' });
    return { timeStatus: 'resolved' as const, utc: new Date(zdt.epochMilliseconds), offset };
  }
  const earlier = wall.toZonedDateTime(zone, { disambiguation: 'earlier' });
  const later = wall.toZonedDateTime(zone, { disambiguation: 'later' });
  if (!earlier.toPlainDateTime().equals(wall)) return { timeStatus: 'nonexistent' as const, utc: null, offset: null };
  if (earlier.offset !== later.offset) return { timeStatus: 'ambiguous' as const, utc: null, offset: null };
  return { timeStatus: 'resolved' as const, utc: new Date(earlier.epochMilliseconds), offset: earlier.offset };
}

// Request rows for the loader. The venue register's zone always wins: the local time is classified
// with the location's zone and that zone is stored. The request's own zone is never used.
export function requestRows(seed: SeedFile) {
  const locationZone = new Map(seed.locations.map((l) => [l.id, l.zone]));
  return seed.requests.map((r) => {
    const zone = locationZone.get(r.location);
    if (!zone) throw new Error(`seed: request ${r.id} is at unknown location ${r.location}`);
    return {
      id: r.id,
      tenantId: r.tenant,
      locationId: r.location,
      requesterId: r.requester,
      status: r.status,
      localTime: r.local_time,
      zone,
      ...classifySeedTime(r.local_time, zone, r.offset),
    };
  });
}

// Owner connection only: truncates every table, then loads the seed in one transaction.
// Tests may pass a seed; otherwise the checked-in seed file is read.
export async function reseed(db: PrismaClient, opts: { includeDemo: boolean }, seed: SeedFile = readSeed(opts)) {
  validateSeed(seed);
  const roleOf = (role: string | undefined) => (role === 'staff' || role === 'manager' ? role : null);
  const lastRequest = new Map(seed.tenants.map((t) => [t.id, 100]));
  for (const r of seed.requests) {
    lastRequest.set(r.tenant, Math.max(lastRequest.get(r.tenant) ?? 100, Number(r.id.split('-')[1])));
  }

  await db.$transaction([
    db.$executeRawUnsafe(
      'TRUNCATE notifications, notification_destinations, requests, tenant_counters, users, locations, tenants',
    ),
    db.tenant.createMany({ data: seed.tenants }),
    db.location.createMany({ data: seed.locations.map((l) => ({ id: l.id, tenantId: l.tenant, zone: l.zone })) }),
    db.user.createMany({
      data: seed.users.map((u) => ({ id: u.id, tenantId: u.tenant, role: roleOf(u.role), locationIds: u.locations })),
    }),
    db.notificationDestination.createMany({
      data: seed.users.map((u) => ({ userId: u.id, tenantId: u.tenant, enabled: u.notification_enabled !== false })),
    }),
    db.request.createMany({ data: requestRows(seed) }),
    db.tenantCounter.createMany({
      data: [...lastRequest].map(([tenantId, last]) => ({ tenantId, lastRequest: last })),
    }),
  ]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { config } = await import('../src/kernel/config');
  if (!config.migrationDatabaseUrl) throw new Error('MIGRATION_DATABASE_URL is required to seed');
  const owner = new PrismaClient({ datasourceUrl: config.migrationDatabaseUrl });
  await reseed(owner, { includeDemo: config.nodeEnv !== 'production' });
  await owner.$disconnect();
  console.log('seed loaded');
}
