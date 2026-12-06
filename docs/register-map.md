# TermioLog HAL — Register Map

Holding registers (function 3 to read, 6/16 to write). All addresses are **word** addresses,
all words big-endian. Derived from the reference app's `CPar*` classes
(`~/Downloads/TempLogger/TermoLogger/CPar*.cs`). Addresses marked ✅ were seen in the live
29-register dump; others are from source and should be re-verified against hardware before
relying on a write.

## Config block 1 — read 29 regs from address 0 (`FF 03 0000 001D`)

| Reg(s) | Name                     | Type / encoding | Notes |
|--------|--------------------------|-----------------|-------|
| 0      | Logger state / flags     | word; bits in **low byte**: bit0–1 start-mode, bit2 logging on, bit3 wrap-around. **High byte: latched alarm arrows** (verified 2026-12-04): bit 10 `0x0400` = ↑ went above max, bit 9 `0x0200` = ↓ went below min. Set when the live temperature is outside a threshold — also while **not** recording; checked periodically (re-latched ~1 min after a reset, not instantly). Stay set when the temperature comes back. Cleared by starting a new recording, or by writing reg 0 with the high byte cleared and the low byte unchanged (fn 16; verified, nothing else changed) — `alarms reset`. Vendor app never reads or clears them; we show them in `info`/`live`/`alarms get` | ✅ also the base for `StartLog`, `Logging`, `WrapArround` reads |
| 1      | Clock: year              | `ushort` year | ✅ |
| 1(+1)..4 | Clock: date & time     | reg1=year, reg2=`MakeWord(month, day)`, reg3=`MakeWord(hour, minute)`, reg4=`MakeWord(second, _)` | ✅ clock parameter spans regs **1–4** |
| 5–8    | Recording start date/time | same layout as clock (year, mon/day, hr/min, sec) | start of registration |
| 9–10   | **Logging interval** (write frequency) | double word; `seconds = uint32 >> 8`; encode `uint32 = totalSeconds << 8` (hi→reg9, lo→reg10) | ✅ resolved — see below |
| 11–12  | Write index (records stored) | double word, packed (see `CWriteIndex`) | **total samples on the device** = fill level |
| 13–14  | Read index (record to read) | double word, packed: see `CReadIndex` | set to `1` to start a full download |
| 15–16  | Live temperature / humidity | double word; temp = `(word0 >> 1)` BCD-ish, hum = `(long >> 4) & 0x1FFF` | ✅ decode via `Decode_TempHum` |
| 17     | Device type              | word | vendor shows it as `"X4"` hex; **high byte `0x02` (`0x02xx`) = temp + humidity**, anything else = temp-only (only use in vendor app besides display/file header). **Verified on hardware: this unit reads `0x0310` → temp-only** |
| 18–19  | Lower threshold (temp/hum) | double word, temp+hum packed (like live reading) | alarm min |
| 20–21  | Upper threshold (temp/hum) | double word, temp+hum packed | alarm max |

