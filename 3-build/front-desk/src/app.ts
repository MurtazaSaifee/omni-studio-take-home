import Fastify from 'fastify';
import identity from './identity';
import { errorHandler } from './kernel/http';
import { loggerOptions } from './kernel/logger';
import notificationRoutes, { createNotifications } from './notifications';
import { policy } from './policy';
import requests from './requests';
import { time } from './time';

// Wiring only. Modules never import each other; they are passed in here.
// logStream lets tests capture log output, to prove nothing sensitive is written.
export function buildApp(opts: { logStream?: NodeJS.WritableStream } = {}) {
  const logger = opts.logStream ? { level: 'info', stream: opts.logStream } : loggerOptions;
  const app = Fastify({ logger });
  app.decorateRequest('actor');
  app.setErrorHandler(errorHandler);

  app.register(identity);
  app.register(requests, { policy, time, notifications: createNotifications({ log: app.log }) });
  app.register(notificationRoutes, { policy });

  return app;
}
