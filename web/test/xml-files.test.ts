// @vitest-environment happy-dom
// The XML line's file parsers on the shared synthetic vectors (repo testdata/xml-synthetic, also
// read by XmlFilesTests.cs). The files are written from the docs and LogSoft's code, not read from
// a logger. happy-dom for DOMParser, which the browser has.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseNaive } from '../src/hal/time';
import {
  InfoTree,
  XmlFileError,
  applyUnit,
  commandNamed,
  encodeValues,
  parseConfiguration,
  parseDataFile,
  parseErrors,
  xmlRecording,
  xmlSamples,
} from '../src/hal/xml-files';

// Tests run in web/; the vectors are in the repo's testdata/.
const file = (name: string) => readFileSync(resolve(process.cwd(), '../testdata/xml-synthetic', name), 'utf8');
const expected = JSON.parse(file('expected.json'));
const t = (s: string) => parseNaive(s)!;

describe('XML files (synthetic vectors)', () => {
  it('configuration: converters and commands', () => {
    const conf = parseConfiguration(file('conf.xml'));
    for (const [sensor, units] of Object.entries(expected.conf.converters)) expect(conf.converters.get(sensor)).toEqual(units);
    expect(applyUnit(conf.converters.get('sensor0')![0], 4375)).toBe(4.375);
    expect(conf.commands.map((c) => [c.call, c.name])).toEqual(expected.conf.commands);
    expect(commandNamed(conf, 'ERASE')?.warning).toBe(expected.conf.eraseWarning);
    expect(commandNamed(conf, 'format')).toBeNull();
  });

  it('info tree: typed reads, props and locks', () => {
    const tree = InfoTree.parse(file('tree.xml'));
    const e = expected.tree;
    expect(tree.vars.size).toBe(e.varCount);
    for (const [p, v] of Object.entries(e.strings)) expect(tree.string(p)).toBe(v);
    for (const [p, v] of Object.entries(e.ints)) expect(tree.int(p)).toBe(v);
    for (const [p, v] of Object.entries(e.bools)) expect(tree.bool(p), p).toBe(v);
    for (const [p, v] of Object.entries(e.times)) expect(tree.time(p)).toEqual(t(v as string));
    for (const [p, v] of Object.entries(e.durations)) expect(tree.durationSeconds(p)).toBe(v);
    for (const [p, [value, name]] of Object.entries(e.enums) as [string, [number, string]][]) expect(tree.enum(p)).toEqual({ value, name });
    for (const [p, props] of Object.entries(e.props) as [string, Record<string, string>][])
      for (const [n, v] of Object.entries(props)) expect(tree.get(p)!.props[n]).toBe(v);
    for (const p of e.locked) expect(tree.get(p)!.locked, p).toBe(true);
    for (const p of e.unlocked) expect(tree.get(p)!.locked, p).toBe(false);
    expect(tree.thousandths('config/sensor0/alarm/max')).toBe(8);
    expect(tree.string('config/device/nothing')).toBeNull();
  });

  it('a read of the wrong type, or a malformed file, is an error', () => {
    const tree = InfoTree.parse(file('tree.xml'));
    expect(() => tree.bool('config/device/name')).toThrow(XmlFileError);
    expect(() => tree.time('config/logger/logduration')).toThrow(XmlFileError);
    expect(() => InfoTree.parse('<files/>')).toThrow(XmlFileError);
    expect(() => InfoTree.parse('<tploggerdata><var')).toThrow(XmlFileError);
    expect(() => InfoTree.parse('<tploggerdata><var name="b" type="boolean">maybe</var></tploggerdata>').bool('b')).toThrow(XmlFileError);
  });

  it('changing values go over the tree and keep its props', () => {
    const tree = InfoTree.parse(file('tree.xml')).with(InfoTree.parse(file('changes.xml')));
    const e = expected.changes;
    for (const [p, v] of Object.entries(e.ints)) expect(tree.int(p)).toBe(v);
    for (const [p, [value, name]] of Object.entries(e.enums) as [string, [number, string]][]) expect(tree.enum(p)).toEqual({ value, name });
    for (const [p, v] of Object.entries(e.times)) expect(tree.time(p)).toEqual(t(v as string));
    for (const p of e.stillLocked) expect(tree.get(p)!.locked).toBe(true);
    expect(tree.vars.size).toBe(expected.tree.varCount);
  });

  it('data file: recordings and samples', () => {
    const files = parseDataFile(file('files.xml'));
    expect(files).toHaveLength(expected.files.length);
    files.forEach((f, i) => {
      const e = expected.files[i];
      const r = xmlRecording(f);
      expect(r).toEqual({
        number: e.number,
        start: t(e.start),
        intervalSeconds: e.intervalSeconds,
        channels: { temperature: true, humidity: e.channels.includes('humidity') },
        startedBy: e.startedBy,
        stoppedBy: e.stoppedBy,
        sampleCount: e.samples.length,
        timesReconstructed: false,
      });
      expect([f.startEvent, f.stopEvent]).toEqual([e.startEvent, e.stopEvent]);
      const samples = xmlSamples(f);
      expect(samples.map((s) => [s.index, s.timestamp, s.temperature, s.humidity])).toEqual(
        e.samples.map(([n, at, temp, hum]: [number, string, number, number | null]) => [n, t(at), temp, hum]),
      );
      expect(samples.every((s) => s.recording === e.number)).toBe(true);
    });
  });

  it('data values are big-endian and whole samples', () => {
    expect(encodeValues([4500])).toBe('AAARlA==');
    expect(encodeValues([-18000])).toBe('//+5sA==');
    const one = (sensors: number, data: string) =>
      `<files><file><sensors>${sensors}</sensors><time><year>2026</year><month>1</month><day>1</day><hour>0</hour><min>0</min><sec>0</sec></time>` +
      `<duration><days>0</days><hours>0</hours><mins>1</mins><secs>0</secs><msecs>0</msecs></duration><evStart>PC</evStart><data>${data}</data><evStop>PC</evStop></file></files>`;
    expect(xmlSamples(parseDataFile(one(1, '//+5sA=='))[0])[0].temperature).toBe(-18);
    expect(() => parseDataFile(one(3, encodeValues([1, 2, 3])))).toThrow(XmlFileError);
    expect(() => parseDataFile(one(2, encodeValues([1])))).toThrow(XmlFileError);
    expect(() => parseDataFile(one(1, 'not base64!'))).toThrow(XmlFileError);
    expect(parseDataFile('<files></files>')).toEqual([]);
    expect(encodeValues(Array.from({ length: 70000 }, (_, i) => i))).toHaveLength(Math.ceil((70000 * 4) / 3) * 4);
  });

  it('errors list the modules', () => {
    expect(parseErrors(file('errors.xml')).map((m) => [m.module, m.type, m.value])).toEqual(expected.errors);
    expect(parseErrors('<errors></errors>')).toEqual([]);
  });

  it('a change carries only the value under its nodes', () => {
    const tree = InfoTree.parse(file('tree.xml'));
    expect(tree.change('config/device/name', 'Kitchen')).toBe(expected.changeName);
    expect(tree.change('config/logger/start_time', t('2026-12-25T07:30:00'))).toBe(expected.changeStart);
    expect(tree.change('config/logger/logduration', 330)).toBe(expected.changeInterval);
    expect(tree.change('config/logger/start_triggers/devon', true)).toBe(expected.changeTrigger);
    expect(tree.with(InfoTree.parse(tree.change('config/device/name', 'Kitchen & <co>'))).string('config/device/name')).toBe('Kitchen & <co>');
  });

  it('a change to a locked, unknown or mistyped value is refused', () => {
    const tree = InfoTree.parse(file('tree.xml'));
    expect(() => tree.change('devinfo/device/sn', 'x')).toThrow(/locked/);
    expect(() => tree.change('status/device/time', new Date())).toThrow(/locked/);
    expect(() => tree.change('config/device/colour', 'red')).toThrow(/not in the logger/);
    expect(() => tree.change('config/device/name', 5)).toThrow(RangeError);
    expect(() => tree.change('config/device/led_mode', 7)).toThrow(/no option 7/);
    expect(tree.change('config/device/led_mode', 2)).toContain('>2</var>');
  });
});
