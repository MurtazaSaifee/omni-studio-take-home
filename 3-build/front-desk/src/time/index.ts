import { Temporal } from 'temporal-polyfill';
import type { TimeResolution, TimeResolver } from '../contracts/time';
import { AppError } from '../kernel/errors';

// Local wall time to UTC (WP-05). Never guesses: a wall time that happens twice is returned as
// ambiguous with both offsets, one that never happens is nonexistent, and a caller-supplied offset
// must be one the zone really has at that wall time.

const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;

function parseLocalTime(localTime: string): Temporal.PlainDateTime {
  const m = LOCAL_TIME.exec(localTime);
  if (!m) throw new AppError(422, 'bad_local_time');
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [number, number, number, number, number];
  try {
    // overflow 'reject' refuses 2026-02-30 or 25:00 instead of clamping them.
    return Temporal.PlainDateTime.from({ year, month, day, hour, minute }, { overflow: 'reject' });
  } catch {
    throw new AppError(422, 'bad_local_time');
  }
}

// Every instant at which the zone's clocks read this wall time: none, one, or two (earlier first).
function instantsAt(wall: Temporal.PlainDateTime, zone: string): Temporal.ZonedDateTime[] {
  const found: Temporal.ZonedDateTime[] = [];
  for (const disambiguation of ['earlier', 'later'] as const) {
    const zdt = wall.toZonedDateTime(zone, { disambiguation });
    // In a gap Temporal shifts the clock; a shifted result is not this wall time.
    if (!zdt.toPlainDateTime().equals(wall)) continue;
    if (found.some((f) => f.epochNanoseconds === zdt.epochNanoseconds)) continue;
    found.push(zdt);
  }
  return found;
}

function assertZone(zone: string) {
  try {
    Temporal.Now.zonedDateTimeISO(zone);
  } catch {
    // Zones come from the location register, so an unknown one is a data fault, not user input.
    throw new Error('unknown time zone');
  }
}

const toUtc = (zdt: Temporal.ZonedDateTime) => new Date(zdt.epochMilliseconds).toISOString();

export const time: TimeResolver = {
  resolveLocalTime(localTime: string, zone: string, offset?: string): TimeResolution {
    const wall = parseLocalTime(localTime);
    assertZone(zone);
    const candidates = instantsAt(wall, zone);

    if (offset !== undefined) {
      const match = candidates.find((c) => c.offset === offset);
      if (!match) throw new AppError(422, 'offset_mismatch');
      return { kind: 'resolved', utc: toUtc(match), offset: match.offset };
    }

    if (candidates.length === 0) return { kind: 'nonexistent' };
    if (candidates.length > 1) return { kind: 'ambiguous', candidates: candidates.map((c) => c.offset) };
    const only = candidates[0]!;
    return { kind: 'resolved', utc: toUtc(only), offset: only.offset };
  },
};
