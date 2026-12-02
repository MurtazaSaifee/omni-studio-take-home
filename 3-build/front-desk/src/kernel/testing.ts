// Test helpers shared by every module. Tests only; never import from app code.
import { PrismaClient } from '@prisma/client';
import Fastify, { type FastifyInstance } from 'fastify';
import { reseed } from '../../scripts/seed';
import type { Actor } from '../contracts/actor';
import { config } from './config';
import { AppError } from './errors';
import { errorHandler } from './http';
import { reference } from './reference';

// Owner connection, for resets and for checking what is really in a table.
export const ownerDb = new PrismaClient({ datasourceUrl: config.migrationDatabaseUrl });

export async function resetDb() {
  await reseed(ownerDb, { includeDemo: true });
}

export async function actorFor(userId: string): Promise<Actor> {
  const user = await reference.getUser(userId);
  if (!user) throw new AppError(401, 'unauthenticated');
  const role = user.role === 'staff' || user.role === 'manager' ? user.role : null;
  return { id: user.id, tenantId: user.tenantId, role, locationIds: user.locationIds };
}

// A bare app for module tests: sets request.actor from x-test-user without the identity module.
// Acceptance tests use buildApp() from src/app.ts instead.
export async function testApp(register: (app: FastifyInstance) => Promise<void> | void) {
  const app = Fastify();
  app.decorateRequest('actor');
  app.setErrorHandler(errorHandler);
  app.addHook('onRequest', async (req) => {
    const id = req.headers['x-test-user'];
    if (typeof id !== 'string') throw new AppError(401, 'unauthenticated');
    req.actor = await actorFor(id);
  });
  await register(app);
  await app.ready();
  return app;
}
