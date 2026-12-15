# Termoprodukt loggers — device reference

What the vendor's user manuals (INSTRUKCJE OBSŁUGI — REJESTRATORY, from
https://termoprodukt.com.pl/termoprodukt-dokumenty) say about each logger model. These are
**datasheet values, not checked on hardware**. Only the TERMIO 15 (device type `0x0310`)
and the TERMIOPLUS (`0x0210`) have been tried with termio-log; both speak the "Logger"
HID/Modbus protocol (`protocol.md`). All four manuals name the same vendor app (LogSoft) and
the same micro-USB download, but that says nothing about the protocol: LogSoft speaks the other,
XML protocol (`xml-protocol.md`), and the TERMIO-1 product page names LogSoft, so the TERMIO 1 /
2 (and probably the TERMIOPLUS-E) are most likely XML loggers, not Modbus. Model-specific differences are the
channels (humidity), capacity and limits.

Sources (local copies, December 2026):
`instrukcja_termio_15_acc.pdf`, `Instrukcja-termio-1-2.pdf`, `instrukcja_TERMIOPLUS.pdf`,
`Instrukcja-obsługi-termioplus-E.pdf` (the last one is dated July 2025).

## Capabilities

| | TERMIO 15 / 15 ACC | TERMIO 1 | TERMIO 2 | TERMIOPLUS | TERMIOPLUS-E |
|---|---|---|---|---|---|
| Channels | temperature | temperature | temperature | temperature + humidity | temperature + humidity |
| Sensor | built-in PT1000 | external PT1000 probe | external PT1000 probe | built-in SHT31 | replaceable SHT31 (model STH-1) |
| Temperature range | −30 … 70 °C | −100 … 300 °C (limited by the probe, see below) | −100 … 300 °C (limited by the probe, see below) | −30 … 70 °C | −30 … 70 °C |
| Humidity range | — | — | — | 0 … 100 %RH | 0 … 100 %RH |
| Resolution (manual) | 0.01 °C | 0.01 °C | 0.01 °C | 0.1 | 0.1 °C |
| Temperature accuracy | ±0.3 °C | ±0.07 … ±0.5 °C, depends on the range (see below) | ±0.07 … ±0.5 °C, depends on the range (see below) | ±0.4 °C from −10 to 40 °C, ±1 °C elsewhere | ±0.3 °C or better from −30 to 70 °C |
| Humidity accuracy | — | — | — | ±2 % from 30 to 70 %, ±5 % elsewhere | ±3 % from 30 to 70 %, ±5 % elsewhere |
| Live value refresh when not recording (manual: "sampling period") | 30 s | 2 per second | 30 s | not stated | 5 s |
| Fastest logging interval ("częstotliwość zapisu") | < 1 min | < 1 s | < 1 min | < 15 s | not stated |
| Memory | 32,000 readings | 32,000 readings | 32,000 readings | 32,000 readings (16,000 temperature + 16,000 humidity, so 16,000 samples) | not stated (16,000 samples assumed, as TERMIOPLUS) |
| Power | ½AA 3.6 V battery (ACC version: LiPo 800 mAh, charged over USB) | Li-ion 3.7 V 800 mAh, charged over USB in about 1.5 h, at least 500 cycles | Li-ion 3.7 V 800 mAh, charged over USB in about 1.5 h, at least 500 cycles | ½AA 3.6 V battery | Li-ion 3.7 V 800 mAh, about 1.5 h to charge |
| Battery life (manual) | about 12 months (15 min interval, 20 °C) | 4 months (15 min, 20 °C) | 12 months (15 min, 20 °C) | about 12 months (30 min, 15 °C) | about 8 months (30 min, 10 °C) |
| Operating temperature | −30 … 70 °C | −30 … 70 °C | −30 … 70 °C | not stated | not stated |
| Storage temperature | 0 … 40 °C | 0 … 40 °C | 0 … 40 °C | not stated | not stated |
| Buttons | ON/OFF, MIN/MAX (hold 3 s to start) | power, HOLD/MIN/MAX, START (hold 3 s), STOP (hold 3 s), backlight | power, HOLD/MIN/MAX, START (hold 3 s), STOP (hold 3 s), backlight | ON/OFF, MIN/MAX (hold 3 s to start) | power, HOLD, MIN/MAX (hold 3 s to start), backlight |
| Stop on the device | no (LogSoft only) | yes (STOP) | yes (STOP) | no | no |
| Display | temperature, HOLD/MIN/MAX, ↑/↓ alarm arrows, WAIT/LOG, low battery | temperature, HOLD/MIN/MAX, ↑/↓ alarm arrows, WAIT/LOG, low battery, backlight (about 9 s) | temperature, HOLD/MIN/MAX, ↑/↓ alarm arrows, WAIT/LOG, low battery, backlight (about 9 s) | temperature and humidity, HOLD/MIN/MAX, ↑/↓ alarm arrows, WAIT/LOG, low battery | temperature and humidity, HOLD/MIN/MAX, ↑/↓ alarm arrows, WAIT/LOG, low battery, backlight (about 9 s) |
| Alarm signal | ↑/↓ arrows + flashing red LED | arrows + flashing LED | arrows + flashing LED | arrows + flashing LED | arrows |
| Size, weight | 45 × 100 × 19 mm, 85 g | 60 × 120 × 20 mm, 85 g, magnet on the back | 60 × 120 × 20 mm, 85 g, magnet on the back | 45 × 100 × 19 mm, 85 g | 60 × 120 × 20 mm, 85 g |
| Protocol, USB ID | Modbus, `7878:7000` (verified) | XML, FT260 `0403:6030` (LogSoft; not seen on hardware) | probably XML | Modbus, `7878:7000` (verified) | probably XML |
| Device type (reg 17) | `0x0310` (this unit, verified) | unknown | unknown | `0x0210` (verified 2026-12-09; high byte `0x02` = humidity, as in the vendor app) | `0x02xx` assumed |
| Alarm arrows in reg 0 | bits 9 / 10 | unknown | unknown | temperature bits 9 / 10, humidity its own bits 11 / 12 (verified) | assumed as TERMIOPLUS |

