# TermioLog HAL — Register Map

Everything known about the logger's Modbus registers (its "memory" as seen over USB): what each
address holds, how it is encoded, and how to read or change it. The wire protocol (HID framing,
Modbus RTU, CRC) is in `protocol.md`. The addresses in code are `Reg.cs` and `web/src/hal/reg.ts`,
which must match this file.

Sources: the decompiled vendor app (`~/Downloads/TempLogger/TermoLogger/CPar*.cs`,
`LogsManager`, `Gl.cs`), a read-only scan of the whole address space, and tests on the real
logger (TERMIO 15, serial `000033651903`, device type `0x0310`, firmware `0x011E`, temp-only).

Legend in the tables:

- ✅ **verified** on hardware;
- 📖 **vendor app**: taken from the decompiled source, not separately checked;
- ❓ **guess**: seen in the scan, meaning not known.

## Conventions

- All addresses are **word** (16-bit register) addresses, decimal unless written `0x…`.
- Words are big-endian. "Hi" / "Lo" = the high / low byte of a word.
- A "double word" is two registers, the first one high: `u32 = (reg[n] << 16) | reg[n+1]`.
- Functions: **3** read holding registers, **6** write one register, **16** write several.
- **At most 4 registers per function-16 write**; longer frames are ignored by the firmware
  (`ModbusClient` splits them).
- The vendor app reads everything in two blocks: **0–28** (29 regs, `FF 03 0000 001D`) and
  **256–345** (90 regs, `FF 03 0100 005A`), and re-reads block 1 every 2 s while connected.

## Memory map

Result of the full scan (function 3 only, addresses 0–65535, 2026-12-04):

| Addresses | What | Used by the vendor app |
|---|---|---|
| 0–28 | Config block 1: state, clock, recording settings, indexes, live value, thresholds, device info | yes (read every 2 s) |
| 29–56 | Status, timers, raw sensor values. Every register reads on its own, but **multi-register reads must end at reg 42 or before**: 29–42 works, 29–43 and even 55–56 are refused with exception 2 (2026-12-07) | no |
| 80–83 | Control registers (write only, function 6); not in the readable areas | yes (write) |
| 144 | Sample stream (special read, see "Downloading samples") | yes |
| 256–345 | Config block 2: name, serial, activation date, firmware copies, calibration | yes |
| 346–380 | Readable, `0xFFFF` (302–380 all read `0xFFFF`) | no |
| 504–511 | Readable, `0xFFFF` | no |
| 65520–65535 | Readable, all zeros (probably the address counter running past the end) | no |
| everything else | No data. A multi-register read is refused at once with **Modbus exception 2** (illegal address; diagnostics dump 2026-12-07: all 105 8-register probes of 0–1023). The 2026-12-04 scan recorded no reply (timeout) | — |

The stored samples are not in this address space. They are only reachable through the stream at
reg 144.

## Config block 1 — regs 0–28