**Humidity thresholds** (checked in the decompiled vendor app, 2026-12-06): they exist.
`CParMinHum` / `CParMaxHum` are the humidity field of regs 18–19 / 20–21 ("Wilgotność. Dolny /
Górny próg"); a write rewrites the whole double word, keeping the temperature threshold
(`CParTempHumBase.WriteToPLC(fTemp, fNewHum)`). Like the temperature ones they are enabled only on
humidity models (`GM.bIsHum`) and locked while recording, and they go into the saved file's
header (`LoggerFile.fAlarmMinHum/MaxHum`). The edit dialogs allow 0–100 %RH for the upper and
(apparently a vendor slip) −500–500 for the lower; we use 0–100 for both. The vendor chart draws
no threshold lines for either series. Unknown: whether the firmware's ↑/↓ arrows (reg 0 bits 9/10)
also latch on humidity.
| 22     | Firmware version         | word | factory / display |
| 23     | Battery status / log counter base | word | `CParBatteryStatus` & `CParLogCounter` both read @23. **Battery % = high byte** (verified: 0x6400 = 100 % on device display) |
| 25–27  | Production date          | BCD bytes: year = `MakeWord(r25.Lo, r26.Hi)` (4 digits), month = r26.Lo, day = r27.Hi | ✅ `Codec.DecodeProductionDate`; this unit = 2019-03-13. **Note:** r25.Hi changed `0x03` → `0x13` after several record start/stops on 2026-12-04 — not part of the date; meaning unknown |
| 28     | Activation status        | word; **`0x55AA` (21930) = NOT activated**, anything else = activated | ✅ (`AA 55` appears near end of dump) |

### Temp/Humidity packing (regs 15–16, 18–21)

Two 16-bit words form one 32-bit value (`MakeLong(word0, word1)`):

- **Temperature** = decode `(word0 >> 1)`.
- **Humidity**    = decode `((long >> 4) & 0x1FFF)`.
- `Decode_TempHum(int)`: nibble-packed BCD — `d0/10 + d1 + d2*10 + (top2bits)*100`, with a
  sign bit; i.e. up to ±399.9 with one decimal. See `Gl.Decode_TempHum` /
  `CParTempHumBase.SP_BCDToDecimal`.

## Config block 2 — read 90 regs from address 256 (`FF 03 0100 005A`)

| Reg(s)  | Name              | Type / encoding | Notes |
|---------|-------------------|-----------------|-------|
| 256–277 | Logger name       | 22 words = 44 bytes UTF-8 (`HiByte` then `LoByte` per word) | written in 4-word chunks (regs 256, 260, 264, 268, 272, +2) |
| 280–282 | Serial number     | words | provenance |
| 283–284 | Activation date   | BCD bytes: year = `r283.Lo + 0x2000` (two-digit year → 20yy), month = r284.Hi, day = r284.Lo | ✅ `Codec.DecodeActivationDate`; this unit = 2019-03-13 |
| 289–290.Hi | Firmware copy of the write index | same packed value as regs 11–12 (seen `0028 CB..` → `0000 03..` after a new recording) | read-only, informational |
| 295.Lo–299 | Firmware copy of thresholds | byte stream starting at reg 295's **low byte** = regs 18–21 (shifted by one byte). Updated by the firmware when thresholds are written (verified 2026-12-04: 1/9 °C → `00 20 00 00 01 20 00 00`, and back). Regs 290.Lo–295.Lo hold a copy of the logging config: start time (8 bytes = regs 5–8) and interval (3 bytes = regs 9–10 without the high byte). **It follows the current settings, not the recording** (verified 2026-12-05: a 1-min recording of 1,106 samples, interval then changed to 2 min → the copy reads 120 s; no register holds 60 s; repeated with a 13-s recording of 12 samples, then interval set to 1 min → the copy went `0D` → `3C` at once, `0D` nowhere in regs 0–28 or 256–345). So the logger does **not** keep the interval a recording was made with | read-only, informational |
| 300     | Temp calibration offset  | word; value = `(Lo − 128) / 10` (signed tenths, +128 bias), Hi byte not part of it and **kept on write**; **Lo `0xFF` = not set** (erased; this unit reads `0xFFFF`). Vendor range ±10. **Verified 2026-12-04:** vendor app wrote −0.5 → we read `0xFF7B` = −0.5 (Hi kept). Vendor app shows an empty box for `0xFF`. `calibrate save --unset` writes Lo `0xFF` back | service — hidden "Korekta" tab (Ctrl+Shift+S); written with fn 16 |
| 301     | Humidity calibration offset | word; same encoding as reg 300 | service; humidity models only |

## Control registers (write single, function 6)

| Reg | Name              | Write value | Effect |
|-----|-------------------|-------------|--------|
| 80  | Start-mode bit 0  | `startMode & 1` | part of start-on-button vs immediate |
| 81  | Start-mode bit 1  | `startMode & 2` | " |
| 82  | Logging on/off    | `1` = start logging now, `0` = stop now | start only works in start mode 1 (from computer) |
| 83  | Wrap-around       | `1` = overwrite oldest when full, `0` = stop when full | |

> Start mode (`CParStartLog`) is a 2-bit field (`& 3`); mapping in "Start mode" below.

## Writing the clock (set device time)

```
reg1 = year
reg2 = MakeWord(month, day)
reg3 = MakeWord(hour, minute)
reg4 = MakeWord(second, <preserve existing low byte>)
```

Write regs 1–4 with function 16 (write multiple). To set the **recording start time**, write
the same layout to regs 5–8.

## Writing the name (set device name)

UTF-8 encode the string, pack two bytes per word (`MakeWord(high, low)`), into 22 words, pad
with zeros, and write to regs 256.. in chunks (the reference writes 4 words at a time, final
chunk 2 words).

## Logging interval (set recording interval) — RESOLVED

Parameter `CWriteFrequency` at **regs 9–10** (double word):

- **Decode:** `seconds = uint32Value >> 8;  interval = TimeSpan.FromSeconds(seconds)`.
- **Encode:** `uint32 = (uint)interval.TotalSeconds << 8;  reg9 = HiWord(uint32); reg10 = LoWord(uint32)`
  then write regs 9–10 with function 16.
- The UI edits it as days/hours/minutes/seconds (`FormTimeDuration`), max 99 days.

## Start mode (regs 80/81) — RESOLVED

2-bit field, written as two single-register writes: `reg80 = mode & 1`, `reg81 = mode & 2`.
From the UI radio labels (`FormStartRegistration` / MainForm):

| mode | meaning |
|------|---------|
| 0    | **Start with the physical button on the logger** — "Przyciskiem na loggerze" (`radioButton0`) |
| 1    | **Start directly from the computer** — "Bezpośrednio z komputera" (`radioButton1`; MainForm shows the Start button only in this mode) |
| 2    | **Start at a scheduled time** — "O ustalonym czasie" (uses the start date/time at regs 5–8) |

> Corrected 2026-12-04 (the table previously had 0/1/2 as computer/scheduled/button). Verified
> on hardware: in Button mode (0) the device ignores reg 82 = 1; `log start` therefore switches
> to mode 1 first. This unit was found in mode 2 (scheduled, start 2025-08-31 09:00).

## Wrap-around (reg 83) — RESOLVED

| value | UI label | meaning |
|-------|----------|---------|
| 1 | "Rejestruj od początku" | overwrite oldest when memory full (keep recording) |
| 0 | "Zakończ logowanie" | stop logging when memory full |

## Erasing data (remove data from device) — NOT A DISCRETE COMMAND

**There is no erase/clear/format command in the reference app** — no button, menu, or register
write for it. The stored-record count (write index, regs 11–12) resets when a **new
registration run is started/activated** on the device, and old data is overwritten according
to the wrap-around setting. So "remove data" is achieved indirectly by:

- starting a fresh logging run (which resets the write index / overwrites), and/or
- wrap-around = overwrite-oldest.

If a true one-shot erase is required, it would need a firmware command this app does not use —
treat it as **unsupported / needs vendor confirmation** rather than guessing a destructive
register write.

## Downloading data (get data from device)

Verified on hardware 2026-12-04 (mirrors the vendor `LogsManager`):

1. Read the stored count = write index (regs 11–12, packed) and the start time (regs 5–8).
2. Write `readIndex (regs 13–14) = 1` (packed; keep reg 14's low byte as read).
3. Repeatedly **read reg 144 with register count 0**. The device chooses the batch size:
   **62 records (248 data bytes)** per reply on the tested unit, ~730 ms before the first byte
   and ~1 s per batch in total (full 10443-sample memory ≈ 3 min; the vendor app is as slow).
4. The device **advances readIndex by itself** after each batch (1 → 63 → 125 …). Therefore a
   failed batch must not be resent blindly (it may have been served with the reply lost):
   re-seek `readIndex = samplesSoFar + 1` and read again (= vendor "resume").
5. Stop once `samplesSoFar >= writeIndex`; drop extra records in the last batch.
   **Partial download** (web app): the same seek to any `readIndex = N` starts the stream at
   sample N, and stopping early leaves the rest unread. The time range maps to positions with the
   timestamp rule below. Starting mid-way is the resume's seek, verified on hardware 2026-12-04;
   a fresh seek straight to N is not separately checked on hardware yet.
6. Record = 2 words: `temp = Decode(w0 >> 1)`, `hum = Decode((MakeLong(w0, w1) >> 4) & 0x1FFF)`.
   Timestamp = start time (regs 5–8) + interval × (index − 1), as the vendor app does.
   The logger stores only the readings, and keeps no copy of the interval or start a recording was
   made with (see regs 290–295). If either is changed after recording, the computed times are
   wrong — in the vendor app too, which only locks these settings while recording.

## Erasing data (remove data from device) — NOT A DISCRETE COMMAND

**There is no erase/clear/format command in the reference app** — no button, menu, or register
write for it. The stored-record count (write index, regs 11–12) resets when a **new
registration run is started/activated** on the device, and old data is overwritten according
to the wrap-around setting. So "remove data" is achieved indirectly by:

- starting a fresh logging run (which resets the write index / overwrites), and/or
- wrap-around = overwrite-oldest.

If a true one-shot erase is required, it would need a firmware command this app does not use —
treat it as **unsupported / needs vendor confirmation** rather than guessing a destructive
register write.

## Downloading data (get data from device)

1. Read config blocks 1 & 2 (need name, type, serial, start time, interval, thresholds to
   build the file header).
2. `readIndex (regs 13–14) = 1` to rewind to the first record.
3. Repeatedly issue **read regs from address 144** (`"Logs"` stream). Each response carries a
   batch of log records; decode and append until `recordsRead >= totalRecords`
   (total comes from the write/record index). Resume is supported by setting readIndex to
   `lastRead + 1`.
4. Record decoding: `LogsManager.DecodeLogs(ushort[])` turns the word stream into
   timestamped temp/hum samples spaced by the logging interval from the start time.

## Erasing data (remove data from device)

Tied to the **activation** path (reg 28 magic `0x55AA`) and/or a reset — the reference UI
performs erase as part of (re)activating a logging run, which resets the record index. Treat
erase as: stop logging (reg 82 = 0), then perform the activation/reset sequence that zeroes
the record count. **Verify this sequence carefully on hardware** before shipping it — it is
the one destructive operation.

## Logging interval

Resolved above — regs 9–10, `seconds = uint32 >> 8`.

## Full register scan (2026-12-04) — unmapped registers; display min/max not readable

A read-only scan (function 3 only) of addresses 0–65535 on the real logger (serial
000033651903, temp-only, firmware 0x011E), four reads over ~10 minutes with the temperature
moving 22.3 → 22.6 → 22.5 °C.

**Readable areas:** 0–56, 256–380, 504–511, and 65520–65535. The last area reads all zeros
(probably the address counter running past the end); everything else times out. The vendor app
only reads 0–28, 256–345 and the sample stream.

**The min/max on the logger's display cannot be read over USB.** With the display showing
min 22.0 / max 22.5, and later max 22.6 while the live value was 22.5, no register held 22.0 or
22.6 as packed BCD, as live-reading BCD (`<< 1`), as binary tenths, or at any byte offset. The
vendor app never shows it either. The apps show the min/max of the downloaded samples instead.

Unmapped registers (none used by the vendor app; meanings are guesses):

| Reg | Seen | Notes |
|-----|------|-------|
| 24 | `0x0033` constant | packed BCD 3.3; maybe a supply voltage or a low-battery limit (V). Unconfirmed |
| 50 | `0x0033` constant | same value as reg 24 |
| 55 | `0x0037` constant | packed BCD 3.7; maybe the battery voltage (a fresh 3.6 V lithium cell reads ~3.7 V). Unconfirmed: watch for it falling over weeks |
| 42–43 | `0x0166` → `0x016B` → `0x0169` | always equal; follows the temperature (+5 counts for +0.3 °C): probably the raw sensor/ADC value. While recording at 10 s it changed at every saved sample (2026-12-05), so the logger also measures when it saves |
| 46 | `0x0900` → `0x0880` → … → `0x0830` | fell steadily as the logger cooled from a hand (2026-12-05, recording at 10 s); probably a temperature in another encoding. Unconfirmed |
| 37 (high byte) | `0x1E00` → `0x0100`, once a second | **seconds to the next measurement** (verified 2026-12-05): counts down 30 → 1, reloads to 30 (0x1E), and the live reading (regs 15–16) changes in that same second. This is why the live value only updates every 30 s; the 30 is the reload value, no register sets it. Same at a 1-s and a 2-min logging interval. **Stops while recording** (held at `0x0E00` at a 10-s interval): then the logger measures only at each saved sample (reg 36) |
| 36 (high byte) | `0x0A00` → `0x0100` while recording | **seconds to the next saved sample** (verified 2026-12-05, recording at a 10-s interval): counts down 10 → 1, reloads to the interval, and the write index (regs 11–12) goes up by one in that second. Holds its last value when not recording. Not checked how intervals over 255 s are held (only the high byte moved) |
| 45 | `0x0030` → `0x0020` | changed at a measurement and then held (2026-12-05); listed as constant on 2026-12-04. Unknown |
| 30, 31, 40, 47, 49, 51 | change between reads | do not follow the temperature; counters or timers |
| 29, 32–35, 38, 39, 41, 44, 48, 52–54, 56 | constant | unknown |
| 278–279, 285–288, 291–294 | constant | unknown (block 2) |
| 302–380, 504–511 | `0xFFFF` | empty |

## Still-to-verify list

- **Erase / reset**: no discrete erase command exists in the reference app (see above). If the
  product genuinely needs standalone erase, confirm the firmware command with the vendor —
  do not invent a destructive register write.
- Precise semantics of the **activation** magic (`0x55AA` at reg 28) if an (re)activation flow
  is ever added — the reference app only *reads* it as a status, never writes it.
- Whether humidity is present (`GM.bIsHum`) — depends on model (per-production).
