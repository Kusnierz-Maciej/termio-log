# XML loggers (with USB port) — protocol

Everything known about the **second** Termoprodukt logger line: the loggers driven by **LogSoft**,
which talk single-letter commands and XML files over XMODEM through an FTDI FT260 USB bridge.
In the app they are the loggers "with USB port". **Checked on two units**, a TERMIOPLUS
(serial 1301126) and a Termio-2 (131226), both firmware 1.4.2, 2026-12-18: "Seen on a TERMIOPLUS" and
"Seen on a Termio-2" below and the lines marked ✅; their files are in `testdata/xml-termioplus-1301126/`
and `testdata/xml-termio-2-131226/`. Other models are not checked. The Modbus line
("with docking station") is in `protocol.md` and `register-map.md`.

Sources:

- **Vendor documents** (Termoprodukt R&D, e-mail of 2026-12-15; not kept in this repo):
  - "Sposób komunikacji z logerami parametrów fizycznych — pierwsza realizacja" (2011–2012):
    the command protocol, XMODEM changes, configuration file, info tree, data file.
  - "Komunikacja z rejestratorami TERMIO i TERMIOPLUS przez USB (HID)" (2026): FT260
    connection and the current command list.
  - "Komunikacja z bootloaderem dla termometrów": the firmware loader.
- **LogSoft** (`setup_LogSoft96_.exe`, decompiled to `~/Downloads/LogSoft`): `Komunikacja.cs`
  (transports and the XMODEM state machine), `LibFT260.cs`, `HidSharpWrapper.cs`, `cBlock.cs`,
  `cSender.cs`, `cCrc16.cs`, `cDataManager.cs`, `Logi.cs`, `MainForm.cs`.
- **LogSoft 10.1** (`LogSoft10_1.zip`, Inno Setup; not decompiled): same tree paths, commands
  and `LibFT260.dll`; its bundled manual "Termio 1 2 15 31".
- **Shop and software pages** (termoprodukt.com.pl, 2026-12-15), summarised in `devices.md`.

Legend: ✅ seen on a real logger, 📄 vendor document, 💾 LogSoft code, ❓ unknown or guessed. Where the two disagree, LogSoft
wins: it is the program that works with the loggers today.

## Seen on a TERMIOPLUS (serial 1301126, 2026-12-18)

Where this differs from the rest of the file, this is right for firmware 1.4.2.

- **USB**: the micro-USB port of the logger itself, `0403:6030` "FT260" (FTDI), full speed, behind a
  Thunderbolt dock; one HID interface, usage page `0xFF00`, with the UART reports. The UART setup
  reads back as set (57600 8N1, flow control 4).
- **No hub needed**: plugged straight into an Apple Silicon MacBook (CLI code, 2026-12-18) 60 of 60
  reads (`d`, `a`) came through without a retry and 10 of 10 name changes were right, with the same
  `NAK`s as through the dock; recording, download and erase work too. The Modbus reader loses bytes
  there (`protocol.md`). The web app in Chrome works there too.
- **Identity**: `devinfo/device/model` `TPlogA1`, `fwver` **`1.4.2`** (three parts; LogSoft drops the
  dots, so 142), `fwrev` 610, `proddate` 2106-02-06 (not set). Sensors are named in
  `devinfo/sensorN/type` (`TEMPERATURE`, `HUMIDITY`).
- **Configuration**: `<units/>` is empty (no converters): values are thousandths. 11 commands:
  `a d c s f e X R S B A`; no `x` (answers `E`), no `D`.
- **Memory**: `reccnt` (127) is **how many records the memory has**, not how many are used;
  `free_records` how many are free; `recsize` (252) the values in each, so 126 samples with humidity,
  16,002 in all. Each recording starts a record of its own, taken at its first sample. The
  exact number of samples is only in the data file.
- **Interval**: prop `step` 15 s, no `min` / `max`. 20 s is refused (`ERR_WRONGVARVALUE`), 30 days
  taken, 365 days refused, and **0 is taken**: the app must refuse it.
- **Measuring**: every 15 s on the clock (:00, :15, :30, :45), also while recording at 1 min. A
  recording's first sample is at the next such time after the start, not at the start.
- **`logmode`**: 0 `Single run`, 1 `Circular`. **`alarm/mode`**: 0 `Inactive` (as delivered: the
  thresholds do nothing), 1 `Always active`, 2 `Active when logging`.
