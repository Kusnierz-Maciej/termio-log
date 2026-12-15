# Session Handoff

Date: 2026-12-06. Read this first, then `docs/roadmap.md`.

## TL;DR

Reviving a Termoprodukt **Logger** temperature datalogger (obsolete Windows-only software).
The protocol was reverse-engineered and verified against the live device. Two apps share it:
the .NET 10 CLI (`termiolog`) and the web app in `web/` (Vue 3 + TypeScript over WebHID, https://termio-log.kusnierz.pl; layout in `docs/development.md`). Reads, writes,
download and calibration are verified on real hardware (macOS); Windows builds are untested.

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
this device; LogSoft (`~/Downloads/LogSoft`, decompiled LogSoft 96) speaks the other, XML/XMODEM
protocol over an FTDI FT260 and does not drive these loggers. It is the protocol of the second
logger line (TERMIO-1); see `xml-protocol.md` and `hal-split.md`.

## Reference material

- **Authoritative source** for the protocol: `~/Downloads/TempLogger` (vendor dump; restored 2026-12-04) — clean decompiled C# of
  the *newer* working Windows app (Modbus + HidSharp). Key files: `KomunikacjaModbus.cs`,
  `cModbusSender.cs`, `cModbusCrc16.cs`, and the `CPar*`/`CWrite*` classes (register map).
- **Our docs** (`docs/`): `protocol.md`, `register-map.md`, `xml-protocol.md`, `hal-split.md`, `feature-audit.md`,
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
  `download --out`. Global `--device <productName>`; hidden `--mock` (offline seeded device; documented in docs/cli.md, not shown in `--help`).
- **`TermioLog.Hal.Tests`** — xUnit; CRC vector, BCD round-trips, clock decode, write→read
  round-trips, capacity math.

Try it: `dotnet run --project TermioLog.Console -- test` (needs the logger, via a hub on Apple Silicon),
or offline with the hidden `--mock`: `dotnet run --project TermioLog.Console -- info --mock`

## Next steps

v0.4.0 is released (2026-12-06; the TUI was removed after v0.3.0). Releases use the repo
skill `create-release`; Pages publishes from `v*` tags only (environment `github-pages` allows `v*`).

1. Test the trimmed Windows build on the logger when possible (see roadmap).
2. Humidity (TERMIOPLUS) was tried on a real unit (2026-12-09): device type `0x0210`, humidity
   has its own alarm arrows (reg 0 bits 11/12). Still open: its capacity (16000 from the manual)
   and whether the calibration offsets ever take effect (roadmap "Known unknowns").

## Known unknowns / cautions

- **Erase**: no firmware command exists — "remove data" = fresh run / wrap-around overwrite
  only. Do not invent a destructive register write.
- Device-type → capacity: only `0x0310` = 32000 is confirmed (this unit); other types fall back
  to 32000. Humidity detection matches the vendor app: reg 17 high byte `0x02` → TempHum.
- Only one program can hold the logger: the CLI, the web app or the vendor app. In the web app all
  device calls go through `Session.run()`, one at a time.

## Scope reminders (from the user)

CSV only (no PDF). Standalone device — no host-clock dependency in logic. HAL-first, then
Console; the web app replaces the Terminal UI.
