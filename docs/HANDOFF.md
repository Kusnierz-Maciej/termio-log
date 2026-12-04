# Session Handoff

Date: 2026-12-04. Read this first, then `docs/roadmap.md`.

## TL;DR

Reviving a Termoprodukt **Logger** temperature datalogger (obsolete Windows-only software).
The protocol was reverse-engineered and **verified against the live device**, and a working
.NET 10 HAL + CLI now talks to it (end-to-end verified against an in-memory mock; **writes and
data-download are NOT yet verified on real hardware**).

## The one big thing that was figured out

The device (USB VID `0x7878` / PID `0x7000`, product string `"Logger"`) speaks **Modbus RTU
over raw HID**:
- Transport: HID, one UART byte per 2-byte report `[0x00, dataByte]`; on read the data byte is
  `report[1]`.
- Framing: standard Modbus RTU, request slave `0xFF` (device answers `0x01`), CRC16 poly
  `0xA001`.
- Connect/poll = read 29 holding registers from address 0.
- **Verified live**: `FF 03 00 00 00 1D 90 1D` → valid CRC response decoding to the real clock.

Red herrings already ruled out (do not revisit): the `/dev/cu.usbmodem*` serial port is NOT
this device; the older `~/Downloads/logsoft98dump` app uses a different (XMODEM/XML/FT232)
protocol generation and does not drive this hardware.

## Reference material

- **Authoritative source** for the protocol: `~/Downloads/TempLogger` (vendor dump; restored 2026-12-04) — clean decompiled C# of
  the *newer* working Windows app (Modbus + HidSharp). Key files: `KomunikacjaModbus.cs`,
  `cModbusSender.cs`, `cModbusCrc16.cs`, and the `CPar*`/`CWrite*` classes (register map).
- **Our docs** (`docs/`): `protocol.md`, `register-map.md`, `feature-audit.md`,
  `overview.md`, `design-proposal.md`, `roadmap.md`.

## What exists (all builds clean; 24 tests passing)

Solution `src/TermioLog.slnx`, .NET 10 / C# 14:

- **`TermioLog.Hal`** — hardware only. Transport (`IHidTransport`, `HidSharpTransport`,
  `MockTransport`), Modbus (`ModbusClient` + CRC + retry), `Registers/` (`Reg` + `Codec`),
  domain records (`Model/Models.cs`), device facade: `ILoggerDevice` → base `LoggerDevice` →
  `Variants/LoggerDeviceTempHum`, selected by `LoggerDeviceFactory`. Capacity per model in
  `DeviceCapacity` (this unit = 32000 samples). This unit reports device type `0x0310`
  (reg 17, verified 2026-12-04) → temp-only `LoggerDevice`.
- **`TermioLog.Application`** — cross-cutting, non-HAL/non-UI. `ISampleExporter` +
  hand-rolled `CsvSampleExporter`. References HAL for the record types only.
- **`TermioLog.Console`** — one file per verb in `Commands/` (shared options + device helper in
  `DeviceCommand.cs`). System.CommandLine 3.0 verbs: `info`, `live`, `clock get/set`,
  `name get/set`, `interval get/set`, `start`, `log start/stop`, `wrap`, `capacity`, `thresholds`, `calibrate`, `alarms`,
  `download --out`. Global `--device <productName>`; hidden `--mock` (offline seeded device; documented in the README, not shown in `--help`).
- **`TermioLog.Hal.Tests`** — xUnit; CRC vector, BCD round-trips, clock decode, write→read
  round-trips, capacity math.

Try it: `dotnet run --project TermioLog.Console -- test` (needs the logger, via a hub on Apple Silicon),
or offline with the hidden `--mock`: `dotnet run --project TermioLog.Console -- info --mock`

## Next steps (priority order)

1. **Real-device smoke test — partly done (2026-12-04).** Verified on hardware: `info`,
   `clock get`, `name get/set`, `interval get`, `capacity`; battery = high byte of reg 23.
   Writes needed two fixes (2 ms byte pacing on macOS, max 4 registers per write) — see
   protocol.md pitfalls. Still to verify: other writes (interval/start/log/wrap); `clock set` verified 2026-12-04.
   **`download`** now reads reg 144 in device-sized batches (62 samples, ~1 s each) with
   re-seek on failure — see register-map.md "Downloading data".
2. **Spectre.Console** in the Console: tables for `info`/`capacity`/`thresholds`, a real
   progress bar for `download` (current text progress races because `Progress<T>` callbacks
   run on pool threads), colored success/error. Decision logged in roadmap.
3. `thresholds get/set` and `calibrate get/save` exist; reads verified on hardware. Verify the
   writes against the vendor app on Windows (calibration is a hidden service tab, Ctrl+Shift+S;
   the original raw register backup is on the owner's Desktop). Calibration low byte 0xFF = not set.
4. Log-stream (reg 144) format confirmed against the vendor decoder and a real download.

## Known unknowns / cautions

- **Erase**: no firmware command exists — "remove data" = fresh run / wrap-around overwrite
  only. Do not invent a destructive register write.
- Device-type → capacity: only `0x0310` = 32000 is confirmed (this unit); other types fall back
  to 32000. Humidity detection matches the vendor app: reg 17 high byte `0x02` → TempHum.
- Later: `TermioLog.ConsoleUi` (Terminal.Gui) — separate process from the Spectre Console
  (never both in one process).

## Scope reminders (from the user)

CSV only (no PDF). Standalone device — no host-clock dependency in logic. HAL-first, then
Console, then a later Terminal UI app.