- **Latched alarms** are in `status/sensorN/alarm/min`, `max`; `A` clears them, and they latch again at
  the next measurement outside the thresholds.
- **`config/device/led_mode`**: 0 `Always OFF` (as delivered), 1 `Blink on any alarm threshold`: about
  one blink every 2 s while an alarm is latched. It can be changed while recording.
- **Display**: ↑ with the latched max alarm, gone after `A`; `WAIT` stopped, `LOG` recording; a
  flashing `((i))` while a program talks to the logger (not in the manual), gone when it disconnects.
- **Buttons**: hold MIN/MAX about 3 s to start, hold ON/OFF (STOP) to stop; the recording then has
  `evStart` / `evStop` `BTN`.
- **Clock triggers**: with `rtc` on and the times set, it starts and stops by itself (set 15:55:09 to
  15:55:59: samples at :15, :30, :45, state 0 after); `evStart` / `evStop` `RTC`.
- **Chrome** forgets the permission when it is unplugged (the FT260 has no serial number): the user
  has to pick it again. After a page reload or a Disconnect it does not have to be.
- **States**: 0 Stopped, 1 Waiting event, 2 Running, 3 Uninitialized, 4 Mounting, 5 Formating,
  6 Deleting, 7 Problem: Full, 8 Error. After `S` it is 1 while a start trigger (the button) is on.
- **While recording** the interval and a temperature limit were refused (`ERR_VARLOCKED`; the tree's
  `locked` prop on them turns true; `logmode`, the trigger times and the other alarm settings carry
  the same prop, not tried); the name can still change, and `f` gives the running recording
  (`evStop` `CONT`).
- **`X` answers with its XML at once, without an `O`.** After a cancelled transfer it says why:
  `<errors><module name="dt" type="enum"><err>ERR_WRONGVARVALUE</err><line>1</line><column>180</column></module></errors>`.
  Seen: `dt ERR_WRONGVARVALUE`, `dt ERR_STRINGSIZE` (a name over 31 bytes), `xml ERR_VARLOCKED`,
  `xmodem ERR_TIME`.
- **About one read in 100 is cancelled** (`CAN` × 4, backspace × 4, then `X`: `xmodem ERR_TIME`):
  the client reads it again.
- **`s`**: the second block is usually answered `NAK` once, and so is the first `EOT`; sending again
  works (about 110 ms in all). UTF-8 names work.
- **Times**: month 1–12 (LogSoft is right), local time as written. Data big-endian (LogSoft is right).
- **Erase** `e DELETE`: 37 ms, then `f` is `<files/>` and every record free.
- **Speed**: `d` 0.45 s, `a` 1.2 s, `c` 0.3 s.
- **Now and then a read is refused** (`E` to `d`, twice in about half an hour of steady reading): asked again 0.4 s later it
  works, so the client does that for `c` `a` `d` `f`, never for a write, start or erase.
- **Full memory with `Circular`** (2026-12-19: 111 recordings of one sample, then a long one at 15 s):
  the oldest records go, one at a time as each is needed, here one whole recording each. The others
  keep their start and samples, the running one too (2,853 samples, times right), and `f` lists
  from the oldest one left. `free_records` stays 0.
- **Full memory with `Single run`** (2026-12-19: 125 recordings of one sample, then a long one at 15 s): it
  stops by itself when the last record is full. The state is then 7 (Problem: Full), `free_records` 0
  and the last recording's `evStop` `EOM`. Nothing was lost: all 125, and the long one with
  252 samples (two records of 126), times right.
- Not seen: what happens to a recording of several records when its first one goes, the low-battery
  flag, the power-on trigger.

## Seen on a Termio-2 (serial 131226, 2026-12-18)

As the TERMIOPLUS above, except:

- **The model text is the same**, `TPlogA1`, and so is the firmware (1.4.2, revision 610): tell them apart
  by the tree (`sensorcnt` 1, no `sensor1`), not by `model`.
- **Converters**: one, `sensor0`, with °C and °F, each value a `<prop name="precision">2</prop>` (also
  `unit`, `mul`, `div`, `offset`), not a child element or attribute. They give thousandths
  (`mul` 1, `div` 1). `precision` 2: the display's hundredths, and what the app shows and saves.
