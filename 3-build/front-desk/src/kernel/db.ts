import { type Prisma, PrismaClient } from '@prisma/client';
import { config } from './config';

export type Tx = Prisma.TransactionClient;

// Connects as app_user, which cannot bypass row-level security.
export const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });

// The only way to touch tenant data. The RLS policies read app.tenant_id,
// and set_config(..., true) scopes it to this transaction, so it cannot leak
// to the next query on the same pooled connection.
export function withTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return fn(tx);
  });
}
