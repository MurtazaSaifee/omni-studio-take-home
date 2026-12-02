import type { FastifyServerOptions } from 'fastify';
import { config } from './config';

// Fastify's default serializers log method, url and status only, never bodies.
// Auth headers are redacted in case a serializer ever adds headers.
export const loggerOptions: FastifyServerOptions['logger'] =
  config.nodeEnv === 'test'
    ? false
    : { level: 'info', redact: ['req.headers.authorization', 'req.headers.cookie'] };
