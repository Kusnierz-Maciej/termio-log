// The XML line's files (docs/xml-protocol.md § 4), read as LogSoft reads them. Mirrors
// TermioLog.Hal/Xml/XmlFiles.cs: the configuration (c, <tploggerconf>), the info tree (a whole,
// d changing values, <tploggerdata>), the recorded data (f, <files>) and the errors (X,
// <errors>). Uses the browser's DOMParser. Checked on a TERMIOPLUS's files
// (testdata/xml-termioplus-1301126).

import type { Channels, Recording, RecordingEvent, Sample } from './models';
import { naive } from './time';

/** A malformed file from the logger. */
export class XmlFileError extends Error {
  override name = 'XmlFileError';
}

function root(xml: string, expected: string): Element {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const error = doc.getElementsByTagName('parsererror')[0];
  if (error) throw new XmlFileError(`Not XML: ${error.textContent?.trim() ?? ''}`);
  const r = doc.documentElement;
  if (r.tagName !== expected) throw new XmlFileError(`Expected <${expected}>, found <${r.tagName}>.`);
  return r;
}

const children = (e: Element, tag?: string) => [...e.children].filter((c) => !tag || c.tagName === tag);
const child = (e: Element, tag: string) => children(e, tag)[0] as Element | undefined;

/** A child element's text, an attribute of that name (the vendor's examples use both), or a <prop name="…"> (a Termio-2's converters). */
function field(e: Element, name: string): string | null {
  const c = child(e, name);
  if (c) return c.textContent?.trim() ?? '';
  const a = e.getAttribute(name);
  if (a !== null) return a.trim();
  return children(e, 'prop').find((p) => p.getAttribute('name') === name)?.textContent?.trim() ?? null;
}

function int(e: Element, name: string, what: string): number {
  const text = field(e, name);
  if (text === null || !/^[+-]?\d+$/.test(text)) throw new XmlFileError(`${what}: <${name}> is "${text}", not a whole number.`);
  return Number(text);
}

/** Device time from year month day hour min sec; the month is 1–12 as LogSoft reads it. */
function time(e: Element | Record<string, string>, what: string): Date {
  const get = (n: string) => {
    const text = e instanceof Element ? field(e, n) : (e[n] ?? null);
    if (text === null || !/^[+-]?\d+$/.test(text)) throw new XmlFileError(`${what}: <${n}> is "${text}", not a whole number.`);
    return Number(text);
  };
  const [y, mo, d, h, mi, s] = ['year', 'month', 'day', 'hour', 'min', 'sec'].map(get);
  const t = naive(y, mo, d, h, mi, s);
  if (t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) throw new XmlFileError(`${what}: not a valid date and time.`);
  return t;
}

/** Seconds (with fractions for msecs) from days hours mins secs msecs. */
function durationSeconds(e: Element | Record<string, string>, what: string): number {
  const get = (n: string) => {
    const text = e instanceof Element ? field(e, n) : (e[n] ?? null);
    if (text === null || !/^[+-]?\d+$/.test(text)) throw new XmlFileError(`${what}: <${n}> is "${text}", not a whole number.`);
    return Number(text);
  };
  return get('days') * 86400 + get('hours') * 3600 + get('mins') * 60 + get('secs') + get('msecs') / 1000;
}

// ---- configuration (c) --------------------------------------------------------------------------

/** One unit of a sensor's converter: display value = (raw × mul + offset) / div. */
export interface XmlUnit {
  unit: string;
  precision: number;
  mul: number;
  div: number;
  offset: number;
}
export const applyUnit = (u: XmlUnit, raw: number) => (raw * u.mul + u.offset) / u.div;

/** A command the logger lists: its letter, name, type (system / user) and texts. */
export interface XmlCommandInfo {
  call: string;
  name: string;
  type: string;
  description: string | null;
  warning: string | null;
}

export interface LoggerConfiguration {
  converters: Map<string, XmlUnit[]>;
  commands: XmlCommandInfo[];
}

/** The command with this name (the vendor: find commands by name, only c is fixed). */
export const commandNamed = (conf: LoggerConfiguration, name: string) =>
  conf.commands.find((c) => c.name.toLowerCase() === name.toLowerCase()) ?? null;

