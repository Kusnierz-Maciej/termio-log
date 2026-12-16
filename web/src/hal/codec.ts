// Byte/word packing and the device's value encodings. Mirrors TermioLog.Hal/Registers/Codec.cs.
// All device words are big-endian 16-bit values held in plain numbers.

import type { AlarmState } from './models';
import { Reg } from './reg';
import { naive } from './time';

export const makeWord = (high: number, low: number) => ((high & 0xff) << 8) | (low & 0xff);
export const makeLong = (high: number, low: number) => ((high & 0xffff) * 0x10000 + (low & 0xffff)) >>> 0;
export const hiByte = (w: number) => (w >> 8) & 0xff;
export const loByte = (w: number) => w & 0xff;
export const hiWord = (v: number) => (v >>> 16) & 0xffff;
export const loWord = (v: number) => v & 0xffff;

/** Packed BCD (up to 4 digits) to its decimal value, e.g. 0x2023 → 2023. */
export function bcdToInt(bcd: number): number {
  return (bcd & 0xf) + ((bcd >> 4) & 0xf) * 10 + ((bcd >> 8) & 0xf) * 100 + ((bcd >> 12) & 0xf) * 1000;
}

function tryDate(year: number, month: number, day: number): Date | null {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return null;
  const d = naive(year, month, day);
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d : null;
}

/** Production date from regs 25–27 (vendor CParProductionDate); null when not a valid date. */
export function decodeProductionDate(r25: number, r26: number, r27: number): Date | null {
  return tryDate(bcdToInt(makeWord(loByte(r25), hiByte(r26))), bcdToInt(loByte(r26)), bcdToInt(hiByte(r27)));
}

/** Activation date from regs 283–284 (vendor CParActivationDate); null when not a valid date. */
export function decodeActivationDate(r283: number, r284: number): Date | null {
  return tryDate(bcdToInt(loByte(r283) + 0x2000), bcdToInt(hiByte(r284)), bcdToInt(loByte(r284)));
}

/** Calibration correction limits, as in the vendor app's edit dialog. */
export const CorrectionMin = -10;
export const CorrectionMax = 10;
/** Low byte of an erased / never-programmed correction register. */
export const CorrectionNotSet = 0xff;

/** Correction from reg 300/301: (Lo − 128) / 10; low byte 0xFF means "not set" (null). */
export function decodeCorrection(raw: number): number | null {
  return loByte(raw) === CorrectionNotSet ? null : (loByte(raw) - 128) / 10;
}

/** Mark a correction register "not set" (low byte 0xFF), keeping the high byte. */
export const encodeCorrectionNotSet = (current: number) => makeWord(hiByte(current), CorrectionNotSet);

/** Encode a correction, keeping the current high byte; rounds to the nearest tenth. */
export function encodeCorrection(current: number, value: number): number {
  if (Number.isNaN(value) || value < CorrectionMin || value > CorrectionMax)
    throw new RangeError(`Correction must be between ${CorrectionMin} and ${CorrectionMax}.`);
  // toFixed(6) strips binary noise (0.7 * 10 = 7.000000000000001) as C#'s decimal does.
  const lo = Math.round(Number((value * 10 + 128).toFixed(6)));
  return makeWord(hiByte(current), lo);
}

/** Battery level in percent from reg 23: the high byte (0x6400 = 100 %). */
export const decodeBatteryPercent = (raw: number) => hiByte(raw);

/** The latched alarm arrows from reg 0's high byte: temperature ↑ bit 10, ↓ bit 9; humidity ↑ bit 12, ↓ bit 11. */
export const decodeAlarmState = (state: number): AlarmState => ({
  tempAboveMax: (state & Reg.StateAboveMax) !== 0,
  tempBelowMin: (state & Reg.StateBelowMin) !== 0,
  humAboveMax: (state & Reg.StateHumAboveMax) !== 0,
  humBelowMin: (state & Reg.StateHumBelowMin) !== 0,
});

/** Recording is running: reg 0 bit 2. */
export const decodeIsLogging = (state: number) => (state & Reg.StateLogging) !== 0;

/**
 * Decode the packed temperature/humidity value: nibbles 0.1 / 1 / 10 / (top-2-bits × 100),
 * then a sign bit. Range ±399.9, one decimal.
 */
