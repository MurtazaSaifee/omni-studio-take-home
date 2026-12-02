// Shared helpers for the black-box acceptance suite. Written from the client brief and src/contracts only.
import { Writable } from 'node:stream';
import { buildApp } from '../../src/app';
import { ownerDb } from '../../src/kernel/testing';

export type App = ReturnType<typeof buildApp>;
type Method = 'GET' | 'POST' | 'PATCH';

export interface Res<T> {
  status: number;
  body: T;
  raw: string;
}

// Drives the real app through app.inject with the x-test-user identity header, so the real identity hook runs.
// Every raw response body is kept, so the config-marker check can scan them all.
export class Client {
  readonly bodies: string[] = [];

  constructor(readonly app: App) {}

  async call<T = any>(user: string | null, method: Method, url: string, payload?: unknown): Promise<Res<T>> {
    const res = await this.app.inject({
      method,
      url,
      headers: user === null ? {} : { 'x-test-user': user },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
    this.bodies.push(res.body);
    let body: unknown = res.body;
    try {
      body = res.body ? JSON.parse(res.body) : undefined;
    } catch {
      // Not JSON: keep the raw text so assertions report it.
    }
    return { status: res.statusCode, body: body as T, raw: res.body };
  }

  get<T = any>(user: string | null, url: string) {
    return this.call<T>(user, 'GET', url);
  }

  post<T = any>(user: string | null, url: string, payload?: unknown) {
    return this.call<T>(user, 'POST', url, payload ?? {});
  }

  patch<T = any>(user: string | null, url: string, payload: unknown) {
    return this.call<T>(user, 'PATCH', url, payload);
  }
}

// Builds the real app. With capture, every log line is collected in `log`.
export async function startApp(opts: { captureLog?: boolean } = {}) {
  const chunks: string[] = [];
  const logStream = new Writable({
    write(chunk, _enc, done) {
      chunks.push(chunk.toString());
      done();
    },
  });
  const app = opts.captureLog ? buildApp({ logStream }) : buildApp();
  await app.ready();
  return { app, client: new Client(app), log: () => chunks.join('') };
}

// Every notification row, read with the owner connection so nothing is hidden by tenant or role.
export async function allNotificationRows() {
  return ownerDb.notification.findMany({ orderBy: { createdAt: 'asc' } });
}

export async function notificationCount() {
  return ownerDb.notification.count();
}

// The fields that say who was told what, and how delivery went.
export function rowSummary(r: {
  tenantId: string;
  kind: string;
  recipientId: string;
  requestId: string;
  locationId: string;
  status: string;
  reason: string | null;
  attempts: number;
}) {
  return {
    tenantId: r.tenantId,
    kind: r.kind,
    recipientId: r.recipientId,
    requestId: r.requestId,
    locationId: r.locationId,
    status: r.status,
    reason: r.reason,
    attempts: r.attempts,
  };
}

// Sorts summaries so exact comparisons do not depend on insert order.
export function sortSummaries<T extends { kind: string; recipientId: string; requestId: string }>(rows: T[]) {
  const key = (r: T) => `${r.requestId}|${r.kind}|${r.recipientId}`;
  return [...rows].sort((a, b) => key(a).localeCompare(key(b)));
}

export async function requestRow(id: string) {
  return ownerDb.request.findUnique({ where: { id } });
}
