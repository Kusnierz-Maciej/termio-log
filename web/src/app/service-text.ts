// The Service page's rules and texts, without the page: calibration offsets (described, checked,
// previewed, and the before / after lines of the confirmation), the link test report, and the
// protocol log lines.

import type { LoggedFrame } from './session';
import { CorrectionMax, CorrectionMin, encodeCorrection, encodeCorrectionNotSet } from '../hal/codec';
import type { LinkTestStep, LinkVerdict } from '../hal/link-test';
import { toHex } from '../hal/modbus';
import type { Calibration } from '../hal/models';

export const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

/** "+0.5 °C (raw 0x1234)", "not set". */
export function describeCorrection(value: number | null, raw: number | null | undefined, unit: string): string {
  const v = value === null ? 'not set' : `${value > 0 ? '+' : ''}${value.toFixed(1)} ${unit}`;
  return raw !== null && raw !== undefined ? `${v} (raw 0x${hex4(raw)})` : v;
}

/** A typed correction: null when empty (keep); RangeError when not a number or out of range. */
export function parseCorrection(text: string | number | null | undefined): number | null {
  const t = String(text ?? '').trim();
  if (t === '') return null;
  const v = Number(t);
  if (Number.isNaN(v)) throw new RangeError('Corrections are numbers, e.g. -0.5 or 1.2.');
  if (v < CorrectionMin || v > CorrectionMax) throw new RangeError(`Corrections go from ${CorrectionMin} to ${CorrectionMax}.`);
  return v;
}

/**
 * The reading plus the offset the logger would hold after Apply: what it would show if it applied
 * the offset. The reading does not include the current offset: on the TERMIOPLUS even +10 changed
 * nothing (docs/register-map.md). Empty or unparsable keeps the current one; "not set" means 0.
 */
export function withNewOffset(now: number, current: number | null, typed: string | number | null | undefined, unset: boolean): number {
  const t = String(typed ?? '').trim();
  const v = t === '' ? null : Number(t);
  const next = unset ? 0 : v !== null && !Number.isNaN(v) ? v : (current ?? 0);
  return now + next;
}

/** The before → after lines of the "Write calibration?" question. */
export function calibrationChangeLines(current: Calibration, temp: number | null, hum: number | null, unset: boolean, hasHumidity: boolean): string[] {
  if (unset)
    return [
      `Temperature: ${describeCorrection(current.tempOffset, current.tempRaw, '°C')} → not set (raw 0x${hex4(encodeCorrectionNotSet(current.tempRaw ?? 0))})`,
      ...(hasHumidity ? [`Humidity: ${describeCorrection(current.humOffset, current.humRaw, '%RH')} → not set`] : []),
    ];
  return [
    ...(temp !== null
      ? [`Temperature: ${describeCorrection(current.tempOffset, current.tempRaw, '°C')} → ${describeCorrection(temp, encodeCorrection(current.tempRaw ?? 0, temp), '°C')}`]
      : []),
    ...(hum !== null
      ? [`Humidity: ${describeCorrection(current.humOffset, current.humRaw, '%RH')} → ${describeCorrection(hum, encodeCorrection(current.humRaw ?? 0, hum), '%RH')}`]
      : []),
  ];
}

export interface LinkTestRow {
  reply: string;
  ok: string;
  details: string;
}

/** One row per reply size: how many came back whole, and what happened to the rest. */
export function linkTestRows(steps: LinkTestStep[]): LinkTestRow[] {
  return steps.map((s) => {
    const ok = s.attempts.filter((a) => a.outcome === 'ok');
    const none = s.attempts.filter((a) => a.outcome === 'noReply').length;
    const partial = s.attempts.filter((a) => a.outcome === 'incomplete');
    const parts: string[] = [];
    if (ok.length) parts.push(`avg ${Math.round(ok.reduce((t, a) => t + a.elapsedMs, 0) / ok.length)} ms`);
    if (none) parts.push(`${none} no reply`);
    if (partial.length)
      parts.push(
        `${partial.length} incomplete (got ${Math.min(...partial.map((a) => a.bytesReceived))}–${Math.max(...partial.map((a) => a.bytesReceived))} of ${s.expectedBytes} bytes)`,
      );
    return { reply: `${s.registers} reg (${s.expectedBytes} bytes)`, ok: `${ok.length} / ${s.attempts.length}`, details: parts.join(', ') };
  });
}

/** The verdict in words, with what to do about it. */
export const LinkVerdictText: Record<LinkVerdict, { text: string; advice: string }> = {
  ok: { text: 'OK: communication works.', advice: '' },
  noReply: {
    text: 'FAIL: the logger does not answer.',
    advice:
      'Check the cable, and that no other program (the termiolog command-line tool, the vendor app) has it open. Then unplug and replug it.',
  },
  losesBytes: {
    text: 'FAIL: longer replies lose bytes.',
    advice: 'Seen on Apple Silicon Macs with the logger plugged in directly or through an adapter. Connect it through a USB hub or dock.',
  },
  unreliable: { text: 'FAIL: some reads failed.', advice: 'Try another USB port or a hub, then run the test again.' },
};

/** 21:04:05.123 */
export const frameTime = (d: Date) => d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
/** '' for sent frames; "CRC OK" or what went wrong for received ones. */
export const frameResult = (f: LoggedFrame) => (f.direction === 'tx' ? '' : f.ok ? 'CRC OK' : (f.error ?? 'failed').replace(/\.$/, ''));
/** A frame as a line of text, for Copy. */
export const frameLine = (f: LoggedFrame) => `${frameTime(f.time)} ${f.direction === 'tx' ? '->' : '<-'} ${toHex(f.bytes)} ${frameResult(f)}`.trim();
