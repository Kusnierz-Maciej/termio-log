# Termoprodukt loggers — device reference

What the vendor's user manuals (INSTRUKCJE OBSŁUGI — REJESTRATORY, from
https://termoprodukt.com.pl/termoprodukt-dokumenty) say about each logger model. These are
**datasheet values, not checked on hardware**. Tried with termio-log: a TERMIO 15 (device type
`0x0310`) and a TERMIOPLUS (`0x0210`) with docking station, which speak the "Logger" HID/Modbus
protocol (`protocol.md`), and, with USB port, a TERMIOPLUS (serial 1301126) and a Termio-2
(131226), which speak XML (`xml-protocol.md`).

**The model name does not tell the protocol.** Termoprodukt ships two protocols, Modbus over a
custom HID (`7878:7000`) and XML over an FTDI bridge (`0403:6030`, `xml-protocol.md`), and the
same names (TERMIO-15, TERMIOPLUS) appear with both: our 2019 / 2020 units are Modbus, our
TERMIOPLUS 1301126 is XML, and the shop links today's TERMIO-15 and TERMIOPLUS to the XML program (see "Vendor software" below).
termio-log has to pick the protocol by USB ID and take the limits from the device or a per-model
table, never from the name alone. Model-specific differences are the channels (humidity),
capacity, resolution, fastest interval and limits, also **within** the XML line.

Sources (local copies, December 2026):
`instrukcja_termio_15_acc.pdf`, `Instrukcja-termio-1-2.pdf`, `instrukcja_TERMIOPLUS.pdf`,
`Instrukcja-obsługi-termioplus-E.pdf` (the last one is dated July 2025).

## Current product range (shop, 2026-12-15)

From the three shop categories (temperature loggers, temperature and humidity loggers, loggers
for pharmacies). All product pages name LogSoft; none mentions FTDI, FT260 or a driver.

| Product (shop name) | Sensor | Range | Resolution | Accuracy | Memory | Fastest interval | Power | USB | Software link on the page |
|---|---|---|---|---|---|---|---|---|---|
| Termio-1 ECO (also "stara wersja" page, same text) | external PT1000 probe | −100 … 300 °C (probe-limited) | 0.01 °C | ±0.07 °C (−10…100), ±0.15 °C (101…150), ±0.4 °C elsewhere | 32,000 | 1 s, sampling 2 × per s | Li-ion 3.7 V 800 mAh | micro-USB, built in | `LogSoft.zip` (= LogSoft 96), Windows 10/11 |
| Termio-2 ECO (also "stara wersja" page, same text) | external PT1000 probe | −100 … 300 °C | 0.01 °C | as Termio-1 | 32,000 | 1 min, sampling every 30 s | Li-ion 3.7 V 800 mAh | micro-USB, built in | `LogSoft.zip` |
| TERMIO-15 | built-in PT1000 | −30 … 70 °C | 0.01 °C | ±0.3 °C | 32,000 | 1 min | ½AA 3.6 V | USB, built in (micro-USB cable sold separately) | `LogSoft.zip`, Windows 11 |
| TERMIOPLUS | SHT31 (page says both built-in and "external") | −30 … 70 °C, 0 … 100 %RH | 0.1 °C, 0.1 %RH | ±0.3 °C; ±2 %RH (30…70 %, 25 °C), ±3 (10…90), ±4 (0…100) | 32,000 = 16,000 temperature + 16,000 humidity | 15 s … 10,000 min | ½AA 3.6 V | USB, built in | `LogSoft.zip`, Windows 11 |
| Termioplus-E ECO | replaceable SHT-1 probe | −30 … 70 °C, 0 … 100 %RH | 0.1 | as TERMIOPLUS | 32,000 = 16,000 + 16,000 | 15 s … 10,000 min | Li-ion 3.7 V 800 mAh | micro-USB, built in | none (names LogSoft in the text) |

The shop's TERMIOPLUS accuracy (±0.3 °C) and humidity figures differ from its manual (±0.4 °C,
±2 / ±5 %RH in the table below). Not sold any more but in LogSoft's manual: **TERMIO-31**
(type K thermocouple, −200 … 1400 °C, 0.1 °C up to 1000 °C and 1 °C above, from 1 s).

## Vendor software

From https://termoprodukt.com.pl/oprogramowanie (2026-12-15). The name "LogSoft" covers both
protocols.

| Download | For (page text) | Protocol | What we know |
|---|---|---|---|
| `LogSoft10_1.zip` (LogSoft 10.1) | Termio-1, -2, -15, -31, Termioplus | XML, FT260 (`LibFT260.dll`) | Inno Setup installer of a .NET app; same tree paths and commands as LogSoft 96. Bundles the manual "Termio 1 2 15 31": loggers with a separate **USB reader with an FTDI chip**, two buttons, ½AA battery, IP65, bootloader, memory "32 703" in one example, a new file per start/stop |
| `logsoft_96.zip` (= `LogSoft.zip`, same bytes) | same list; "z zewnętrznym czytnikiem + przewód micro usb" | XML, FT260 / FT232 / COM | Decompiled (`xml-protocol.md`) |
| `setup_TempLogger_1.2.0.0.zip` (v1.2, 26.01.2026) | "Termio, Termio+" | Modbus, `7878:7000` | The app our register map comes from; released this year, so the Modbus line is still maintained |
| `logsoftv46.zip` (LogSoft v0.46) | "Termio i Termioplus (z zewnętrznym czytnikiem, funkcją aktywacji)" | Modbus over HID | Native (not .NET) app: `HID.DLL`, a `ModbusProtocol` function, logger activation, classes named like TempLogger's (`CLoggerName`, `CVersionFirmware`, `CActivationDate`). The older Modbus program |

