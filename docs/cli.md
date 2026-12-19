# TermioLog command-line tool (`termiolog`)

For scripts and terminals. It does what the [web app](https://termio-log.kusnierz.pl) does, as
commands: read and set the clock, name and interval, start and stop recordings, set alarm
thresholds and calibration, and download the stored samples to CSV. It runs on macOS (tested),
Windows and Linux (built, not yet tested on a logger).

## Install

Download the archive for your platform from
[Releases](https://github.com/Kusnierz-Maciej/termio-log/releases)
(`termiolog-v<version>-<platform>.tar.gz`, or `.zip` on Windows). Each one holds the
self-contained `termiolog` binary, so you don't need .NET installed. (Up to v0.3.0 the archives
also had `termiolog-tui`, an interactive terminal app; the web app replaces it.)

```sh
tar xzf termiolog-v1.0.0-osx-arm64.tar.gz
xattr -d com.apple.quarantine termiolog   # macOS: only after a browser download
./termiolog info
```

**Apple Silicon Macs: connect a logger with docking station through a USB hub or dock.** A
plain USB-A to USB-C adapter is not enough (not even Apple's): without a hub in between the logger
loses bytes and nothing works. Run `./termiolog test` to check the connection. Loggers with
USB port also work plugged straight into the Mac.

**Which logger.** There are two kinds, and a TERMIOPLUS can be either. The commands find them by USB ID:
- **with docking station**: `7878:7000`, Modbus protocol (tested: TERMIO 15, TERMIOPLUS);
- **with USB port**: `0403:6030` (FT260), XML protocol (tested: TERMIOPLUS, Termio-2).

With both kinds plugged in, choose one: `--device Logger` (docking station) or `--device FT260`
(USB port).

### macOS: "Apple could not verify…"

The binaries aren't signed by Apple, so after a browser download macOS blocks them. Either
remove the quarantine flag with the `xattr` line above, or allow it in System Settings:

1. Run `./termiolog`. macOS says it "Not Opened" / "Apple could not verify…". **Don't click
   Move to Trash**: click **Done**.
2. Open **System Settings → Privacy & Security** and scroll down to **Security**. It says
   "termiolog" was blocked; click **Open Anyway** and confirm with your password or Touch ID.
3. Run `./termiolog` again and choose **Open Anyway** in the dialog. macOS remembers the choice.

## Commands

| Command | What it does |
|---|---|
| `test [--rounds N]` | Loggers with docking station: check the USB link (read-only) and suggest a fix; with USB port use `dump` |
| `dump [--out FILE] [--only c,a,…]` | Loggers with USB port: read everything they let us read (`c a d X x f`, nothing that changes the logger) into one JSON file to send us. Run it first on a model not tested yet. `--mock-xml` reads the simulated XML logger (made-up sample files) |
| `info` | Show device identity, clock, battery and alarm state |
| `live [--watch]` | Show the current temperature / humidity |
| `clock get` / `clock set --to … \| --now` | Read or set the device clock |
| `name get` / `name set <value>` | Read or set the device name |
| `interval get` / `interval set <duration>` | Read or set the logging interval |
| `start --mode Button\|FromComputer\|Scheduled` | Choose how a recording begins |
| `start --at "yyyy-MM-dd HH:mm:ss"` | Start recording at that time (switches to Scheduled) |
| `start --now` | Switch to start-from-computer and start recording now |
| `log start` / `log stop` | Start or stop recording now |
| `triggers get` / `triggers set --start … --stop … [--start-at …] [--stop-at …]` | Loggers with USB port: what starts (button, clock, power-on) and stops (button, clock) a recording |
| `wrap Overwrite\|Stop` | What to do when memory is full. `Overwrite`: a logger with USB port drops its oldest samples; one with docking station **erases everything and starts again** (seen on a TERMIO 15) |
| `thresholds get` / `thresholds set` | Read or set the min/max alarm thresholds |
| `calibrate get` / `calibrate save` | Read or write the calibration corrections (service setting) |
| `alarms get` / `alarms reset` | Show or clear the latched alarm arrows (↑ / ↓) |
| `alarms mode [--temp M] [--hum M]` | Loggers with USB port: show or set when the thresholds raise an alarm: `Off` (as delivered), `Always`, `Recording` (only while recording) |
| `alarms flash [On\|Off]` | Loggers with USB port: show or set whether the logger flashes on an alarm, its LED (TERMIOPLUS) or whole screen (Termio-2) (off as delivered; needs an alarm mode other than `Off`) |
| `battery clear` | Loggers that report only a low-battery flag: clear it, e.g. after a new battery |
| `capacity` | Show free capacity and when the recording will end |
| `download --out <file.csv>` | Download all stored samples to CSV (layout: see [CSV files](#csv-files)) |
| `erase [--yes]` | Loggers that can: erase every recording stored (asks first; not while recording) |

Global options: `--device Logger` (docking station) or `--device FT260` (USB port)
chooses the logger when both kinds are connected (a single one is found by itself),
`--mock` uses a simulated temperature-only logger with docking station, so you can try the tool
without a logger, `--mock-humidity` a simulated temperature + humidity one (TERMIOPLUS), and
`--mock-xml` a simulated logger with USB port (triggers, low-battery flag, display MIN / MAX,
several recordings; no `test`). The three `--mock` options are not shown in `--help`.
Add `--help` to any command for its options.

Humidity loggers (TERMIOPLUS, called TERMIO+ on the unit) work as well, tried with docking station
(2026-12-09) and with USB port (2026-12-18): `info` says `Humidity yes`, `live` shows humidity with its alarm range,
`thresholds set --hum-min/--hum-max` and `calibrate save --hum` set its thresholds and
correction, `capacity` counts 16,000 samples (from the manual; 16,002 with USB port, as it reports), and `download` adds a
Humidity column. Calibration is for loggers with docking station only, and the offsets may have no effect: they are written and read back
correctly, but on the TERMIOPLUS tried even +10 changed neither the readings nor the display.
Humidity has its own alarm arrows: `alarms get` then names the quantity, e.g.
`humidity ↑ above max (latched)`. On a temperature-only logger the humidity options are refused.

Only one program should use the logger at a time: with the web page connected, the tool gets
the page's replies too. It rejects them and retries, but may then fail with "No valid response".

Commands follow what the connected logger can do, not its model: a command for something it
cannot do (e.g. `wrap` or `start --mode` on a logger with triggers, `triggers` or `erase` on a
logger with docking station) says so and changes nothing. `name set` and `interval set` refuse a value outside
the logger's limits (name length in bytes, shortest and longest interval) before writing, and
`live` adds the display's MIN / MAX on a logger that keeps them.

On loggers with docking station a new recording replaces the samples stored on the logger. There is no
separate erase: the firmware has no command for it, so starting a new recording is how old data
goes away. `start --now`, `log start` and `start --at` therefore ask first when there are stored
samples (download them before you say yes). Add `--yes` (`-y`) to skip the question, e.g. in scripts:
without a terminal to ask on, these commands refuse rather than guess. Loggers with USB port keep
each recording and can erase them (`erase`), so a start asks nothing.

Output uses colours, tables, a progress bar for `download` and a live view for `live --watch`.
When the output goes to a file or another program it is plain text.

## CSV files

`download` writes the same files as the web app's **Save CSV**, and the web app's Data page opens
them. By default, as in the web app, it is a plain table: comma between columns, decimal point,
ISO timestamps (`2026-12-05T01:00:00`), the column header first. A Humidity column is there
only for humidity loggers. A Recording column (the recording's number, after Humidity) is there
only when the file holds several recordings; a file without it reads as recording 1.

| Option | What it sets |
|---|---|
| `--preset iso\|excel-comma\|excel-dot` | The web app's presets. `excel-comma`: `;` between columns, `21,5`, `2026-12-05 01:00:00`, byte-order mark (Excel with a decimal comma, e.g. Polish or German). `excel-dot`: the same with `,` and `21.5` (e.g. English). `iso`: the default. |
| `--separator comma\|semicolon\|tab` | Column separator |
| `--decimal point\|comma` | Decimal separator (must differ from the column separator) |
| `--timestamps Iso\|Spreadsheet` | `2026-12-05T01:00:00` or `2026-12-05 01:00:00` |
| `--bom true\|false` | UTF-8 byte-order mark, so Excel reads `°` correctly |
| `--info-lines` | `# Logger/Serial/Revision/Start/Interval` lines before the column header, so the file reads back with the logger's details (the web app's *Info lines* option) |
| `--recording-column` | The Recording column also in a file with one recording (the web app's *Include the recording number*) |
| `--per-recording` | One file per recording, named from `--out` and the recording's start: `readings.csv` → `readings-20261214-0800.csv` (`-2` when two start in the same minute). Each file has its recording's start and interval. Without it: one file. |

The separate options apply over the preset. Up to v0.7.0 the CLI always wrote the info lines;
add `--info-lines` for those files.

## Examples

```sh
# try it without a device
termiolog info --mock

# a logger with USB port: save everything it lets us read, changing nothing
termiolog dump --out termio2.json

# check the logger and its current reading
termiolog info
termiolog live --watch

# set the clock from this computer and record every 5 minutes
termiolog clock set --now
termiolog interval set 00:05:00

# alarm if it goes below 2 °C or above 8 °C, stop when memory is full (Overwrite would lose the data with a docking station)
termiolog thresholds set --temp-min 2 --temp-max 8
termiolog wrap Stop

# start now, check how long it can run, then stop
termiolog start --now
termiolog capacity
termiolog log stop

# or start at a set time
termiolog start --at "2026-12-24 08:00:00"

# save everything recorded to CSV
termiolog download --out readings.csv

# ... for Excel with a decimal comma, or with the logger's details on top
termiolog download --out readings.csv --preset excel-comma
termiolog download --out readings.csv --info-lines

# a logger that keeps several recordings: one file each
termiolog download --out readings.csv --per-recording

# try the humidity commands without a humidity logger
termiolog live --mock-humidity
termiolog thresholds set --hum-min 30 --hum-max 65 --mock-humidity
```

`termiolog` above is the release binary. To build it yourself, see
[development.md](development.md).
