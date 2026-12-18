# HAL split: Modbus and XML loggers

**Status: built** (Option A, December 2026) and checked on a TERMIO 15, a TERMIOPLUS and a Termio-2. This
is the plan and its reasons, with "as built" notes; the layout in short: `overview.md`. Goal: support
the XML line (`xml-protocol.md`) beside the Modbus line (TERMIO 15, TERMIOPLUS, `protocol.md`)
without breaking either, in both the CLI (C#, `src/TermioLog.Hal`) and the web app (TS,
`web/src/hal`). The two codebases keep mirroring each other, as today.

## What differs

| Feature | Modbus (`7878:7000`) | XML (`0403:6030`) |
|---|---|---|
| Transport | 1 byte per HID report | FT260 reports `0xF0`–`0xFE` with a length byte; UART set up with feature reports |
| Protocol | Modbus RTU, registers | one-letter commands, XMODEM-CRC, XML |
| Live value | regs 15–16, 0.1 | `status/sensorN/value/aktual`, 0.001 |
| Display MIN / MAX | not readable | `status/sensorN/value/min|max` |
| Clock, name, interval, thresholds | registers | tree values |
| Start | start mode: button **or** computer **or** scheduled | triggers: button **and/or** clock **and/or** power-on; plus stop triggers and stop time |
| Start / stop now | start: reg 82 (only in "computer" mode); stop: rewrite the start mode (regs 80 / 81) | `R` / `S` |
| Memory full | wrap-around flag (reg 83) | `config/logger/logmode` |
| Alarm reset | rewrite reg 0 high byte (not a vendor feature) | `A` |
| Low-battery flag | battery % only; flag clear unknown | `lobatt_detected`, cleared with `B` |
| Erase | none (start a new recording) | `D` / `e DELETE` |
| Calibration | offset per channel (regs 300/301), apparently not applied | `x0` / `x1` per sensor, service mode ❓ |
| Recordings in memory | **one**; its start and interval are the **current** settings | **several**, each with its own start, interval, start/stop event |
| Download | streamed in batches of 62, seekable (partial download, resume) | one `f` file with everything, not seekable |
| Capacity | per-model constant (`DeviceCapacity`) | `free_records` from the device |

## Option A — common interface + optional features (recommended)

One interface for what both lines do, in protocol-neutral terms; a **profile** with the values
that differ between devices (for every feature, common or not); and **optional feature objects**
for what only one line has. A feature object is there when the device supports it and
`null` / `undefined` when not (details in "Profile and features" below).

### The recording model (answer to "download for Modbus = the first and only recording")

Yes. Both lines download as a list of **recordings**:

```csharp
public sealed record Recording(
    int Number,                 // 1-based, oldest first
    DateTime Start,
    TimeSpan Interval,
    Channels Channels,          // Temperature | Humidity
    RecordingEvent StartedBy,   // Button, Clock, PowerOn, Computer, Unknown …
    RecordingEvent StoppedBy,   // …, MemoryFull, PowerLoss, StillRecording, Unknown
    int SampleCount,
    bool TimesReconstructed);   // true = start/interval taken from the current settings
```

- **XML**: one `Recording` per `<file>`, all fields from the file.
- **Modbus**: exactly one `Recording` (none when the memory is empty): start from regs 5–8, interval from regs 9–10,
  `SampleCount` = write index, `StoppedBy` = `StillRecording` while logging, otherwise `Unknown`,
  `StartedBy` from the start mode, and **`TimesReconstructed = true`**. The Modbus logger keeps
  no copy of the start and interval a recording was made with (`register-map.md`), so the flag
  lets the UI and CSV say so instead of hiding it.

