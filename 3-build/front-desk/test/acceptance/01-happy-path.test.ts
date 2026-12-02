// Check 1: staff create, the right manager approves, and exactly the right people are told.
import { afterEach, beforeEach, describe, test } from 'vitest';
import { resetDb } from '../../src/kernel/testing';
import { happyPathFlow } from './flows';
import { type App, type Client, startApp } from './helpers';

let app: App;
let c: Client;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c } = await startApp());
});
afterEach(() => app.close());

describe('1. Happy path', () => {
  test('staff-a creates at A1, manager-a1 approves, and exactly two delivered notifications exist', async () => {
    await happyPathFlow(c);
  });
});
