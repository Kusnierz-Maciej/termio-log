# Checks waiting for hardware

**Open after v1.0.0, in the owner's order:** low battery, Windows; the TERMIOPLUS with docking station (§ 1) when it is on the desk.

Everything built or assumed without a logger at hand, to check when one is on the desk. Work
that needs no hardware goes on meanwhile; add a line here whenever code rests on something not
seen on a real unit, and tick it (with the date and what was seen) when checked. Details live in
the files named; this is the list.

Routine for every unit (`HANDOFF.md`, working rules): **dump before write**, read-only first on a
unit not seen before, restore the settings afterwards. Only one program can hold a logger.

## 1. Modbus units: Phase 1 regression (both units)

Phase 1 changed the HAL under every page and command without new hardware: the common device
interface, feature objects, the profile, recordings, per-recording save. Modbus behaviour must be
unchanged. Units: TERMIO 15 `000033651903` (`0x0310`, temperature) and TERMIOPLUS `000050052005`
(`0x0210`, humidity). The ticks below are for the TERMIO 15 (2026-12-17); the TERMIOPLUS
(humidity columns, humidity thresholds) is still to do.

**Recheck before v1.0.0, TERMIO 15, 2026-12-18 (macOS, dock; trimmed release build and web production
build, a Termio-2 plugged in too):** CLI reads as v0.13.1 and the CSV of 326 samples byte-identical;
name, interval, thresholds, memory full, clock, start / stop, thresholds refused while recording.
Web: every page, thresholds, interval and replace warnings, a recording at 10 s, download, CSV in
tenths, link test 10/10. Settings restored. Later that day: the countdown registers while recording at
10 s to 5 min (`protocol.md`).

Read-only first:

- [x] CLI `info`, `live`, `live --watch` (no display MIN / MAX lines), `interval get`,
      `thresholds get`, `capacity`, `test`; `triggers`, `erase`, `battery clear` refused as
      not on this logger. ✅ 2026-12-17, TERMIO 15 (macOS, hub): all as before; `test` 10/10 at
      1 and 29 registers (the USB-ID detection picks Modbus); `triggers get` refused with the
      hint to `start --mode`; `erase` / `battery clear` refused in code before any device call
      (features null on Modbus), not run.
- [x] CLI `download --out x.csv`: same header and rows as a v0.13.1 file from the same memory;
      `--per-recording` gives one file `x-<start>.csv`; `--recording-column` adds the column.
      ✅ 2026-12-17: 11,636 samples, byte-identical to v0.13.1's file (3 min 12 s each);
      `--per-recording --recording-column` → `per-20261209-1200.csv`, same rows plus `Recording`.
- [x] Web: every page connects and shows as in v0.13.1 (Overview "Start mode", no "Starts by";
      Recording start mode and memory full; Device without "Memory" / Erase; Live without
      display MIN / MAX; Service with offset calibration). ✅ 2026-12-17, TERMIO 15 (Chrome,
      dev server): all as listed; calibration "not set (raw 0xFFFF)".
- [x] Web Data: full and partial download; one recording, so **no tabs and no save toggle**;
      notes, trim and Save CSV as before; "Include the recording number" in Custom adds the column.
      ✅ 2026-12-17: full 3 samples, no tabs or toggle; partial asks before replacing, From / To
      14:13:59–14:14:59 → samples 2–3; Default save ISO without `Recording`; Custom with the
      option → `Recording` column (`1`), the example line follows.
- [x] Web diagnostics file and link test. ✅ 2026-12-17: link test 10/10 (avg 19 / 83 ms);
      diagnostics in 6 s, 3 / 3 samples, read index restored; its 2 failed steps are the block
      limit probe at reg 29 (28 refused, 14 at a time, each register fine one by one), as designed.

Then writes (dump first, restore after):

