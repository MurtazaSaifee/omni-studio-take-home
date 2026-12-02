// Check 6: an ambiguous local time is refused until someone says which offset was meant.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ownerDb, resetDb } from '../../src/kernel/testing';
import { ambiguousTimeFlow } from './flows';
import { type App, type Client, startApp } from './helpers';

let app: App;
let c: Client;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c } = await startApp());
});
afterEach(() => app.close());

describe('6. Ambiguous time refused until clarified', () => {
  test('A-101 approve is 409, a new ambiguous create is 422 with both offsets, and clarify then approve succeeds', async () => {
    await ambiguousTimeFlow(c);
  });

  test('a nonexistent spring-forward time at A2 (2026-03-08 02:30) is 422 nonexistent_local_time and creates nothing', async () => {
    const before = await ownerDb.request.count();
    const res = await c.post('staff-a', '/requests', { location: 'A2', local_time: '2026-03-08 02:30' });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('nonexistent_local_time');
    expect(await ownerDb.request.count()).toBe(before);
  });
});