export function parseConfiguration(xml: string): LoggerConfiguration {
  const r = root(xml, 'tploggerconf');
  const converters = new Map<string, XmlUnit[]>();
  const units = child(r, 'units');
  for (const conv of units ? children(units, 'converter') : []) {
    const sensor = conv.getAttribute('name');
    if (sensor === null) throw new XmlFileError('A <converter> without a name.');
    converters.set(
      sensor,
      children(conv, 'i').map((i) => ({
        unit: field(i, 'unit') ?? '',
        precision: int(i, 'precision', sensor),
        mul: int(i, 'mul', sensor),
        div: int(i, 'div', sensor),
        offset: int(i, 'offset', sensor),
      })),
    );
  }
  const list = child(r, 'commands');
  const commands = (list ? children(list, 'cmd') : []).map((cmd) => {
    const call = field(cmd, 'call') ?? '';
    if (call.length !== 1) throw new XmlFileError(`A command's call is "${call}", not one letter.`);
    return { call, name: field(cmd, 'name') ?? '', type: field(cmd, 'type') ?? '', description: field(cmd, 'desc'), warning: field(cmd, 'warning') };
  });
  return { converters, commands };
}

// ---- info tree (a, d) ---------------------------------------------------------------------------

export interface EnumOption {
  value: number;
  name: string;
}

/**
 * One value of the info tree: its path, type and text, the parts of a date or duration, an enum's
 * options, and its props (a prop with parts, like a duration's step, keeps them as step/secs).
 * locked: its own or an ancestor node's locked prop is true.
 */
export interface TreeVar {
  path: string;
  type: string;
  text: string;
  parts: Record<string, string>;
  options: EnumOption[];
  props: Record<string, string>;
  locked: boolean;
}

const isTrue = (t: string | undefined) => ['t', 'true', 'y', 'yes', '1'].includes((t ?? '').toLowerCase());
const isFalse = (t: string) => ['f', 'false', 'n', 'no', '0'].includes(t.toLowerCase());

function propsOf(e: Element): Record<string, string> {
  const props: Record<string, string> = {};
  for (const p of children(e, 'prop')) {
    const name = p.getAttribute('name');
    if (name === null) continue;
    if (p.children.length) for (const part of children(p)) props[`${name}/${part.tagName}`] = part.textContent?.trim() ?? '';
    else props[name] = p.textContent?.trim() ?? '';
  }
  return props;
}

function varOf(e: Element, path: string, locked: boolean): TreeVar {
  // The value is the var's own text (LogSoft: its last child), after any props and options.
  const text = [...e.childNodes]
    .filter((n) => n.nodeType === 3)
    .map((n) => n.textContent ?? '')
    .join('')
    .trim();
  const parts: Record<string, string> = {};
  for (const p of children(e)) if (p.tagName !== 'prop' && p.tagName !== 'i') parts[p.tagName] = p.textContent?.trim() ?? '';
  const options = children(e, 'i').map((i) => {
    const v = i.getAttribute('value');
    if (v === null || !/^[+-]?\d+$/.test(v)) throw new XmlFileError(`${path}: an option without a numeric value.`);
    return { value: Number(v), name: i.getAttribute('name') ?? '' };
  });
  return { path, type: e.getAttribute('type') ?? '', text, parts, options, props: propsOf(e), locked };
}

