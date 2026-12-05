# TermioLog

A cross-platform command-line tool and terminal app for the **Termoprodukt "Logger"** USB temperature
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
  bytes, and every command fails with "No valid response". `termiolog test` checks this.
- Use it at your own risk. Write down your logger's settings before you change them.

## Commands

| Command | What it does |
|---|---|
| `test [--rounds N]` | Check the USB link to the logger (read-only) and suggest a fix |
| `info` | Show device identity, clock, battery and alarm state |
| `live [--watch]` | Show the current temperature / humidity |
| `clock get` / `clock set --to … \| --now` | Read or set the device clock |
| `name get` / `name set <value>` | Read or set the device name |
| `interval get` / `interval set <duration>` | Read or set the logging interval |
| `start --mode Button\|FromComputer\|Scheduled` | Choose how a recording begins |
| `start --at "yyyy-MM-dd HH:mm:ss"` | Start recording at that time (switches to Scheduled) |
| `start --now` | Switch to start-from-computer and start recording now |
| `log start` / `log stop` | Start or stop recording now |
| `wrap Overwrite\|Stop` | What to do when memory is full |
| `thresholds get` / `thresholds set` | Read or set the min/max alarm thresholds |
| `calibrate get` / `calibrate save` | Read or write the calibration corrections (service setting) |
| `alarms get` / `alarms reset` | Show or clear the latched alarm arrows (↑ / ↓) |
| `capacity` | Show free capacity and when the recording will end |
| `download --out <file.csv>` | Download all stored samples to CSV |

Global options: `--device <name>` sets the HID product name (default `Logger`),
`--mock` uses a simulated device, so you can try the tool without a logger (not shown in `--help`).
Add `--help` to any command for its options.

A new recording replaces the samples stored on the logger. There is no separate erase: the
firmware has no command for it, so starting a new recording is how old data goes away.
`start --now`, `log start` and `start --at` therefore ask first when there are stored samples
(download them before you say yes). Add `--yes` (`-y`) to skip the question, e.g. in scripts:
without a terminal to ask on, these commands refuse rather than guess.

Output uses colours, tables, a progress bar for `download` and a live view for `live --watch`.
When the output goes to a file or another program it is plain text.

## Interactive app: `termiolog-tui`

`termiolog-tui` does the same things as `termiolog`, in screens you move between with the
keyboard: the list on the left, the selected screen on the right, a status line with the
temperature, alarms, battery and recording state at the bottom.

| Screen | What it shows and does |
|---|---|
| Overview | Everything at a glance; Start now, Stop, Sync clock, Reset alarms |
| Measurements | Live reading every second; alarm thresholds |
| Recording | Start mode, start time (date and time fields, or pick day and time in a calendar dialog), interval, memory full; capacity estimate; Start now, Stop |
| Download | Download with a progress bar, preview, save as CSV (type a path or browse) |
| Chart | The downloaded temperature over time, with the alarm thresholds; Open CSV... charts a saved file |
| Device | Name, clock (sync or set), serial, type, firmware, dates |
| Calibration | Calibration corrections, old → new before writing |
| Connection | The `test` link check; reconnect after replugging |

Edits are not written until you press **Apply** (or Ctrl+S); a `*` marks a screen with unsaved
changes. Keys: ↑ ↓ choose a screen, Enter goes into it, Esc back to the list, F5 reads the
values again, F1 help, Ctrl+Q quits. Starting a recording asks first when samples are stored,
as in the CLI. `termiolog-tui --mock` runs it against a simulated logger.

## In the browser: `web/`

A single web page does the same as the TUI, with nothing to install. It talks to the logger
through the browser's **WebHID**, so it works in desktop **Chrome, Edge, Opera or Brave**, not in
Safari or Firefox. It is published from `web/` (one self-contained `index.html`) to GitHub
Pages at **https://termio-log.kusnierz.pl** with each release tag (`v*`), so it matches the
latest release and shows its version in the top bar; add `?demo` to the address to try it with a
simulated logger.

Choose **Connect** and pick *Logger* in the browser's list; next time it reconnects by itself.
The same rules apply as for the CLI: close `termiolog`/`termiolog-tui` first (one program at a
time) and use a hub on Apple Silicon Macs. The page re-reads the logger every second.
Pages: Overview, Live (reading now, a chart over a span
you pick or since the page opened, thresholds), Recording, Data (download, chart, table, CSV),
Device (name, clock, identity, settings backup to JSON) and Service (calibration with a preview
of the new offset, link test, protocol log).

