import { describe, expect, test } from 'vitest';
import { AppError } from '../kernel/errors';
import { time } from './index';

function expect422(fn: () => unknown, code: string) {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(AppError);
  expect((caught as AppError).status).toBe(422);
  expect((caught as AppError).code).toBe(code);
}

describe('resolveLocalTime without an offset', () => {
  test('2026-11-03 19:00 in Asia/Kolkata resolves to 13:30Z', () => {
    expect(time.resolveLocalTime('2026-11-03 19:00', 'Asia/Kolkata')).toEqual({
      kind: 'resolved',
      utc: '2026-11-03T13:30:00.000Z',
      offset: '+05:30',
    });
  });

  test('2026-11-01 01:30 in America/New_York is ambiguous, earlier offset first', () => {
    expect(time.resolveLocalTime('2026-11-01 01:30', 'America/New_York')).toEqual({
      kind: 'ambiguous',
      candidates: ['-04:00', '-05:00'],
    });
  });

  test('2026-03-08 02:30 in America/New_York is nonexistent', () => {
    expect(time.resolveLocalTime('2026-03-08 02:30', 'America/New_York')).toEqual({ kind: 'nonexistent' });
  });

  test('2026-10-25 01:30 in Europe/London is ambiguous, earlier offset first', () => {
    expect(time.resolveLocalTime('2026-10-25 01:30', 'Europe/London')).toEqual({
      kind: 'ambiguous',
      candidates: ['+01:00', '+00:00'],
    });
  });

  test('2026-03-29 01:30 in Europe/London is nonexistent', () => {
    expect(time.resolveLocalTime('2026-03-29 01:30', 'Europe/London')).toEqual({ kind: 'nonexistent' });
  });

  test('an ordinary New York time resolves with its single offset', () => {
    expect(time.resolveLocalTime('2026-11-02 09:00', 'America/New_York')).toEqual({
      kind: 'resolved',
      utc: '2026-11-02T14:00:00.000Z',
      offset: '-05:00',
    });
  });
});

describe('resolveLocalTime with an offset', () => {
  test('the ambiguous New York time with -04:00 gives 05:30Z', () => {
    expect(time.resolveLocalTime('2026-11-01 01:30', 'America/New_York', '-04:00')).toEqual({
      kind: 'resolved',
      utc: '2026-11-01T05:30:00.000Z',
      offset: '-04:00',
    });
  });

  test('the ambiguous New York time with -05:00 gives 06:30Z', () => {
    expect(time.resolveLocalTime('2026-11-01 01:30', 'America/New_York', '-05:00')).toEqual({
      kind: 'resolved',
      utc: '2026-11-01T06:30:00.000Z',
      offset: '-05:00',
    });
  });

  test('+05:30 for a New York time gives 422 offset_mismatch', () => {
    expect422(() => time.resolveLocalTime('2026-11-01 01:30', 'America/New_York', '+05:30'), 'offset_mismatch');
    expect422(() => time.resolveLocalTime('2026-11-02 09:00', 'America/New_York', '+05:30'), 'offset_mismatch');
  });

  test('an offset the zone does not have at that date gives offset_mismatch', () => {
    // -04:00 is New York summer time; 9 November is already standard time.
    expect422(() => time.resolveLocalTime('2026-11-09 09:00', 'America/New_York', '-04:00'), 'offset_mismatch');
  });

  test('an offset cannot rescue a nonexistent time', () => {
    expect422(() => time.resolveLocalTime('2026-03-08 02:30', 'America/New_York', '-05:00'), 'offset_mismatch');
    expect422(() => time.resolveLocalTime('2026-03-08 02:30', 'America/New_York', '-04:00'), 'offset_mismatch');
  });

  test('a malformed offset gives offset_mismatch', () => {
    expect422(() => time.resolveLocalTime('2026-11-03 19:00', 'Asia/Kolkata', '+0530'), 'offset_mismatch');
    expect422(() => time.resolveLocalTime('2026-11-03 19:00', 'Asia/Kolkata', ''), 'offset_mismatch');
  });
});

describe('malformed local times', () => {
  test('2026-11-01 alone gives 422 bad_local_time', () => {
    expect422(() => time.resolveLocalTime('2026-11-01', 'America/New_York'), 'bad_local_time');
  });

  test.each([
    '2026-11-01T01:30',
    '2026-11-01 01:30:00',
    '2026-11-01 1:30',
    '2026-11-01 01:30-04:00',
    ' 2026-11-01 01:30',
    '2026-02-30 10:00',
    '2026-11-01 24:00',
    '2026-13-01 10:00',
    '',
  ])('%j gives 422 bad_local_time', (input) => {
    expect422(() => time.resolveLocalTime(input, 'America/New_York'), 'bad_local_time');
  });

  test('a malformed time is refused even when an offset is given', () => {
    expect422(() => time.resolveLocalTime('2026-11-01', 'America/New_York', '-04:00'), 'bad_local_time');
  });
});

describe('unknown zone', () => {
  test('throws instead of defaulting to any zone', () => {
    expect(() => time.resolveLocalTime('2026-11-03 19:00', 'Mars/Olympus')).toThrow('unknown time zone');
  });
});
