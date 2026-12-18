# TermioLog HAL + Console — Design Proposal

Status: **historical** — the design as proposed before implementation; what was built is in
`overview.md` and `roadmap.md` (the TUI was replaced by the web app in `web/`; a second logger line
came later, `hal-split.md`). Covers the HAL shape, the command &
parameter structure, library choice, and how the Console consumes it. A future **ConsoleUi**
(Terminal UI) app is explicitly accounted for: the HAL has zero UI assumptions, and the
Console is a thin layer over the same `ILoggerDevice` the TUI will reuse.

## 1. Tooling & library choices (modern, maintained, future-proof)

| Concern | Choice | Why |
|---------|--------|-----|
| Target framework | **.NET 10** (already set on the projects) | current LTS-track; the projects are net10.0 |
| Language | **C# 14** | records, primary constructors, collection expressions, `required`, pattern matching |
| HID transport | **HidSharp** (NuGet `HidSharp`) | cross-platform (win/mac/linux), MIT, used by the reference app, matches the exact framing; no native driver needed on macOS |
| Async model | `Task` + `CancellationToken` throughout | downloads are long-running and cancellable; a TUI needs responsiveness |
| DI (Console) | `Microsoft.Extensions.Hosting` / `DependencyInjection` | standard, lets Console and future TUI share service registration |
| CSV / export | hand-rolled writer **behind an interface, in `TermioLog.Application`** | HAL never knows about output formats; see §1a |
| Console UX (now) | **System.CommandLine 3.0.0** (verb-based CLI) | stable 3.0 release, testable, auto-help; each feature = a verb |
| Console UX (later TUI) | **Spectre.Console** / **Terminal.Gui** | for the separate ConsoleUi project; HAL stays identical |

> Transport is behind `IHidTransport`, so if HidSharp ever becomes a problem we can drop in a
> `hidapi` P/Invoke implementation (already proven working) without touching anything above.

## 1a. Projects & dependency direction

```
TermioLog.Hal            // hardware only: transport, modbus, parameters, domain records, ILoggerDevice
   ▲            ▲
   │            │
TermioLog.Application     TermioLog.Console        (Console refs both)
(CSV export etc.,         (System.CommandLine verbs;
 behind interfaces;        calls ILoggerDevice, then
 refs HAL for the          hands typed results to
 record types)             TermioLog.Application exporters)
```

- **Domain records live in the HAL** (`Sample`, `DeviceInfo`, `LoggingConfig`, …) — they are
  what `ILoggerDevice` returns. HAL has **no** export/format/UI code.
- **`TermioLog.Application`** holds cross-cutting, non-HAL, non-UI concerns — right now the
  CSV export, later any shared services the Console and the future ConsoleUi both need. It
  references HAL for the record types and exposes export behind an interface:
  ```csharp
  public interface ISampleExporter { string Extension { get; } Task ExportAsync(IReadOnlyList<Sample> samples, Stream dest, CancellationToken ct = default); }
  public sealed class CsvSampleExporter : ISampleExporter { /* hand-rolled */ }
  ```
- **`TermioLog.Console`** references both: it calls `ILoggerDevice`, gets typed collections,
  and passes them to an `ISampleExporter` from `TermioLog.Application`. The future
  **ConsoleUi** references the same two and reuses both the device verbs and the exporters.

## 2. HAL structure