- **Data**: one int32 per sample (`sensors` 1), `recsize` 252, so 127 × 252 = 32,004 samples.
- **Interval**: step 30 s; 45 s is refused by the app.
- **Measuring**: every 30 s (:00, :30 of its clock), idle and while recording, **not 2 × per second**.
- **Limits** of the alarms: −100 … 350 °C; as delivered at both ends, mode Inactive.
- **`led_mode`**: it has no LED; on an alarm the **whole screen flashes**, about every 2 s, with ↑ on the display. Hence "Flash on alarm" in the app.
- **Buttons**: START held 3 s starts (display: LOG), STOP held 3 s stops (WAIT).
- **`devinfo/sensor0/valtype`** is `u16`; what it means is open (the data is int32).
- **The socket is deep**: a plug with a short tip does not reach, and the computer then sees no device.

## Which models

| Model | Line | Evidence |
|---|---|---|
| TERMIO-1, TERMIO-2 (sold as "ECO") | XML (our Termio-2 131226: `0403:6030` ✅) | Product pages link LogSoft 96; LogSoft looks only for `0403:6030` (and FT232 / COM). LogSoft 10.1's manual covers them |
| TERMIO-31 (type K, −200 … 1400 °C) | XML | LogSoft 10.1 manual; not in the shop any more |
| TERMIOPLUS-E | probably XML | Names LogSoft, no download link ❓ |
| TERMIO-15, TERMIOPLUS | **both exist** | Our 2019 / 2020 units: Modbus, `7878:7000` (verified); our TERMIOPLUS 1301126: XML, `0403:6030` ✅. The shop links today's units to LogSoft, the vendor says they use FT260, and LogSoft 10.1's manual lists the TERMIO-15: so other hardware revisions of the same names are XML ❓ |

The protocol therefore cannot be told from the model name, only from the USB ID. The XML
protocol was designed in 2011–2012 and is still what the current TERMIO-1 uses; the Modbus line
is maintained too (TempLogger 1.2, January 2026). Software per protocol: `devices.md`, "Vendor
software".

### Differences inside the XML line

The XML loggers do not share one set of limits (`devices.md`):

| | TERMIO-1 | TERMIO-2 | TERMIO-15 (XML) | TERMIO-31 | TERMIOPLUS (XML) / -E |
|---|---|---|---|---|---|
| Channels | temperature | temperature | temperature | temperature | temperature + humidity |
| Range | −100 (−50) … 300 °C, probe | same | −30 … 70 °C | −200 … 1400 °C | −30 … 70 °C, 0 … 100 %RH |
| Resolution | 0.01 °C | 0.01 °C | 0.01 °C | 0.1 °C to 1000 °C, then 1 °C | 0.1 |
| Fastest interval | 1 s | 1 min | 1 min | 1 s | 15 s |
| Memory | 32,000 | 32,000 | 32,000 | 32,000 | 16,000 samples (32,000 readings) |
| Power | Li-ion (ECO) / ½AA (manual) | same | ½AA | ½AA | ½AA / Li-ion |

On our two units the device states them itself, and the app reads them: the interval `step`, the alarm
limits' `min` / `max` props, `reccnt` × `recsize` for the memory, the converters' `precision`, the sensors
present. The model text does not help (`TPlogA1` on both). How often it measures is stated nowhere; on
both units it equals the interval step, and the app assumes that where the step is over 1 s.

## 1. Transport: FTDI FT260 (USB HID ↔ UART)

| | Value | Source |
|---|---|---|
| USB ID | VID `0x0403` (1027), PID `0x6030` (24624) | 📄 💾 `LibFT260.cs`, `HidSharpWrapper.cs` |
| Class | HID, no driver needed | 📄 |
| UART | 57600 bps, 8 data bits, no parity, 1 stop bit, no flow control | 📄 💾 `OpenHidFT260Device` |
| Write | Output report `0xFE`: `[0xFE, length, data…]` | 📄 💾 `HidSharpWrapper.Write` |
| Read | Input reports `0xF0`–`0xFE`: `[reportId, length, data…]` | 📄 💾 (`UART_Read` reads from offset 1) |

How LogSoft opens it: `Komunikacja.Execute` calls `OpenHidFT260Device`, which uses FTDI's
`libft260.dll` (`FT260_OpenByVidPid`, `UART_SetBaudRate(57600)`, no flow control, 8N1, break off).
LogSoft also has a raw-HID path (`HidSharpWrapper`, `OpenHidSharpWrapper`), but **nothing calls
it**, and its UART setup looks unfinished: baud rate is a feature report `[0xA1, 0x42, 0x80, 0x25]`
(only two bytes of the rate), data bits `[0xA1, 0x43, bits]`. Older paths still in LogSoft: an FTDI
FT232 cable opened by description `"Logger"` (D2XX) and a plain COM port, both at 57600 8N1.

