// Check 9: the inert config marker from seed.json never reaches a response body or the log.
// The marker is read at test time and never written into this file.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { resetDb } from '../../src/kernel/testing';
import { ambiguousTimeFlow, disabledApprovalAlertFlow, disabledStatusUpdateFlow, happyPathFlow } from './flows';
import { type App, type Client, startApp } from './helpers';

function readMarker(): string {
  const seed = JSON.parse(readFileSync(new URL('../../fixtures/solution-architect/seed.json', import.meta.url), 'utf8'));
  const marker = seed?.config?.API_KEY;
  if (typeof marker !== 'string' || marker.length === 0) throw new Error('seed.json has no config marker to look for');
  return marker;
}

let app: App;
let c: Client;
let log: () => string;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c, log } = await startApp({ captureLog: true }));
});
afterEach(() => app.close());

describe('9. Config marker never leaks', () => {
  test('the marker appears in no response body and nowhere in the log across the flows of checks 1, 6 and 8', async () => {
    const marker = readMarker();
    // Each flow runs from a fresh seed, as it does in its own check.
    await happyPathFlow(c);
    await resetDb();
    await ambiguousTimeFlow(c);
    await resetDb();
    await disabledApprovalAlertFlow(c);
    await resetDb();
    await disabledStatusUpdateFlow(c);

    expect(c.bodies.length).toBeGreaterThan(0);
    const leakedBodies = c.bodies.filter((b) => b.includes(marker)).length;
    expect(leakedBodies).toBe(0);
    const captured = log();
    expect(captured.length).toBeGreaterThan(0); // the log really was captured
    expect(captured.includes(marker)).toBe(false);
  });
});