**Our two Modbus units connect through an external reader**: a USB adapter with a round connector on
the logger side and mini-USB on the computer side, not a USB port in the logger. So the
`7878:7000` "Logger" HID device is the **reader**; the logger behind it talks to the reader over
its own link. The XML line had external readers too (LogSoft 10.1 manual: "czytnik USB" with an
FTDI chip), while the current TERMIO-1 / -2 / Termioplus-E ECO pages list a built-in micro-USB
port. Which reader or hardware revision of a given name speaks which protocol is not published;
whether a Modbus logger works with an XML reader or the other way round is unknown (do not try
it: the protocols are not compatible and the result is untested).

## Capabilities (manuals)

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
| Protocol, USB ID | our unit (2019): Modbus `7878:7000` (verified); current production: LogSoft linked, so possibly XML | XML, FT260 `0403:6030` (from LogSoft; we have not seen one) | XML, FT260 `0403:6030` (our unit 131226, verified) | our unit (2020): Modbus `7878:7000` (verified); our unit 1301126: XML, `0403:6030` (verified) | probably XML |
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
**The TERMIOPLUS with USB port** (serial 1301126, model `TPlogA1`, firmware 1.4.2; seen 2026-12-18)
differs from the table: it measures every 15 s, logs in steps of 15 s, keeps 16,002 samples in several
recordings, and is stopped by holding ON/OFF (the manual does not say so). Its alarms and LED are off
as delivered. Details: `xml-protocol.md`, "Seen on a TERMIOPLUS".

**The Termio-2** (serial 131226, the same model text and firmware; seen 2026-12-18) keeps 32,004 samples,
measures and logs in steps of 30 s, gives hundredths, and has no LED: its whole screen flashes on an alarm.

On the TERMIOPLUS, after you change the battery, the low-battery icon must be cleared in
LogSoft. With USB port the command `B` does it (`termiolog battery clear`, not tried with a weak
battery yet); with docking station we do not know which register does.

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

The limits that cover every model above, compared with what termio-log uses for the
Modbus line. On the XML line the limits, capacity and decimals come from the logger itself
(`xml-protocol.md`).

| Quantity | Across all models | termio-log today | Where |
|---|---|---|---|
| Temperature | −100 … 300 °C (probes only reach 270 °C) | readings: anything the codec carries (±399.9), no clamping; thresholds: −100 … 300 °C (the vendor app's edit box allows only −99 … 200 °C) | `Codec.DecodeTempHum`; `ThresholdLimits` (`Models.cs`, `web/src/hal/models.ts`) |
| Humidity | 0 … 100 %RH | 0 … 100 %RH | `ThresholdLimits` (`Models.cs`, `web/src/hal/models.ts`) |
| Resolution over the protocol | 0.1 (the codec carries one decimal and goes up to ±399.9). The 0.01 °C in the manuals is not what the logger sends, and the TERMIO 15 display shows one decimal too; it matches the XML loggers (TERMIO 1 / 2), which send thousandths (`xml-protocol.md`) | 1 decimal; 2 on an XML logger that reports `precision` 2 (Termio-2) | `Codec.DecodeTempHum`; `TemperatureDecimals` (`DeviceProfile.cs`, `web/src/format.ts`) |
| Fastest interval | 1 s (TERMIO 1); the manuals give < 1 min / < 15 s for the others, but shorter intervals work (see Notes) | 1 s … 2²⁴−1 s (about 194 days) | `web/src/app/recording-form.ts`, `SetIntervalAsync` |
| Memory | 32,000 temperature samples; humidity models store a temperature + humidity pair per sample, so 16,000 | 32,000 for temperature-only, 16,000 for humidity models | `DeviceCapacity` |
| Calibration offset | not in the manuals (service feature) | ±10, 0.1 steps | `Codec.CorrectionMin/Max` |

## Notes

- **The interval can be shorter than the "sampling period".** The 30 s is how often the TERMIO 15
  measures when not recording. While recording it measures for every saved sample at an interval of
  30 s or less, and every 15 s at a longer one (`protocol.md`, seen 2026-12-18).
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
- **Two protocols, overlapping names:** our TERMIO 15 and TERMIOPLUS with docking station speak Modbus
  (`protocol.md`). Our TERMIOPLUS 1301126, TERMIO 1 / 2 / 31 and probably TERMIOPLUS-E are the XML line driven by
  LogSoft (`xml-protocol.md`), where registers 17 and 22 do not apply. The current TERMIO-15 and
  TERMIOPLUS may be either (see "Vendor software"). How both are supported: `hal-split.md`.
