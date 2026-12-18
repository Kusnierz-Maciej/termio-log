# Session Handoff

Date: 2026-12-18. Read this first, then `docs/roadmap.md` ("XML line and HAL
split"). What waits for a logger on the desk: `docs/hardware-checks.md`.

## Where we stopped (2026-12-18)

**First session with a real XML logger** (TERMIOPLUS 1301126, micro-USB into the dock). The CLI
and the web app (Chrome) work on it: read, settings, recording, download, erase. Facts: `xml-protocol.md`, "Seen on a
TERMIOPLUS". Dumps in the owner's `~/Desktop/termio-dumps/xml-1301126/`. Memory erased (it arrived
empty), settings restored.

What the unit changed in the code (C# and TS):
- `X` has no `O`; a cancelled transfer is done again, a rejected change says why.
- Firmware `1.4.2` is read as 1.42 (erase refused it before); model and firmware shown as text.
- Stored samples and capacity come from records (`SamplesPerRecord`): the stored count is "up to N".
- Interval step (15 s); name 31 bytes; interval up to 30 days.
- Latched alarms; memory full (`logmode`); **alarm mode**, a new feature (Live → Alarm thresholds,
  CLI `alarms mode`): as delivered the thresholds raise no alarm. Likewise **Flash on alarm** (`alarms flash`;
  on Live with the thresholds and on Device).
- In the app, the CLI and the user docs the two lines are called "with USB port" (XML) and "with
  docking station" (Modbus), the owner's choice; code and protocol docs keep XML / Modbus.
- Live counts down to the next measurement from the logger's clock; the web device reuses a `d` for
  0.4 s, since one takes 0.45 s.
- A lock read during a recording no longer outlives it.
- Live goes on collecting while another page is shown (`PageHooks.background`), and in a hidden browser
  tab: the poller's timer runs in a worker (`composables/every.ts`), which Chrome does not slow.
- Live's countdown while recording (Modbus), read on the TERMIO 15 (2026-12-18): above a 30-s interval
  the logger measures every 15 s and reg 37 counts to it; up to 30 s it measures only for each sample
  (regs 35–36, 32-bit). Before, over 255 s there was no countdown and up to 255 s only samples showed.
- "Read every" (no countdown: the logger gives an interval step of 1 s or less, or none) offers 1, 2, 5,
  10, 15, 30 s and 1 min, 1 s by default (the owner's list); the unconfirmed 0.5 s "Logger's rate" is gone.
- CLI with both kinds plugged in: `--device Logger` or `--device FT260` chooses (`LoggerUsb.Choose`).
- From the Termio-2: converters as props; **decimals from the profile** (`TemperatureDecimals`, 1 or 2),
  in the readings, the Data page, the CSV and the thresholds; a file keeps the decimals it was saved with.

**Next session, in order:**
1. The rest of `hardware-checks.md` § 3, "Still open".
2. Termio-2 (131226): done (CLI, web, buttons, flash), except a full memory.
3. TERMIOPLUS (Modbus, humidity) regression checks, § 1 / § 2, when it is on the desk.
4. Release (v0.14.0 proposed): branch reviewed, README and docs updated, TERMIO 15 rechecked on it.
   Then the full-memory test on the TERMIOPLUS (about 3 days at 15 s).

Dev Chrome over CDP (used today for the web checks; the scratchpad may be gone): launch Chrome
with `--remote-debugging-port=9333 --user-data-dir=<scratch>/chrome-profile`, drive the
localhost:5173 tab with a small CDP script (`Runtime.evaluate` with `userGesture`); the owner
picks the device in the WebHID dialog once, later loads reconnect on their own.

## TL;DR

termio-log drives Termoprodukt temperature / humidity loggers without the vendor's Windows-only
software: a .NET 10 CLI (`termiolog`) and a web app in `web/` (Vue 3 + TypeScript over WebHID,
https://termio-log.kusnierz.pl). Latest release **v0.13.1** (from `main`). Both share one HAL design
(C# in `src/TermioLog.Hal`, TS port in `web/src/hal`) and the protocol vectors in
`testdata/protocol-vectors.json`.

**Termoprodukt ships two protocols**, and the same model names appear with both:

| | Modbus line (supported) | XML line (on `xml-logger`, works on a TERMIOPLUS) |
|---|---|---|
| USB | `7878:7000` "Logger", custom HID, 1 byte per report; on our units an **external reader** (round plug → mini-USB) | FTDI FT260 `0403:6030` (HID ↔ UART 57600 8N1), or an older FT232 reader (serial) |
| Protocol | Modbus RTU, registers | one-letter commands, XML files over XMODEM-CRC |
| Vendor app | TempLogger 1.2 (2026), LogSoft v0.46 (older) | LogSoft 96 / 10.1 |
| Docs | `protocol.md`, `register-map.md` | `xml-protocol.md` |

The plan to support both is `hal-split.md` (agreed): a common `ILoggerDevice`, recordings
(Modbus = one, reconstructed), a per-device `DeviceProfile` and optional feature objects that
the UI shows or hides. Device facts and the vendor's software list: `devices.md`.

## Where things are

- `main`: released code (v0.13.1).
- `xml-logger` (pushed, **not merged**; was `feat/xml-logger-docs`): the XML protocol docs, the HAL split plan, the
  vendor software and product survey, this handoff and the roadmap, **and the Phase 1 work so
  far** (the owner chose to continue on this branch, not a branch per phase).

## Progress (2026-12-16)

Phase 1, done (C# and TS together, all tests green: `dotnet test` 212, web 318, typecheck clean):

- `31c03fb` **Recordings.** `Recording` record (`Channels`, `RecordingEvent`), `Sample` gets
  `Recording` as its first field (TS: `recording`), `ListRecordingsAsync` / `listRecordings()`
  on the Modbus device: one recording timed from the current settings, `TimesReconstructed`;
  none when the memory is empty. Downloads, CSV reads and saved live readings are recording 1.
- `18badc9` **CSV `Recording` column**, after `Humidity`, before the web app's `Note`. Always
  there when a file holds several recordings; with one only when `CsvFormat.RecordingColumn` /
  `recordingColumn` is on (off by default, not part of any preset), so Modbus CSVs are unchanged.
  Readers take it by name; without it every sample is recording 1.
- `8310e8c` **`DeviceProfile`** (`Model/DeviceProfile.cs`, `ModbusProfile.For`; TS
  `DeviceProfile` in `models.ts`, `modbusProfile` in `logger-device.ts`): `Profile` on the device,
  derived from `Info` (default before connect, like `Info`). Threshold validation and the capture
  estimate read it; `ThresholdLimits` / `DeviceCapacity` stay as the Modbus profile's inputs. The
  pages and CLI do not use it yet (Live thresholds use `ThresholdLimits`, Device page `NameBytes`,
  Recording page `MaxIntervalSeconds`, now in `codec.ts`); the CLI does not check interval or name
  length at all (the HAL truncates): fix both with the UI step. Temperature-only loggers still
  accept humidity threshold values (checked 0…100, written to the humidity bits), as before.
- `fcc95c7` **Optional feature objects** (`Devices/Features.cs`, `LoggerDevice.Features.cs`;
  TS `hal/features.ts`, fields on `LoggerDevice`): `StartMode`, `MemoryFull`, `PartialDownload`,
  `CaptureEstimate`, `OffsetCalibration`, `RawAccess` (read-only registers) on the Modbus device,
  as views over its existing methods; `Triggers`, `DisplayMinMax`, `Erase`, `LowBattery` null and
  without members yet. C# gains `DownloadPlan`, `SampleRange`, `StartSetting`,
  `ReadDownloadPlanAsync` and a range download (the full download runs through it, same register
  traffic). Tests: `FeatureTests` (C#), "optional features" (web): additions only.

- `d71f419` **`LiveReading` with `AlarmState` and `Battery`**: `LiveReading(Temperature,
  Humidity?, Alarms, IsLogging, Battery)`; the raw reg 0 word is `ReadStateWordAsync` /
  `readStateWord()` on the Modbus device. `AlarmStatus.vue` takes `alarms`, `BatteryStatus.vue`
  takes `battery` and already shows a low flag ("low" / "OK"); the CLI `info` too. Contract
  change: tests that read `StateWord` / `WentAboveMax` / `BatteryPercent` now read the new
  shape (same values); new tests for the state word and both battery kinds.
- `d42d886` **Modbus mock derives reg 0**: `MockTransport` (C#) and `mock-transport.ts`
  act on reg 0 for function-6 writes to regs 80–83: 80 / 81 set start-mode bits 0 / 1, 83 the
  wrap bit, 82 = 0 stops, 82 = 1 starts only in mode 1 and only when not running (sets bit 2,
  clears the arrows, empties the stored samples and the write index, as `register-map.md`
  says). The regs keep the written values as before; reg 0 can still be set by hand. `tickDemo`
  no longer rebuilds reg 0: it only copies the clock to the start time and runs the countdown on
  a new recording. Tests: `DownloadTests`, `FeatureTests` and `hal.test.ts` reach the scheduled
  mode, button mode and a running recording through the writes (the running-recording tests now
  start first and store samples after, since a start empties the memory); new
  `MockTransportTests` (C#) and "MockTransport control registers" (web). No HAL change.
- `1d48087` **The Modbus mock records**: time moves only when asked, `AdvanceTo(time)` /
  `advanceTo(time)` (sets regs 1–4). Then a scheduled recording (mode 2) starts when the clock
  passes regs 5–8, and while recording sample n is measured at start + interval × (n − 1)
  through `Measure` / `measure` (default: the live regs 15–16, second word 0 on
  temperature-only models). Full memory (`Capacity` / `capacity`, default the model's
  `DeviceCapacity`) stops the recording, or with the wrap bit drops the oldest.
  `PressButton()` / `pressButton()` starts in mode 0. A start now (82 = 1 or the button)
  copies the clock to regs 5–8. The date and interval codecs moved from `LoggerDevice`
  (protected) to `Codec` (public), as in TS. The **web demo records** too: `tickDemo` runs
  `advanceTo(naiveNow())` and the mock measures with the demo's fridge curve. Tests: the
  `DownloadTests` fixture gets a clock (a start now copies it) and its running-recording test
  records through `AdvanceTo`; new recording tests in `MockTransportTests` and "MockTransport
  recording" (web), and a demo test.

- `923a9eb` **Device-level fake**: `FakeLoggerDevice` (`Devices/FakeLoggerDevice.cs`;
  TS `hal/fake-device.ts`), the common interface with no protocol underneath, in two shapes:
  `ModbusLike` (Modbus profile; `StartMode`, `MemoryFull`, `PartialDownload`, `CaptureEstimate`,
  `OffsetCalibration`) and `XmlLike` (`XmlLikeProfile`, a stand-in TERMIO-1; `Triggers`,
  `DisplayMinMax`, `Erase`, `LowBattery`, `CaptureEstimate`). `RawAccess` is null in both. A
  profile can be passed in to replace the shape's. It holds settings, recording state and
  samples itself; time moves only by `AdvanceTo`, plus `PressButton`, `PowerOn` and
  `AddRecording` (seed a finished recording). Modbus-like follows the mock's rules (one
  recording, emptied by a start, timed from the current start time and interval, memory full
  stops or overwrites); XML-like keeps several recordings with their own start, interval and
  start / stop events, the clock triggers start and stop at their times, memory full (across
  all recordings) stops and refuses `R`. **XML feature members defined** (C# / TS):
  `ITriggerFeature.ReadAsync / SetAsync(TriggerSetting)` (`StartTriggers` button / clock /
  power-on, `StopTriggers` button / clock, start and stop time; a clock trigger needs its time),
  `IDisplayMinMaxFeature.ReadAsync` → `MinMaxValues`, `IEraseFeature.EraseAsync` / `erase.run()`
  (refused while recording), `ILowBatteryFeature.ReadAsync / ClearAsync` (`read()` / `clear()`).
  Shared helpers: `CaptureEstimate.For` / `captureEstimateFor`, the threshold check
  (`LoggerDevice.ValidateThresholds`, internal; TS `validateThresholds`, exported). TS gains
  `CommonLoggerDevice` (`hal/device.ts`), the mirror of `ILoggerDevice`, which `LoggerDevice`
  implements. Tests: `FakeLoggerDeviceTests` (C#), `fake-device.test.ts` (web), additions only.

- `c199aad` **Web pages on the common interface** (first part of "UI by features and
  profile"): the session holds a `CommonLoggerDevice` and exposes `profile` and `features`
  (`FeatureSet`: which optional features exist, no device calls) to the pages. Demo mode gets a
  third logger, **XML-like** (`createXmlDemo`: the fake, temperature only, two recordings, low
  battery, `?demo=xml`). The pages call the features: start mode and memory full (Recording
  page, `actions.ts`), partial download (`DataPage` / `DownloadDialog`; without it, a plain
  download button), offset calibration (Service page; "This logger has no offset
  calibration."), raw registers and calibration in the settings backup (left out when
  missing; the backup also holds the profile and, with triggers, the triggers). Limits come
  from the profile: interval (Recording page, `joinInterval` limits), name bytes (Device page),
  threshold fields (`fieldLimits`). New profile field **`MultipleRecordings`** (C# / TS): a start
  adds a recording (XML) instead of replacing the stored one (Modbus); with it the pages skip
  "replace stored samples?" and "change the interval?" and say a new recording is added. The
  Live page's countdown is a TS-only feature, `measurementCountdown` (Modbus regs 35–37; C#
  has no live chart). Contract change: the TS profile test gains `multipleRecordings: false`.
  Tests: `pages-xml-demo.test.ts` (Overview, Recording, Data, Device, Live, Service on the
  XML-like demo); the Modbus page tests are unchanged.
- `f2cdb7e` **XML-only UI** (web only; the CLI got the same controls in the next commit): each control shows by feature,
  none on the Modbus demo. **Recording page**: with `triggers`, a triggers editor in place of the
  start mode (start by button / clock / power-on, stop by button / clock, a time field per clock
  trigger with the start-time shortcuts; locked while recording). Rules in `app/triggers.ts`: a
  time is written only with its clock trigger on (otherwise the logger's stays), a new clock time
  must be in the future, a clock stop after a clock start; the estimate counts from the clock
  start. **Overview**: "Starts by" / "Stops by" lines from the triggers (e.g. "Button, clock at
  …, power-on"; none on → "From computer only") in place of "Start mode"; with `lowBattery` and
  the flag set, a **Clear** beside the battery (`actions.clearLowBattery`). **Erase**:
  `components/EraseButton.vue` (button + confirmation with the stored count; disabled and
  refused while recording), a "Memory" panel on the Device page and a button beside Open CSV on
  the Data page, where it offers **Download first** when samples are stored (downloads into the
  page and erases nothing). **Live page**: "Display MIN" / "Display MAX" (and humidity ones on a
  humidity logger) beside the min / max seen since the page opened. Tests: `triggers.test.ts`
  and 10 new cases in `pages-xml-demo.test.ts` (one checks the Modbus demo shows none of them);
  additions only, no C# change.
- `e191787` **CLI by features and profile**: `start --mode/--at`, `wrap`, `calibrate` and
  `capacity` go through `StartMode`, `MemoryFull`, `OffsetCalibration` and `CaptureEstimate`, and
  a logger without the feature gets a plain refusal (`DeviceCommand.Require`). `name set` and
  `interval set` are checked against the profile before writing (`ProfileChecks` in
  `TermioLog.Application`; whole seconds, min / max interval, name bytes in UTF-8). `log start` /
  `start --now`: no "replace stored samples?" with `MultipleRecordings`, the "start mode
  switched" warning only with a start mode, and the wait reads `LiveReading.IsLogging`. New
  commands for the XML features: `triggers get|set` (`--start button,clock,power-on`,
  `--stop button,clock`, `--start-at`, `--stop-at`; refused while recording; rules and the
  "Starts by" / "Stops by" lines in `TriggerRules`, as `app/triggers.ts`), `erase [--yes]`
  (asks, refused while recording), `battery clear`; `live` adds the display MIN / MAX. New
  hidden `--mock-xml` (`DeviceSource.MockXml`, `DeviceConnection.CreateXmlMock`: the fake seeded
  as the web demo; `test` refuses it). Docs: `cli.md`. Tests: `ProfileChecksTests`, a
  `MockDeviceTests` case; additions only, the Modbus mock commands behave as before.
- `a58dc1c` **Demo dialog** (web): the top bar's and the connect panel's **Demo** open a
  dialog to choose the logger family (Modbus line / XML line, each with a line of what it has)
  and the sensors (temperature only / temperature & humidity); the choice is kept
  (`termiolog.demoLine`, `termiolog.demoSensors`). New model **`xml-hum`** (`createXmlDemo(true)`:
  humidity follows the fridge, display MIN / MAX for both), also `?demo=xml-hum`; `DemoModels`,
  `demoModel`, `demoModelText` in `app/demo.ts`. The dialog is rendered only while open (no hidden
  copies in the page). Contract change: the app-shell "Demo in the top bar" test now presses
  Start demo in the dialog (the defaults: Modbus, temperature & humidity); two new tests for the
  choice and the XML humidity model. README updated. Checked in tests (happy-dom), not yet looked
  at in a browser.
- `8f224fd` **Modbus-only members off the common interface** (C# and TS): `ILoggerDevice` /
  `CommonLoggerDevice` lose `ReadLoggingConfigAsync`, `SetStartAsync`, `SetMemoryFullPolicyAsync`,
  `Read/Set/UnsetCalibrationAsync` and `EstimateCapture` (reached through `StartMode`,
  `MemoryFull`, `OffsetCalibration`, `CaptureEstimate`), and gain `ReadIntervalAsync` /
  `readInterval()`. `StartLoggingNowAsync` returns nothing: the CLI and `actions.startNow` read
  the start mode first to say it was switched. `LoggerDevice` (and the fake) keep the methods as
  their own members (the features and the diagnostics use them). The settings summary for the
  UI is one helper from the common members and features: C# `LoggerDeviceExtensions.
  ReadLoggingConfigAsync` (extension), TS `readLoggingConfig(d)` in `hal/settings.ts`; the Modbus
  device reads it in one go as before (the pages poll it), others compose it: interval,
  recording state from the live reading, start mode and memory full where the logger has them
  (else From computer, no start time, Stop). The fake's XML stand-ins are gone, so on the
  XML-like shape the Overview and Recording page no longer show the clock trigger's time as
  "since". The Overview's capacity comes from the profile, its "Memory full" line from the
  feature. Contract changes (tests): start now no longer returns the previous mode
  (`hal.test.ts`, `LoggerDeviceRoundTripTests`, both fake test files), the XML-like summary has no
  start time (`fake-device.test.ts`, `FakeLoggerDeviceTests`), and tests that called the removed
  members go through the features or the helper (same values).
- `e38c78b` **Save per recording, groundwork** (C# and TS): notes on the Data page are kept by
  `noteKey` (recording and index, `"2:15"`), as indices start again in each recording; before,
  a note on sample 1 of recording 2 also landed on sample 1 of recording 1 in a file with both.
  `recordingRuns(samples)` (TS, `app/csv.ts`) and `RecordingFiles.Split` (C#,
  `Application/Export/RecordingFiles.cs`) give each recording's samples; `RecordingFiles.PathFor`
  names a recording's file from the output path and its start (`data-20261214-0800.csv`, "-2"
  when two start in the same minute). `NotesList` lists only the notes of the samples it gets.
  Contract change (tests): the CSV tests in `app.test.ts` give notes by key (`'1:2'`, not `2`),
  same files written. New: a note stays with its recording, recording runs,
  `RecordingFilesTests`. The page and CLI use them in the next commits.
- `d0228b5` **Download UI, web**: the Data page gives each recording a **tab** (stock
  Bootstrap `nav-tabs`, shown only with several recordings), each with its own trim and
  measurement name (the "tag" of `hal-split.md`; an unnamed tab shows its start). Save gets a
  toggle **One file / File per recording** (`termiolog.saveMode`, only with several recordings):
  one file holds every recording's trimmed samples with the `Recording` column; a file per
  recording is named by its measurement or the logger, and its start and end
  (`csvFileName`). The custom CSV dialog gets **"Include the recording number"**
  (`recordingColumn`), with the column in its example line. A download with several recordings
  also reads `listRecordings` (`LoadedSamples.recordings`), so each file has its recording's
  interval. The Data summary says which recording ("2 of 2") and counts within it. Modbus: one
  recording, so no tabs and no toggle; the page is as before. Tests: five page tests on the XML
  demo and one on the Modbus demo (`pages-xml-demo.test.ts`), `summaryRows` and `csvExample`
  cases (`data-view.test.ts`); additions only (the XML demo test file's chart stand-in now keeps
  the chart, and its `afterEach` clears `localStorage`).
- **Download, CLI** (this commit): `download --per-recording` writes one file per recording,
  named by `RecordingFiles.PathFor` from `--out` and the recording's start; each file has its
  recording's interval (`ListRecordingsAsync`, read only with several recordings) and start.
  `--recording-column` is "Include the recording number". The command reads the interval with
  `ReadIntervalAsync` (not the settings summary). Without the new options the files are as
  before (checked on `--mock`: same header and rows). Checked on `--mock-xml` (one file with the
  Recording column; two files with `--per-recording`). No Console test project: the naming and
  splitting are tested in `RecordingFilesTests`. Docs: `cli.md`.

Phase 2 (XML groundwork without hardware), started 2026-12-17:

- `3324a70` **Byte transport** (C# and TS): `IHidTransport` → `IByteTransport`, TS
  `HidTransport` → `ByteTransport` (`hal-split.md`, Layers). Same members (`Open`, `Write`,
  `ReadByte`, `Purge`); `Open(productName)` may be ignored by a transport that finds its device
  by USB ID (the FT260). A rename only: no behaviour or test change.
- `6c42f64` **XML command layer and XMODEM-CRC** (C# `Hal/Xml/`, TS `hal/xmodem.ts`):
  `XmodemCrc16` / `xmodemCrc16` (poly 0x1021, init 0; `"123456789"` → 0x31C3), `XmodemCommandClient`:
  `ReadFile` (`c a d f`: `O`, then XMODEM receive on `C`, NAK and retry a bad / cut block, ACK and
  drop a repeated one, CAN CAN on cancel), `SendTreeChange` (`s`: wait for the logger's `C`,
  blocks padded with 0x00, one write per block for the 20 ms byte gap), `Run` (`R S`),
  `RunConfirmed` (`A B` + ACK), `ReadText` (`X x`, until silence), `PayloadText` (drop bytes
  below 0x20, UTF-8, as LogSoft). `P` waits (up to 3 min), no reply resends the letter (10
  times). **`Forbidden`** (`D e v F U ? r`) is refused in the client before anything is sent.
  Timeouts in `XmodemOptions` (LogSoft / vendor values). `XmlMockTransport` (C# `Transport/`, TS
  `hal/xml-mock-transport.ts`): a byte-level logger serving given texts, recording `s` changes,
  `R/S`, `A/B` confirmations, with one-shot faults (busy, lost command, corrupt / cut / repeated
  block, NAK, rejected change). Tests: `XmodemCommandClientTests` (23), `xmodem.test.ts` (20).
  What rests on assumptions: `hardware-checks.md` § 3. The info tree behind the mock comes with
  the parsers.
- `3ab17ca` **XML file parsers** (C# `Hal/Xml/XmlFiles.cs`, TS `hal/xml-files.ts`), read as
  LogSoft reads them (its decompiled source, `~/Downloads/LogSoft/Logger`, read for this; findings
  added to `xml-protocol.md` § 4): `LoggerConfiguration` / `parseConfiguration` (converters,
  commands by name), `InfoTree` (paths, types, parts, enum options, props incl. `step/secs`,
  locks inherited from nodes; typed reads `String Bool Int Thousandths Time Duration Enum`; `With`
  lays a `d` reply over an `a` tree and keeps its props; `Change(path, value)` builds the `s`
  payload as LogSoft, refusing locked, unknown or mistyped values), `DataFile` / `parseDataFile`
  (recordings with raw values, big-endian base64, `ToRecording` / `xmlRecording` and samples for
  the HAL, event codes to `RecordingEvent`, `EncodeValues` for mocks), `ErrorsFile` /
  `parseErrors`. Shared synthetic vectors: `testdata/xml-synthetic/` (README: not from a logger;
  `expected.json` read by both). Tests: `XmlFilesTests` (9), `xml-files.test.ts` (9, happy-dom
  for `DOMParser`). Assumptions to check: `hardware-checks.md` § 3.
- `e59b7bd` **FT260 transport**: framing as pure functions (C# `Transport/Ft260.cs`, TS
  `hal/ft260.ts`: UART setup reports, `0xFE` data reports of ≤ 60 bytes, UART bytes from
  `0xF0`–`0xFE` input reports, other reports skipped), `Ft260Transport` (HidSharp: opens the
  `0403:6030` interface with the `0xFE` output report, sets the UART up, reads reports into a
  byte queue) and `WebFt260Transport` (WebHID: same, all reports of a write queued at once).
  FTDI's AN_394 could not be fetched (403): request codes from the Linux driver's enums, the data
  report and the baud byte order from LogSoft; the payload values are assumptions
  (`hardware-checks.md` § 3). Not wired into `LoggerDeviceFactory`, the CLI or the web page's
  device picker (Phase 4). Tests: `Ft260Tests` (3), `ft260.test.ts` (5, one end to end: a fake
  FT260 `HIDDevice` in front of the XML mock, the XMODEM client reading a file through it, with
  a bad block and unasked status reports).
- `913d218` **FT260 after AN_394**: the owner supplied FTDI's AN_394 v1.3 (kept outside the
  repo). It confirms the six setup values; fixes the unasked reports (only `0xB1`; `0xE0` and
  `0xE2` are feature reports); shows that the chip starts in XON/XOFF, so setting flow control
  off is required for binary XMODEM. New: the `0xE0` UART settings read-back after the setup
  (`Ft260.ParseUartSettings` / `parseUartSettings`, `UartSettings` and `UartSetupConfirmed` on
  both transports). Reported, not enforced, until hardware shows how the chip answers.
  `xml-protocol.md` § 1 rewritten from the note. Tests: `Ft260Tests` (4), `ft260.test.ts` (7).
- `3311a65` **Read-only XML dump**: `XmlDump` (C# `Hal/Xml/XmlDump.cs`, TS `hal/xml-dump.ts`):
  the allow-list `c a d X x f` (in that order, `f` last; anything else refused, naming the
  harmful ones), `Read` per command (a refusal, timeout or bad transfer recorded, not thrown),
  `Check` (what our parsers make of it: counts, or "not read: …"), and the JSON
  (`termiolog-xml-dump` v1; same keys and order in both ports). `ReadTextBytes` /
  `readTextBytes` keep `X` / `x` replies as bytes. The mock serves the synthetic files
  (`XmlMockTransport.WithSamples`, embedded in the Hal assembly; TS `hal/xml-samples.ts` with
  `?raw` imports, so `vite.config.ts` lets the dev server read `..`). CLI `termiolog dump
  [--out] [--only]` (FT260 on hardware, `--mock-xml` the samples, the Modbus mocks refused) shows
  the UART read-back and a table, writes the file. Web: Service → XML logger dump panel (picks
  the FT260 with its own WebHID filter, outside the session; Demo reads the samples). Tests:
  `XmlDumpTests` (4), `xml-dump.test.ts` (4), `pages-xml-demo` (+1). Docs: cli.md,
  xml-protocol.md § 7, hardware-checks § 3 (run the dump first), roadmap.

Phase 4 (XML device in the apps), started 2026-12-17 before the hardware session (the owner's
"continue"), on the synthetic files only:

- `0eb6935` **C# `XmlLoggerDevice`** ( `Devices/XmlLoggerDevice.cs`): `ILoggerDevice` over
  `XmodemCommandClient` and `InfoTree`. Connect reads `c` then `a`; status reads (`ReadLive`,
  clock, stored count, MIN / MAX, low battery) read `d` over the tree; every change is one `s`
  per value, then `a` again (LogSoft); start `R`, stop `devon = f` (if on) then `S`; alarms `A`,
  battery `B`; recordings and samples from one `f` (cached until a start or stop). Features:
  `Triggers`, `DisplayMinMax`, `LowBattery`, `CaptureEstimate`, `RawAccess` (`ITreeAccess`,
  new); `MemoryFull` null until checked (`Erase` added later, see "Erase on the XML line"). `XmlProfile` builds the profile from the
  tree and the configuration (`Default` is the old fake's XML profile; the fake now uses it)
  and names the tree paths. `InfoTree.Change(…, evenIfLocked)` for the clock. The mock's
  `Live` mode (`WithSamples(live: true)`) applies `s` to its tree, answers `d` with the whole
  tree, follows `R` / `S` / `B`. Tests: `XmlLoggerDeviceTests` (13). Not yet in the factory, the
  CLI or the web app. Assumptions: hardware-checks § 3, "XML device".
- `71a7043` **TS `XmlLoggerDevice`** ( `hal/xml-device.ts`): the same device, profile
  (`xmlProfile`, `xmlDefaultProfile`, `XmlPaths`) and behaviour; `rawAccess` `{ kind: 'tree',
  readTree }` (`TreeAccess` joins `RawAccessFeature`; the Modbus device's is typed
  `RegisterAccess`). `InfoTree.change(…, evenIfLocked)`, the mock's `live` mode
  (`xmlSampleMock(true)`), the fake's XML profile from `xmlDefaultProfile`. Tests:
  `xml-device.test.ts` (13, the C# ones). Web 372 tests, C# 265.
- **Line by USB ID** (this commit): CLI `LoggerUsb.Detect` (Hal `Transport/LoggerUsb.cs`:
  `7878:7000` or the product name → Modbus, `0403:6030` with a UART interface → XML, both →
  refused), `LoggerDeviceFactory.CreateXmlAsync`, `DeviceConnection` opens `Ft260Transport` for
  XML; `test` refuses an XML logger; `HidSharpTransport` never opens an FT260 even by name.
  Web: `requestLogger` / `knownLoggers` take both lines (`LoggerFilters`, `isAnyLogger`,
  `loggerLine`), the session opens `WebFt260Transport` and `XmlLoggerDevice` for an FT260
  (`session.line`), `runRaw(op, other, line)` refuses a device of the other line (link test and
  diagnostics never reach an XML logger), the Service dump uses the session's link when it holds
  an XML logger; an `XmlProtocolError` drops the link like a `ModbusError`; a null
  `navigator.locks` counts as no Web Locks. Tests: `session-lines.test.ts` (3; the fake FT260
  moved to `test/fake-ft260.ts`), `XmlLoggerDeviceTests` +1 (factory). Web 375, C# 266.

Modbus regression on the TERMIO 15 (2026-12-17, `hardware-checks.md` § 1, CLI and web): all as
v0.13.1, except one old fault found with the button start:

- **Stop by rewriting the start mode** (this commit): a recording started by the logger's
  button ignores reg 82 = 0 (v0.13.1 too: `log stop` said "stopped" and it went on), while any
  write of the start mode (regs 80 / 81) ends a recording, however it started, even with the mode
  it already has; a stopped scheduled recording does not start again. `StopLoggingNowAsync` /
  `stopLoggingNow()` read reg 0 and write its mode back; reg 82 is no longer used to stop. Both
  Modbus mocks follow (a mode write clears bit 2, 82 = 0 stops only in mode 1). `log stop` waits
  up to 3 s for the logger to report stopped (as the web does) and warns if it does not. Changed
  test: "start / stop writes reg 82" now pins the mode write; new: a button recording ignores
  82 = 0 and ends on a mode write, stop ends a button recording and keeps the mode. Web 377, C# 269.
- **Live reads at the logger's rate** (web): the shell ticks every 250 ms (`TickMs`); the status
  strip reads once a second (`RefreshMs`) and skips its live read when one is under 0.5 s old; a
  page with `refreshDue` (Live) is refreshed when that says so, other pages once a second. With a
  countdown (Modbus) Live reads 1 s after the time it gives, then each second until it shows the
  logger has measured; the reading is dated by the countdown and its next one restarts from the
  logger's value (the owner's wish: keep the countdown, in step with the real reading). At the
  latest every 2 × `liveRefreshSeconds`. `measurement.ts` now also takes a countdown well above
  what was left of the predicted time as a new measurement (a read just after each one sees the
  same 29 every time). Without a countdown (XML) Live reads every `liveRefreshSeconds` (0.5 s) or
  at the rate chosen under "Read every" (1 s … 1 min, kept in the browser; the owner's wish), and
  hides "Next update". Its reading follows the strip's (alarms, recording state); "Logged for" and
  "Next update" tick every second as before. Checked in Chrome: XML demo every 500 ms and at 2 s;
  the TERMIO 15 once per 30 s measurement, each one caught (Updated 15:06:00, :31, 15:07:01; read
  0.5 s after, now 1 s, the owner's choice).
  Tests: `shell.test.ts` +2, `measurement.test.ts` +2. Web 381. The status strip still reads
  every second on XML too (two `d` reads); `displayMinMax` is one more `d` per Live read.
- **XML demo on the XML device** (this commit; the owner's choice over keeping the fake): `?demo=xml`
  / `xml-hum` and `--mock-xml` run `XmlLoggerDevice` over `XmlMockTransport` (live, on the
  synthetic files), so the demo exercises the commands, XMODEM and the parsers the logger will
  get. The mock simulates: `measure` (the fridge curve), `advanceTo(time)` (clock, live values,
  their MIN / MAX, samples due while recording, memory full = `EOM`, `reccnt` /
  `free_records`, `f` rewritten via the new `dataFileXml` / `DataFile.Xml`), `R` adds a
  recording from the logger time (`PC`/`CONT`), `S` ends it (`PC`); `setValues` sets locked
  values. The web demo advances once a second; each CLI call starts at the current time. Seeded
  as before: two recordings (1440 × 1 min BTN, 48 × 5 min PC), name, low battery (the web's
  `DEMO XML`, the CLI's `MOCK XML`). The XML-line demo now has a link: the dump reads it (Service
  → XML logger dump, `dump --mock-xml`), the link test hides on the XML line, and `runRaw` takes
  the demo's line, so the Modbus tools are refused there as on an FT260. Not on the XML device
  (so not in the demo): erase, the alarm arrow, display MIN / MAX from its own values (the
  synthetic tree's 2.3 / 11.1). The fake (`createFakeXmlLogger` in `web/test/fake-xml-logger.ts`,
  `session.useDeviceForTests`) still drives `pages-xml-demo.test.ts`; `FakeLoggerDevice` stays
  for C# tests. Changed test: the humidity demo's display MAX in `app-shell.test.ts` (71.5 from
  the fake → 61.2 from the synthetic tree). New: `xml-demo.test.ts` (7), `XmlMockSimulationTests`
  (3); `MockDeviceTests` now pins the XML device. Checked in Chrome on `?demo=xml`: every page,
  start / stop (recording 3), download and CSV, name, clock sync, triggers, thresholds, dump.
  CLI on `--mock-xml`: info, live, triggers, capacity, interval, thresholds, download, log start,
  dump; `test` and `erase` refused. Web 388, C# 272.
- **Owner's UI notes** (this commit): the Demo dialog offers the XML line first and by default
  ("XML line (newer loggers)"), the Modbus line is "Modbus line (USB docking station)"; on Live,
  "Read every" is the first row of the list (its menu in the value column), and Min / Max /
  Display MIN / MAX sit indented under a Temperature and a Humidity heading (`InfoGroup`,
  `InfoItem indent`). Changed tests: the demo's defaults (now XML) and the Live humidity Min
  (no "Humidity min" label any more). Erase on the XML line: LogSoft has it (`D` below firmware
  1.42, `e DELETE` from 1.42, refused while Running); the owner wants it tested first thing
  after the dumps (`hardware-checks.md` § 3).
- **Erase on the XML line** (this commit; the owner's choice, as LogSoft has it): `XmlLoggerDevice`
  `Erase` (C#, TS): refused while recording, firmware below 1.42 sends `D` + ACK, newer `e` with
  `DELETE` sent like `s` (`XmodemCommandClient.Erase` / `erase()`, the only path past the
  forbidden list); then the tree again and the recordings read afresh. Firmware compared major
  then minor (LogSoft compares the digits, so "2.0" would be 20 there; the same for 1.xx). The
  mock takes both and empties `f` (live: recordings, `reccnt` 0, `free_records` = capacity).
  The pages and `erase` were already built for the fake, so the demo and `--mock-xml` have it
  now. Changed tests: the XML device's and `--mock-xml`'s features now have erase. New: client
  erase (C#, TS), device erase by firmware (1.42 / 2.0 → `e`, 1.41 → `D`) and refused while
  recording. Checked: Chrome on `?demo=xml` (Device: asks with the count, erased, 0 stored;
  disabled while recording; Data: asks with "Download first", erased); CLI `erase --mock-xml`.
  Web 393, C# 277. Still to check on a unit first thing (`hardware-checks.md` § 3).
  Later (owner): Erase memory also on the Recording page, beside Start now / Stop (reloads the
  form after, so Stored follows); not on Modbus. Web 394.

Decisions taken with the owner (all in `hal-split.md`, "Decisions" 2, 5, 6):

- Empty memory → no recording (not one with 0 samples).
- `Recording` column only for multi-recording files unless asked ("Include the recording number").
- Mocks: the XML line gets its **own transport mock** in Phase 2. Phase 1 tests the UI with a
  **device-level fake** that switches profile and features (Modbus-like / XML-like). The Modbus
  mock derives reg 0 from writes to regs 80–83 (done).

Known gaps to keep in mind:

- **`LoggingConfig` is still the pages' settings shape** (through the helper above), with a
  start mode that only Modbus has; the Recording form and `recording-form.ts` build on it. Fine
  for now; if the XML device needs more (e.g. the running recording's start for "since"), give
  the summary a field of its own rather than a stand-in.
- **XML feature members** are defined from `xml-protocol.md` and implemented only by the fake:
  check them against the real tree in Phase 3 (whether triggers can change while recording,
  whether a start clears the arrows, LogSoft's stop writing `devon = f` before `S`, whether the
  low flag comes back while the battery stays low). `LowBattery.ReadAsync` and
  `LiveReading.Battery` carry the same flag; keep one for the UI.
- **From the `LiveReading` step:** nothing outside the tests calls `ReadStateWordAsync` /
  `readStateWord()` yet, and in C# it needs a cast to `LoggerDevice` (it is not on
  `ILoggerDevice`). Decide with the Service page whether it moves under `RawAccess`
  (`IRegisterAccess`) and the diagnostics show the decoded bits. Recording state now comes from
  two places (`LiveReading.IsLogging` and `LoggingConfig.IsLogging`); keep the live one when
  `LoggingConfig` is reshaped for XML. The battery colours (< 20 % red, < 50 % yellow) stay in
  the UI (`batteryTone`, CLI `info`), not in the profile. With a low flag there is no "clear"
  yet: it comes with the `LowBattery` feature's members.
- **From the mock steps** (for the device-level fake and the UI step): the Modbus mock now
  starts and records by itself when a test or the demo moves its time. The device-level fake
  has no registers: it must hold start mode, recording state and samples itself, and can reuse
  the same rules. Firmware rules the mock **assumes, not seen on hardware**: 82 = 1 while running
  changes nothing; 82 = 1 in scheduled mode is ignored (the docs only say mode 0 ignores it); a
  start now copies the clock to regs 5–8 and sample 1 is taken at the start time (implied by the
  vendor's timestamp rule); the button only starts, in mode 0 (no stop, no long / short press);
  a passed scheduled time does not start again. **Wrap-around is a real unknown**: the mock drops
  the oldest and leaves the write index at the capacity and regs 5–8 unchanged, so the HAL's
  reconstructed times are then off by the overwritten count. What the logger does with the
  write index and start time after a wrap is not known: check on hardware (16000 samples at 1 s
  is about 4.5 h on the TERMIOPLUS) before the download UI shows times for a wrapped recording.
  Tests that still set reg 0 by hand do so on purpose: arrows, vendor reg 0 values to decode,
  the wrap bit read-back and "recording" in the threshold / calibration / alarm-reset guards
  (`LoggerDeviceRoundTripTests`, `CalibrationThresholdTests`, `FeatureTests` memory full,
  `hal.test.ts` alarms).
- **From the device-level fake and the web pages step** (for the rest of the UI step):
  - XML-only UI: done (see Progress); its own gaps are listed under "From the XML-only UI step".
  - The CLI has `--mock-xml` (now the XML device on the XML mock). Each CLI call starts a fresh
    mock, so a `triggers set` does not carry over to the next command (as for `--mock`).
  - The XML demo has a link now (the XML mock): the dump reads it, the link test hides, and
    the diagnostics dump is refused as on an FT260 (Modbus only).
  - The Data page downloads all recordings into one sample list; its info (`intervalSeconds`
    from the current setting) describes only the logger's setting. The download UI step (one
    chart per recording) fixes this.
  - The fake is **stricter** than the Modbus device: it refuses a name over
    `Profile.NameMaxBytes` and an interval outside the profile (the Modbus HAL truncates the
    name and does not check the interval). The UI step should check both by profile, so the
    two behave the same for the user.
  - The fake's own Modbus members (`SetStartAsync`, `SetMemoryFullPolicyAsync`, calibration)
    still throw on the XML-like shape (C# `NotSupportedException`, TS `Error`); they are no longer
    on the common interface, so only tests reach them.
  - `DeviceInfo` is Modbus-shaped (`DeviceType`, `FirmwareVersion`, `HardwareRevision`,
    `Model` from the device type): the XML-like fake reports type 0, so `Model` is "0000".
    Decide what the Device page and the CLI `info` show for an XML logger.
  - `XmlLikeProfile` values (name 32 bytes, interval up to 24 h, capacity 16000 / 32000,
    humidity resolution 0.1) are guesses: replace them from the first dump.
- **From the CLI step:** `info` on an XML logger still shows the Modbus-shaped `Model` ("0000")
  and `Revision` ("0:0"); decide with the `DeviceInfo` reshape. `capacity` on a logger with
  triggers says "unknown (no scheduled start)" even with a clock start trigger (the estimate
  counts only from a start-mode start time). `interval set` on Modbus still does not warn
  that stored samples get the new interval's times (the web page asks); `triggers set` takes the
  computer's time for "in the future", as the web page. `start --at` (Modbus) still has its own
  future check, separate from `TriggerRules`.
- The CLI has no partial download option (the HAL now has it); the web diagnostics dump keeps
  its own `ModbusClient` (Modbus-only tool), not `RawAccess`.

- **From the XML-only UI step:**
  - The triggers editor is locked while recording, like the rest of the form; whether an XML
    logger takes trigger changes while recording is unknown (Phase 3). There is no "Cancel
    scheduled start" for a pending clock start trigger: untick Clock on the Recording page.
  - "Future" for a clock time is this computer's time, as for the Modbus scheduled start, not the
    logger's clock.
  - On the XML-like shape the Overview and Recording page show no "since …" while recording (no
    start-mode start time); the running recording's start is in `listRecordings`.
  - The Live page reads `displayMinMax` on every refresh (one more call a second); on the XML
    line `d` returns both with the live reading, so the XML device can serve both from one read.
  - Values show at 0.1 (`temp()` / `hum()` in `format.ts`) though the XML-like profile has 0.01 °C:
    format by the profile's resolution with the XML device (Phase 4).
  - The erase confirmation gives the stored sample count, not the number of recordings
    (`listRecordings` may need the whole `f` download on XML). "Download first" on the Data page
    only loads the samples into the page: they still need Save CSV.
  - The low-battery flag shows in the status strip too, but Clear is only on the Overview. The UI
    keeps `LiveReading.battery` for the flag; `LowBattery.read` is unused by the pages.

- **From the download UI step (web):**
  - With several recordings in **one file**, `# Start` is the first sample's and `# Interval` the
    logger's current interval, and `# Measurement` joins the recordings' names (", "); reading the
    file back gives the first tab that joined name and the others none. A file per recording has
    its own start, its recording's interval (from `listRecordings`) and name.
  - A file per recording is one `saveFile` each: where the browser has a Save dialog it asks once
    per file; cancelling one stops the rest ("Saved 1 of 2 files…").
  - The tabs and the save toggle are checked in tests (happy-dom), not yet in a browser; the
    toolbar may wrap on narrow screens with the toggle.

## Hardware

| Unit | Protocol | Notes |
|---|---|---|
| TERMIO 15, serial `000033651903`, made 2019 | Modbus, type `0x0310`, rev 1:30 | Temperature only. External reader |
| TERMIOPLUS, serial `000050052005`, made 2020 | Modbus, type `0x0210`, rev 1:30 | Temperature + humidity. External reader |
| Reader alone | — | Transparent bridge: no reply without a logger; 2-byte HID feature report reads `00 00`, never written (`protocol.md`) |
| **Termio-2** (ordered 2026-12-15) | XML ✅ | Shop: 0.01 °C, from 1 min, sampling every 30 s. **Ours (131226, seen 2026-12-18) is XML** and measures every 30 s, not 2 × per second |
| **TERMIOPLUS, current production** (ordered 2026-12-15) | **unknown** | Its USB ID tells which protocol today's TERMIOPLUS uses: `7878:7000` Modbus, `0403:6030` XML |

On Apple Silicon, connect through a USB hub or dock (`protocol.md`, Modbus reader loses bytes
when plugged in directly). The FT260 (XML line) works without one (2026-12-18).

## Reference material (outside the repo)

- `~/Downloads/TempLogger`: decompiled TempLogger (Modbus). Source of `register-map.md`.
- `~/Downloads/LogSoft`: decompiled LogSoft 96 (XML). Key files: `Komunikacja.cs` (transports,
  XMODEM state machine), `HidSharpWrapper.cs`, `LibFT260.cs`, `cBlock.cs`, `cSender.cs`,
  `cCrc16.cs`, `cDataManager.cs`, `Logi.cs`, `MainForm.cs`.
- Vendor documents (protocol 2011–2012, FT260 note 2026, bootloader, XMODEM handout): e-mail
  thread from Termoprodukt R&D, 2026-12-15, in the owner's mailbox. Not stored in the repo, by
  the owner's choice; `xml-protocol.md` summarises them.
- LogSoft 10.1 and v0.46: https://termoprodukt.com.pl/oprogramowanie (`LogSoft10_1.zip`,
  `logsoftv46.zip`). 10.1 is an Inno Setup installer (`innoextract`, installed via Homebrew).
  Earlier copies were in a session scratchpad and may be gone.

## Working rules (from the owner)

- Summarise every change (what, why, tests, docs) and commit only through the
  `present-commit-candidate` skill, one commit per run; the owner reviews before each commit.
- A failing test is a question: change a test only when its behaviour was changed on purpose,
  and say so.
- Web UI: stock Bootstrap and library CSS, no custom CSS.
- Hardware: **dump before write**; read-only first on any new unit. On XML loggers never send
  `D`, `e`, `v`, `F`, `U`, `?`, `r` (`xml-protocol.md`, safety rules), except the planned erase
  test after a dump and a download (`hardware-checks.md` § 3). Only one program can hold a
  logger at a time (CLI, web app or vendor app).
- CSV only (no PDF); no host-clock dependency in device logic.

## Next steps

Follow `roadmap.md`, "XML line and HAL split". In short:

1. **Phase 1 — HAL split on Modbus only, no behaviour change** (in progress): recordings ✅,
   CSV column ✅, `DeviceProfile` ✅, optional feature objects ✅, `LiveReading` ✅, Modbus mock
   reg 0 and recording ✅, device-level fake ✅, web pages on the common interface ✅, XML-only UI
   (web) ✅, CLI by features and profile ✅, demo dialog ✅, Modbus-only members off the common
   interface ✅, download UI with save options (web and CLI) ✅. Left: the hardware checks on
   both Modbus units, kept with every other check that needs a unit in `hardware-checks.md`
   (the owner's choice, 2026-12-16: go on with what needs no hardware, check later). Phase 2
   goes on meanwhile. The roadmap checkboxes are the list. C# and
   TS together; all existing tests keep passing (a changed test = a deliberate contract change, named in the commit).
2. **Phase 2 — XML groundwork without hardware** ✅ (2026-12-17): FT260 transport, XMODEM-CRC
   client, XML tree and data parsers, the read-only dump (`termiolog dump`, Service → XML
   logger dump); unit tests on synthetic vectors. Every assumption waits in
   `hardware-checks.md` § 3.
3. **Phase 3 — first session with the new loggers**: identify both by USB ID, read-only dumps,
   live refresh rate test, save everything to `testdata/`, fill the unknowns in
   `xml-protocol.md`.
4. **Phase 4 — `XmlLoggerDevice`**, factory by USB ID, UI. Started on the synthetic files
   (C# and TS devices ✅, line by USB ID in the CLI and the web app ✅, the demo and
   `--mock-xml` on the XML device ✅, the Live page's polling by the profile ✅, erase as
   LogSoft ✅); docs and release after Phase 3. Everything rechecked against
   the Phase 3 dumps.

## Commands

```sh
dotnet build src/TermioLog.slnx && dotnet test src/TermioLog.slnx
dotnet run --project src/TermioLog.Console -- test        # read-only link test
dotnet run --project src/TermioLog.Console -- info --mock # offline
cd web && npm install && npm test && npm run typecheck && npm run dev
ioreg -p IOUSB -l -w0 | grep -E '"(USB Product Name|idVendor|idProduct)"'   # which USB ID
```

Releases: repo skill `create-release`; Pages deploys from `v*` tags only.