```
TermioLog.Hal/
├── Transport/
│   ├── IHidTransport.cs          // OpenByProduct, WriteByte/WriteFrame, ReadByte(timeout), Purge, Dispose
│   ├── HidSharpTransport.cs      // real device (2-byte [0x00,b] reports, read byte = report[1])
│   └── MockTransport.cs          // in-memory register bank for offline Console/tests
├── Modbus/
│   ├── ModbusCrc16.cs            // static, poly 0xA001
│   ├── ModbusFrame.cs            // readonly record struct: slave, function, addr, payload
│   ├── IModbusClient.cs          // ReadHoldingRegisters / WriteSingleRegister / WriteMultipleRegisters
│   └── ModbusClient.cs           // build/parse frames, retry+timeout, drives IHidTransport
├── Registers/
│   ├── Reg.cs                    // static constants: Reg.Clock = 1, Reg.Interval = 9, ... (one source of truth)
│   └── Codec.cs                  // MakeWord/MakeLong/Hi/Lo, Decode/Encode TempHum (BCD), BCD date helpers
├── Parameters/
│   ├── IDeviceParameter.cs       // Address, WordCount, Decode(ReadOnlySpan<ushort>), Encode()
│   ├── ParameterBase.cs          // shared read/refresh plumbing  (the "base")
│   ├── ClockParameter.cs         // regs 1–4
│   ├── NameParameter.cs          // regs 256–277
│   ├── IntervalParameter.cs      // regs 9–10  (sec = u32>>8)
│   ├── StartConfigParameter.cs   // regs 5–8 + mode regs 80/81
│   ├── ThresholdParameter.cs     // regs 18–21
│   ├── CalibrationParameter.cs   // regs 300–301
│   └── DeviceInfoParameter.cs    // serial/firmware/type/production/activation
├── Model/
│   ├── Sample.cs                 // record: Index, Timestamp, Temperature, Humidity?
│   ├── DeviceInfo.cs             // record: Serial, Firmware, Type, ProductionDate, Activation
│   ├── LoggingConfig.cs          // record: StartMode, StartTime?, Interval, WrapAround
│   ├── StartMode.cs              // enum: FromComputer=0, Scheduled=1, Button=2
│   └── CaptureEstimate.cs        // record: MaxSamples, Duration, EstimatedEnd   (see §5)
├── Devices/
│   ├── ILoggerDevice.cs          // the facade the apps use (feature verbs)
│   ├── LoggerDevice.cs           // the "base" implementation (common firmware)
│   ├── LoggerDeviceFactory.cs    // reads device-type reg, returns the matching variant
│   └── Variants/                 // per-production subclasses (only override what differs)
│       └── (e.g. LoggerDeviceTempHum.cs — adds humidity channel)
└── Export/
    └── CsvExporter.cs            // Sample[] -> CSV (no PDF)
```

### The interface / base / per-production split (as requested)

```csharp
public interface ILoggerDevice : IAsyncDisposable
{
    bool IsConnected { get; }
    DeviceInfo Info { get; }

    Task ConnectAsync(CancellationToken ct = default);
    Task<LiveReading> ReadLiveAsync(CancellationToken ct = default);      // temp/hum/state/battery

    Task<DateTime> ReadClockAsync(CancellationToken ct = default);
    Task SetClockAsync(DateTime value, CancellationToken ct = default);

    Task<string> ReadNameAsync(CancellationToken ct = default);
    Task SetNameAsync(string name, CancellationToken ct = default);

    Task<LoggingConfig> ReadLoggingConfigAsync(CancellationToken ct = default);
    Task SetIntervalAsync(TimeSpan interval, CancellationToken ct = default);
    Task SetStartAsync(StartMode mode, DateTime? scheduledStart = null, CancellationToken ct = default);
    Task SetWrapAroundAsync(bool overwriteOldest, CancellationToken ct = default);
    Task StartLoggingNowAsync(CancellationToken ct = default);
    Task StopLoggingNowAsync(CancellationToken ct = default);

    Task<Thresholds> ReadThresholdsAsync(CancellationToken ct = default);
    Task SetThresholdsAsync(Thresholds t, CancellationToken ct = default);

    Task<int> ReadStoredSampleCountAsync(CancellationToken ct = default);
    IAsyncEnumerable<Sample> DownloadAsync(IProgress<DownloadProgress>? p = null, CancellationToken ct = default);

    CaptureEstimate EstimateCapture(LoggingConfig cfg);                   // §5, pure calc, no device I/O
}

// base: works for the common firmware; owns IModbusClient + parameter objects
public class LoggerDevice(IModbusClient modbus) : ILoggerDevice { /* … */ }

// per-production: subclass overrides only what differs
public sealed class LoggerDeviceTempHum(IModbusClient modbus) : LoggerDevice(modbus)
{
    // e.g. humidity present; override ReadLiveAsync to include hum, override EstimateCapture
}
```

