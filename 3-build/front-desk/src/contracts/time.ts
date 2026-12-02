export type TimeResolution =
  | { kind: 'resolved'; utc: string; offset: string }
  | { kind: 'ambiguous'; candidates: string[] } // earlier offset first, e.g. ['-04:00', '-05:00']
  | { kind: 'nonexistent' };

export interface TimeResolver {
  // localTime is 'YYYY-MM-DD HH:mm' in the named IANA zone. Never guesses an offset.
  // Throws AppError 422 'bad_local_time' for a malformed time, and
  // 422 'offset_mismatch' when the given offset is not one the zone has at that time.
  resolveLocalTime(localTime: string, zone: string, offset?: string): TimeResolution;
}