/** A change's value: by the var's type (a timeduration takes seconds). */
export type TreeValue = string | number | boolean | Date;

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => escapeXml(s).replace(/"/g, '&quot;');

/**
 * The info tree (a), or its changing values (d, with), with typed reads by path. A read of a
 * missing path is null; a value of the wrong form is an error.
 */
export class InfoTree {
  private constructor(
    readonly vars: ReadonlyMap<string, TreeVar>,
    /** The root element's attributes, sent back with a change as LogSoft does. */
    private readonly rootAttributes: [string, string][],
  ) {}

  static parse(xml: string): InfoTree {
    const r = root(xml, 'tploggerdata');
    const vars = new Map<string, TreeVar>();
    const walk = (parent: Element, prefix: string, ancestorLocked: boolean) => {
      for (const e of children(parent)) {
        const name = e.getAttribute('name');
        if (name === null) continue;
        const path = prefix ? `${prefix}/${name}` : name;
        const locked = ancestorLocked || isTrue(propsOf(e).locked);
        if (e.tagName === 'node') walk(e, path, locked);
        else if (e.tagName === 'var') vars.set(path, varOf(e, path, locked));
      }
    };
    walk(r, '', false);
    return new InfoTree(vars, [...r.attributes].map((a) => [a.name, a.value]));
  }

  get(path: string): TreeVar | null {
    return this.vars.get(path) ?? null;
  }

  /** This tree with the values of changes (a d reply) over it; props and options a d reply leaves out are kept. */
  with(changes: InfoTree): InfoTree {
    const vars = new Map(this.vars);
    for (const [path, v] of changes.vars) {
      const old = this.vars.get(path);
      vars.set(
        path,
        old
          ? {
              ...v,
              options: v.options.length ? v.options : old.options,
              props: Object.keys(v.props).length ? v.props : old.props,
              locked: v.locked || old.locked,
            }
          : v,
      );
    }
    return new InfoTree(vars, this.rootAttributes);
  }

  private of(path: string, ...types: string[]): TreeVar | null {
    const v = this.get(path);
    if (v && types.length && !types.includes(v.type)) throw new XmlFileError(`${path} is a ${v.type}, not a ${types.join(' or ')}.`);
    return v;
  }

  string(path: string): string | null {
    return this.of(path)?.text ?? null;
  }

  /** t true y yes 1, or f false n no 0 (vendor document). */
  bool(path: string): boolean | null {
    const v = this.of(path, 'boolean');
    if (!v) return null;
    if (isTrue(v.text)) return true;
    if (isFalse(v.text)) return false;
    throw new XmlFileError(`${path}: "${v.text}" is not a yes / no value.`);
  }

  /** A whole number: integer, inttype or the raw value of a convertable. */
  int(path: string): number | null {
    const v = this.of(path, 'integer', 'inttype', 'convertable');
    if (!v) return null;
    if (!/^[+-]?\d+$/.test(v.text)) throw new XmlFileError(`${path}: "${v.text}" is not a whole number.`);
    return Number(v.text);
  }

  /** A convertable (or integer) value / 1000, as LogSoft shows every value (°C, %RH). */
  thousandths(path: string): number | null {
    const n = this.int(path);
    return n === null ? null : n / 1000;
  }

  time(path: string): Date | null {
    const v = this.of(path, 'datetime');
    return v ? time(v.parts, path) : null;
  }

  durationSeconds(path: string): number | null {
    const v = this.of(path, 'timeduration');
    return v ? durationSeconds(v.parts, path) : null;
  }

  /** An enum's number and the name of its option (null when the logger lists none for it). */
  enum(path: string): { value: number; name: string | null } | null {
    const v = this.of(path, 'enum');
    if (!v) return null;
    if (!/^[+-]?\d+$/.test(v.text)) throw new XmlFileError(`${path}: "${v.text}" is not an option number.`);
    const value = Number(v.text);
    return { value, name: v.options.find((o) => o.value === value)?.name ?? null };
  }

  /**
   * The s payload that sets one value: the var with its name and type under its ancestor nodes,
   * nothing else (LogSoft cSender.ChangeParametr). Booleans go as t / f, dates and durations as
   * their parts. A locked or unknown value is refused; evenIfLocked writes a locked one anyway, for
   * the clock: LogSoft never treats a date as locked (cDateTimeParam), while our `locked` also takes
   * the status node's lock.
   */
  change(path: string, value: TreeValue, evenIfLocked = false): string {
    const v = this.get(path);
    if (!v) throw new RangeError(`${path} is not in the logger's tree.`);
    if (v.locked && !evenIfLocked) throw new RangeError(`${path} is locked: the logger does not take changes to it.`);
    const tag = (name: string, n: number) => `<${name}>${n}</${name}>`;
    let inner: string;
    if (v.type === 'boolean' && typeof value === 'boolean') inner = value ? 't' : 'f';
    else if (v.type === 'string' && typeof value === 'string') inner = escapeXml(value);
    else if (['integer', 'inttype', 'convertable'].includes(v.type) && typeof value === 'number' && Number.isInteger(value)) inner = String(value);
    else if (v.type === 'enum' && typeof value === 'number' && Number.isInteger(value)) {
      if (v.options.length && !v.options.some((o) => o.value === value)) throw new RangeError(`${path} has no option ${value}.`);
      inner = String(value);
    } else if (v.type === 'datetime' && value instanceof Date)
      // LogSoft's order: year, month (1–12), day, hour, min, sec.
      inner =
        tag('year', value.getUTCFullYear()) +
        tag('month', value.getUTCMonth() + 1) +
        tag('day', value.getUTCDate()) +
        tag('hour', value.getUTCHours()) +
        tag('min', value.getUTCMinutes()) +
        tag('sec', value.getUTCSeconds());
    else if (v.type === 'timeduration' && typeof value === 'number' && value >= 0) {
      // LogSoft's order: msecs, secs, mins, hours, days.
      const ms = Math.round(value * 1000);
      const s = Math.floor(ms / 1000);
      inner =
        tag('msecs', ms % 1000) + tag('secs', s % 60) + tag('mins', Math.floor(s / 60) % 60) + tag('hours', Math.floor(s / 3600) % 24) + tag('days', Math.floor(s / 86400));
    } else throw new RangeError(`${path} is a ${v.type}; ${JSON.stringify(value)} does not fit it.`);
    const names = path.split('/');
    let xml = `<var name="${escapeAttr(names.at(-1)!)}" type="${escapeAttr(v.type)}">${inner}</var>`;
    for (let i = names.length - 2; i >= 0; i--) xml = `<node name="${escapeAttr(names[i])}">${xml}</node>`;
    const attrs = this.rootAttributes.map(([n, a]) => ` ${n}="${escapeAttr(a)}"`).join('');
    return `<tploggerdata${attrs}>${xml}</tploggerdata>`;
  }
}

// ---- recorded data (f) --------------------------------------------------------------------------

/**
 * One recording in the data file: its sensors, start, interval, the events that started and
 * stopped it (as the logger names them: BTN, RTC…), and its raw values (thousandths of °C or %RH),
 * one per active sensor per sample, sensor 0 first.
 */
export interface XmlRecording {
  number: number;
  channels: Channels;
  start: Date;
  intervalSeconds: number;
  startEvent: string;
  stopEvent: string;
  values: number[];
}

const perSample = (r: XmlRecording) => (r.channels.humidity ? 2 : 1);
export const xmlSampleCount = (r: XmlRecording) => r.values.length / perSample(r);

/** As the HAL's other recordings: the times are the logger's own, not reconstructed. */
export function xmlRecording(r: XmlRecording): Recording {
  return {
    number: r.number,
    start: r.start,
    intervalSeconds: r.intervalSeconds,
    channels: r.channels,
    startedBy: dataEvent(r.startEvent),
    stoppedBy: dataEvent(r.stopEvent),
    sampleCount: xmlSampleCount(r),
    timesReconstructed: false,
  };
}

/** The samples: sample n at start + interval × (n − 1), values / 1000 (LogSoft). */
export function xmlSamples(r: XmlRecording): Sample[] {
  const per = perSample(r);
  return Array.from({ length: xmlSampleCount(r) }, (_, n) => ({
    recording: r.number,
    index: n + 1,
    timestamp: new Date(r.start.getTime() + r.intervalSeconds * 1000 * n),
    temperature: r.values[n * per] / 1000,
    humidity: per === 2 ? r.values[n * per + 1] / 1000 : null,
  }));
}

/**
 * The recordings in a data file (f), oldest first, numbered from 1. Each data is base64 of signed
 * 32-bit values, big-endian (LogSoft reverses every four bytes; the vendor's document says
 * little-endian).
 */
export function parseDataFile(xml: string): XmlRecording[] {
  const r = root(xml, 'files');
  return children(r, 'file').map((file, i) => {
    const number = i + 1;
    const what = `Recording ${number}`;
    const sensors = int(file, 'sensors', what);
    const channels: Channels = { temperature: true, humidity: (sensors & 2) !== 0 };
    const timeEl = child(file, 'time');
    const durationEl = child(file, 'duration');
    if (!timeEl) throw new XmlFileError(`${what}: no <time>.`);
    if (!durationEl) throw new XmlFileError(`${what}: no <duration>.`);
    const text = (child(file, 'data')?.textContent ?? '').trim();
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    } catch {
      throw new XmlFileError(`${what}: <data> is not base64.`);
    }
    const per = channels.humidity ? 2 : 1;
    if (bytes.length % (4 * per)) throw new XmlFileError(`${what}: ${bytes.length} data bytes do not make whole samples of ${per} value(s).`);
    if (bytes.length && !(sensors & 1)) throw new XmlFileError(`${what}: samples without temperature (sensors ${sensors}).`);
    const view = new DataView(bytes.buffer);
    const values = Array.from({ length: bytes.length / 4 }, (_, k) => view.getInt32(k * 4, false));
    return {
      number,
      channels,
      start: time(timeEl, what),
      intervalSeconds: durationSeconds(durationEl, what),
      startEvent: (child(file, 'evStart')?.textContent ?? '').trim(),
      stopEvent: (child(file, 'evStop')?.textContent ?? '').trim(),
      values,
    };
  });
}

