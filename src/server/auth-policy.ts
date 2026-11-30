import { randomBytes as nodeRandomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';

interface AuthPolicyOptions {
  apiToken?: string;
  wsTicketTtlMs?: number;
  now?: () => number;
  randomBytes?: (bytes: number) => Buffer;
}

type HttpAuthResult =
  | { ok: true; mode: 'disabled' | 'bearer' }
  | {
      ok: false;
      statusCode: 401;
      reason: 'missing' | 'malformed' | 'invalid' | 'query-token-prohibited';
    };

interface IssuedWebSocketTicket {
  ticket: string;
  expiresAt: string;
}

const DEFAULT_WS_TICKET_TTL_MS = 30_000;

function hasQueryCredential(query: unknown): boolean {
  if (!query || typeof query !== 'object') return false;
  return Object.prototype.hasOwnProperty.call(query as Record<string, unknown>, 'token');
}

export function safeTokenEquals(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(actualBuffer, expectedBuffer);
}

export function parseBearer(
  authHeader: unknown,
): { ok: true; token: string } | { ok: false; malformed: boolean } {
  if (typeof authHeader !== 'string' || authHeader.trim() === '') {
    return { ok: false, malformed: false };
  }
  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer' || !parts[1]) {
    return { ok: false, malformed: true };
  }
  return { ok: true, token: parts[1] };
}

export class AuthPolicy {
  private readonly apiToken?: string;
  private readonly wsTicketTtlMs: number;
  private readonly now: () => number;
  private readonly randomBytes: (bytes: number) => Buffer;
  private readonly tickets = new Map<string, number>();

  constructor(options: AuthPolicyOptions = {}) {
    this.apiToken = options.apiToken;
    this.wsTicketTtlMs = options.wsTicketTtlMs ?? DEFAULT_WS_TICKET_TTL_MS;
    this.now = options.now ?? (() => Date.now());
    this.randomBytes = options.randomBytes ?? nodeRandomBytes;
  }

  get authEnabled(): boolean {
    return Boolean(this.apiToken);
  }

  validateHttpRequest(request: Pick<FastifyRequest, 'headers' | 'query'>): HttpAuthResult {
    if (!this.apiToken) {
      return { ok: true, mode: 'disabled' };
    }

    if (hasQueryCredential(request.query)) {
      return { ok: false, statusCode: 401, reason: 'query-token-prohibited' };
    }

    const parsed = parseBearer(request.headers.authorization);
    if (!parsed.ok) {
      return { ok: false, statusCode: 401, reason: parsed.malformed ? 'malformed' : 'missing' };
    }

    if (!safeTokenEquals(parsed.token, this.apiToken)) {
      return { ok: false, statusCode: 401, reason: 'invalid' };
    }

    return { ok: true, mode: 'bearer' };
  }

  issueWebSocketTicket(): IssuedWebSocketTicket {
    this.cleanupExpiredTickets();
    const ticket = `wst_${this.randomBytes(32).toString('base64url')}`;
    const expiresAtMs = this.now() + this.wsTicketTtlMs;
    this.tickets.set(ticket, expiresAtMs);
    return { ticket, expiresAt: new Date(expiresAtMs).toISOString() };
  }

  validateWebSocketRequest(request: Pick<FastifyRequest, 'query'>): boolean {
    if (!this.apiToken) return true;

    const query = (request.query ?? {}) as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(query, 'token')) return false;

    const ticket = query['ticket'];
    if (typeof ticket !== 'string' || ticket.length === 0) return false;

    const expiresAtMs = this.tickets.get(ticket);
    if (expiresAtMs === undefined) return false;

    const valid = expiresAtMs > this.now();
    this.tickets.delete(ticket);
    return valid;
  }

  private cleanupExpiredTickets(): void {
    const now = this.now();
    for (const [ticket, expiresAtMs] of this.tickets) {
      if (expiresAtMs <= now) {
        this.tickets.delete(ticket);
      }
    }
  }
}
