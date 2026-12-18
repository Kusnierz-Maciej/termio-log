# TermioLog HAL: overview

The Hardware Abstraction Layer is the only part of TermioLog that talks to a logger. There are two
copies that mirror each other: C# (`src/TermioLog.Hal`, for the command-line tool) and TypeScript
(`web/src/hal`, for the web app). Everything above works with `ILoggerDevice` (TS
`CommonLoggerDevice`) and plain values, never with USB, Modbus or XML.

## Two kinds of logger

| | Modbus line ("with docking station") | XML line ("with USB port") |
|---|---|---|
| USB | `7878:7000` "Logger", raw HID, one byte per report | `0403:6030` FTDI FT260, HID to UART |
| Protocol | Modbus RTU, registers | one-letter commands, XML files over XMODEM-CRC |
| Docs | [protocol.md](protocol.md), [register-map.md](register-map.md) | [xml-protocol.md](xml-protocol.md) |

The line is picked by USB ID, never by the model name: both make a TERMIOPLUS. Models and their
limits: [devices.md](devices.md).

## Layers (C# names; `web/src/hal` has the same parts)

```
Apps         TermioLog.Console (CLI) │ web/ (Vue)
Application  TermioLog.Application: opening a logger, checks against its limits, CSV
Device       ILoggerDevice + DeviceProfile + optional features
             LoggerDevice (+ LoggerDeviceTempHum)  │ XmlLoggerDevice
Protocol     ModbusClient, Reg, Codec              │ XmodemCommandClient, XmlFiles
Transport    IByteTransport: Write, ReadByte, Purge
             HidSharpTransport (web: WebHID)       │ Ft260Transport (web: WebFt260Transport)
             MockTransport                         │ XmlMockTransport
```

- **`ILoggerDevice`**: what every logger does (clock, name, interval, thresholds, live reading, start
  and stop, recordings, download).
- **`DeviceProfile`**: the logger's values (channels, resolution, limits, capacity), read from the
  device where it states them.
- **Optional features** (`Features.cs`, `features.ts`): what only some loggers do, such as triggers,
  erase, alarm mode or partial download; `null` when the logger cannot. The apps show or refuse by
  feature and profile, not by model.
- **Mocks** simulate a logger byte by byte, so Demo, `--mock*` and the tests run the real device
  code. `FakeLoggerDevice` has no protocol underneath and serves tests only.

Why it is built this way: [hal-split.md](hal-split.md).
