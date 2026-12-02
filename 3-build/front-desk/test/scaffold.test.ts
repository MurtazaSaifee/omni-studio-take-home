import { expect, test } from 'vitest';
import { buildApp } from '../src/app';

// WP-00: the app boots and every module route is registered. Status codes are left to each module's tests,
// so this stays true while stubs are replaced one merge at a time.
test('app boots and module routes are wired', async () => {
  const app = buildApp();
  await app.ready();
  const routes = [
    ['POST', '/requests'],
    ['GET', '/requests'],
    ['GET', '/requests/:id'],
    ['POST', '/requests/:id/approve'],
    ['POST', '/requests/:id/reject'],
    ['POST', '/requests/:id/clarify'],
    ['GET', '/notifications'],
    ['POST', '/notifications/:id/retry'],
    ['PATCH', '/me/notification-settings'],
  ] as const;
  for (const [method, url] of routes) {
    expect(app.hasRoute({ method, url }), `${method} ${url}`).toBe(true);
  }
  await app.close();
});