- [x] Start now from computer (CLI `start --now`, web toggle): warns when the start mode was
      Scheduled / Button and switches it, as before (now read through the start-mode feature
      before the start). Stop. CLI ✅ 2026-12-17: "Start mode was Button; switched to
      FromComputer", stored count 1, thresholds and alarm reset refused while recording,
      `log stop` after 2 min → 3 samples from the start time (14:12:59) a minute apart;
      `capacity` as v0.13.1. Web ✅ 2026-12-17: asks before replacing the stored samples, then
      "Start mode switched from Button on the logger to From computer"; Stop needs no
      confirmation and switches the start mode back to Button.
- [x] Scheduled start and Cancel scheduled start; button start. CLI ✅ 2026-12-17: `start --at`
      → Scheduled with the end estimate, `--mode Button` back. Web ✅ 2026-12-17: Scheduled for
      2026-12-18 08:00 (asks before replacing the stored sample), Overview "Scheduled at …";
      Cancel scheduled start → Button (the start time stays stored, reg 5–8). Button ✅
      2026-12-17 (on or off USB): reg 0 `0000` → `0004`, the mode stays Button, samples from the
      press a minute apart. **Its recording ignored the stop** (reg 82 = 0, also in v0.13.1:
      `log stop` said "stopped", it went on recording; twice). A start-mode write ends any
      recording: rewriting Button stopped it, rewriting From computer stopped a computer start,
      rewriting Scheduled stopped a scheduled one and it did not start again. Stop now rewrites the
      mode the logger has (C# and TS); `log stop` checks the logger stopped. New stop ✅ on a
      computer start and on a button start (reg 0 `0004` → `0000`, mode still Button).
- [x] Interval and name set: limits now from the profile (name in UTF-8 bytes, letters like ą
      take two); the CLI now refuses a too-long name instead of truncating. CLI ✅ 2026-12-17:
      "Łódź ąę test" written and read back; 46 bytes refused ("keeps 44"); interval 30 s set,
      0 s refused ("between 00:00:01 and 194.04:20:15"). Web ✅ 2026-12-17: name "Łódź ąę web"
      (16 of 44 bytes) written and read back; interval 30 s after the stored-samples warning, read
      back, 1 min restored. The warning says "The 1 sample stored now are timed" (plural verb),
      as in v0.13.1.
- [x] Thresholds, wrap (memory full), calibration save / unset: same register writes as before.
      CLI ✅ 2026-12-17: thresholds 2..8 and back, 400 refused (same text as v0.13.1); wrap
      Overwrite (capacity "continuous") and Stop; calibration +0.5 (raw `0xFF85`) and unset
      (`0xFFFF`). Register dumps before / after (Desktop `termio-dumps/`): only the clock,
      start time, read / write index, live value, reg 25 and their copies in 289–293 changed;
      name, interval, thresholds, reg 0, calibration as before. Web ✅ 2026-12-17: thresholds
      2..8 on Live read back, 400 refused before sending ("Upper temperature must be between -100
      and 300"), 0..50 back; memory full Overwrite (Overview "overwrites the oldest samples") and
      Stop back; calibration +0.5 (raw `0xFF85`, asks first with old → new) and "not set"
      (`0xFFFF`). Final dump as the morning one except the clock, indexes, live value, reg 25 and
      start time, once `alarms reset` cleared reg 0 bit 10 (↑ above max), latched while the
      room (23 °C) was above the 8 °C test threshold.

## 2. Modbus: open questions

- [ ] **Wrap-around** (`roadmap.md`, Phase 1): write index and start time after the memory wraps
      (16,000 samples at 1 s ≈ 4.5 h on the TERMIOPLUS). Decides the times of a wrapped
      recording; the mock's guess is in `HANDOFF.md` ("From the mock steps").
- [ ] Firmware rules the Modbus mock **assumes** (`HANDOFF.md`, "From the mock steps"): reg 82 = 1
      while running changes nothing; 82 = 1 in scheduled mode is ignored; a start now copies the
      clock to regs 5–8 and sample 1 is at the start time; the button only starts, in mode 0; a
      passed scheduled time does not start again. Seen on a TERMIO 15 (2026-12-17): a passed
      scheduled time did not start again after a stop; a button start set sample 1 at the press;
      82 = 0 stops only in mode 1 and a start-mode write ends any recording (now in the mock).
- [ ] TERMIOPLUS capacity 16,000 (from the manual, not measured).
- [ ] Calibration offsets (regs 300 / 301) had no visible effect on the TERMIOPLUS: when does
      the firmware apply them?
- [x] Interval shorter than the 30 s sampling period: the TERMIO 15 measures for every saved sample at 30 s
      or less, every 15 s above (2026-12-18, `protocol.md`). The TERMIOPLUS not checked.
- [ ] Windows: the trimmed `termiolog.exe` from a release zip on the real logger.

## 3. XML line (Termio-2 and TERMIOPLUS with USB port)

**TERMIOPLUS 1301126, 2026-12-18 (macOS, CLI and scripts over the C# HAL): the protocol works.** What
was seen is in `xml-protocol.md`, "Seen on a TERMIOPLUS"; the files are in
`testdata/xml-termioplus-1301126/`. Done there: USB ID and UART, dump, all parsers, command layer, retries, clock / name / interval /
thresholds / `logmode` / alarm mode with read-back, `R` / `S` / `A`, clock start, `f` with two
recordings, refusals while recording, erase. Settings restored afterwards (the clock was set; the
stored start and stop times are from the clock test, 2026-12-18 15:55, their triggers off).

**Termio-2 131226, 2026-12-18 (CLI, hub): works.** Dump before any write, then name, interval (45 s refused),
thresholds in hundredths, alarm mode, flash, memory full, a recording of 4 samples checked against the
raw data, refusal while recording, erase. Settings restored, clock set to the computer's. Files:
`testdata/xml-termio-2-131226/`. **Web (Chrome, hub):** connect, Live every 30 s,
alarm limits, mode and flash, start, stop, two recordings downloaded, CSV in hundredths, erase. **Buttons:**
a recording started and stopped by holding them (LOG, then WAIT). Open on it: a full memory.

**Full memory on the TERMIO 15 (docking station), 2026-12-19: Overwrite starts over from empty**, so about
9 hours were lost (`register-map.md`, "Full memory with wrap-around on"). **Stop stops by itself**
(same day), at 32,703 samples with nothing lost. Open with docking station: a full memory on the
TERMIOPLUS …5005.

Still open on the TERMIOPLUS:

- [x] **Web app in Chrome** (macOS, 2026-12-18): the picker shows it as "FT260"; every page reads it;
      Start now, Live (a point 1 s after each :00 / :15 / :30 / :45, also while recording), Stop,
      download with both channels, Erase; a page reload reconnects by itself.
- [x] **Plugged straight into an Apple Silicon MacBook, no hub** (CLI, 2026-12-18): no bytes lost.
- [x] **Web, second round** (2026-12-18, hub): alarm mode, thresholds and memory full written from the
      page and read back; Service dump; Disconnect and Connect. Unplug and replug does **not**
      reconnect by itself (Chrome forgets a device without a serial number): the page says to Connect.
- [x] **Button, display, LED** (2026-12-18): see "Seen on a TERMIOPLUS" in `xml-protocol.md`.
- [x] **Web without a hub** (Chrome, MacBook, 2026-12-18): connect, Live every 15 s, start, stop, download,
      erase; the alarm LED turned on from Device (it blinks) and off from Live.
- [ ] Windows: CLI and Chrome.
- [x] **Full memory, Circular** (CLI, 2026-12-19; the 127 records filled with 111 one-sample recordings
      and a long one): the oldest recordings go one by one, the rest keep their data and times.
      See "Seen on a TERMIOPLUS" in `xml-protocol.md`.
- [x] **One file per recording** (Termio-2, 2026-12-18, CLI and web): two recordings, each file with its own
      start and interval. Chrome's own save window was not part of it.
- [x] **Full memory, Single run** (CLI, 2026-12-19): stops by itself (`EOM`, state 7), nothing lost.
      See "Seen on a TERMIOPLUS" in `xml-protocol.md`.
- [ ] Full memory, Circular, when a recording of several records loses its first one: its start time
      and sample count.
- [x] **Clock start and stop** (CLI, 2026-12-18): starts and stops by itself at the set times.
- [ ] **To be tested: low battery**: the flag and the display's sign with a weak battery, and that `B` clears them.
- [ ] Power-on trigger, whether LogSoft's `devon = f` before `S`
      is needed; `B` with the low-battery flag set.
- [ ] Cross-check of a setting in LogSoft.

For a unit not seen before: the safety rules of `xml-protocol.md` § 7. Never send `D`, `e`, `v`, `F`, `U`,
`?`, `r` by hand.

### Assumptions made before the first session

Written before a real logger was seen. The two units answered most of them (`xml-protocol.md`, "Seen
on a TERMIOPLUS" and "Seen on a Termio-2"; what is left for them is in the list above). Kept, unticked,
as the list to go through with **another model, firmware or Windows**.

- [x] **Erase (delete data), first thing after the read-only dumps** (the owner's wish,
      2026-12-17). The vendor's LogSoft has it ("Kasuj" in the files panel, `MainForm`):
      refused while `status/logger/state` is `Running`; asks first; firmware below 1.42 (from
      `devinfo/device/fwver`, compared without the dot) gets `D` (host ACKs), 1.42 and up gets
      `e` with payload `DELETE` (sent like `s`); on success LogSoft forgets its downloaded files.
      **Built the same way** (owner, 2026-12-17; tested on the mock only): `XmlLoggerDevice`
      `Erase` (C#, TS) through `XmodemCommandClient.Erase` / `erase()`, the only path that sends
      `D` / `e`; firmware compared major then minor (LogSoft's digit comparison agrees on every
      1.xx; it would take "2.0" as 20). Web: Device and Data pages; CLI `erase`. On the unit:
      dump and download first, erase, then check `f` is empty, `reccnt` 0, `free_records` =
      capacity, the reply (`O` then `C` for `e`? does `D` want the ACK?), how long it takes (`P`
      replies?), and that a new recording starts as recording 1.
- [ ] USB ID of each unit (`7878:7000` Modbus or `0403:6030` FT260); which HID interface
      carries the UART.
- [ ] **Read-only dump** (`termiolog dump`, Service → XML logger dump; tested on the mock with
      the synthetic files): run it first on each XML unit, CLI on macOS and Windows, web in
      Chrome. Its table answers most of the lines below at once (UART read-back, which commands
      answer, what our parsers read). Save the JSON to `testdata/xml-<unit>/`, never over the
      synthetic files. If `x` hangs or answers oddly, `--only c,a,d,X,f`.
- [ ] **FT260 transport** (`Ft260Transport`, `WebFt260Transport`; after AN_394, tested only on
      a fake device): the `0xE0` read-back after the setup shows 57600, 8 data bits, no parity,
      one stop bit, flow control 4 (`UartSetupConfirmed`); if not, try the one `0x41` report.
      Whether WebHID's `receiveFeatureReport` gives the report ID first (the parser takes both).
      The UART interface found by its `0xFE` output report (HidSharp on macOS and Windows,
      WebHID in Chrome; the DCNF pins of the logger's board). Data out as `0xFE`, padded to the
      report length; the input IDs the logger's bytes come in; any `0xB1`. Whether a 133-byte
      block in three reports arrives without a 20 ms gap. Whether Chrome opens `0403:6030`
      (blocklist), and whether a hub is needed as for the Modbus units.
- [ ] **Command layer and XMODEM** (`XmodemCommandClient`, C# and TS; tested only against the
      byte-level mock): replies `O` / `E` / `P`; the reply timeout (1 s) and resending a command
      whose reply was lost (10 times, as LogSoft) — is a resent `R`, `S`, `A`, `B` harmless when
      the first one was taken?; the logger starts sending on `C` only; block timeouts (1 s for
      the first, 4 s after), 200 ms between bytes of a block, 40 / 10 retries; a repeated block
      after a lost ACK; `s`: the logger's `C`, ACK within 2 s, `CAN` on a rejected change;
      plain-text `X` / `x` ending in 300 ms of silence; the padding and line breaks dropped from
      a file (bytes below 0x20).
- [ ] **File parsers** (`XmlFiles.cs`, `xml-files.ts`; tested only on `testdata/xml-synthetic/`,
      written by hand): the real `c a d f X` files against them, saved as new vectors. In
      particular: datetime month 1–12 (LogSoft) or 0–11 (vendor 2012); data big-endian (LogSoft)
      or little-endian (vendor); values / 1000 or through the converters (TERMIO-31's 0.1 / 1 °C);
      converter `<i>` fields as elements or attributes; whether a `d` reply carries props and
      options; `locked` on nodes; enum values 0, 1, 2… (LogSoft writes the position); what a
      convertable outside −100 … 1200 means; sensors without temperature; the root element's
      attributes. Then a first `s` with read-back: does the logger take our change payload?
- [ ] **XML device** (`XmlLoggerDevice`, `XmlProfile`, TS `xml-device.ts`; tested only against the mock in live
      mode on the synthetic files): the tree paths LogSoft uses (`xml-protocol.md` § 4) exist
      as named. Profile: humidity from `status/sensor1/value/aktual`; resolution from the
      converter's `precision`; interval limits from `logduration`'s `min` / `max` props;
      threshold limits from the alarm vars' `min` / `max` props; memory = `reccnt` +
      `free_records` (are they samples?); the name length (32 bytes) is a guess. The clock
      written with `s` on `status/device/time` (our parser reads it as locked through the
      `status` node; LogSoft writes dates regardless). No alarm arrows in the tree: the live
      reading reports none — does `d` carry them anywhere? Thresholds refused while recording,
      as on Modbus (does the logger refuse them itself?). A stop sends `devon = f` first, then
      `S` (LogSoft). Download progress estimated from the bytes against `reccnt`. A recording
      with no samples is listed as the logger gives it. `MemoryFull` stays null until `logmode`
      is checked; `Erase` is built (see the erase item above).
- [ ] **Line by USB ID** (CLI `LoggerUsb`, web `requestLogger` / session; tested only on a fake
      FT260): HidSharp lists the FT260's UART interface and its report descriptor
      (`HasUartReports`) on macOS and Windows; Chrome's picker shows the FT260 with the two
      filters and gives the UART interface (one or two entries?); the session's XML device
      connects (`c`, `a`) and polls (`d`); unplug / replug reconnects; the Service dump through
      the session's link; the link test and diagnostics refuse the FT260; the CLI refuses with
      both lines plugged in (is the Modbus reader seen without its logger?).
- [ ] XML-only UI built on the device-level fake only (`HANDOFF.md`, "From the XML-only UI
      step"): whether triggers can change while recording, whether a start clears the alarm
      arrows, LogSoft's `devon = f` before `S`, whether the low-battery flag returns while the
      battery stays low, erase leaves no recordings, live refresh rate.

## 4. In a browser (no logger needed, but a person)

Built and tested in happy-dom only:

- [ ] Demo dialog (family and sensors), its kept choice, `?demo=xml-hum`.
- [ ] XML demo Data page: recording tabs, the One file / File per recording toggle (does the
      toolbar wrap well on a narrow window?), a file per recording asking once per file in
      Chrome's Save dialog, cancelling one.
- [ ] XML demo: triggers editor, Erase (Device, Recording, and Data with "Download first"), battery Clear,
      display MIN / MAX on Live.
