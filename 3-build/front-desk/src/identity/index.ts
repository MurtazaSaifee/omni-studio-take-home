import fp from 'fastify-plugin';
import type { Actor, Role } from '../contracts/actor';
import { config } from '../kernel/config';
import { AppError } from '../kernel/errors';
import { reference } from '../kernel/reference';

// Local test identity stub (WP-03). The caller names a seed user in the x-test-user header and
// the actor is built from that user's server-side record only. This is not authentication: it
// refuses to register outside development and test.

export const IDENTITY_HEADER = 'x-test-user';

interface UserRecord {
  id: string;
  tenantId: string;
  role: string | null;
  locationIds: string[];
}

export interface IdentityDeps {
  nodeEnv: string;
  getUser: (id: string) => Promise<UserRecord | null>;
}

const toRole = (role: string | null): Role | null => (role === 'staff' || role === 'manager' ? role : null);

export function createIdentity(deps: IdentityDeps) {
  return fp(async (app) => {
    if (deps.nodeEnv !== 'development' && deps.nodeEnv !== 'test') {
      throw new Error('identity stub refuses to run outside development and test');
    }

    app.addHook('onRequest', async (req) => {
      const id = req.headers[IDENTITY_HEADER];
      if (typeof id !== 'string' || id === '') throw new AppError(401, 'unauthenticated');

      const user = await deps.getUser(id);
      if (!user) throw new AppError(401, 'unauthenticated');

      const actor: Actor = {
        id: user.id,
        tenantId: user.tenantId,
        role: toRole(user.role),
        locationIds: [...user.locationIds],
      };
      req.actor = actor;
    });
  });
}

export default createIdentity({ nodeEnv: config.nodeEnv, getUser: reference.getUser });