`Sample` gets the recording number: `Sample(int Recording, int Index, DateTime Timestamp, float
Temperature, float? Humidity)`. Saving: one file for all recordings or one file per recording
(decision 2 below). CSV: a `Recording` column after `Humidity` (before the web app's `Note`), so
the first three columns stay where they were; the reader accepts today's files as recording 1.

### Common interface

```csharp
public interface ILoggerDevice : IAsyncDisposable
{
    bool IsConnected { get; }
    DeviceInfo Info { get; }                 // Name, Model, Firmware, SerialNumber
    DeviceProfile Profile { get; }           // line, channels, resolution, limits (below)
    Task ConnectAsync(CancellationToken ct = default);

    Task<LiveReading> ReadLiveAsync(CancellationToken ct = default);   // temp, hum?, AlarmState, IsLogging, Battery?
    Task<DateTime> ReadClockAsync(CancellationToken ct = default);
    Task SetClockAsync(DateTime value, CancellationToken ct = default);
    Task<string> ReadNameAsync(CancellationToken ct = default);
    Task SetNameAsync(string name, CancellationToken ct = default);
    Task<TimeSpan> ReadIntervalAsync(CancellationToken ct = default);
    Task SetIntervalAsync(TimeSpan interval, CancellationToken ct = default);
    Task<Thresholds> ReadThresholdsAsync(CancellationToken ct = default);
    Task SetThresholdsAsync(Thresholds thresholds, CancellationToken ct = default);

    Task StartLoggingNowAsync(CancellationToken ct = default);   // Modbus: switches to "computer" mode first, as now
    Task StopLoggingNowAsync(CancellationToken ct = default);
    Task ResetAlarmsAsync(CancellationToken ct = default);       // Modbus: reg 0; XML: `A`

    Task<IReadOnlyList<Recording>> ListRecordingsAsync(CancellationToken ct = default);
    IAsyncEnumerable<Sample> DownloadAsync(IProgress<DownloadProgress>? progress = null, CancellationToken ct = default);

    // Optional features: null = not supported by this logger
    IStartModeFeature? StartMode { get; }
    ITriggerFeature? Triggers { get; }
    IMemoryFullFeature? MemoryFull { get; }
    IPartialDownloadFeature? PartialDownload { get; }
    ICaptureEstimateFeature? CaptureEstimate { get; }
    IOffsetCalibrationFeature? OffsetCalibration { get; }
    IDisplayMinMaxFeature? DisplayMinMax { get; }
    IEraseFeature? Erase { get; }
    ILowBatteryFeature? LowBattery { get; }
    IRawAccessFeature? RawAccess { get; }
}
```

`LiveReading` loses the raw `StateWord`; it carries an `AlarmState` (temperature ↑/↓, humidity
↑/↓) and `Battery` as either a percentage (Modbus) or a low flag (XML). The Modbus-specific
`StateWord` stays available on the Modbus device for the diagnostics page.

`ListRecordingsAsync` on XML needs the whole `f` file; the XML device can download once and
serve both calls from that, or `DownloadAsync` can come first and fill the list.

### Optional features

| Feature | Modbus | XML | Replaces today's | UI |
|---|---|---|---|---|
| `StartMode` — button / computer / scheduled | ✅ | — | `SetStartAsync`, `LoggingConfig.StartMode` | start mode select |
| `Triggers` — start and stop triggers, start / stop time | — | ✅ | — | trigger checkboxes, start / stop time |
| `MemoryFull` — stop / overwrite | ✅ | ✅ (`logmode`) | `SetMemoryFullPolicyAsync` | stop / overwrite when full |
| `PartialDownload` — from sample N, resume | ✅ | — | `range` argument in web `download()` | "download from sample N" |
| `CaptureEstimate` — memory fill, end time | ✅ (capacity constant) | ✅ (`free_records`) | `EstimateCapture` | memory fill and end estimate |
| `OffsetCalibration` — offset per channel | ✅ | — | `Read/Set/UnsetCalibrationAsync` | Service page calibration |
| `AlarmMode` — when the thresholds raise an alarm (added 2026-12-18) | — | ✅ | — | Live → Alarm thresholds |
| `AlarmFlash` — flash on an alarm (added 2026-12-18) | — | ✅ | — | "Flash on alarm" on Live and Device |
| `DisplayMinMax` — the display's MIN / MAX | — | ✅ | — | MIN / MAX on the Live page |
| `Erase` — erase all data | — | ✅ | — | "erase data" (confirmation, refused while recording) |
| `LowBattery` — flag, clear | — | ✅ | — | low-battery warning and "clear" |
| `RawAccess` — registers or tree, `X` / `x` | ✅ registers | ✅ tree | diagnostics | Service page tools |

XML calibration (`x0` / `x1`, service mode `v`) stays out until its meaning is known.

As built (Phase 1, `Devices/Features.cs`, `LoggerDevice.Features.cs`; TS `hal/features.ts`):

- The Modbus features are thin views over the device's own methods (`SetStartAsync`,
  `ReadCalibrationAsync` …), so they behave exactly as those do. Those methods leave
  `ILoggerDevice` once the CLI and the pages call the features (a contract change); they can stay
  public on the Modbus device.