export function decodeTempHum(raw: number): number {
  const d0 = raw & 0xf;
  const d1 = (raw >> 4) & 0xf;
  const d2 = (raw >> 8) & 0xf;
  const rest = raw >> 12;
  const hundreds = rest & 3;
  const negative = (rest >> 2) & 1;
  const tenths = d0 + d1 * 10 + d2 * 100 + hundreds * 1000;
  const value = tenths / 10;
  return negative ? -value : value;
}

/** Inverse of decodeTempHum. Truncates below a tenth, as the C# (decimal) code does. */
export function encodeTempHum(value: number): number {
  const negative = value < 0;
  let scaled = Math.trunc(Number((Math.abs(value) * 10).toFixed(6)));
  const d0 = scaled % 10; scaled = Math.trunc(scaled / 10);
  const d1 = scaled % 10; scaled = Math.trunc(scaled / 10);
  const d2 = scaled % 10; scaled = Math.trunc(scaled / 10);
  const hundreds = scaled % 10;
  let packed = 0;
  if (negative) packed = (packed | 1) << 2;
  packed = (packed | (hundreds & 3)) << 4;
  packed = (packed | d2) << 4;
  packed = (packed | d1) << 4;
  packed |= d0;
  return packed & 0xffff;
}

/** Temperature from word 0 (shifted right by one); humidity from bits 4..16 of the 32-bit pair. */
export function decodeTempHumPair(w0: number, w1: number): { temp: number; hum: number } {
  const temp = decodeTempHum(w0 >> 1);
  const combined = makeLong(w0, w1);
  const hum = decodeTempHum((combined >>> 4) & 0x1fff);
  return { temp, hum };
}

export function encodeTempHumPair(temp: number, hum: number): [number, number] {
  const t = encodeTempHum(temp);
  const h = encodeTempHum(Math.abs(hum));
  const packed = (t * 0x20000 + (h & 0x1fff) * 16) >>> 0; // (t << 17) | (h << 4), unsigned
  return [hiWord(packed), loWord(packed)];
}

/** Device date-time (4 words: year, month/day, hour/minute, second/0). */
export function decodeDateTime(w: readonly number[]): Date {
  return naive(w[0], hiByte(w[1]), loByte(w[1]), hiByte(w[2]), loByte(w[2]), hiByte(w[3]));
}

export function encodeDateTime(d: Date): number[] {
  return [
    d.getUTCFullYear(),
    makeWord(d.getUTCMonth() + 1, d.getUTCDate()),
    makeWord(d.getUTCHours(), d.getUTCMinutes()),
    makeWord(d.getUTCSeconds(), 0),
  ];
}

/** Interval in seconds from regs 9–10 (u32 >> 8). */
export const decodeInterval = (w: readonly number[]) => makeLong(w[0], w[1]) >>> 8;

export function encodeInterval(seconds: number): [number, number] {
  const raw = (seconds * 256) >>> 0;
  return [hiWord(raw), loWord(raw)];
}

/** The interval is stored as seconds × 256 in 32 bits: at most 2^24 − 1 s (about 194 days). */
export const MaxIntervalSeconds = 0xffffff;

/** Bytes the name block holds (22 words). */
export const NameBytes = 44;

export function decodeName(words: readonly number[]): string {
  const bytes = new Uint8Array(words.length * 2);
  words.forEach((w, i) => {
    bytes[i * 2] = hiByte(w);
    bytes[i * 2 + 1] = loByte(w);
  });
  return new TextDecoder().decode(bytes).replace(/\0+$/, '');
}

export function encodeName(name: string): number[] {
  const bytes = new TextEncoder().encode(name);
  const words: number[] = [];
  for (let i = 0; i < 22; i++) words.push(makeWord(bytes[i * 2] ?? 0, bytes[i * 2 + 1] ?? 0));
  return words;
}

export const nameByteCount = (name: string) => new TextEncoder().encode(name).length;

export function decodeSerial(words: readonly number[]): string {
  return words.map((w) => w.toString(16).toUpperCase().padStart(4, '0')).join('');
}

/** Index packed across two words: hi = [0, w0.Hi], lo = [w0.Lo, w1.Hi]. */
export function decodePackedIndex(w: readonly number[]): number {
  return makeLong(makeWord(0, hiByte(w[0])), makeWord(loByte(w[0]), hiByte(w[1])));
}

/** Encode a packed index, keeping reg+1's low byte (`keepLow`). */
export function encodePackedIndex(index: number, keepLow: number): [number, number] {
  const hi = hiWord(index);
  const lo = loWord(index);
  return [makeWord(loByte(hi), hiByte(lo)), makeWord(loByte(lo), keepLow)];
}