/** The logger's event code as a RecordingEvent; WND WDT ERR NFILE and the rest are unknown. */
export function dataEvent(code: string): RecordingEvent {
  const events: Record<string, RecordingEvent> = {
    RTC: 'clock',
    BTN: 'button',
    ON: 'powerOn',
    PC: 'computer',
    EOM: 'memoryFull',
    PWR: 'powerLoss',
    CONT: 'stillRecording',
  };
  return events[code] ?? 'unknown';
}

/** A data file's data text for values (big-endian int32, base64): for mocks and tests. */
export function encodeValues(values: readonly number[]): string {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  values.forEach((v, i) => view.setInt32(i * 4, v, false));
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b); // no spread: a full memory is too many arguments
  return btoa(text);
}

/** A data file (f) holding recordings, as parseDataFile reads it: for mocks and tests. */
export function dataFileXml(recordings: readonly XmlRecording[]): string {
  const tag = (name: string, n: number) => `<${name}>${n}</${name}>`;
  const file = (r: XmlRecording) => {
    const t = r.start;
    const s = Math.round(r.intervalSeconds);
    return (
      `<file><sensors>${r.channels.humidity ? 3 : 1}</sensors>` +
      `<time>${tag('year', t.getUTCFullYear())}${tag('month', t.getUTCMonth() + 1)}${tag('day', t.getUTCDate())}` +
      `${tag('hour', t.getUTCHours())}${tag('min', t.getUTCMinutes())}${tag('sec', t.getUTCSeconds())}</time>` +
      `<duration>${tag('days', Math.floor(s / 86400))}${tag('hours', Math.floor(s / 3600) % 24)}${tag('mins', Math.floor(s / 60) % 60)}` +
      `${tag('secs', s % 60)}${tag('msecs', 0)}</duration>` +
      `<evStart>${r.startEvent}</evStart><data>${encodeValues(r.values)}</data><evStop>${r.stopEvent}</evStop></file>`
    );
  };
  return `<files>${recordings.map(file).join('')}</files>`;
}

// ---- errors (X) ---------------------------------------------------------------------------------

/** One module with an error: its name, the kind of value (enum or flags) and the value. */
export interface XmlModuleError {
  module: string;
  type: string;
  value: string;
}

/** The modules with an error; empty when the logger reports none. */
export function parseErrors(xml: string): XmlModuleError[] {
  return children(root(xml, 'errors'), 'module').map((m) => ({
    module: m.getAttribute('name') ?? '',
    type: m.getAttribute('type') ?? '',
    // The error's name (err, e.g. ERR_VARLOCKED), without its line and column; else the module's text.
    value: (children(m, 'err')[0] ?? m).textContent?.trim() ?? '',
  }));
}
