export type Role = 'staff' | 'manager';

// Who is acting. Built only from the server-side user record, never from the request.
export interface Actor {
  id: string;
  tenantId: string;
  role: Role | null; // null: missing or unknown role, denied everything by policy
  locationIds: string[];
}

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor;
  }
}
