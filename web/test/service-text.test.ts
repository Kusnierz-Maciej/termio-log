// The Service page's rules and texts: calibration offsets, the link test report, protocol log lines.
import { describe, expect, it } from 'vitest';
import {
  calibrationChangeLines,
  describeCorrection,
  frameLine,
  frameResult,
  linkTestRows,
  parseCorrection,
  withNewOffset,
} from '../src/app/service-text';
import type { LinkTestStep } from '../src/hal/link-test';

describe('calibration', () => {
  it('describes an offset with its raw value', () => {
    expect(describeCorrection(0.5, 0xff85, '°C')).toBe('+0.5 °C (raw 0xFF85)');
    expect(describeCorrection(-1.2, undefined, '%RH')).toBe('-1.2 %RH');
    expect(describeCorrection(null, 0xffff, '°C')).toBe('not set (raw 0xFFFF)');
  });

  it('typed offsets: empty keeps, numbers within ±10, anything else refused', () => {
    expect(parseCorrection('')).toBeNull();
    expect(parseCorrection('  ')).toBeNull();
    expect(parseCorrection('-0.5')).toBe(-0.5);
    expect(parseCorrection(10)).toBe(10);
    expect(() => parseCorrection('abc')).toThrow('Corrections are numbers');
    expect(() => parseCorrection('10.1')).toThrow('Corrections go from -10 to 10.');
  });

  it('previews the reading plus the offset after Apply (the reading never includes it)', () => {
    // The reading never includes the offset (TERMIOPLUS, 2026-12-09): reading + the offset after Apply.
    expect(withNewOffset(20, 0.5, '1', false)).toBeCloseTo(21);
    expect(withNewOffset(20, 0.5, '', false)).toBeCloseTo(20.5); // keep
    expect(withNewOffset(20, null, '-1', false)).toBeCloseTo(19);
    expect(withNewOffset(20, 0.5, '', true)).toBeCloseTo(20); // not set = 0
  });

  it('the question lists only what changes, or "not set" for both', () => {
    const cal = { tempOffset: null, humOffset: 1, tempRaw: 0xffff, humRaw: 0xff8a };
    expect(calibrationChangeLines(cal, 0.5, null, false, true)).toEqual(['Temperature: not set (raw 0xFFFF) → +0.5 °C (raw 0xFF85)']);
    const unset = calibrationChangeLines(cal, null, null, true, true);
    expect(unset).toHaveLength(2);
    expect(unset[1]).toBe('Humidity: +1.0 %RH (raw 0xFF8A) → not set');
    expect(calibrationChangeLines(cal, null, null, true, false)).toHaveLength(1);
  });
});

describe('link test report', () => {
  it('counts whole replies and says what happened to the rest', () => {
    const steps: LinkTestStep[] = [
      { registers: 1, expectedBytes: 7, attempts: [{ outcome: 'ok', bytesReceived: 7, elapsedMs: 10 }, { outcome: 'ok', bytesReceived: 7, elapsedMs: 21 }] },
      {
        registers: 29,
        expectedBytes: 63,
        attempts: [
          { outcome: 'incomplete', bytesReceived: 32, elapsedMs: 500 },
          { outcome: 'incomplete', bytesReceived: 40, elapsedMs: 500 },
          { outcome: 'noReply', bytesReceived: 0, elapsedMs: 500 },
        ],
      },
    ];
    expect(linkTestRows(steps)).toEqual([
      { reply: '1 reg (7 bytes)', ok: '2 / 2', details: 'avg 16 ms' },
      { reply: '29 reg (63 bytes)', ok: '0 / 3', details: '1 no reply, 2 incomplete (got 32–40 of 63 bytes)' },
    ]);
  });
});

describe('protocol log', () => {
  const time = new Date(2026, 11, 8, 21, 4, 5, 7);
  it('sent frames have no result; received ones the CRC check or the error', () => {
    expect(frameLine({ direction: 'tx', bytes: Uint8Array.of(0xff, 3), time })).toBe('21:04:05.007 -> FF 03');
    expect(frameLine({ direction: 'rx', bytes: Uint8Array.of(1), ok: true, time })).toBe('21:04:05.007 <- 01 CRC OK');
    expect(frameResult({ direction: 'rx', bytes: new Uint8Array(), ok: false, error: 'No reply.', time })).toBe('No reply');
  });
});