For termio-log (HidSharp and WebHID, no DLL) the UART is set up with FT260 feature reports, as
in FTDI's AN_394 "User Guide for FT260" v1.3 (kept outside the repo, like the other vendor
documents):

- Report `0xA1` (system setting), one request per report (§ 4.4): `0x03` UART mode / flow
  control (0 off, pins as GPIO; 1 RTS/CTS; 2 DTR/DSR; 3 XON/XOFF; 4 none), `0x40` UART reset,
  `0x41` configure all at once (`flow, baud[4], data bits, parity, stop bits, breaking`),
  `0x42` baud rate (unsigned 32-bit, **little-endian**, 1200 … 12 M), `0x43` data bits (7 / 8),
  `0x44` parity (0 none, 1 odd, 2 even, 3 high, 4 low), `0x45` stop bits (0 one, 2 two),
  `0x46` breaking (0 none). Our transports send `0x03 = 4`, `0x42 = 57600`, `0x43 = 8`,
  `0x44 = 0`, `0x45 = 0`, `0x46 = 0`. LogSoft's `[0xA1, 0x42, 0x80, 0x25]` is 9600 (AN_394's
  own example), sent as two bytes of the four.
- **The chip starts in XON/XOFF** (§ 2.2). Left so, it would treat `0x11` / `0x13` in XMODEM's
  binary blocks as flow control, so the mode must be set to 4 (none).
- Read-back: feature report `0xE0` (§ 4.6.1) gives `flow, baud[4], data bits, parity, stop
  bits, breaking`. The transports read it after the setup (`UartSettings`, `uartSetupConfirmed`)
  and do not refuse a mismatch: it is for the dump to show. Our units read back as set ✅.
- Get `0xA1` = system status (§ 4.4.2): byte 1 the DCNF pins, byte 2 the clock, byte 6 the UART
  mode.
- Data (§ 4.6.2, § 4.6.3): `[ID, length, data…]`, a report at most 64 bytes with its ID. Output
  `0xF0` holds 4 data bytes, each next ID 4 more, `0xFE` 60; we, like LogSoft, always send
  `0xFE`. Input comes in any of `0xF0`–`0xFE`: "ignore the report ID, but check the length".
- Unasked: only the interrupt report `0xB1` (§ 4.8, external interrupt, DCD, RI); skipped.
  `0xE0` and `0xE2` (DCD / RI status) are feature reports, read only when asked.
- Interfaces (§ 1.2.1, DCNF1 / DCNF0): `00` and `11` give two HID interfaces, I²C first, UART
  second; `01` I²C only; `10` UART only. Our transports pick the interface whose report
  descriptor has the `0xFE` output report ✅ (our units have just that one).
- WebHID: Chrome opens `0403:6030` ✅; the page's picker lists it and `7878:7000`.

### In the browser

- **FT260 (`0403:6030`) → WebHID** ✅ works in Chrome on macOS, no driver needed. The UART is set up
  with `sendFeatureReport` (report `0xA1`), data goes out with `sendReport(0xFE, [len, …])` and
  comes in as `inputreport` events with IDs `0xF0`–`0xFE`.
