# TermioLog HAL — Overview

The Hardware Abstraction Layer (`TermioLog.Hal`) is the only part of the solution that
knows how to talk to a Termoprodukt **Logger** datalogger. Everything above it (the
Console app, a future GUI) works against C# interfaces and value types, never against
USB/HID or Modbus directly.

## What the device is

- A temperature / (optionally) humidity datalogger, USB **VID `0x7878` / PID `0x7000`**,
  product string **`"Logger"`**, manufacturer **`Termoprodukt`**.
- It presents a **raw vendor HID interface** (usage page `0xFFA0`), *not* a serial port.
  On macOS it also spawns a `usbmodem` CDC node — **ignore that**, it is not the data path.
- On the wire it speaks **Modbus RTU**, carried one byte per 2-byte HID report. See
  [`protocol.md`](protocol.md).
- Confirmed working live from macOS on 2026-12-04 via `hidapi`.

## Design goals

1. **Transport-agnostic core.** The Modbus command/response engine does not care whether
   bytes travel over HID, a mock, or (hypothetically) a real serial port. The transport is
   an interface with a per-implementation concrete type.
2. **Base + per-concern parameters.** Every device setting/reading is a *parameter* that
   knows its Modbus register address and how to encode/decode itself. A small base class
   holds the shared read/write/refresh plumbing; one subclass per concern (clock, name,
   logging, thresholds, …) holds only the address and the codec. This mirrors the reference
   app's `CModbusBasePar` / `CPar*` hierarchy but with clean names.
3. **Testable without hardware.** A mock transport replays canned register banks so the
   Console app and unit tests run with no device attached.

## Layering

```
TermioLog.Console / (future GUI)
        │  calls high-level operations: ReadClock(), SetName("…"), StartLoggingNow() …
        ▼
TermioLog.Hal
  ├── ILoggerDevice            (high-level facade: the feature verbs)
  ├── LoggerDevice             (base implementation; composes a modbus client + parameters)
  │     ├── parameters/        (ClockParameter, NameParameter, LoggingParameter, …)
  │     └── (per-production variants subclass LoggerDevice when a model differs)
  ├── modbus/
  │     ├── IModbusClient      (ReadHoldingRegisters / WriteSingleRegister / WriteMultiple)
  │     ├── ModbusClient       (frame build/parse + CRC + ret/timeout state machine)
  │     └── ModbusCrc16        (standard Modbus CRC, poly 0xA001, init 0xFFFF)
  └── transport/
        ├── IByteTransport      (Open, Write(bytes), ReadByte(timeout), Purge: the UART byte stream, both lines)
        ├── HidSharpTransport   (real device via HidSharp — cross-platform)
        └── MockTransport       (in-memory register bank for tests / offline Console)
```

## Interface vs. base vs. per-production

The user asked specifically for: an **interface**, a **base** implementation, and
**per-production** overrides.

- **Interface — `ILoggerDevice`**: the stable contract the apps consume. Pure feature verbs
  (connect, read/set clock, name, logging controls, thresholds, download data, erase).
- **Base — `LoggerDevice`**: the default implementation that works for the common firmware.
  It owns the parameter objects and the Modbus client.
- **Per-production — subclasses of `LoggerDevice`**: a specific hardware/firmware revision
  that differs (extra humidity channel, different register, different activation magic)
  overrides only what changed. Selection happens in a factory (`LoggerDeviceFactory`) that
  reads the device-type / firmware-version registers on connect and returns the matching
  subclass. Where the dumped reference app has only one variant, there is exactly one base
  and the factory returns it; the seam exists so new models slot in without touching callers.

## Feature → mechanism map

See [`register-map.md`](register-map.md) for addresses and encodings. Summary of the
requested features:

| Feature                         | Mechanism                                                        |
|---------------------------------|------------------------------------------------------------------|
| Connect to device               | Open HID "Logger", read holding regs 0–28 (config block 1)       |
| Set device name                 | Write UTF-8 into regs 256..277 (22 words)                        |
| Set device time (clock)         | Write regs 1–4 (year, mon/day, hr/min, sec)                     |
| Set recording start/end time    | Start at regs 5–8; end is derived from start + interval × count |
| Start recording on button       | Start-mode bits via regs 80/81                                  |
| Start recording now             | Logging on → write reg 82 = 1                                    |
| End recording now               | Rewrite the start mode (regs 80/81); reg 82 = 0 misses button starts |
| Set recording interval          | Write-frequency parameter (double word) — see register-map      |
| Get data from device            | Set read index (regs 13–14) = 1, stream log records from reg 144 |
| Remove data from device         | Activation / reset path (see register-map, activation reg 28)   |

## Suggested "nice to have" features

Beyond the requested list, the reference firmware exposes — and a revived tool should
surface — these, which make the device genuinely usable:

- **Live temperature / humidity readout** (regs 15–16) — instant sanity check on connect.
- **Min/Max alarm thresholds** (regs 18–21) for temp and humidity.
- **Battery status** (reg 23) — warn before a logging run fails mid-way.
- **Firmware version & serial number** (reg 22, regs 280–282) — for the per-production factory.
- **Record count / fill level** (reg 23 area / read-index) — show "1,234 / 8,000 samples".
- **Wrap-around (overwrite oldest)** on/off (reg 83) — critical: decides whether a full
  logger keeps recording or stops.
- **Production / activation date** (regs 25, 283) — provenance for calibration/audits.
- **Temperature/humidity calibration offsets** (regs 300–301) — service feature.
- **Export** of downloaded data to CSV/PDF (the original used MigraDoc/PdfSharp); at minimum
  CSV so the data outlives this tool too.
- **Safe "clock drift" check** — compare device clock vs host clock on connect and offer to sync.

## Platform note

`HidSharp` (what the reference app uses) is the recommended transport library because it is
cross-platform and matches the exact framing the firmware expects. `hidapi` was used to
prove the protocol from the shell and is a valid alternative. The device needs no vendor
driver on macOS — it binds to the generic HID driver, which is sufficient.
