import { prisma, type Tx } from './db';

// Read-only reference data (tenants, locations, users). These tables have no RLS
// because identity lookup happens before the tenant is known. app_user can only SELECT them.
export const reference = {
  getUser: (id: string) => prisma.user.findUnique({ where: { id } }),

  getLocation: (id: string) => prisma.location.findUnique({ where: { id } }),

  // Pass the caller's tx when one is open, so a request never holds two pool connections.
  managersFor: (tenantId: string, locationId: string, db: Tx = prisma) =>
    db.user.findMany({
      where: { tenantId, role: 'manager', locationIds: { has: locationId } },
      orderBy: { id: 'asc' },
    }),
};