| Reg | Name | Encoding | Status | Notes |
|---|---|---|---|---|
| 0 | State / flags | Lo byte: bits 0–1 start mode, bit 2 (`0x0004`) recording, bit 3 wrap-around. Hi byte: latched alarm arrows: bit 9 (`0x0200`) ↓ went below min, bit 10 (`0x0400`) ↑ went above max (temperature); humidity models: bit 11 (`0x0800`) humidity ↓, bit 12 (`0x1000`) humidity ↑ | ✅ | Arrows: see "Alarm flags" below. Writable (fn 16) to clear the arrows |
| 1 | Clock: year | `ushort` year (e.g. `0x07EA` = 2026) | ✅ | Clock spans regs 1–4, see "Date and time" |
| 2 | Clock: month, day | Hi = month, Lo = day (binary, not BCD) | ✅ | |
| 3 | Clock: hour, minute | Hi = hour, Lo = minute | ✅ | |
| 4 | Clock: second | Hi = second, Lo = unknown | ✅ | termio-log writes Lo = 0 |
| 5–8 | Recording start date/time | Same layout as regs 1–4 | ✅ | Start time of the recording; also the scheduled start in start mode 2. Sample timestamps are computed from it |
| 9–10 | Logging interval | Double word, `seconds = u32 >> 8` (reg 10's Lo byte not used) | ✅ | 1 s … 2²⁴−1 s. Vendor UI allows up to 99 days |
| 11–12 | Write index | Packed 24-bit index (see "Packed index") | ✅ | **Number of stored samples.** Reset to 0 when a new recording starts |
| 13–14 | Read index | Packed 24-bit index; reg 14's Lo byte is kept on write | ✅ | Download pointer, 1-based. The logger advances it after each stream batch |
| 15–16 | Live temperature / humidity | Temp/hum pair (see "Temperature and humidity") | ✅ | Updated only when the logger measures (see "Timers") |
| 17 | Device type | word | ✅ | Hi byte `0x02` = temperature + humidity model, anything else temp-only. This unit `0x0310`. Also selects the memory size (`DeviceCapacity`) |
| 18–19 | Lower threshold | Temp/hum pair | ✅ temp, 📖 hum | Temp min in the temperature field, humidity min in the humidity field |
| 20–21 | Upper threshold | Temp/hum pair | ✅ temp, 📖 hum | Temp max and humidity max |
| 22 | Firmware version | word | ✅ | This unit `0x011E` |
| 23 | Battery | Hi byte = percent | ✅ | `0x6400` = 100 %, matches the display. The vendor app also reads a "log counter" (`CParLogCounter`) at this address; its meaning is unknown |
| 24 | ? | `0x0033`, constant | ❓ | Packed BCD 3.3; maybe a supply voltage or low-battery limit (V). Not read by the vendor app |
| 25 | Production date, part 1 | Hi = ?, Lo = BCD year (high two digits) | ✅ | Hi changed `0x03` → `0x13` after several start/stops (2026-12-04), and `0x00` → `0x06` on the TERMIOPLUS during a session of writes and two recordings (2026-12-09); not part of the date, meaning unknown |
| 26 | Production date, part 2 | Hi = BCD year (low two digits), Lo = BCD month | ✅ | Year = BCD of `MakeWord(r25.Lo, r26.Hi)` |
| 27 | Production date, part 3 | Hi = BCD day, Lo = ? | ✅ | This unit = 2019-03-13 (`Codec.DecodeProductionDate`) |
| 28 | Activation status | `0x55AA` = **not** activated, anything else = activated | 📖 | This unit reads `0xAA55` (activated). The vendor app only reads it |

### Alarm flags (reg 0, Hi byte)

The ↑/↓ arrows on the display (verified 2026-12-04):

- Set when the live temperature is outside a threshold, also while **not** recording. Checked
  periodically: after a reset they come back about a minute later, not at once.
- Stay set when the temperature comes back inside the limits.
- Cleared by starting a new recording, or by writing reg 0 with the Hi byte cleared and the Lo
  byte unchanged (function 16; nothing else changes) — `alarms reset`. termio-log refuses this
  while recording.
- The vendor app never reads or clears them; termio-log shows them in `info`, `live` and
  `alarms get`.
- **Humidity has its own pair** (TERMIOPLUS, 2026-12-09): bit 11 (`0x0800`) = humidity went below
  its min, bit 12 (`0x1000`) = above its max, latched the same way and cleared by the same reset.
  Found by setting humidity max 40 % at 52 %RH (reg 0 → `0x1000`, temperature arrows clear) and
  humidity min 70 % at 50 %RH (→ `0x0800`). termio-log shows them as humidity arrows.

## Status and timers — regs 29–56

Found in the scan; none are read by the vendor app. Reading all 28 at once (regs 29–56) is
refused with Modbus exception 2, yet each of the 28 reads fine on its own (verified 2026-12-07,
two diagnostics dumps, each reading the block twice). So no single register is the problem: the
firmware refuses that block size or range here, while 29 registers from 0 and 90 from 256 work.

The diagnostics limit search (2026-12-07) narrowed it down:

| Read | Result |
|---|---|
| 29–42 (14 regs) | ✅ |
| 29–43, 29–45, 29–49 | exception 2 |
| 43–56, 50–56, 53–56, 55–56 | exception 2 |

So a multi-register read here must end at reg 42 or before; regs 43–56 answer only single-register
reads (at least when the read runs to 56). To read the whole area: 29–42 as one block, then 43–56
one at a time. termio-log reads regs 35–36 together and 37 singly, so it is not affected.

| Reg | Seen | Status | Meaning |
|---|---|---|---|
| 35–36 | `0x0A00` → `0x0100` in reg 36 while recording | ✅ | **Seconds to the next saved sample** (2026-12-05, 10-s interval): counts down 10 → 1, reloads to the interval, and the write index goes up by one in that second. Holds its last value when not recording. One 32-bit value, seconds << 8, as the interval (TERMIO 15, 2026-12-18, 5-min interval: `0001 2C00` = 300, then down through `0000 FD00` = 253). `Reg.SampleCountdown` (web) |
| 37 (Hi byte) | `0x1E00` → `0x0100`, once a second | ✅ | **Seconds to the next measurement** when not recording (2026-12-05): counts down 30 → 1, reloads to 30, and regs 15–16 change in that second. Same at a 1-s and a 2-min interval; no register sets the 30. **While recording at up to 30 s it stops** (the logger measures only when it saves a sample); **at 31 s or more it counts 15 → 1**: a measurement every 15 s, between samples too (TERMIO 15, 2026-12-18: stopped at 15, 16, 20 and 30 s, running at 31, 35, 45, 59, 60 and 300 s). `Reg.MeasureCountdown` (web) |
| 42, 43 | `0x0166` → `0x016B` → `0x0169` | ❓ | Always equal; follow the temperature (+5 counts for +0.3 °C): probably the raw sensor/ADC value. They change at a measurement, also between saved samples (2026-12-18) |
| 45 | `0x0030` → `0x0020` | ❓ | Changed at a measurement and then held (2026-12-05); constant on 2026-12-04 |
| 46 | `0x0900` → `0x0880` → … → `0x0830` | ❓ | Fell steadily as the logger cooled from a hand: probably a temperature in another encoding |
| 50 | `0x0033`, constant | ❓ | Same value as reg 24 |
| 55 | `0x0037`, constant | ❓ | Packed BCD 3.7; maybe the battery voltage (a fresh 3.6 V lithium cell reads ~3.7 V). Watch for it falling over weeks |
| 30, 31, 40, 47, 49, 51 | change between reads | ❓ | Do not follow the temperature; counters or timers |
| 29, 32–34, 38, 39, 41, 44, 48, 52–54, 56 | constant | ❓ | Unknown |

**The display's MIN/MAX cannot be read over USB.** Confirmed on the TERMIOPLUS too (2026-12-09): its
min/max of 22.6 / 23.2 °C and 48.2 / 56.6 %RH were in no readable register, in any of the encodings
below. Nor do the other standard read functions help: functions 1, 2, 4 (coils, discrete inputs,
input registers) and 17 (report server ID) get no reply at all, even at addresses function 3
reads; the firmware answers only 3, 6 and 16. The rest of this paragraph is the TERMIO 15 check. With the display showing min 22.0 / max 22.5
(later max 22.6 while live was 22.5), no register held those values as packed BCD, as the live
encoding (`<< 1`), as binary tenths, or at any byte offset. The vendor app does not show them
either; both apps show the min/max of the downloaded samples instead.

## Control registers — regs 80–83

Write only, function 6, one register per write. They do not answer reads; their current state is
in reg 0's Lo byte.

| Reg | Name | Write | Status | Effect |
|---|---|---|---|---|
| 80 | Start mode bit 0 | `mode & 1` | ✅ | Start mode is written as two single writes. A write to 80 or 81 also **ends a running recording**, however it started, even when it writes the mode already set (TERMIO 15, 2026-12-17) |
| 81 | Start mode bit 1 | `mode & 2` | ✅ | |
| 82 | Recording on/off | `1` = start now, `0` = stop now | ✅ | Start works only in start mode 1; in mode 0 the logger ignores it. `log start` switches to mode 1 first. `0` stops only in mode 1: a recording started by the button runs on (TERMIO 15, 2026-12-17), so the app stops by rewriting the start mode |
| 83 | Wrap-around | `1` = start over from empty when full ("Rejestruj od początku", record from the beginning; see below), `0` = stop when full ("Zakończ logowanie") | ✅ | |

Start modes (reg 0 bits 0–1, `CParStartLog`), from the vendor UI labels:

| Mode | Meaning |
|---|---|
| 0 | Start with the button on the logger — "Przyciskiem na loggerze" |
| 1 | Start from the computer — "Bezpośrednio z komputera" (the vendor app shows Start only in this mode) |
| 2 | Start at a set time — "O ustalonym czasie" (uses regs 5–8) |

This unit was found in mode 2 (start 2025-08-31 09:00).

## Sample stream — reg 144

Not a normal register: **read reg 144 with register count 0** and the logger replies with a batch
of stored samples starting at the read index (regs 13–14). See "Downloading samples".

## Config block 2 — regs 256–345

| Reg | Name | Encoding | Status | Notes |
|---|---|---|---|---|
| 256–277 | Logger name | 22 words = 44 bytes UTF-8, Hi byte first in each word, zero-padded | ✅ | Written in chunks of 4+4+4+4+4+2 words |
| 278 | ? | `0x2000`, constant | ❓ | |
| 279 | Copy of the device type | Same word as reg 17 | ✅ | This unit `0x0310` (diagnostics dump 2026-12-07). Read only as far as known; termio-log reads reg 17 |
| 280–282 | Serial number | 3 words, shown as 12 hex digits (`X4` each) | ✅ | This unit `000033651903` |
| 283 | Activation date, part 1 | Lo = BCD two-digit year (20yy) | ✅ | |
| 284 | Activation date, part 2 | Hi = BCD month, Lo = BCD day | ✅ | This unit = 2019-03-13 (`Codec.DecodeActivationDate`) |
| 285–288 | ? | constant | ❓ | |
| 289–290 (Hi) | Copy of the write index | Same packed bytes as regs 11–12 | ✅ | Seen `0028 CB..` → `0000 03..` after a new recording. Read only |
| 290 (Lo)–295 (Lo) | Copy of the recording settings | 8 bytes = regs 5–8 (start time), then 3 bytes = regs 9–10 without the top byte (interval) | ✅ | **Follows the current settings, not the recording** (see below). Read only |
| 295 (Lo)–299 | Copy of the thresholds | 8 bytes = regs 18–21, shifted by one byte | ✅ | Updated by the firmware when thresholds are written (1/9 °C → `00 20 00 00 01 20 00 00`, and back). Read only |
| 291–294 | (inside the copies above) | | | Listed as "constant" in the scan |
| 300 | Temperature calibration offset | Lo byte: `(Lo − 128) / 10`; Lo `0xFF` = not set; Hi byte kept on write | ✅ | ±10 in 0.1 steps. Service feature (vendor "Korekta" tab, Ctrl+Shift+S). Written with fn 16 |
| 301 | Humidity calibration offset | Same as reg 300 | ✅ | Humidity models only. Written and read back on the TERMIOPLUS (+2.0 → `0xFF94`, 2026-12-09); see the note on offsets below |
| 302–345 | — | `0xFFFF` | ✅ | Empty |

**The logger does not keep the interval a recording was made with** (verified 2026-12-05). A 1-min
recording of 1,106 samples, then the interval changed to 2 min: the copy reads 120 s and no
register holds 60 s. Repeated with a 13-s recording of 12 samples, then the interval set to 1 min:
the copy went `0D` → `3C` at once, and `0D` was nowhere in regs 0–28 or 256–345.

## Encodings

### Date and time (regs 1–4, 5–8)

```
reg[n]   = year
reg[n+1] = MakeWord(month, day)
reg[n+2] = MakeWord(hour, minute)
reg[n+3] = MakeWord(second, ?)     // Lo byte unknown; termio-log writes 0
```

Binary values, not BCD. Write all four registers with function 16.

### Interval (regs 9–10)

- Decode: `seconds = MakeLong(reg9, reg10) >> 8`.
- Encode: `u32 = seconds << 8; reg9 = HiWord(u32); reg10 = LoWord(u32)`, function 16.

### Packed index (regs 11–12, 13–14)

A 24-bit value in the top three bytes of the pair:

```
index = (reg[n].Hi << 16) | (reg[n].Lo << 8) | reg[n+1].Hi
```

To write: `reg[n] = MakeWord(index >> 16, (index >> 8) & 0xFF)`,
`reg[n+1] = MakeWord(index & 0xFF, <current Lo byte of reg[n+1]>)` (read it first, like the vendor
`CReadIndex.WriteToPLC`).

### Temperature and humidity (regs 15–16, 18–21, stored samples)

A pair of words → `u32 = MakeLong(w0, w1)`:

- **Temperature** = `DecodeTempHum(w0 >> 1)` (the top 15 bits).
- **Humidity** = `DecodeTempHum((u32 >> 4) & 0x1FFF)` (13 bits).

`DecodeTempHum` (vendor `Gl.Decode_TempHum`) reads nibbles from the bottom:
`d0 / 10 + d1 + d2 × 10 + (bits 12–13) × 100`, bit 14 = minus sign. One decimal, range ±399.9.
Example: `0x0245` → 24.5. The encoder (`Codec.EncodeTempHumPair`) packs
`(temp << 17) | ((hum & 0x1FFF) << 4)`.

Thresholds use the same pair: the temperature threshold and the humidity threshold share one
double word, so writing one rewrites both (the vendor `CParTempHumBase.WriteToPLC(fTemp, fNewHum)`
keeps the other one). Vendor limits: temperature −99 … 200 °C (edit box only), humidity 0–100 %RH
(upper) and −500 … 500 (lower, apparently a slip). termio-log uses −100 … 300 °C and 0–100 %RH.
The vendor app enables humidity thresholds only on humidity models and locks all thresholds while
recording.

### BCD dates (regs 25–27, 283–284)

Packed BCD, one byte = two digits (`0x19` = 19). See the tables above for which byte is which.

### Calibration offset (regs 300, 301)

`offset = (Lo − 128) / 10`. Lo `0xFF` (erased memory) = not set; the vendor app shows an empty box
for it. Encode: `Lo = round(offset × 10 + 128)`, keep the Hi byte. Verified: the vendor app wrote
−0.5 → `0xFF7B`. `calibrate save --unset` writes Lo `0xFF` back.

**No effect on the readings** (TERMIOPLUS, 2026-12-09): with +2.0, then the maximum +10.0, in
both regs, the live reading (regs 15–16), the samples of a new recording and the display all kept
the plain value (23.7 °C / 47 %RH, not 33.7 / 57) over several measurements, and also after
unplugging and plugging USB back in. Either the firmware ignores these registers or something
else switches them on (e.g. a full power cycle, which the battery prevents); the vendor app only
writes them.

### Battery (reg 23)

`percent = reg23.Hi`.

## Procedures

### Set the clock

Write regs 1–4 (function 16) with the date/time layout above. To set the recording start time
(start mode 2), write the same layout to regs 5–8.

### Set the name

UTF-8 encode, pack two bytes per word (Hi first) into 22 words, zero-pad, write to regs 256–277
in chunks of at most 4 words.

### Start, stop, configure recording

1. Interval: regs 9–10, function 16.
2. Start mode: reg 80 = `mode & 1`, reg 81 = `mode & 2` (two function-6 writes).
3. Wrap-around: reg 83.
4. Start now: start mode 1, then reg 82 = 1. Stop: write the start mode the logger already has
   (regs 80 and 81), which ends any recording. Reg 82 = 0 stops only in mode 1, not a recording
   started by the button (TERMIO 15, 2026-12-17).

Starting a new recording resets the write index and clears the alarm arrows.

### Downloading samples

Verified on hardware 2026-12-04; mirrors the vendor `LogsManager`.

1. Read the sample count = write index (regs 11–12) and the start time (regs 5–8).
2. Write read index (regs 13–14) = 1, keeping reg 14's Lo byte.
3. Repeatedly **read reg 144 with count 0**. The logger chooses the batch size: **62 samples
   (248 data bytes)** per reply on the tested unit, ~730 ms to the first byte and ~1 s per batch
   (a full memory of 10,443 samples ≈ 3 min; the vendor app is as slow).
4. The logger **advances the read index itself** (1 → 63 → 125 …). So a failed batch must not be
   resent blindly (it may have been served and the reply lost): seek read index =
   samples so far + 1 and read again (the vendor "resume").
5. Stop when samples so far ≥ write index; drop the extra samples of the last batch.
6. Each sample = 2 words, decoded as a temperature/humidity pair.
   Timestamp = start time + interval × (index − 1), as the vendor app does.

**Partial download** (web app): seeking to read index = N starts the stream at sample N, and
stopping early leaves the rest unread. Starting mid-way is the resume's seek, verified on
hardware; a fresh seek straight to N works too (partial download on a TERMIOPLUS, 2026-12-09).

Samples hold only the readings. Since the logger keeps no copy of the interval or start time a
recording was made with, changing either after recording makes the computed times wrong (in the
vendor app too, which only locks these settings while recording).

### Full memory with wrap-around on

Seen on the TERMIO 15 (2026-12-19, 1 s interval from 22:27:53): after 32,705 s it began a **new
recording**. Regs 5–8 moved to 07:32:58, the write index counted from 1 again, and a read past it
(reg 144, up to index 32,800) got no answer. So everything before is lost, not only the oldest samples.
The new times are right (two warm-ups at known times). The memory held about 32,705 samples, a
little over the stated 32,000. The TERMIOPLUS with docking station is assumed to do the same.

**No known way to the lost samples.** The vendor app has none: it reads samples 1 to the write index,
like us, and calls the setting "record from the beginning". Tried on the same unit (2026-12-19):
the write index (regs 11–12) can be written, but reg 144 ignores it. With 5,000 written it still gave
samples up to 11,810, the real end; with 32,705 it gave none past it. So the logger keeps the end of
the data itself. Whether it erases the old samples or only hides them is not known. The index was put back.

### Full memory with wrap-around off

Seen on the TERMIO 15 (2026-12-19, 1 s interval from 11:19:02): it stopped by itself with **32,703
samples**, again a little over 32,000. Regs 5–8 kept the start, the write index stayed at 32,703,
and the status no longer said recording. All samples were there, from the first. The app counts with the
stated 32,000, so a recording goes on a little longer than it says.

### Erasing data — no such command

The vendor app has no erase/clear/format command, no button or register write for it. The write
index resets when a new recording starts, or at a full memory with wrap-around on (above).
To "remove data", start a new recording. A true erase would need a firmware command the vendor app does not use: treat it as unsupported and do not guess a destructive write.

## Worked example: block 1 dump

The verified reply to `FF 03 0000 001D` from `protocol.md` (2026-12-04), decoded:

| Reg | Raw | Decoded |
|---|---|---|
| 0 | `0602` | Lo `02`: start mode 2, not recording, no wrap. Hi `06`: both arrows (↑ and ↓) latched |
| 1–4 | `07EA 0C04 1008 2400` | Clock 2026-12-04 16:08:36 |
| 5–8 | `07E9 081F 0900 0000` | Start 2025-08-31 09:00:00 |
| 9–10 | `0000 3C00` | `0x3C00 >> 8` = 60 s |
| 11–12 | `0028 CB00` | Write index `0x0028CB` = 10,443 samples |
| 13–14 | `0000 BB00` | Read index `0x0000BB` = 187 (left from an earlier read) |
| 15–16 | `048A 0000` | `0x048A >> 1` = `0x0245` → 24.5 °C; humidity 0 (temp-only) |
| 17 | `0310` | Device type, temp-only |
| 18–19 | `0000 0000` | Lower threshold 0.0 °C |
| 20–21 | `0200 0000` | `0x0200 >> 1` = `0x0100` → upper threshold 10.0 °C |
| 22 | `011E` | Firmware |
| 23 | `6400` | Battery 100 % |
| 24 | `0033` | ? |
| 25–27 | `0320 1903 1300` | Production date 2019-03-13 |
| 28 | `AA55` | Not `0x55AA` → activated |

### TERMIOPLUS block 1 (2026-12-09)

The same read on a temperature + humidity logger, as it came (serial `000050052005`):

| Reg | Raw | Decoded |
|---|---|---|
| 0 | `0600` | Lo `00`: Button start, not recording, stop when full. Hi `06`: temperature ↑ and ↓ latched |
| 1–4 | `07EA 0C09 0913 0F00` | Clock 2026-12-09 09:19:15 |
| 5–8 | `07D7 0C02 0928 3A00` | Start 2007-12-02 09:40:58 (factory value) |
| 9–10 | `0002 5800` | `0x025800 >> 8` = 600 s |
| 11–12 | `0000 0800` | Write index 8 samples |
| 15–16 | `0428 5600` | Pair: temperature `0x0428 >> 1` = `0x0214` → 21.4 °C; humidity bits 4–16 = `0x0560` → 56.0 %RH |
| 17 | `0210` | Device type: humidity model |
| 18–21 | `0000 0000 0A00 9900` | Thresholds 0.0 … 50.0 °C, 0.0 … 99.0 %RH |
| 22 | `011E` | Firmware 286, as the TERMIO 15 |
| 23 | `6400` | Battery 100 % |
| 25–27 | `0020 2005 2000` | Production date 2020-05-20 |
| 28 | `AA55` | Activated |

Block 2 holds the name ` Logger TERMIO  TERMOPRODUKT` (regs 256–277), serial `0000 5005 2005`
(280–282) and activation date `2020 0520` → 2020-05-20 (283–284). The readable areas are the same
as on the TERMIO 15: 0–56, 256–380 and 511.

## Open questions

- Regs 43–56: are they refused in every multi-register read (e.g. 43–44), or only in reads that
  run to the end of the area? Seen so far: reads ending at 43, 45, 49 and 56 are refused.
- Reg 278 (`0x2000`).
- Regs 24, 50, 55: voltages? Watch reg 55 over weeks.
- Regs 42–46: raw sensor values; the encoding of reg 46.
- Reg 23 as "log counter" in the vendor app; reg 25 Hi byte; the Lo bytes of regs 4, 10, 12, 14
  and 27.
- Device types (reg 17) and firmware of the other models (TERMIO 1 / 2, TERMIOPLUS-E; the TERMIOPLUS is `0x0210`;
  see `devices.md`).
- Humidity offsets (reg 301, also reg 300): what makes the firmware apply them, if anything (see
  "Calibration offset").
- What clears the low-battery icon on the TERMIOPLUS after a battery change (the manual says
  LogSoft does it; the register is not known).
- Activation (reg 28 `0x55AA`): what writes it. The vendor app only reads it.
