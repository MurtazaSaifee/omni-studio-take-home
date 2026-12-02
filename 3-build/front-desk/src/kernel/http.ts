import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AppError } from './errors';

export function errorHandler(err: FastifyError | Error, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof AppError) {
    return reply.status(err.status).send({ ...err.extra, error: err.code, message: err.message });
  }
  if (err instanceof ZodError) {
    const issues = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return reply.status(400).send({ error: 'bad_request', issues });
  }
  if (err.name === 'PrismaClientInitializationError') {
    return reply.status(503).send({ error: 'unavailable', message: 'database unavailable' });
  }
  if ('statusCode' in err && typeof err.statusCode === 'number' && err.statusCode < 500) {
    return reply.status(err.statusCode).send({ error: 'bad_request', message: err.message });
  }
  req.log.error({ err }, 'unhandled error');
  return reply.status(500).send({ error: 'internal' });
}