The TERMIOPLUS is called **TERMIOplus** in its manual and **TERMIO+** on the unit itself. The one
tried (2026-12-09) has serial `000050052005` (the label shows **5005**), firmware 286 and hardware
revision 1:30 like the TERMIO 15, and came with the name ` Logger TERMIO  TERMOPRODUKT`, thresholds
0 … 50 °C and 0 … 99 %RH and a 10 min interval. Its capacity is still taken from the manual (16,000
samples), not measured.

Common to all: the ↑/↓ arrows show a crossed threshold set in LogSoft, recording starts from the
button, from the computer or at a set time, and downloading 32,000 readings takes up to 60 s
(that figure matches the XML loggers, `xml-protocol.md`; over Modbus we measured ~1 s per 62 samples,
so about 9 min for 32,000).
On the TERMIOPLUS, after you change the battery, the low-battery icon must be cleared in
LogSoft. We do not know which register does this.

### TERMIO 1 / 2 probes

| Probe | Cable | Min | Max |
|---|---|---|---|
| ST-05-S | silicone | −40 °C | 180 °C |
| ST-05-P | PFA | −50 °C | 270 °C |
| ST-10 | polyurethane | −100 °C | 270 °C |

### TERMIO 1 / 2 accuracy (PT1000 class B)

| Range | Accuracy |
|---|---|
| −80.00 … −50.00 °C | ±0.25 °C |
| −49.99 … 0 °C | ±0.15 °C |
| 0 … 100.00 °C | ±0.07 °C |
| 100.01 … 150.00 °C | ±0.10 °C |
| 150.01 … 200.00 °C | ±0.25 °C |
| 200.01 … 270.00 °C | ±0.5 °C |

## Envelope across all models

The limits that cover every model above, compared with what termio-log uses today:

| Quantity | Across all models | termio-log today | Where |
|---|---|---|---|
| Temperature | −100 … 300 °C (probes only reach 270 °C) | readings: anything the codec carries (±399.9), no clamping; thresholds: −100 … 300 °C (the vendor app's edit box allows only −99 … 200 °C) | `Codec.DecodeTempHum`; `ThresholdLimits` (`Models.cs`, `web/src/hal/models.ts`) |
| Humidity | 0 … 100 %RH | 0 … 100 %RH | `ThresholdLimits` (`Models.cs`, `web/src/hal/models.ts`) |
| Resolution over the protocol | 0.1 (the codec carries one decimal and goes up to ±399.9). The 0.01 °C in the manuals is not what the logger sends, and the TERMIO 15 display shows one decimal too; it matches the XML loggers (TERMIO 1 / 2), which send thousandths (`xml-protocol.md`) | 1 decimal everywhere | `Codec.DecodeTempHum`, `toFixed(1)` in web |
| Fastest interval | 1 s (TERMIO 1); the manuals give < 1 min / < 15 s for the others, but shorter intervals work (see Notes) | 1 s … 2²⁴−1 s (about 194 days) | `web/src/app/recording-form.ts`, `SetIntervalAsync` |
| Memory | 32,000 temperature samples; humidity models store a temperature + humidity pair per sample, so 16,000 | 32,000 for temperature-only, 16,000 for humidity models | `DeviceCapacity` |
| Calibration offset | not in the manuals (service feature) | ±10, 0.1 steps | `Codec.CorrectionMin/Max` |

## Notes

- **The interval can be shorter than the "sampling period".** On the TERMIO 15 the 30 s is the
  default refresh of the current-value register (regs 15–16) when not recording. During a
  recording it refreshes more often. A 13 s interval recorded fine on the TERMIO 15
  (2026-12-05). How fast it refreshes while recording, and whether every sample at 1–5 s is a
  fresh reading, still needs a test with a fast-changing temperature (see `roadmap.md`).
- **Vendor app and readings above 200 °C** (checked in the decompiled app, 2026-12-06): live
  readings and downloaded samples go through `Gl.Decode_TempHum` with no limit, so anything up
  to ±399.9 is shown and saved as is. The −99 … 200 °C limit is only the threshold edit box
  (`CParMinTemp` / `CParMaxTemp` → `FormConvertable`). If the logger held a threshold outside
  it, opening that box would clamp the shown value to −99 or 200, and saving would write the
  clamped value. The threshold encoding (`SP_DecimalToBCD`) carries up to ±399.9.
- **termio-log's threshold limits are −100 … 300 °C**, the widest measuring range across all models
  (TERMIO 1 / 2), wider than the vendor app's −99 … 200 °C. A threshold set outside the vendor
  range works on the logger. If the vendor app then opens that edit box, it clamps the value,
  and saving writes the clamped value.
- **Two lines, two protocols:** TERMIO 15 / TERMIOPLUS (½AA, one button) speak Modbus
  (`protocol.md`). TERMIO 1 / 2 / TERMIOPLUS-E (Li-ion, backlight, 60 × 120 mm case) are, as
  far as known, the XML line driven by LogSoft (`xml-protocol.md`), so registers 17 and 22 do not
  apply to them. Supporting both: `hal-split.md`.