The logger stores only the readings, not when each was taken: a download (here, in the CLI and
in the vendor app) times them from the current start time and interval. The logger also measures only
now and then: every 30 s, or at each saved sample while recording. Live reads its countdown
(**Next update**) and adds a chart point only for a new measurement, at the time it was made. Download before changing
the interval; the Recording page asks first when samples are stored.

Charts zoom by dragging across them. Under the Live and Data charts a small chart shows
everything, with a box for the part shown: drag the box to move, its edges to resize, and
double-click it (or **Show all**) to see everything again; on Live, a box moved or stretched to
the right end keeps following the new readings. On the Data page, **Download from logger** opens
a dialog with the progress; click a point on the chart to add a **note** there or to **trim**
the start or end, or use **Trim to selection** to keep just the range shown. **Open in Data** on Live takes the readings so far there.
Save CSV writes the trimmed range to `<measurement>-<start>-<end>.csv` as a plain table: the
column header, then the samples (comma, decimal point, ISO times, as the CLI). Notes go in an
extra last column, `Note`, only when there are notes. **Save CSV (custom)** (the arrow next to
Save CSV) offers presets for Excel with a decimal comma (`;` columns) or point, or your own
separators, timestamp style and a UTF-8 byte-order mark, and optional `# Logger:`/`# Start:`/
`# Interval:` info lines as the CLI writes them; the browser remembers the choice. The web page
reads all of these back (without info lines it takes the start and interval from the samples);
the CLI and TUI read the comma/point ones.

The web code is TypeScript (Vite, Bootstrap, Chart.js). Its HAL is a port of the C# one; both
test suites read the same protocol vectors from `testdata/protocol-vectors.json`.

```sh
cd web
npm install
npm run dev    # http://localhost:5173 (WebHID accepts localhost as secure)
npm test
npm run build  # dist/index.html
```

## Install

Download the archive for your platform from
[Releases](https://github.com/Kusnierz-Maciej/termio-log/releases)
(`termiolog-v<version>-<platform>.tar.gz`, or `.zip` on Windows). Each one holds two
self-contained binaries, `termiolog` (command line) and `termiolog-tui` (interactive), so you
don't need .NET installed.

```sh
tar xzf termiolog-v0.1.0-osx-arm64.tar.gz
xattr -d com.apple.quarantine termiolog termiolog-tui   # macOS: only after a browser download
./termiolog info
```

**Apple Silicon Macs: connect the logger through a USB hub or dock.** A plain USB-A to USB-C
adapter is not enough (not even Apple's): without a hub in between the logger loses bytes and
nothing works. Run `./termiolog test` to check the connection.

### macOS: "Apple could not verify…"

The binaries aren't signed by Apple, so after a browser download macOS blocks them. Either
remove the quarantine flag with the `xattr` line above, or allow each app in System Settings:

1. Run `./termiolog`. macOS says it "Not Opened" / "Apple could not verify…". **Don't click
   Move to Trash**: click **Done**.
2. Open **System Settings → Privacy & Security** and scroll down to **Security**. It says
   "termiolog" was blocked; click **Open Anyway** and confirm with your password or Touch ID.
3. Run `./termiolog` again and choose **Open Anyway** in the dialog. macOS remembers the choice.
4. Do the same for `./termiolog-tui`.

## Build

You need the [.NET 10 SDK](https://dotnet.microsoft.com/download).

```sh
# build everything and run the tests
dotnet build src/TermioLog.slnx
dotnet test src/TermioLog.slnx

# run without installing
dotnet run --project src/TermioLog.Console -- info
dotnet run --project src/TermioLog.ConsoleUi

# publish a standalone binary for Apple Silicon (into ./out)
dotnet publish src/TermioLog.Console -c Release -r osx-arm64 --self-contained -o out
./out/termiolog info
```

Use `-r osx-x64` for Intel Macs.

## Examples

```sh
# try it without a device
termiolog info --mock

# check the logger and its current reading
termiolog info
termiolog live --watch

# set the clock from this computer and record every 5 minutes
termiolog clock set --now
termiolog interval set 00:05:00

# alarm if it goes below 2 °C or above 8 °C, keep recording when memory is full
termiolog thresholds set --temp-min 2 --temp-max 8
termiolog wrap Overwrite

# start now, check how long it can run, then stop
termiolog start --now
termiolog capacity
termiolog log stop

# or start at a set time
termiolog start --at "2026-12-24 08:00:00"

# save everything recorded to CSV
termiolog download --out readings.csv
```

`termiolog` above is the release binary, or `./out/termiolog`, or
`dotnet run --project src/TermioLog.Console --`.

## License

[PolyForm Noncommercial 1.0.0](LICENSE). Not affiliated with Termoprodukt.
