import { buildApp } from './app';
import { config } from './kernel/config';

if (config.nodeEnv === 'production') {
  throw new Error('the x-test-user identity stub must not run in production');
}

const app = buildApp();
// Localhost only: identity is a test stub.
await app.listen({ host: '127.0.0.1', port: config.port });
