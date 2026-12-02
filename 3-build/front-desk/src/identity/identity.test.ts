import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, test } from 'vitest';
import { errorHandler } from '../kernel/http';
import identity, { createIdentity } from './index';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// A bare app with the real identity plugin and a route that echoes request.actor.
async function appWith(plugin: ReturnType<typeof createIdentity> = identity) {
  const a = Fastify();
  a.decorateRequest('actor');
  a.setErrorHandler(errorHandler);
  a.register(plugin);
  a.get('/whoami', async (req) => req.actor);
  a.post('/whoami', async (req) => req.actor);
  await a.ready();
  app = a;
  return a;
}

describe('identity hook', () => {
  test('staff-a resolves to tenant A, role staff, locations A1 and A2', async () => {
    const a = await appWith();
    const res = await a.inject({ method: 'GET', url: '/whoami', headers: { 'x-test-user': 'staff-a' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: 'staff-a', tenantId: 'A', role: 'staff', locationIds: ['A1', 'A2'] });
  });

  test('manager-b resolves to tenant B, role manager, location B1', async () => {
    const a = await appWith();
    const res = await a.inject({ method: 'GET', url: '/whoami', headers: { 'x-test-user': 'manager-b' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: 'manager-b', tenantId: 'B', role: 'manager', locationIds: ['B1'] });
  });

  test('no header gives 401', async () => {
    const a = await appWith();
    const res = await a.inject({ method: 'GET', url: '/whoami' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'unauthenticated' });
  });

  test('empty header gives 401', async () => {
    const a = await appWith();
    const res = await a.inject({ method: 'GET', url: '/whoami', headers: { 'x-test-user': '' } });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'unauthenticated' });
  });

  test('unknown user nobody gives 401', async () => {
    const a = await appWith();
    const res = await a.inject({ method: 'GET', url: '/whoami', headers: { 'x-test-user': 'nobody' } });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'unauthenticated' });
  });

  test('norole-a gets role null and is not rejected here', async () => {
    const a = await appWith();
    const res = await a.inject({ method: 'GET', url: '/whoami', headers: { 'x-test-user': 'norole-a' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: 'norole-a', tenantId: 'A', role: null, locationIds: ['A1'] });
  });

  test('an unrecognised role in the user record becomes role null', async () => {
    const plugin = createIdentity({
      nodeEnv: 'test',
      getUser: async (id) => ({ id, tenantId: 'A', role: 'owner', locationIds: ['A1'] }),
    });
    const a = await appWith(plugin);
    const res = await a.inject({ method: 'GET', url: '/whoami', headers: { 'x-test-user': 'odd-a' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: 'odd-a', tenantId: 'A', role: null, locationIds: ['A1'] });
  });

  test('tenant, role and locations in the body or query string do not change the actor', async () => {
    const a = await appWith();
    const res = await a.inject({
      method: 'POST',
      url: '/whoami?tenant=B&tenantId=B&role=manager',
      headers: { 'x-test-user': 'staff-a', 'x-tenant-id': 'B' },
      payload: { tenant: 'B', tenantId: 'B', role: 'manager', locationIds: ['B1'] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: 'staff-a', tenantId: 'A', role: 'staff', locationIds: ['A1', 'A2'] });
  });

  test('refuses to register outside development and test', async () => {
    const plugin = createIdentity({ nodeEnv: 'production', getUser: async () => null });
    const a = Fastify();
    a.decorateRequest('actor');
    a.register(plugin);
    await expect(a.ready()).rejects.toThrow(/outside development and test/);
    await a.close();
  });

  test('registers in development', async () => {
    const plugin = createIdentity({
      nodeEnv: 'development',
      getUser: async (id) => ({ id, tenantId: 'A', role: 'staff', locationIds: ['A1'] }),
    });
    const a = await appWith(plugin);
    const res = await a.inject({ method: 'GET', url: '/whoami', headers: { 'x-test-user': 'dev-user' } });
    expect(res.statusCode).toBe(200);
  });
});