`LoggerDeviceFactory.CreateAsync(IModbusClient)` connects, reads **device type (reg 17)** +
**firmware (reg 22)**, and returns the matching subclass (falls back to the base). Callers
only ever see `ILoggerDevice`.

## 3. Command structure (Console, now)

Verb-based CLI via **System.CommandLine**. Each requested feature = one verb; all share a
`--device <productName>` option (default `"Logger"`). Output is plain text; `--json` optional
later for scripting / the TUI.

```
termio info                      # serial, firmware, type, battery, activation, clock
termio live                      # one-shot current temp/hum/state   (--watch to repeat)
termio clock get
termio clock set --now | --to "2026-12-04 16:30:00"
termio name get
termio name set "Freezer A"
termio interval get
termio interval set 0d:0h:5m:0s
termio start --mode button|computer|scheduled [--at "<datetime>"]
termio log start                 # start recording now
termio log stop                  # stop recording now
termio wrap set overwrite|stop
termio thresholds get
termio thresholds set --temp-min -20 --temp-max 8 [--hum-min .. --hum-max ..]
termio capacity                  # §5 estimate: max samples / duration / projected end
termio download --out run.csv [--resume]
termio calibrate get
termio calibrate set --temp 0.3 [--hum -1.0]
```

Mapping is 1:1 onto `ILoggerDevice`, so the future **ConsoleUi** (Spectre/Terminal.Gui)
binds the same methods to panels/keys instead of verbs — no HAL changes.

## 4. Parameter structure

A parameter is a small object that owns **where** (register address + word count) and **how**
(encode/decode). The base handles the Modbus round-trip; subclasses supply only the codec.

```csharp
public interface IDeviceParameter
{
    ushort Address { get; }
    int WordCount { get; }
}

public abstract class ParameterBase(ushort address, int wordCount) : IDeviceParameter
{
    public ushort Address => address;
    public int WordCount => wordCount;
    // read: modbus.ReadHoldingRegisters(Address, WordCount) -> Decode
    // write: Encode -> modbus.WriteMultipleRegisters(Address, words)
}

public sealed class IntervalParameter() : ParameterBase(Reg.Interval, 2)
{
    public TimeSpan Decode(ReadOnlySpan<ushort> w)
        => TimeSpan.FromSeconds((Codec.MakeLong(w[0], w[1]) >> 8));
    public ushort[] Encode(TimeSpan v)
    {
        uint raw = (uint)v.TotalSeconds << 8;
        return [Codec.HiWord(raw), Codec.LoWord(raw)];
    }
}
```

Values surface as **records** (`Sample`, `DeviceInfo`, `LoggingConfig`, …) — immutable, easy
to serialize to CSV/JSON, trivial for a TUI to render.

## 5. Estimated recording capacity / loop end (your request)

The device has **no end-time register** and does not report its memory size. So we compute an
**estimate** (clearly labelled as such), with no host-clock dependency — all times are the
device's own clock + interval:

```
maxSamples  = capacityForDeviceType(Info.Type)      // per-model constant table; THIS model = 32000
duration    = maxSamples * interval
estimatedEnd = startTime + duration                 // startTime = device's configured start (regs 5–8),
                                                     //             NOT the host clock
remaining   = maxSamples - storedSampleCount         // from write index (regs 11–12)
```

Exposed as `CaptureEstimate { MaxSamples, Duration, EstimatedEnd, Remaining, WrapAround }`.
If `WrapAround = overwrite`, there is no end — report "continuous (overwrites oldest)" and
show how long one full loop takes. The capacity table is seeded with the known model(s) and
documented as **to-confirm per device type**; unknown types fall back to a conservative default
and the estimate is flagged low-confidence.

## 6. Testing without hardware

`MockTransport` holds a `ushort[]` register bank preloaded from the real 29-register capture
in `protocol.md`, so `termio info` / `clock get` / `capacity` run green with no device. The
Modbus client and codecs get plain unit tests (CRC vectors, temp/hum BCD round-trips, interval
encode/decode, name packing).

## 7. Explicitly out of scope (now)

- PDF export (CSV only).
- Firmware update.
- A true "erase" command (no firmware support — `download` + `wrap`/fresh run only).
- GUI / chart viewer — a **later** project that will read the CSV this tool produces.
