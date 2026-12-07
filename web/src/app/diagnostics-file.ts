// The diagnostics file: the dump from hal/diagnostics.ts wrapped with where it was made (app
// version, browser, the HID device as the browser describes it) and the user's note. Format:
// docs/diagnostics.md.

import { DiagnosticsFormat, DiagnosticsFormatVersion, type DiagnosticsData } from '../hal/diagnostics';

export interface HidDescription {
  vendorId: string;
  productId: string;
  productName: string;
  collections: HidCollectionDescription[];
}

export interface HidCollectionDescription {
  usagePage: string;
  usage: string;
  type?: number;
  inputReports: { reportId: number; bits: number }[];
  outputReports: { reportId: number; bits: number }[];
  featureReports: { reportId: number; bits: number }[];
  children: HidCollectionDescription[];
}

export interface UserReport {
  model: string;
  issue: string;
}

export interface DiagnosticsEnvironment {
  app: { version: string; commit: string } | null;
  userAgent: string;
  timeZone: string;
  /** "device" (a chosen logger or other HID device) or "demo". */
  source: 'device' | 'demo';
  hid: HidDescription | null;
}

export interface DiagnosticsFile {
  format: string;
  formatVersion: number;
  createdAt: string;
  /** What the user typed: the device's full model name and what is wrong. */
  user: UserReport;
  environment: DiagnosticsEnvironment;
  summary: DiagnosticsSummary;
  data: DiagnosticsData;
}

/** The few facts to look at first, also shown before saving. */
export interface DiagnosticsSummary {
  linkVerdict: string | null;
  termioLogConnects: boolean;
  deviceType: string | null;
  firmware: string | null;
  knownAreasRead: string;
  /** Registers of refused known blocks that were refused on their own too. */
  refusedRegisters: number[];
  /** Refused known blocks and the longest reads accepted inside them. */
  blockLimits: { address: number; count: number; longestFromStart: number; longestToEnd: number }[];
  probeReadable: number[];
  samplesRead: number;
  samplesStored: number | null;
  readIndexRestored: boolean | null;
  failedSteps: number;
}

export function buildDiagnosticsFile(data: DiagnosticsData, environment: DiagnosticsEnvironment, user: UserReport, now = new Date()): DiagnosticsFile {
  return {
    format: DiagnosticsFormat,
    formatVersion: DiagnosticsFormatVersion,
    createdAt: isoWithOffset(now),
    user: { model: user.model.trim(), issue: user.issue.trim() },
    environment,
    summary: summarise(data),
    data,
  };
}

export function summarise(data: DiagnosticsData): DiagnosticsSummary {
  const info = data.interpreted.info;
  const value = info?.ok ? (info.value as { deviceType: number; firmwareVersion: number }) : null;
  const firstPass = data.registers.blocks.filter((b) => b.pass === 1);
  return {
    linkVerdict: data.linkTest.verdict ?? null,
    termioLogConnects: !!info?.ok,
    deviceType: value ? hex4(value.deviceType) : null,
    firmware: value ? hex4(value.firmwareVersion) : null,
    knownAreasRead: `${firstPass.filter((b) => b.ok).length} / ${firstPass.length}`,
    blockLimits: firstPass
      .filter((b) => b.limits)
      .map((b) => ({ address: b.address, count: b.count, longestFromStart: b.limits!.longestFromStart, longestToEnd: b.limits!.longestToEnd })),
    refusedRegisters: [
      ...new Set(firstPass.flatMap((b) => (b.oneByOne ?? []).filter((r) => !r.ok).map((r) => r.address))),
    ],
    probeReadable: data.registers.probe.results.filter((r) => r.ok).map((r) => r.address),
    samplesRead: data.samples.decoded.length,
    samplesStored: data.samples.stored ?? null,
    readIndexRestored: data.samples.readIndexRestored ?? null,
    failedSteps:
      data.registers.blocks.filter((b) => !b.ok).length +
      Object.values(data.interpreted).filter((i) => !i.ok).length +
      data.samples.batches.filter((b) => !b.ok).length +
      (data.samples.readIndexRestored === false ? 1 : 0) +
      (data.linkTest.error ? 1 : 0),
  };
}

/** Readable text of the summary, for the dialog before saving. */
export function summaryText(s: DiagnosticsSummary, durationMs: number): string {
  const lines = [
    `Took ${Math.round(durationMs / 1000)} s.`,
    `Link test: ${s.linkVerdict ?? 'could not run'}.`,
    `termio-log can talk to it: ${s.termioLogConnects ? `yes (device type ${s.deviceType}, firmware ${s.firmware})` : 'no'}.`,
    `Known register areas read: ${s.knownAreasRead}.`,
    ...(s.refusedRegisters.length ? [`Registers refused one by one: ${s.refusedRegisters.join(', ')}.`] : []),
    ...s.blockLimits.map(
      (l) =>
        `Regs ${l.address}–${l.address + l.count - 1} refused as a block; longest accepted reads: ` +
        `${l.longestFromStart} from ${l.address} (to ${l.address + l.longestFromStart - 1}), ` +
        `${l.longestToEnd} up to ${l.address + l.count - 1} (from ${l.address + l.count - l.longestToEnd}).`,
    ),
    `Probe sweep: ${s.probeReadable.length ? `readable at ${s.probeReadable.join(', ')}` : 'nothing else readable'}.`,
    s.samplesStored === null
      ? 'Samples: not read.'
      : `Samples: ${s.samplesRead} of ${s.samplesStored.toLocaleString('en')} stored${s.readIndexRestored === false ? ' (READ INDEX NOT RESTORED)' : ''}.`,
    s.failedSteps ? `Failed steps: ${s.failedSteps} (details in the file).` : 'No failed steps.',
  ];
  return lines.join('\n');
}

export function diagnosticsFileName(file: DiagnosticsFile, stamp: string): string {
  const info = file.data.interpreted.info;
  const serial = info?.ok ? (info.value as { serialNumber: string }).serialNumber.replace(/[^0-9A-Za-z]/g, '') : '';
  return `termiolog-diag-${serial || 'unknown'}-${stamp}.json`;
}

export function describeHid(device: HIDDevice): HidDescription {
  return {
    vendorId: hex4(device.vendorId),
    productId: hex4(device.productId),
    productName: device.productName,
    collections: (device.collections ?? []).map(describeCollection),
  };
}

function describeCollection(c: HIDCollectionInfo): HidCollectionDescription {
  const reports = (r?: HIDReportInfo[]) =>
    (r ?? []).map((x) => ({
      reportId: x.reportId ?? 0,
      bits: (x.items ?? []).reduce((t, i) => t + (i.reportSize ?? 0) * (i.reportCount ?? 0), 0),
    }));
  return {
    usagePage: hex4(c.usagePage ?? 0),
    usage: hex4(c.usage ?? 0),
    type: c.type,
    inputReports: reports(c.inputReports),
    outputReports: reports(c.outputReports),
    featureReports: reports(c.featureReports),
    children: (c.children ?? []).map(describeCollection),
  };
}

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

/** 2026-12-07T14:03:11.402+01:00: the computer's local time, with its offset. */
export function isoWithOffset(d: Date): string {
  const p = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` +
    `.${p(d.getMilliseconds(), 3)}${sign}${p(Math.trunc(off / 60))}:${p(off % 60)}`
  );
}
