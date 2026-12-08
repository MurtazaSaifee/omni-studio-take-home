import type { Request } from '@prisma/client';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { ClarifyBody, CreateRequestBody, type DecideResult, type RequestsDeps } from '../contracts/requests';
import type { TimeResolution } from '../contracts/time';
import { withTenant } from '../kernel/db';
import { AppError } from '../kernel/errors';
import { reference } from '../kernel/reference';
import { toDto, toEvent } from './dto';

type WithId = { Params: { id: string } };

// Refuse anything but a resolved time. Never default an offset.
function requireResolved(res: TimeResolution) {
  if (res.kind === 'ambiguous') {
    throw new AppError(422, 'ambiguous_local_time', 'local time is ambiguous; give an offset', {
      candidates: res.candidates,
    });
  }
  if (res.kind === 'nonexistent') {
    throw new AppError(422, 'nonexistent_local_time', 'local time does not exist in this zone');
  }
  return res;
}

const requests: FastifyPluginAsync<RequestsDeps> = async (app, { policy, time, notifications }) => {
  // Runs after the transaction has committed. A failed delivery never changes the request.
  async function deliver(req: FastifyRequest, tenantId: string, ids: string[]) {
    try {
      await notifications.deliverPending(tenantId, ids);
    } catch (err) {
      req.log.error({ err }, 'notification delivery failed');
    }
  }

  app.post('/requests', async (req, reply) => {
    const body = CreateRequestBody.parse(req.body);
    const actor = req.actor;

    const location = await reference.getLocation(body.location);
    if (!location) throw new AppError(404, 'not_found', 'location not found');
    policy.assertCanCreate(actor, location);

    const resolved = requireResolved(time.resolveLocalTime(body.local_time, location.zone, body.offset));

    const { row, ids } = await withTenant(actor.tenantId, async (tx) => {
      const counter = await tx.tenantCounter.update({
        where: { tenantId: actor.tenantId },
        data: { lastRequest: { increment: 1 } },
      });
      const row = await tx.request.create({
        data: {
          id: `${actor.tenantId}-${counter.lastRequest}`,
          tenantId: actor.tenantId,
          locationId: location.id,
          requesterId: actor.id,
          status: 'pending',
          localTime: body.local_time,
          zone: location.zone,
          offset: resolved.offset,
          utc: new Date(resolved.utc),
          timeStatus: 'resolved',
        },
      });
      const ids = await notifications.enqueueForEvent(tx, toEvent('created', row));
      return { row, ids };
    });

    await deliver(req, actor.tenantId, ids);
    return reply.status(201).send(toDto(row));
  });

  // Silently filtered to what the actor may view; never a 403.
  app.get('/requests', async (req) => {
    const actor = req.actor;
    const rows = await withTenant(actor.tenantId, (tx) => tx.request.findMany({ orderBy: { createdAt: 'asc' } }));
    return rows
      .filter((row) => {
        try {
          policy.assertCanView(actor, row);
          return true;
        } catch (err) {
          if (err instanceof AppError) return false;
          throw err;
        }
      })
      .map(toDto);
  });

  app.get<WithId>('/requests/:id', async (req) => {
    const actor = req.actor;
    const row = await withTenant(actor.tenantId, (tx) => tx.request.findUnique({ where: { id: req.params.id } }));
    if (!row) throw new AppError(404, 'not_found', 'request not found');
    policy.assertCanView(actor, row);
    return toDto(row);
  });

  // Approve and reject. Only the URL picks the target status; the body is never read.
  const decide = (target: 'approved' | 'rejected') => async (req: FastifyRequest<WithId>) => {
    const actor = req.actor;
    const id = req.params.id;

    const result = await withTenant(actor.tenantId, async (tx): Promise<{ row: Request; ids: string[] | null }> => {
      // Status before time: a decided request is either a repeat or not_pending, whatever its time.
      const settled = (row: Request) => {
        if (row.status === target) return { row, ids: null };
        throw new AppError(409, 'not_pending', `request is already ${row.status}`);
      };

      const row = await tx.request.findUnique({ where: { id } });
      if (!row) throw new AppError(404, 'not_found', 'request not found');
      policy.assertCanDecide(actor, row);
      if (row.status !== 'pending') return settled(row);
      if (target === 'approved' && row.timeStatus !== 'resolved') {
        throw new AppError(409, 'time_unresolved', 'clarify the local time before approving');
      }

      // Only one decision can win: the row must still be pending when the update runs.
      const changed = await tx.request.updateMany({
        where: { id, status: 'pending' },
        data: { status: target, decidedBy: actor.id, decidedAt: new Date() },
      });
      if (changed.count === 0) return settled(await tx.request.findUniqueOrThrow({ where: { id } }));

      const updated = await tx.request.findUniqueOrThrow({ where: { id } });
      const ids = await notifications.enqueueForEvent(tx, toEvent('decided', updated));
      return { row: updated, ids };
    });

    if (result.ids === null) return { request: toDto(result.row), repeated: true } satisfies DecideResult;
    await deliver(req, actor.tenantId, result.ids);
    return { request: toDto(result.row), repeated: false } satisfies DecideResult;
  };
  app.post<WithId>('/requests/:id/approve', decide('approved'));
  app.post<WithId>('/requests/:id/reject', decide('rejected'));

  // Resolves a stored ambiguous or nonexistent time with an offset the client chose. Saving the time and
  // enqueuing the clarified alerts for the location's managers happen in one transaction; delivery runs after it.
  app.post<WithId>('/requests/:id/clarify', async (req) => {
    const body = ClarifyBody.parse(req.body);
    const actor = req.actor;
    const id = req.params.id;

    const { row, ids } = await withTenant(actor.tenantId, async (tx) => {
      const row = await tx.request.findUnique({ where: { id } });
      if (!row) throw new AppError(404, 'not_found', 'request not found');
      policy.assertCanClarify(actor, row);
      const notClarifiable = () => new AppError(409, 'not_clarifiable', 'request is not pending with an unresolved time');
      if (row.status !== 'pending' || row.timeStatus === 'resolved') throw notClarifiable();

      const resolved = requireResolved(time.resolveLocalTime(row.localTime, row.zone, body.offset));
      const changed = await tx.request.updateMany({
        where: { id, status: 'pending', timeStatus: { not: 'resolved' } },
        data: { utc: new Date(resolved.utc), offset: resolved.offset, timeStatus: 'resolved' },
      });
      if (changed.count === 0) throw notClarifiable();

      const updated = await tx.request.findUniqueOrThrow({ where: { id } });
      const ids = await notifications.enqueueForEvent(tx, toEvent('clarified', updated));
      return { row: updated, ids };
    });

    await deliver(req, actor.tenantId, ids);
    return toDto(row);
  });
};

export default requests;
