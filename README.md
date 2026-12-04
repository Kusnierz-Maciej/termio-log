# TermioLog

A cross-platform command-line tool for the **Termoprodukt "Logger"** USB temperature
(and temperature/humidity) datalogger, made by [Termoprodukt](http://www.termoprodukt.com.pl).

The manufacturer's own software, **TempLogger** (window title *ThermoLogger*; the older
generation was **LogSoft**), runs only on Windows. TermioLog talks to the same device directly
from macOS. It covers what the vendor app does: reading and setting the clock, name and
interval, starting and stopping recordings, setting alarm thresholds and calibration, and
downloading the stored samples to CSV.

How to recognise the device: USB VID `0x7878`, PID `0x7000`, product string `Logger`,
manufacturer `Termoprodukt`. It speaks Modbus RTU over raw HID and needs no driver.
Protocol notes are in [`docs/`](docs/).

## Status: tested on one device, on macOS only

- Tested with **one** unit: a temperature-only logger, device type `0x0310`, 32,000 samples.
  Other models (for example the temperature/humidity variant) are supported in code but have
  not been tried on real hardware.
- Tested on **macOS only**. The HID library (HidSharp) is cross-platform, so Windows and Linux
  may work, but nobody has checked.
- On Apple Silicon Macs, connect the logger through a USB hub or dock. A USB-A to USB-C adapter
  is not enough, not even Apple's: plugged in directly or through an adapter, the logger drops
  bytes, and every command fails with "No valid response".
- Use it at your own risk. Write down your logger's settings before you change them.

## Commands

| Command | What it does |
|---|---|
| `info` | Show device identity, clock, battery and alarm state |
| `live [--watch]` | Show the current temperature / humidity |
| `clock get` / `clock set --to … \| --now` | Read or set the device clock |
| `name get` / `name set <value>` | Read or set the device name |
| `interval get` / `interval set <duration>` | Read or set the logging interval |
| `start --mode Button\|FromComputer\|Scheduled [--at …]` | Choose how a recording begins |
| `log start` / `log stop` | Start or stop recording now |
| `wrap Overwrite\|Stop` | What to do when memory is full |
| `thresholds get` / `thresholds set` | Read or set the min/max alarm thresholds |
| `calibrate get` / `calibrate save` | Read or write the calibration corrections (service setting) |
| `alarms get` / `alarms reset` | Show or clear the latched alarm arrows (↑ / ↓) |
| `capacity` | Show free capacity and when the recording will end |
| `download --out <file.csv>` | Download all stored samples to CSV |

Global options: `--mock` uses a simulated device (no hardware needed),
`--device <name>` sets the HID product name (default `Logger`).
Add `--help` to any command for its options.

## Install

Download the archive for your platform from
[Releases](https://github.com/Kusnierz-Maciej/termio-log/releases)
(`termiolog-cli-v<version>-<platform>.tar.gz`, or `.zip` on Windows). Each one holds a single,
self-contained `termiolog-cli` binary, so you don't need .NET installed. To check a download,
compare it against `SHA256SUMS.txt`.

```sh
tar xzf termiolog-cli-v1.0.0-osx-arm64.tar.gz
xattr -d com.apple.quarantine termiolog-cli   # macOS: only if it was downloaded with a browser
./termiolog-cli info
```

The binary isn't signed by Apple, so macOS blocks it after a browser download until you remove
the quarantine flag as shown above.

## Build

You need the [.NET 10 SDK](https://dotnet.microsoft.com/download).

```sh
# build everything and run the tests
dotnet build src/TermioLog.slnx
dotnet test src/TermioLog.slnx

# run without installing
dotnet run --project src/TermioLog.Console -- info

# publish a standalone binary for Apple Silicon (into ./out)
dotnet publish src/TermioLog.Console -c Release -r osx-arm64 --self-contained -o out
./out/termiolog-cli info
```

Use `-r osx-x64` for Intel Macs.

## Examples

```sh
# try it without a device
termiolog-cli info --mock

# check the logger and its current reading
termiolog-cli info
termiolog-cli live --watch

# set the clock from this computer and record every 5 minutes
termiolog-cli clock set --now
termiolog-cli interval set 00:05:00

# alarm if it goes below 2 °C or above 8 °C, keep recording when memory is full
termiolog-cli thresholds set --temp-min 2 --temp-max 8
termiolog-cli wrap Overwrite

# start now, check how long it can run, then stop
termiolog-cli log start
termiolog-cli capacity
termiolog-cli log stop

# or start at a set time
termiolog-cli start --mode Scheduled --at "2026-12-24 08:00:00"

# save everything recorded to CSV
termiolog-cli download --out readings.csv
```

`termiolog-cli` above is the release binary, or `./out/termiolog-cli`, or
`dotnet run --project src/TermioLog.Console --`.

## License

[PolyForm Noncommercial 1.0.0](LICENSE). Not affiliated with Termoprodukt.
