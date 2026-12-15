# HAL split: Modbus and XML loggers — plan

The agreed plan (Option A, decisions below), not implemented yet. Goal: support the XML line
(TERMIO-1, `xml-protocol.md`) beside the Modbus line (TERMIO 15, TERMIOPLUS, `protocol.md`)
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
| Start / stop now | reg 82 (only in "computer" mode) | `R` / `S` |
| Memory full | wrap-around flag (reg 83) | `config/logger/logmode` ❓ |
| Alarm reset | rewrite reg 0 high byte (not a vendor feature) | `A` |
| Low-battery flag | battery % only; flag clear unknown | `lobatt_detected`, cleared with `B` |
| Erase | none (start a new recording) | `D` / `e DELETE` |
| Calibration | offset per channel (regs 300/301), apparently not applied | `x0` / `x1` per sensor, service mode ❓ |
| Recordings in memory | **one**; its start and interval are the **current** settings | **several**, each with its own start, interval, start/stop event |
| Download | streamed in batches of 62, seekable (partial download, resume) | one `f` file with everything, not seekable |
| Capacity | per-model constant (`DeviceCapacity`) | `free_records` from the device |

## Option A — common interface + capabilities (recommended)

One interface for what both lines do, in protocol-neutral terms, plus small optional interfaces
for what only one line has. Callers test `device is IErasable e` (C#) or a `capabilities` flag
(TS) and show or hide the feature.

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
- **Modbus**: always exactly one `Recording`: start from regs 5–8, interval from regs 9–10,
  `SampleCount` = write index, `StoppedBy` = `StillRecording` while logging, otherwise `Unknown`,
  `StartedBy` from the start mode, and **`TimesReconstructed = true`**. The Modbus logger keeps
  no copy of the start and interval a recording was made with (`register-map.md`), so the flag
  lets the UI and CSV say so instead of hiding it.

`Sample` gets the recording number: `Sample(int Recording, int Index, DateTime Timestamp, float
Temperature, float? Humidity)`. Saving: one file with a `recording` column or one file per
recording (decision 2 below); the reader accepts today's files as recording 1.

### Common interface

```csharp
public interface ILoggerDevice : IAsyncDisposable
{
    bool IsConnected { get; }
    DeviceInfo Info { get; }                 // Name, Model, Firmware, SerialNumber, Channels, Line (Modbus/Xml)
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
}
```

`LiveReading` loses the raw `StateWord`; it carries an `AlarmState` (temperature ↑/↓, humidity
↑/↓) and `Battery` as either a percentage (Modbus) or a low flag (XML). The Modbus-specific
`StateWord` stays available on the Modbus device for the diagnostics page.

`ListRecordingsAsync` on XML needs the whole `f` file; the XML device can download once and
serve both calls from that, or `DownloadAsync` can come first and fill the list.

### Optional interfaces

| Interface | Modbus | XML | Replaces today's |
|---|---|---|---|
| `IStartModeSettings` — start mode button / computer / scheduled | ✅ | — | `SetStartAsync`, `LoggingConfig.StartMode` |
| `ITriggerSettings` — start and stop triggers, start / stop time | — | ✅ | — |
| `IMemoryFullPolicy` — stop / overwrite | ✅ | ✅ if `logmode` is that ❓ | `SetMemoryFullPolicyAsync` |
| `ISeekableDownload` — download from sample N (partial, resume) | ✅ | — | `range` argument in web `download()` |
| `ICaptureEstimate` — capacity × interval | ✅ (constant) | ✅ (`free_records`) | `EstimateCapture` |
| `IOffsetCalibration` — offset per channel | ✅ | — | `Read/Set/UnsetCalibrationAsync` |
| `IDisplayMinMax` — the display's MIN / MAX | — | ✅ | — |
| `IErasable` — erase all data | — | ✅ | — |
| `ILowBatteryFlag` — read and clear | — | ✅ | — |
| `IRawAccess` — registers or tree paths, for the Service page | ✅ registers | ✅ tree + `X` / `x` | diagnostics |

XML calibration (`x0` / `x1`, service mode `v`) stays out until its meaning is known.

### Layers

```
Transport     IByteTransport ── HidByteTransport (7878, 1 byte/report) │ Ft260Transport (0403:6030)
Protocol      ModbusClient                                             │ XmodemCommandClient (O/E/P, XMODEM-CRC)
Device        ModbusLoggerDevice (+ TempHum variant)                   │ XmlLoggerDevice (tree paths)
              └──────────────── ILoggerDevice + optional interfaces ───┘
Factory       LoggerDeviceFactory: picks by USB VID/PID, then (Modbus) by reg 17
```

Today's `IHidTransport` becomes the Modbus line's transport; both expose the same byte stream
(`Write`, `ReadByte`, `Purge`), so link tests and the protocol log keep working for both.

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
   `Sample` and the CSV (reader accepts old files); move `StartMode`, `MemoryFull`, calibration,
   seek and capture estimate behind the optional interfaces; replace `StateWord` in
   `LiveReading` with `AlarmState`; add the capability set and drive the UI by it. Same in `web/src/hal`. All existing tests keep passing (a test
   that changes must be a deliberate contract change, named in the commit).
2. **With a TERMIO-1 at hand:** FT260 transport and a read-only dump (`xml-protocol.md`, safety
   rules), saved as test vectors.
3. **Then:** `XmlLoggerDevice` against the vectors, the factory, the UI showing features by
   capability.

## Capabilities: how the UI knows what to show

The code uses the optional interfaces; the UI (CLI and web) needs a plain list. Each device
reports a **capability set**, only for what is not common (everything in `ILoggerDevice` is
always there):

| Capability | Modbus | XML | UI |
|---|---|---|---|
| `Humidity` | humidity models | if `sensor1` exists ❓ | humidity fields, columns, thresholds |
| `StartMode` | ✅ | — | start mode select (button / computer / scheduled) |
| `StartStopTriggers` | — | ✅ | start and stop trigger checkboxes, start / stop time |
| `MemoryFullPolicy` | ✅ | ❓ (`logmode`) | stop / overwrite when full |
| `PartialDownload` | ✅ | — | "download from sample N", resume |
| `CaptureEstimate` | ✅ | ✅ | memory fill and end estimate |
| `OffsetCalibration` | ✅ | — | Service page calibration |
| `DisplayMinMax` | — | ✅ | MIN / MAX from the display on the Live page |
| `Erase` | — | ✅ | "erase data" button (with confirmation, refused while recording) |
| `LowBatteryFlag` | — | ✅ | low-battery warning and "clear" |
| `BatteryPercent` | ✅ | — | battery percentage |
| `RawRegisters` / `RawTree` | ✅ / — | — / ✅ | Service page tools |

One source of truth, so the flags cannot drift from the code:

- **C#:** the set is derived from the interfaces the device implements
  (`device is IErasable` → `Erase`), exposed as `DeviceInfo.Capabilities`. The CLI uses it to hide
  or refuse commands (`erase` on a Modbus logger: "not supported by this logger").
- **TS:** optional methods on the device (`erase?(): Promise<void>`) and a type guard
  `has(device, 'erase')`; `device.capabilities` lists them for the Vue pages, which show or
  hide cards and buttons with `v-if`. The mock device can switch capabilities on and off, so the
  demo and the tests cover both lines.

## Decisions (2026-12-15)

1. **Several recordings: ask.** LogSoft downloads everything (the XML protocol cannot pick one
   file), then shows a list of recordings (name, date, number of readings); chart, table and PDF
   always work on the one selected. termio-log does the same order: download, then show the
   recordings and let the user pick. A Modbus logger has one recording, so nothing to ask.
2. **After download:** one chart per recording, each with **trimming** and a **tag** (a user label,
   e.g. "fridge, Monday"). When saving, a toggle next to the save button: **one file** (with a
   `recording` column) or **one file per recording**. Untagged recordings get a name from their
   start time.
3. **Partial download only where the logger supports it.** It exists to save download time; the
   XML logger cannot read a part, so the option is hidden there (`PartialDownload` capability) and
   it downloads everything. Trimming after the download covers the rest.
4. **The UI chooses by capabilities** (table above), not by model or protocol.

