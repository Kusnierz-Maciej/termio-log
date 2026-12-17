// The read-only dump of an XML-line logger: only the commands that read, each reply kept as the
// bytes that came, its text, and whether our parsers read it, in one JSON file for testdata/.
// Mirrors TermioLog.Hal/Xml/XmlDump.cs; the same JSON format. Nothing that changes the logger can
// be sent through it.

import type { Ft260UartSettings } from './ft260';
import { InfoTree, XmlFileError, parseConfiguration, parseDataFile, parseErrors, xmlSampleCount } from './xml-files';
import { FileCommands, Forbidden, XmodemCommandClient, payloadText } from './xmodem';

export const XmlDumpFormat = 'termiolog-xml-dump';
export const XmlDumpFormatVersion = 1;

/**
 * The commands a dump may send, in the order it sends them: c configuration, a tree, d changing
 * values, X errors, x status report, f recorded data (last, as the longest). All only read.
 */
export const DumpAllowed: readonly string[] = ['c', 'a', 'd', 'X', 'x', 'f'];

/** The commands to send: all when only is empty, else its letters (commas and spaces ignored) in the dump's order. */
export function dumpCommands(only?: string | null): string[] {
  if (!only?.trim()) return [...DumpAllowed];
  const asked = new Set([...only].filter((c) => c !== ',' && c !== ' '));
  const refused = [...asked].filter((c) => !DumpAllowed.includes(c));
  if (refused.length)
    throw new RangeError(
      `A dump only reads: ${DumpAllowed.join(' ')}. Refused: ${refused.join(' ')}` +
        (refused.some((c) => Forbidden.has(c)) ? ' (changes or harms the logger).' : '.'),
    );
  return DumpAllowed.filter((c) => asked.has(c));
}

/** One command's reply: the bytes as they came (a file's blocks with their padding), its text, our parsers' check. */
export interface XmlDumpReply {
  command: string;
  ok: boolean;
  error: string | null;
  ms: number;
  raw: Uint8Array;
  text: string;
  check: string | null;
}

export interface XmlDumpDevice {
  transport: string;
  uartSettings: Ft260UartSettings | null;
  uartSetupConfirmed: boolean | null;
}

/** A whole dump. taken is the computer's time, for the record only. */
export interface XmlDumpReport {
  tool: string;
  taken: Date;
  device: XmlDumpDevice;
  replies: XmlDumpReply[];
}

/** Sends one command and keeps its reply. A refusal, a timeout or a broken transfer is recorded, not thrown; an abort stops it. */
export async function readDumpReply(
  client: XmodemCommandClient,
  command: string,
  onBlock?: (blocks: number) => void,
  signal?: AbortSignal,
): Promise<XmlDumpReply> {
  if (!DumpAllowed.includes(command)) throw new RangeError(`'${command}' is not a command a dump sends.`);
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  try {
    const file = FileCommands.has(command);
    const raw = file ? await client.readFile(command, onBlock, signal) : await client.readTextBytes(command, signal);
    const text = file ? payloadText(raw) : new TextDecoder().decode(raw);
    return { command, ok: true, error: null, ms: ms(), raw, text, check: dumpCheck(command, text) };
  } catch (e) {
    if (signal?.aborted) throw e;
    return { command, ok: false, error: e instanceof Error ? e.message : String(e), ms: ms(), raw: new Uint8Array(), text: '', check: null };
  }
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** What our parsers make of a reply's text, in a few words; why not, if they cannot read it. */
export function dumpCheck(command: string, text: string): string | null {
  try {
    switch (command) {
      case 'c': {
        const conf = parseConfiguration(text);
        return (
          `configuration: ${count(conf.converters.size, 'converter')} (${[...conf.converters.keys()].join(', ')}), ` +
          `${count(conf.commands.length, 'command')} (${conf.commands.map((c) => c.call).join(' ')})`
        );
      }
      case 'a':
      case 'd': {
        const tree = InfoTree.parse(text);
        const locked = [...tree.vars.values()].filter((v) => v.locked).length;
        return `${command === 'a' ? 'tree' : 'changes'}: ${count(tree.vars.size, 'value')}, ${locked} locked`;
      }
      case 'f': {
        const files = parseDataFile(text);
        return `data: ${count(files.length, 'recording')}, ${count(
          files.reduce((n, f) => n + xmlSampleCount(f), 0),
          'sample',
        )}`;
      }
      case 'X': {
        const errors = parseErrors(text);
        return errors.length ? `errors: ${errors.map((e) => `${e.module} ${e.value}`).join(', ')}` : 'errors: none';
      }
      default:
        return null; // x: its form is not known yet
    }
  } catch (e) {
    if (e instanceof XmlFileError) return `not read: ${e.message}`;
    throw e;
  }
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

const localStamp = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/** The dump as JSON, as XmlDump.ToJson writes it: header, device, every reply with its text and its bytes in base64. */
export function dumpJson(report: XmlDumpReport): string {
  const file = {
    format: XmlDumpFormat,
    version: XmlDumpFormatVersion,
    tool: report.tool,
    taken: localStamp(report.taken),
    device: {
      transport: report.device.transport,
      uartSettings: report.device.uartSettings,
      uartSetupConfirmed: report.device.uartSetupConfirmed,
    },
    replies: report.replies.map((r) => ({
      command: r.command,
      ok: r.ok,
      error: r.error,
      ms: r.ms,
      bytes: r.raw.length,
      check: r.check,
      text: r.text,
      raw: base64(r.raw),
    })),
  };
  return JSON.stringify(file, null, 2) + '\n';
}