- `StartMode`: read / set mode and scheduled time (`StartSetting`). `MemoryFull`: read / set.
  `PartialDownload`: `ReadPlanAsync` (`DownloadPlan`) and a download by `SampleRange`, indexes and
  times as in the full download (new in C#; the web app had it). `CaptureEstimate`: the pure
  estimate. `OffsetCalibration`: read / set / unset.
- `RawAccess` has one kind per line: Modbus `IRegisterAccess` (TS `kind: 'registers'`),
  **read-only**; XML `ITreeAccess` (`kind: 'tree'`). C#: `device.RawAccess is IRegisterAccess r`.
- The XML-line features are null on Modbus. Their members: `Triggers` read / set a `TriggerSetting` (start triggers button / clock /
  power-on, stop triggers button / clock, start and stop time; a clock trigger needs its time),
  `DisplayMinMax` reads `MinMaxValues`, `Erase` (`EraseAsync`, TS `run()`, refused while
  recording), `LowBattery` reads and clears the flag.
- **XML device** (Phase 4): `XmlLoggerDevice` over the command client and the info tree,
  `XmlProfile` (the profile from the tree, the tree paths); TS `hal/xml-device.ts`. `RawAccess`
  on XML is `ITreeAccess` (TS `kind: 'tree'`, read the whole tree). `Erase`, `MemoryFull`,
  `AlarmMode` and `AlarmFlash` were added once checked on the loggers.
- **Device-level fake** (decision 6): `FakeLoggerDevice` (TS `hal/fake-device.ts`), shape
  `ModbusLike` or `XmlLike`, holds settings, recording state and samples, time moved by
  `AdvanceTo`. TS has a common interface for it, `CommonLoggerDevice` (`hal/device.ts`), which
  `LoggerDevice` implements.
- `LiveReading` is `(Temperature, Humidity?, Alarms, IsLogging, Battery)`. `AlarmState` holds
  the four latched arrows (`TempAboveMax`, `TempBelowMin`, `HumAboveMax`, `HumBelowMin`, plus
  `Any`; TS `anyAlarm()`). `Battery` is a level or a low flag (C# `Battery(int? Percent, bool?
  Low)` with `Kind`; TS `{ kind: 'percent', percent } | { kind: 'lowFlag', low }`), matching the
  profile's `Battery`. It is **not nullable**, unlike the sketch above: both lines report one.
  Modbus decodes reg 0 with `Codec.DecodeAlarmState` / `DecodeIsLogging`; the raw word is
  `ReadStateWordAsync` / `readStateWord()` on the Modbus device (same register traffic as before).

### Layers

```
Transport     IByteTransport ── HidByteTransport (7878, 1 byte/report) │ Ft260Transport (0403:6030)
Protocol      ModbusClient                                             │ XmodemCommandClient (O/E/P, XMODEM-CRC)
Device        ModbusLoggerDevice (+ TempHum variant)                   │ XmlLoggerDevice (tree paths)
              └────────── ILoggerDevice + profile + optional features ─┘
Factory       LoggerDeviceFactory: picks by USB VID/PID, then (Modbus) by reg 17
```

Today's `IHidTransport` becomes the Modbus line's transport; both expose the same byte stream
(`Write`, `ReadByte`, `Purge`), so link tests and the protocol log keep working for both. Done
(Phase 2): the interface is `IByteTransport` (TS `ByteTransport`), with the same members;
`HidSharpTransport` / `WebHidTransport` are the Modbus line's.

## Option B — A plus a parameter layer

Both vendor apps are built on "parameters": TempLogger's `CPar*` classes map a name to registers
and an encoding, LogSoft's `cParametr` maps a name to a tree path and a type. A layer between
protocol and device could do the same:

```
Device      one LoggerDevice: features written once against named parameters
Parameters  IParameterStore ── RegisterStore (name → registers + codec) │ TreeStore (name → path + type)
Protocol    ModbusClient                                               │ XmodemCommandClient
```

- **For:** name, clock, interval, thresholds, live values are written once; a new model is a
  new map, not new code; the Service page can list every parameter generically.
- **Against:** the features that matter most differ in behaviour, not only in address: start
  mode vs triggers, one reconstructed recording vs many, seekable stream vs one file, alarm
  reset by rewriting a word vs a command, reads that must be batched (Modbus blocks) vs one tree
  read. Those still need per-line code, so the layer would cover the easy half and add an
  indirection to everything. TempLogger's own `CPar*` layer is the kind of code we flattened
  into `LoggerDevice` on purpose.

## Recommendation

Option A now. Keep Option B in mind: if a third line or many per-model differences turn up, the
parameter layer can be added under the device classes later without changing `ILoggerDevice`.

Order of work:

1. **Now, Modbus only, no behaviour change:** introduce `Recording` and the recording number in
   `Sample` and the CSV (reader accepts old files); add `DeviceProfile`; move start mode, memory
   full, calibration, partial download and capture estimate into feature objects; replace
   `StateWord` in `LiveReading` with `AlarmState`; drive the UI by profile and features. Same in
   `web/src/hal`. All existing tests keep passing (a test that changes must be a deliberate
   contract change, named in the commit).
2. **With a TERMIO-1 at hand:** FT260 transport and a read-only dump (`xml-protocol.md`, safety
   rules), saved as test vectors.
3. **Then:** `XmlLoggerDevice` against the vectors, the factory, the UI showing what the
   device's features and profile allow.

## Profile and features: how the UI knows what to show

Two kinds of difference, two mechanisms:

- **Whether** a feature exists → an optional feature object, only for features that are not
  common. Common features stay plain methods: making them optional would add a null check to
  every call for nothing. If a future model lacks one, it moves to the optional features: a
  deliberate contract change that the compiler shows everywhere.
- **How** a feature behaves → `DeviceProfile`, data only, for **all** features, common ones
  included, so limits and formats come from one place:

```ts
interface DeviceProfile {   // web/src/hal/models.ts; C#: Model/DeviceProfile.cs
  line: 'modbus' | 'xml';
  channels: { temperature: true; humidity: boolean };
  resolution: { temperature: number; humidity: number | null };  // 0.1 (Modbus) vs 0.01 / 0.001 (XML)
  interval: { minSeconds: number; maxSeconds: number };          // Modbus 1 … 2^24 − 1
  thresholds: { temperature: ValueRange; humidity: ValueRange | null };
  nameMaxBytes: number;                                          // 44 on Modbus, 31 on XML
  battery: 'percent' | 'lowFlag';
  liveRefreshSeconds: number;                                    // how often the live value changes:
                                                                 // Modbus 30 when idle; XML its interval step
                                                                 // (TERMIOPLUS 15, Termio-2 30)
  maxSamples: number;                                            // Modbus: DeviceCapacity; XML: reccnt × recsize
  multipleRecordings: boolean;                                   // XML true: a start adds a recording with its own
                                                                 // start and interval; Modbus false: a start replaces
                                                                 // the one, timed from the current settings
}
```

Modbus builds it with `ModbusProfile.For(deviceType, hasHumidity)` (TS `modbusProfile`), from
`Info`: like `Info`, it is a default before connect rather than an error, so pure calls such as
`CaptureEstimate.Estimate` keep working on an unconnected device.

Humidity is profile data, not a feature: it changes many places at once (columns, thresholds,
charts, CSV).

**The profile is per device, not per line.** The XML loggers differ among themselves (TERMIO-1:
from 1 s, 0.01 °C, −100 … 300 °C; TERMIO-2: from 1 min; TERMIO-31: 0.1 / 1 °C up to 1400 °C;
TERMIOPLUS: humidity, 16,000 samples; `xml-protocol.md`), and the same model name can be Modbus
or XML (`devices.md`). So the profile is built at connect time:

1. **From the device** where it says so: Modbus reg 17 (humidity, capacity); XML tree properties
   (`min` / `max` / `step`), `reccnt` × `recsize`, the converters' `precision`, the sensors present.
2. **From a per-model table** for the rest (`devices.md`), keyed by what the device reports
   (Modbus device type). Not needed on XML so far, and not possible by model: a TERMIOPLUS and a
   Termio-2 report the same one.
3. **From a safe default** when the model is unknown: the widest limits of its line, with the
   model shown as unknown, as `DeviceCapacity` does today for unknown device types.

The factory picks the line by **USB ID** (`7878:7000` Modbus, `0403:6030` XML), never by model
name.

Usage, the same shape in both codebases:

```csharp
if (device.Erase is { } erase) await erase.EraseAsync(ct);
else Ui.Fail("This logger cannot erase its data.");
```

```ts
if (device.erase) await device.erase.run();
// Vue: <EraseCard v-if="device.erase" :feature="device.erase" />
```

- **No separate flag list to keep in sync:** a feature is supported exactly when its object is
  there. For logs, the CSV header or diagnostics, the list of supported features is the names
  of the feature properties that are not null.
- **TS needs no type guards:** optional properties narrow on their own with `if (device.erase)`.
- **Mock device:** sets or leaves out feature objects and picks a profile, so the demo and the
  tests cover both lines.

Rejected:

- **An interface per feature, checked with `is`** (`device is IErasable`): works in C#, but TS
  interfaces do not exist at run time, so TS would need hand-written guards and the two
  codebases would stop looking alike; the UI list would have to be derived from types; and
  it cannot carry limits.
- **Flags only, unsupported methods throw:** errors only at run time, and the flags can drift
  from the code.

## Decisions (2026-12-15)

1. **Several recordings: ask.** LogSoft downloads everything (the XML protocol cannot pick one
   file), then shows a list of recordings (name, date, number of readings); chart, table and PDF
   always work on the one selected. termio-log does the same order: download, then show the
   recordings and let the user pick. A Modbus logger has one recording, so nothing to ask.
2. **After download:** one chart per recording, each with **trimming** and a **tag** (a user label,
   e.g. "fridge, Monday"). When saving, a toggle next to the save button: **one file** (with a
   `Recording` column) or **one file per recording**. Untagged recordings get a name from their
   start time.
   **The `Recording` column** (refined 2026-12-15): a file that holds several recordings always
   has it; a file with one recording (one file per recording, or a Modbus logger) has it only with
   the option "Include the recording number", off by default. So a Modbus logger's CSV stays as
   today.
3. **Partial download only where the logger supports it.** It exists to save download time; the
   XML logger cannot read a part, so the option is hidden there (no `PartialDownload` feature) and
   it downloads everything. Trimming after the download covers the rest.
4. **The UI chooses by features and profile** (above), not by model or protocol: optional
   feature objects for what exists, the profile for limits and formats of every feature.
5. **Empty memory: no recording.** `ListRecordings` returns an empty list, not one recording
   with 0 samples.
6. **Mocks.** The XML line gets its own transport mock (FT260 stream, commands, XMODEM, XML tree),
   built in Phase 2 beside the Modbus one. Phase 1 tests the UI with a device-level fake that
   switches profile and features (Modbus-like or XML-like), no protocol underneath; since Phase 4
   the XML demo and `--mock-xml` run the XML device on the XML mock instead (it keeps a clock,
   moving values and recordings), and the fake stays for page tests. The Modbus
   mock derives reg 0 (start mode, recording, wrap-around) from writes to regs 80–83, as the
   firmware does, instead of tests setting it by hand, and records when a test or the demo moves
   its time (`AdvanceTo`: scheduled start, button, samples, memory full). Done in Phase 1.

