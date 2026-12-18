# TermioLog — Roadmap & TODO

Living status + plan. See `design-proposal.md` for the full architecture rationale.

## UI library decision (confirmed)

- **Command-driven `TermioLog.Console`** → use **Spectre.Console** for presentation (tables,
  colored status, real progress bars, prompts). It layers on top of System.CommandLine; the
  verbs stay the same, only the *rendering* gets nicer.
- **Interactive use** → the **web app** in `web/` (TypeScript, WebHID; its HAL is a port of the
  C# one). The Terminal.Gui TUI (`TermioLog.ConsoleUi`, `termiolog-tui`) shipped in v0.1.0–v0.3.0
  and was removed after v0.3.0 (2026-12-06); it is in the git history.

## Status

### Done
- [x] Protocol reverse-engineered & verified live (Modbus-RTU over HID). Docs in `docs/`.
- [x] Solution layout: `TermioLog.Hal`, `TermioLog.Application`, `TermioLog.Console`, `TermioLog.Hal.Tests`.
- [x] HAL: transport (`IHidTransport` + `HidSharpTransport` + `MockTransport`), Modbus client
      (`ModbusClient` + CRC + retry), registers (`Reg` + `Codec`), domain records, device facade
      (`ILoggerDevice` + base `LoggerDevice` + `LoggerDeviceTempHum` variant + factory).
- [x] Application: `ISampleExporter` + hand-rolled `CsvSampleExporter`.
- [x] Console: System.CommandLine 3.0 verb tree (info/live/clock/name/interval/start/log/wrap/
      capacity/download), global `--mock`/`--device`, runs end-to-end against the mock.

### Console, HAL and tests
- [x] Tests (`TermioLog.Hal.Tests`): CRC vector, temp/hum BCD round-trip, interval/name/clock
      encode-decode, intra-session mock write→read round-trips, capacity math. **15 passing.**
- [x] **Spectre.Console** in the Console (2026-12-04): `info`/`capacity`/`thresholds`/`calibrate`
      as grids, `test` as a table with a spinner, `download` progress bar (reports inline, so no
      more out-of-order text), `live --watch` as an in-place panel coloured against the
      thresholds, green success / red errors. `start --now`, `log start` and `start --at` ask
      before replacing stored samples; `--yes`/`-y` skips, and without a terminal they refuse.
      Plain text when redirected; single-value reads stay plain for scripts. Trims cleanly
      (only HidSharp warns). Spectre's own parser (Spectre.Console.Cli) deliberately not used:
      reflection-based binding vs. our trimmed builds.
- [x] `start --at` alone switches to Scheduled (says so if the mode changed); `--at` with
      another `--mode` is an error.
- [x] Console `thresholds get/set` (partial set keeps the rest; refused while logging, as the
      vendor app locks them) and `calibrate get/save` (vendor encoding, keeps the high byte,
      shows old → new and asks to confirm; low byte 0xFF = not set). Reads verified on hardware;
      calibration decode cross-checked with the vendor app (it wrote −0.5 → we read `0xFF7B`);
      `calibrate save --unset` verified on hardware (back to `0xFFFF`; full register re-dump
      identical to the original backup apart from the clock). `calibrate save --temp -2.5`
      (`0xFF67`) and `thresholds set` 1..9 °C verified on hardware and in the vendor app on
      Windows, then restored.
- [x] Reg 0 high-byte bits 10/9 = latched ↑/↓ alarm arrows (verified with short recordings at
      10 s: max below room → ↑ only, min above room → ↓ only; a new recording clears them).
      Shown in `info`/`live`; `alarms get/reset` clears them by rewriting reg 0's low byte only
      (verified on hardware, refused while recording). Alarms are evaluated without recording too.
- [x] Start-mode enum corrected to the vendor numbering (0 button, 1 computer, 2 scheduled);
      `log start` switches to FromComputer first (the device ignores reg 82 in button mode),
      says so, and confirms the device reports recording.
- [x] Real device: reads (info/clock/name/interval/capacity) + `name set` verified; write fixes
      (2 ms byte pacing, ≤4 registers per write) and battery decode (high byte of reg 23).
- [x] **Batched `download`** (reg 144, count 0 → 62-sample batches, ~3 min for full memory),
      re-seek on failed batch, timestamps from start time (regs 5–8).
- [x] Console verbs split into `Commands/` (one file per verb).
- [x] Production (regs 25–27) and activation (regs 283–284) dates decoded as in the vendor app;
      shown by `info`, verified on hardware (both 2019-03-13).
- [x] `clock set --now` verified on hardware (2026-12-04: device was ~68 min ahead; after the
      write `clock get` matched the Mac to the second).
- [x] Every write verified on the **real device** (2026-12-04, via a hub): `name set`,
      `thresholds set`, `calibrate save`, `alarms reset`, `clock set`, and:
      - `interval set` 10 s / 2:30 / 1 h read back exactly;
      - `wrap Overwrite` / `Stop` read back;
      - `start --mode Button` / `FromComputer` / `Scheduled --at` read back; a schedule ~45 s
        ahead made the device start recording on its own at that minute;
      - `start --now` from Scheduled and `log start` from Button both switched to FromComputer
        and started a new recording; `log stop` stopped it;
      - the download of a 10 s run showed samples exactly 10 s apart from the start time.
      Settings were restored afterwards; starting a recording replaces the stored samples.
- [x] CSV: log-stream decode matches the vendor decoder; verified with a real download.
- [x] Release pipeline (`.github/workflows/release.yml`, `/create-release`): a `v*` tag publishes
      a self-contained, trimmed single-file `termiolog` per platform to a GitHub release.
- [x] `test` command: read-only link check (1- and 29-register reads, no retries) that tells
      not found / no reply / byte loss apart and suggests a fix; verified on hardware via a hub.
- [x] CLI `--mock` hidden from `--help` (documented in docs/cli.md; used by the release smoke test). `start --now` added:
      same as `log start` (switch to FromComputer, start, confirm recording).
- [ ] Test the **trimmed Windows build** (`win-x64`) on the real device. HidSharp reports trim
      warnings (IL2104); the trimmed osx-arm64 build is verified on hardware (all read
      commands + `download`, 2026-12-04).
      If Windows breaks, add a trimmer root for HidSharp or turn trimming off for that platform.

### TUI (removed after v0.3.0; kept here as history)
- [x] `TermioLog.ConsoleUi` → `termiolog-tui` (2026-12-04), Terminal.Gui 2.6.0, reusing HAL +
      Application (`DeviceConnection` moved to Application for both apps). Screen list left,
      screen right, status line + key bar. Screens: Overview, Measurements, Recording, Download,
      Device, Calibration (always shown, with a "note the current values" warning), Connection.
      Edits staged until Apply/Ctrl+S, `*` marks unsaved screens, leaving asks Apply/Discard/Stay.
      One `DeviceSession` serialises all device calls (status bar and screens poll) and reconnects
      after link errors. Recording settings and thresholds locked while recording. Verified on
      hardware: all screens, download, link test, rename round-trip; trimmed osx-arm64 single file
      runs (native Oniguruma lib bundled via IncludeNativeLibrariesForSelfExtract). English only.
- [x] TUI Chart screen (2026-12-04, vendor "Pokaż wykres"): temperature of the last download over
      time (GraphView, one averaged point per column), alarm thresholds as red/blue lines when
      near the data, time axis labels. Verified on the simulated logger.
- [x] TUI Download: Browse... opens a CSV save dialog. Its places tree is limited to the save
      folder, current folder and home: the default tree lists Desktop/Documents/volumes on open,
      which macOS can block (privacy prompt, sleeping volume) so the dialog never appears.
- [x] TUI quit crash fixed: disposing the session after the app raised a "disconnected" event
      that posted to the shut-down UI (NotInitializedException).
- [x] Chart a saved CSV: the TUI Chart screen's Open CSV... reads a file written by the
      exporter (`CsvSampleReader`, round-trip tests) and charts it without alarm lines (the CSV
      has no limits). A newer download, or Last download, goes back to the logger's data.
      Verified on the simulated logger, including a damaged file (error names the line).
- [x] TUI Recording: the start time is a date field and a 24-hour time field (digits only,
      ISO whatever the computer's region) plus a Calendar... dialog to click a day and set hour and
      minute with up/down spinners (wrap around; minutes in steps of 5, seconds kept). Terminal.Gui's
      calendar does not move by arrow keys (they leave the grid), so typing stays the keyboard
      way. Verified on the simulated logger: type, apply with the replace-samples question,
      calendar pick.

### Web app (`web/`, published to https://termio-log.kusnierz.pl from `v*` tags)
- [x] TypeScript port of the HAL over WebHID (shared protocol vectors in `testdata/`); Demo mode
      on a simulated logger. Pages: Overview, Live, Recording, Data, Device, Service. Verified on
      hardware (2026-12-05): all pages, download, settings writes, calibration, link test.
- [x] Live follows the logger's own measurements (countdown regs 36/37): a point per measurement,
      Next update countdown. Data: download dialog, overview chart, trim, notes, CSV (plain by
      default; Excel presets and custom formats; reads them back).
- [x] Recording asks before changing the interval while samples are stored (the logger keeps no
      copy of a recording's interval).
- [x] Data: **Partial download** (menu on the download button): choose From/To; shows the stored
      count, first/last sample time and interval from the current settings, and the samples in
      range. Seeks readIndex to the first one and stops after the last. Works on hardware (TERMIOPLUS,
      2026-12-09), as do Start now/Stop and Cancel scheduled start (v0.11.0).
- [x] **Humidity (TERMIOPLUS) in theory** (2026-12-06, branch `humidity-support`): Demo runs a
      temperature + humidity logger by default (the Demo menu picks *Temperature only*; `?demo=temp`).
      Overview and Live show temperature and humidity side by side at the same size, each with
      its alarm range below; Live adds humidity's seen min/max and its threshold lines (dotted, on
      the %RH axis). A button group above the chart toggles Temperature / Humidity (humidity
      models only) and Thresholds; Data has the Temperature / Humidity buttons for files with
      humidity (no thresholds). Threshold settings: as wide as the Reading panel, temperature and
      humidity on separate lines.
      CSV writes a Humidity column only for humidity models and reads both kinds. Capacity of
      humidity models: 16000 samples (datasheet: 32,000 readings = 16,000 pairs). **Not yet
      tried on a humidity logger**; its real device type is unknown (the demo uses `0x0210`).
- [x] **Humidity tried on a TERMIOPLUS** (2026-12-09, serial …5005, TERMIO+ on the unit): device
      type `0x0210`, as the demo assumed; the web pages (Vue rewrite) and the CLI work. Humidity
      has its own alarm arrows (reg 0 bits 11/12), now shown by the web app and the CLI. The
      display's min/max is not readable over USB, as on the TERMIO 15. Found on the way: with the
      web page connected, the CLI got the page's replies (both talk to the logger) and crashed;
      read replies of the wrong size are now rejected and retried (web and CLI).
- [x] **CLI: humidity and CSV layouts** (after v0.7.0): hidden `--mock-humidity` (a simulated
      TERMIOPLUS, like the web demo); `live` shows the humidity alarm range. `download` takes the
      web app's CSV presets (`--preset iso|excel-comma|excel-dot`) and custom settings
      (`--separator`, `--decimal`, `--timestamps`, `--bom`, `--info-lines`). The default now matches
      the web app: no `#` info lines (before, the CLI always wrote them). The CLI's CSV reader
      reads every layout and the web app's Note column, like the web reader.

- [x] **Diagnostics dump** (Service → Diagnostics, after v0.9.0): link test, all known register
      areas (twice for the changing ones), a probe sweep of 0–1023, termio-log's own reading, and
      up to 100 samples (read index restored), raw words first, as JSON (`docs/diagnostics.md`).
      Works with no logger chosen: picks any HID device; non-loggers get no writes. A refused
      known block is read one register at a time, and the longest reads it accepts are searched.
      Tried on hardware (2026-12-07, temp-only, recording): 6–7 s, read index restored; regs
      29–56 refused as a block (exception 2) though each reads alone; the limit search showed
      multi-register reads there must end at reg 42 (`register-map.md`); dead areas refused at
      once. CLI `diag` documented for later.

### Next
- [x] Released **v0.3.0** (2026-12-06): first release with the web app, last with the TUI.
- [x] TUI removed from the code, the release workflow and the docs (2026-12-06).
- [x] Released **v0.4.0** (2026-12-06): first without the TUI.
- [x] CLI `info` shows the model as `0310` and the hardware revision as `1:30`, like the web
      app and the vendor app (was `0x0310` and firmware `286`); Activated shows the date or
      `no`. Verified on hardware (2026-12-06). CSV files write `# Revision: 1:30` (after v0.4.1;
      older `# Firmware: 286` files still read).

## XML line and HAL split (plan, 2026-12-15)

Second protocol (XML over XMODEM, FTDI FT260, `xml-protocol.md`) beside the Modbus one, behind
one HAL (`hal-split.md`). Hardware ordered 2026-12-15, both XML and checked 2026-12-18: a Termio-2 and a current-production
TERMIOPLUS (protocol unknown). Each phase in C# (`src/TermioLog.Hal`, CLI) and TS (`web/src/hal`,
web app) together, on its own branch.

### Phase 1 — HAL split, Modbus only, no behaviour change (no new hardware needed)
- [x] `Recording` record; `Sample` gets the recording number; Modbus returns one recording with
      `TimesReconstructed = true`.
- [x] CSV: `Recording` column (always with several recordings; with one only when asked,
      `CsvFormat.RecordingColumn`, off by default); the reader accepts today's files as recording 1.
- [x] Save option "one file / one file per recording" and "Include the recording number" (CLI
      option and web Save dialog), with the download UI below.
- [x] Modbus mock derives reg 0 (start mode, recording, wrap-around) from writes to regs 80–83.
- [x] Modbus mock records when its time is moved (`AdvanceTo`): scheduled start, button, samples
      at the interval, memory full (stop or wrap); the web demo records with it.
- [ ] Wrap-around on hardware: write index and start time after the memory wraps (decides the
      times of a wrapped recording).
- [x] `DeviceProfile` (line, channels, resolution, interval limits, threshold limits, name
      length, battery kind, live refresh, capacity); Modbus fills it from reg 17 and
      `DeviceCapacity`. The HAL takes threshold limits and capacity from it; the pages and CLI
      switch to it with the "show or refuse by feature and profile" step.
- [x] Optional feature objects: `StartMode`, `MemoryFull`, `PartialDownload`,
      `CaptureEstimate`, `OffsetCalibration`, `RawAccess` on the Modbus device; the rest `null`.
      The old device members they wrap stay until the CLI and pages use the features.
- [x] `LiveReading`: `AlarmState` and `Battery` instead of `StateWord` (raw word stays on the
      Modbus device for diagnostics).
- [x] Device-level fake (`FakeLoggerDevice`, TS `fake-device.ts`) switching profile and features
      between a Modbus-like and an XML-like shape, with its own recording rules; the XML features'
      members (triggers, display MIN / MAX, erase, low-battery flag and clear); tests cover both shapes.
- [x] Web pages on the common interface: show or refuse by feature and profile, not by model;
      the demo runs the XML-like fake; page tests cover the XML-like shape beside the Modbus ones.
- [x] XML-only UI: triggers editor, erase, low-battery clear, display MIN / MAX (web; the CLI
      gets them with the next step).
- [x] CLI shows or refuses by feature and profile (with `triggers`, `erase`, `battery clear`,
      display MIN / MAX in `live`, and `--mock-xml`).
- [x] Drop the Modbus-only members from the common interface (`ReadIntervalAsync` instead of
      `LoggingConfig`, as planned).
- [x] Download UI: after download, one chart per recording with trimming and a tag; save toggle
      single / multi file (`hal-split.md`, decisions). Web: a tab per recording on the Data page;
      CLI: `download --per-recording`, `--recording-column`.
- [ ] All existing tests pass; contract changes named in the commits. Verify on both Modbus units
      (the list: `hardware-checks.md`, section 1; Phase 2 goes on meanwhile).

### Phase 2 — XML groundwork without hardware
- [x] Byte transport interface shared by both lines: `IByteTransport` / `ByteTransport` (renamed
      from `IHidTransport` / `HidTransport`, same members).
- [x] `Ft260Transport` (HidSharp) and `WebFt260Transport` (WebHID), framing in `Ft260` /
      `ft260.ts`, after FTDI AN_394: UART setup by feature report `0xA1` with a `0xE0`
      read-back, output `0xFE` `[len, data]`, input `0xF0`–`0xFE`; the UART interface picked
      by its `0xFE` report. Used by the dump only; not wired into the factory yet (Phase 4).
- [x] `XmodemCommandClient`: command → `O`/`E`/`P`, XMODEM-CRC receive and send (CRC-16/XMODEM,
      128-byte blocks, byte filter as LogSoft), plain-text replies for `X` / `x`. With a byte-level
      `XmlMockTransport` (fault switches); forbidden letters refused in the client.
- [x] Parsers: `tploggerconf`, `tploggerdata` (types, props), `files` (base64, **big-endian**
      int32 / 1000, several recordings, events), `errors`. Also the `s` change builder.
- [x] Unit tests from LogSoft's code and the vendor's examples (synthetic vectors in
      `testdata/xml-synthetic/`, shared by both ports).
- [x] Read-only dump command (`termiolog dump`, Service → XML logger dump): allow-list
      `c a d X x f` only, saves raw bytes and decoded XML as JSON test data with what our
      parsers read; refuses everything else. Demo / `--mock-xml` read the simulated logger.

### Phase 3 — first session with the new loggers (read-only)
- [x] TERMIOPLUS 1301126 (2026-12-18): `0403:6030`, works behind a dock; dumps, live rate (15 s), tree
      limits, single writes, `R` / `S` / `A`, erase: `xml-protocol.md`, "Seen on a TERMIOPLUS".
- [x] Termio-2 131226 (2026-12-18): the same; live rate 30 s, hundredths: "Seen on a Termio-2".
- [ ] New TERMIOPLUS: if `7878:7000` → `termiolog test`, diagnostics dump, compare device type,
      revision and registers with our 2020 unit. If `0403:6030` → XML dump as below.
- [x] Termio-2: FT260 UART setup from WebHID and HidSharp; dumps of `c`, `a`, `d`, `x`, `X`, `f`;
      save to `testdata/`.
- [ ] **Live refresh rate**: poll `d` every 0.5 s for 2 min while warming the probe by hand; log
      the time of every change of `status/sensor0/value/aktual` and compare with the display. Is it
      2 × per second (owner), or 30 s (shop)? Same check while recording, as was done for Modbus
      (`protocol.md`, "The live reading changes only when the logger measures").
- [ ] Find the model and limits in the tree (`devinfo`, `min` / `max` / `step` props); fill the
      per-model table; update `xml-protocol.md` and `devices.md` (✅ for verified).
- [ ] Then single writes with read-back (`s`: name, clock, one threshold), then `R` / `S` / `A`.

### Phase 4 — XML device in the apps
- [x] C# `XmlLoggerDevice` and `XmlProfile` against the synthetic files (mock in live mode);
      rechecked against the TERMIOPLUS's files (2026-12-18).
- [x] TS `XmlLoggerDevice` (`hal/xml-device.ts`), same tests.
- [x] Line by USB ID: CLI `LoggerUsb.Detect` (both attached = refused), FT260 → XML device;
      web picker with both filters (an FT260's UART interface), session builds the XML device.
      The Modbus tools (link test, diagnostics) refused on an FT260; the dump borrows the
      session's link. Not run on hardware.
- [x] XML demo and `--mock-xml` on the XML device: the XML mock simulates the logger (clock,
      live values and MIN / MAX, recording into the data file at the interval, memory full,
      reccnt / free_records); the device-level fake stays in page tests only.
- [x] Live page polls at the profile's live refresh rate: just after each measurement the
      Modbus countdown gives, every 0.5 s on XML or a rate chosen under "Read every"; the
      status strip stays at 1 s, the page's clocks tick every second.
- [x] Erase, low-battery clear, display MIN / MAX, start / stop triggers, memory full and alarm mode in the UI.
- [x] The web app on the real logger in Chrome (TERMIOPLUS, 2026-12-18).
- [ ] Docs (`cli.md`, README, `devices.md`), release.

### Later / undecided
- [ ] FT232 external reader (older XML loggers): Web Serial in the browser, `System.IO.Ports` in
      the CLI. Only if such a reader turns up.
- [ ] XML calibration (`x0` / `x1`, service mode `v`): only once its meaning is known.

## Known unknowns (need real hardware / vendor)
- **Erase**: no Modbus firmware command exists; "remove data" = fresh run / overwrite only. (The
  XML line has one, `D` / `e DELETE`, built as LogSoft and not checked on a unit yet.)
- **Device-type → capacity** for other models — `DeviceCapacity` knows only `0x0310` = 32000
  (this unit, confirmed by the owner); humidity models (`0x02xx`, the TERMIOPLUS reads `0x0210`)
  get 16000 from the TERMIOPLUS manual (not measured: filling it takes days); other unknown
  types fall back to 32000. The vendor app has no
  per-type capacity table, so new models need hardware/datasheet.
  (Humidity presence is done: high byte `0x02` of reg 17 → `LoggerDeviceTempHum`, as in the vendor app.)
- **Calibration offsets** (regs 300/301): written and read back correctly, but neither +2.0 nor
  the maximum +10.0 changed the live reading, new samples or the display, also not after a USB
  replug (TERMIOPLUS, 2026-12-09). When, if ever, the firmware applies them is unknown; the
  Service page may need to say so.

- **Interval shorter than the sampling period** (`devices.md`): short intervals record on the
  TERMIO 15. Its manual gives 30 s sampling, which is the live-value refresh when not recording;
  during a recording it refreshes more often, but how often is unknown. Test with a fast-changing temperature (e.g. move
  the logger between a warm and a cold place) and a 1–5 s interval: does every sample change, or
  do runs of identical values show the 30 s refresh? Only then decide on a hint in the UI.
- **Other models' device types** (TERMIO 1 / 2, TERMIOPLUS-E; the TERMIOPLUS is `0x0210`): needed before limits
  per model (ranges, capacity, fastest interval) replace the one envelope in `devices.md`.

- **XML logger line**: see "XML line and HAL split" below.

## Explicitly out of scope (now)
- PDF export (CSV only), firmware update, a desktop GUI (the web app covers it).
