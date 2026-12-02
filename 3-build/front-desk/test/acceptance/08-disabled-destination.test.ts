// Check 8: a failed delivery is visible and retryable, and a retry never repeats or undoes the request change.
import { afterEach, beforeEach, describe, test } from 'vitest';
import { resetDb } from '../../src/kernel/testing';
import { disabledApprovalAlertFlow, disabledStatusUpdateFlow } from './flows';
import { type App, type Client, startApp } from './helpers';

let app: App;
let c: Client;
beforeEach(async () => {
  await resetDb();
  ({ app, client: c } = await startApp());
});
afterEach(() => app.close());

describe('8. Disabled destination, then retry', () => {
  test('approval alert to disabled manager-a2 fails visibly, then retry delivers it and leaves the request alone', async () => {
    await disabledApprovalAlertFlow(c);
  });

  test('status update to disabled staff-a fails visibly, then retry delivers it and leaves the decision alone', async () => {
    await disabledStatusUpdateFlow(c);
  });
});