- **FT232 reader (older XML loggers, FTDI description `"Logger"`) → Web Serial**, not built ❓, not WebHID: it
  is a serial port (macOS and Windows load FTDI's serial driver automatically), opened with
  `navigator.serial.requestPort` at 57600 8N1. Web Serial is in the same browsers as WebHID
  (Chrome, Edge, Opera, Brave on desktop), not in Firefox or Safari. WebUSB would not work, the
  OS driver holds the device.
- **Timing:** the device's 20 ms inter-character limit matters when we send (`s`, `e`, `v`): a
  133-byte XMODEM block must go out without a pause, so queue all reports of a block at once, as
  the Modbus transport already does (`protocol.md`, "No pause inside a request"). FT260 reports
  carry up to 60 bytes, so a block is three reports.
- The CLI uses HidSharp for the FT260; an FT232 reader (not built) would need `System.IO.Ports`.

## 2. Command layer

The host sends **one ASCII character** (a command). The device answers with one character:

| Reply | Meaning |
|---|---|
| `O` | Accepted |
| `E` | Error; a read now and then gets it and works a moment later ✅ |
| `P` | Still working; repeated a few times a second until `O` or `E`. No reply for 1 s = error 📄 |

What happens after `O` depends on the command (💾 `Komunikacja.XModem_Protocol`):

| Command | After `O` | Notes |
|---|---|---|
| `c` `a` `d` `f` | The device **sends a file** with XMODEM: host sends `C`, receives blocks | `c` must be the first command; the rest are named in its command list 📄 |
| `s` | The device **receives a file**: it sends `C`, host sends blocks | Changes to the info tree |
| `e` | Like `s`, payload `DELETE` | Erase all data, firmware ≥ 1.42 💾 |
| `v` | Like `s`, payload `Serwis Termoprodukt` | Service/calibration mode 💾 |
| `R` `S` | Nothing more | Start / stop recording |
| `A` `B` `D` | Host sends `ACK` (`0x06`) | Clear alarms / clear low-battery flag / erase (firmware < 1.42) |
| `X` `x` `?` | Plain text read until silence, not XMODEM; `X` without an `O` ✅ | Errors / status report / bootloader identify |

LogSoft: command read timeout 200 ms, up to 10 repeats of the command (💾 level 20); `P` keeps
waiting.

## 3. XMODEM (CRC mode)

Standard XMODEM-CRC with shortened timeouts:

- Block: `SOH (0x01)`, block number, `255 − number`, **128 data bytes**, CRC-16 high byte, low byte
  (133 bytes). End: `EOT (0x04)`.
- CRC: **CRC-16/XMODEM** (polynomial `0x1021`, initial value 0, not reflected) over the 128 data
  bytes 💾 `cCrc16`. Not the Modbus CRC.
- Receiving (from the device): send `C` (only CRC mode; the device does not answer `NAK`) 📄. ACK
  each good block with `0x06`, `NAK (0x15)` a bad one; a repeated previous block is ACKed and
  dropped 💾 `cBlock.Check`. LogSoft read timeout 100 ms per poll, up to 40 retries of `C` / `ACK`.
- Sending (to the device): wait for the device's `C`, send blocks, wait for `ACK` (2 s timeout); on
  `CAN` the device rejected the data (LogSoft then asks `X`) 💾. Last block padded with `0x00`.
- Abort: 2 × `CAN (0x18)` at a block boundary, or 3 × `ESC (0x1B)` at any time 📄. On an error the
  device sends 4 × `CAN` + 4 × backspace 📄.
- Device timeouts 📄: inter-character gap 20 ms (receiving), start of block after `NAK` 50 ms,
  `C` repeated every 50 ms up to 80 times; when sending: 4 s to start, 4 s per block ACK, 50 ms for
  the `EOT` ACK, 10 retries. The document planned shorter values "before release" ❓.
- Payload: LogSoft concatenates the data bytes of all blocks and **drops every byte below `0x20`**
  (padding and line breaks), then decodes UTF-8 💾 `cBlock.GetData`. Files are XML without an
  `<?xml?>` header 📄.

## 4. Files

### Configuration (`c`) — `<tploggerconf>`

- `<units>`: one `<converter name="sensorN">` per sensor; each `<i>` has `unit`, `precision`,
  `mul`, `div`, `offset`. Display value = (raw × mul + offset) / div 📄. Example: °C = raw / 1000,
  2 decimals. LogSoft ignores the converters and divides by 1000 everywhere 💾.
- `<commands>`: `<cmd>` with `type` (system / user), `call` (letter), `name`, optional `desc` and
  `warning`. Only `c` is fixed; the vendor says to find the others by name 📄. LogSoft hard-codes
  the letters anyway 💾.

### Info tree (`a` full, `d` changing values only) — `<tploggerdata>`

`<node name="…">` groups, `<var name="…" type="…">` values, `<prop name="locked|min|max|step">`.
Types 📄: `string`, `boolean` (`t/true/y/yes/1`, `f/false/n/no/0`), `integer` (signed 32-bit),
`inttype` (`s32`, `u16`…), `date`, `time`, `datetime` (children `year month day hour min sec`;
the document says month 0–11, **LogSoft uses 1–12** 💾 `cDateTimeParam`), `timeduration`
(`days hours mins secs msecs`), `enum` (8-bit, options as `<i name value/>`), `convertable`
(signed 32-bit, through the sensor's converter). A `sensorN` node above a `convertable` selects
its converter.

How LogSoft reads a `var` 💾 (`cParametr`, `cDataManager`, the `c*Param` classes; used by our
parsers, `Hal/Xml/XmlFiles.cs`, `web/src/hal/xml-files.ts`):

- The value is the var's **last child** (its text), after any `<prop>` and enum `<i>` children.
- `datetime` / `date` / `time` / `timeduration` hold child elements (`year month day hour min sec`,
  `days hours mins secs msecs`). A `prop` can have children too: `step` of a `timeduration`
  carries `secs` / `mins` parts (LogSoft hides the seconds field unless `step/secs` is 1).
- `locked`: a `<prop name="locked">t</prop>` on the var (LogSoft looks only at the var's own
  first prop; we also take an ancestor node's, to be safe).
- `convertable`: raw / 1000, shown as `----` outside −100 … 1200 (probably a sensor fault ❓).
  `min` / `max` props are raw values.
- enum options `<i name="…" value="…"/>`; LogSoft **writes the option's position in its list**, not
  its `value` (the same while the values run 0, 1, 2…).
- Changes (`s`): the var copied with its attributes (`name`, `type`) and the new value as its
  text or parts, under copies of its ancestor nodes and the root (attributes kept, no other
  children). Booleans are written `t` / `f`; a datetime's parts in the order year … sec, a
  duration's msecs, secs, mins, hours, days.
- `cmd` entries have **child elements** `name`, `call`, `type` (LogSoft `cCommand`); for the
  converters' `<i>` a Termio-2 uses `<prop name="…">` ✅; our parser also takes child elements and attributes.
- Recorded data (`Logi.GetLogs`): per sample the temperature value, then the humidity value when
  bit 1 of `sensors` is set; sample n at start + duration × (n − 1); `duration` may carry
  milliseconds.

Paths LogSoft uses 💾 (the full tree is unknown ❓):

| Path | What |
|---|---|
| `devinfo/device/sn` | Serial number |
| `devinfo/device/fwver` | Firmware version, e.g. `1.42` (LogSoft compares it without the dot) |
| `devinfo/logger/reccnt`, `recsize` | Records in the whole memory, values per record ✅ |
| `devinfo/sensor0/calibration/x0`, `x1` (also `sensor1`) | Calibration points, value × 1000 (`FormKalibration`) |
| `config/device/name` | Logger name |
| `config/device/led_mode`, `config/device/always_on` | flash (LED or screen) on an alarm ✅, always on |
| `config/logger/logduration` | Logging interval (`timeduration`) |
| `config/logger/logmode` | When full: 0 stop (`Single run`), 1 overwrite the oldest records (`Circular`) ✅ |
| `config/logger/start_time`, `stop_time` | Scheduled start / stop (`datetime`) |
| `config/logger/start_triggers/btn`, `rtc`, `devon` | Start by button, at `start_time`, at power-on |
| `config/logger/stop_triggers/btn`, `rtc` | Stop by button, at `stop_time` |
| `config/sensor0/alarm/min`, `max`, `mode` (also `sensor1`) | Thresholds and alarm mode |
| `status/device/time` | Clock |
| `status/device/alarm/lobatt_detected` | Low-battery flag (`true` → icon) |
| `status/logger/state` | `Stopped`, `Waiting event`, `Running`, `Problem: Full` |
| `status/logger/free_records` | Free records ✅ |
| `status/sensor0/alarm/min`, `max` (also `sensor1`) | Latched alarms ✅ |
| `status/sensor0/value/aktual`, `min`, `max` (also `sensor1`) | Live value and the display's MIN / MAX |

`sensor0` = temperature, `sensor1` = humidity.

Writing (`s`): send only the changed value with its ancestor nodes, e.g.
`<tploggerdata><node name="config"><node name="device"><var name="name">X</var></node></node></tploggerdata>`
(💾 `cSender.ChangeParametr` copies the ancestors without their other children). Sending a
`prop` is an error 📄. LogSoft reads the whole tree (`a`) again after each change.

LogSoft stop: it first writes `config/logger/start_triggers/devon = f`, then sends `S` 💾
(presumably so the logger does not restart at the next power-on ❓).

### Recorded data (`f`) — `<files>`

```xml
<files>
  <file>
    <sensors>1</sensors>            <!-- bit 0 temperature, bit 1 humidity -->
    <time>…datetime…</time>         <!-- start -->
    <duration>…timeduration…</duration>  <!-- interval -->
    <evStart>BTN</evStart>
    <data>…base64…</data>
    <evStop>CONT</evStop>
  </file>
</files>
```

- **Several recordings** ("files"), each with its own start, interval and start/stop event. All
  are read at once; single files cannot be read 📄. Whole memory: under a minute to 1.5 min 📄.
- `data`: signed 32-bit values, one per active sensor per sample, sensor 0 first. The document
  says little-endian; **LogSoft reverses each 4 bytes before `BitConverter.ToInt32`, so the wire
  is big-endian** 💾 `Logi.GetLogs`. Value / 1000 = °C or %RH.
- Sample time = start + interval × (n − 1) 💾.
- Events 📄 💾 `eLogEvent`: `RTC` clock, `BTN` button, `ON` power-on (start only), `PC` computer,
  `WND` window comparator (planned), `EOM` memory full (stop only), `PWR` power loss, `WDT`
  watchdog, `ERR` device error, `NFILE` firmware bug, `CONT` still recording (stop only).

### Errors (`X`) and status report (`x`)

Plain-text XML (`X` without an `O` ✅): `<errors><module name type="enum|flags">…</module></errors>`, a
module listed only when it has an error 📄. `x` (status report) appears only in the 2026 note and
LogSoft; our units do not have it (`E`) ✅.

## 5. Session

LogSoft, every 2 s when idle 💾 `Komunikacja.Odpytuj`: `c` until it succeeds, then `a` until it
succeeds, then `d`. The vendor recommends `d` every 1–2 s 📄. After any user command or `s`, `a`
again.

## 6. Bootloader — never use from termio-log

Entered by removing the battery, holding the power button, putting the battery back and plugging
in USB, then holding the button until synchronised 📄 💾 (LogSoft's instructions). Reachable
through the same USB link. Auto-baud: send `U` (`0x55`) until it answers `A` (LogSoft sends
`U3` = 63 × `U`). `?` → `O` + XML `<info><mcu/><app_info><name/><rev/></app_info></info>`;
`d` → `O` + XMODEM upload of an **XXTEA-encrypted** image; `r` → `O`, run the application; other
→ `E`. Firmware updates come from `sklep.termoprodukt.com.pl/dokumenty/project.xml` 💾 `Updater`.

**Note the clash:** in the bootloader `d` means "load new firmware"; in the application `d` means
"read changed values". termio-log must never send anything while the logger might be in the
bootloader, and never send `U`.

## 7. Safety rules for a unit not seen before

Read-only first, like the Modbus dump-before-write routine:

1. Allowed: `c`, `a`, `d`, `x`, `X`, `f`. Save every reply as test data (`testdata/`):
   `termiolog dump` or Service → XML logger dump send only these and write one JSON file
   (`termiolog-xml-dump` v1: the FT260's UART settings read back, then per command the reply's
   bytes in base64, its text, the time it took and what our parsers made of it).
2. Then single writes with a read-back: `s` for the name, the clock, one threshold.
3. Only then `R`, `S`, `A`, `B`.
4. **Never** in tests: `D`, `e` (`DELETE`), `v` (service mode), `F` (debug test file), `U`, `?`,
   `r`, anything while the button is held at power-on. The one exception is the app's own
   erase, after a dump and a download; only it sends `D` / `e`.

## Unknowns

On our two units:

- Circular reaching into a recording of several records; the low-battery flag and `B`; the power-on
  trigger (`hardware-checks.md` § 3).
- `always_on`, `valtype`, and why LogSoft writes `devon = f` before `S`.
- What `v` (service mode) enables and how to leave it.
- Calibration `x0` / `x1`: offset and gain, or two reference points?

Other models and firmware:

- Whether they give the same tree, limits and replies (TERMIO-1, -15, -31, TERMIOPLUS-E), what `x` returns
  where it exists, and whether `D` (firmware below 1.42) works as LogSoft has it.
- How to tell the model: our TERMIOPLUS and Termio-2 both say `TPlogA1`.
- Which hardware revisions of TERMIO-15 / TERMIOPLUS are XML and which Modbus.
- How often they measure (the TERMIO-1 2 × per second by its manual).
- The "external USB reader" of the older XML loggers: FT232 (`"Logger"` description, D2XX) or
  FT260? LogSoft supports both. An FT232 reader is a serial port, not HID, so WebHID cannot open
  it (Web Serial could).
