# TermioLog HAL — Wire Protocol

This is the exact, verified protocol of the loggers **with docking station** (the Modbus line); those with
USB port are in `xml-protocol.md`. It was confirmed by a live round-trip
from macOS (hidapi) on 2026-12-04 and cross-checked against the reference app source at
`~/Downloads/TempLogger` (`KomunikacjaModbus.cs`, `cModbusSender.cs`, `cModbusCrc16.cs`).

## 1. Transport: raw HID, one byte per report

- Match the device by **product string `"Logger"`** (equivalently VID `0x7878`, PID `0x7000`).
  On our units this is the **external reader** (round connector to the logger, mini-USB to the
  computer), a HID ↔ UART bridge; the logger behind it answers Modbus RTU.
- **The reader on its own** (checked 2026-12-15, reader plugged in without a logger, read-only):
  manufacturer `Termoprodukt`, product `Logger`, `bcdDevice` 1, full speed, no serial number,
  report interval 1 ms. HID report descriptor `06A0FF 0901 A101 0903 1500 2600FF 7508 9501 8102
  0904 … 9102 0905 … 9502 B102 C0`: vendor page `0xFFA0`, no report IDs, a 1-byte input, a 1-byte
  output and a **2-byte feature report**. The feature report reads `00 00` (three reads); its
  meaning is unknown (maybe the UART setting) and it was never written. A Modbus read gets no
  reply and the reader sends nothing by itself, so it neither answers nor echoes: every reply comes
  from the logger. (`termiolog test`: "no reply" for every read.)
- The HID reports are **2 bytes**: `[reportId = 0x00, dataByte]`.
- **Write** one Modbus frame byte at a time: for each byte `b`, send the report `{0x00, b}`.
- **Read** returns 2-byte reports; the meaningful UART byte is **`report[1]`** (index 1).
  Reassemble a stream of these `report[1]` bytes into a Modbus response frame.
- `Purge` = flush the HID stream. There is no baud rate — HID has none.

Reference (`KomunikacjaModbus.cs`):

```csharp
// write: one 2-byte report per payload byte
private void PortWrite(byte[] buf) {
    var rep = new byte[2];
    foreach (byte b in buf) { rep[1] = b; stream.Write(rep); }
}
// read: 2-byte report, data is byte[1]
private byte PortReadByte() {
    stream.Read(recBuf, 0, 2);   // recBuf is length 2
    return recBuf[1];
}
```

> Why the earlier dumped app (`LogSoft.exe`) did **not** work: it speaks the other protocol,
> single-letter commands + XML over XMODEM through an FTDI FT260 (`0403:6030`) or FT232 bridge.
> Both protocols are current, and the same model names appear with both: our Termio-2 and newer
> TERMIOPLUS use the XML one, our TERMIO 15 and older TERMIOPLUS the Modbus one (see `xml-protocol.md`, `devices.md` "Vendor software", and `hal-split.md` for
> how both are supported). The name "LogSoft" also covers an older Modbus program (v0.46). This device
> is Modbus-over-HID. Do not reuse anything from the XML LogSoft (96, 10.1) for it.
>
> Termoprodukt's documents (2026-12-15) describe only that XML line. Their note that the TERMIO
> and TERMIOPLUS use it too **does not match the units we tested:** the TERMIO 15 and the
> older TERMIOPLUS enumerate as VID `0x7878` / PID `0x7000` (`"Logger"`), take 2-byte `[0x00, byte]`
> reports, ignore FT260 feature reports, and answer Modbus with valid CRCs, as the vendor's own
> TempLogger app expects. There is no vendor document for the Modbus line; this file and
> `register-map.md` are the only description of it.

## 2. Framing: Modbus RTU

Standard Modbus RTU frames, MSB-first for addresses/word counts, CRC appended **low byte
first**.

Request (read holding registers, function 3):

```
┌──────────┬──────────┬───────────────┬───────────────┬─────────┬─────────┐
│ slave    │ function │ start addr    │ word count    │ CRC lo  │ CRC hi  │
│ 0xFF     │ 0x03     │ hi , lo       │ hi , lo       │         │         │
└──────────┴──────────┴───────────────┴───────────────┴─────────┴─────────┘
```

- **Slave address in requests is `0xFF`.** The device answers with its own address `0x01`.
  (Treat `0xFF` as "any"; validate responses by function + CRC, not by echoing `0x01`.)
- Functions used:
  - `0x03` read holding registers
  - `0x06` write single register
  - `0x10` (16) write multiple registers
  - `0x01` / `0x05` read / write single bit (rarely used here)

Response to function 3:

```
┌──────────┬──────────┬────────────┬───────────────────┬─────────┬─────────┐
│ 0x01     │ 0x03     │ byteCount  │ byteCount data…   │ CRC lo  │ CRC hi  │
└──────────┴──────────┴────────────┴───────────────────┴─────────┴─────────┘
```

`byteCount = 2 × wordCount`. Data words are big-endian.

### Verified example

Request (read 29 regs from address 0, the connect/poll frame):

```
FF 03 00 00 00 1D 90 1D
```

Response (CRC verified OK):

```
01 03 3A  06 02 07 EA 0C 04 10 08 24 00 07 E9 08 1F 09 00 00 00 00
          00 3C 00 00 28 CB 00 00 00 BB 00 04 8A 00 00 03 10 00 00
          00 00 02 00 00 00 01 1E 64 00 00 33 03 20 19 03 13 00 AA  55 4B  DF
```

Decoded head: reg0=`0x0602`, reg1=`0x07EA`=2026, reg2=`0x0C04`→month 12 / day 4,
reg3=`0x1008`→16:08, reg4=`0x2400`→sec 36 → **2026-12-04 16:08:36**, matching the host clock.

## 3. CRC16 (Modbus)

Standard Modbus CRC: init `0xFFFF`, reflected, polynomial `0xA001`. Appended low byte first.

```csharp
public static ushort CalcCrc(ReadOnlySpan<byte> buf) {
    ushort crc = 0xFFFF;
    foreach (byte b in buf) {
        crc ^= b;
        for (int i = 0; i < 8; i++)
            crc = (crc & 1) != 0 ? (ushort)((crc >> 8 /*sic: see note*/)) : crc; // see note
    }
    return crc;
}
```

> Note: the reference app uses a 256-entry lookup table (`cModbusCrc16.cs`). The bitwise form
> that was validated live is:
> ```csharp
> ushort crc = 0xFFFF;
> foreach (byte b in data) {
>     crc ^= b;
>     for (int i = 0; i < 8; i++)
>         crc = (crc & 1) != 0 ? (ushort)((crc >> 1) ^ 0xA001) : (ushort)(crc >> 1);
> }
> ```
> Both produce identical results; use whichever you prefer. For `FF 03 00 00 00 1D` the CRC
> is `0x1D90`, sent as `90 1D`.

## 4. Command state machine (host side)

Mirrors `Modbus_Protocol` in the reference app, simplified:

1. Build the request frame (with CRC).
2. Purge, write all bytes (as 2-byte HID reports), set read timeout ~900 ms.
3. Read the first response byte (longer timeout for the first byte).
4. Keep reading bytes until a short inter-byte timeout (~900 ms) indicates end-of-frame.
   (Our HAL instead completes as soon as the expected reply length has arrived — read:
   `5 + 2n`, write single/multiple: 8, exception: 5 — and keeps 900 ms only as the fallback
   silence gap. Same tolerance, without adding 900 ms to every call.)
5. Validate: length consistent with `byteCount`, CRC matches. On failure, retry up to
   `maxRepeat` (reference uses 1–2 for writes, 2 for reads). On success, hand the word array
   to the waiting parameter.

The reference app, on connect, reads **two config blocks**: regs **0–28** (`Read_Config_1`,
29 words) then regs **256–345** (`Read_Config_2`, 90 words). Together these populate every
parameter. When idle it re-polls `Read_Config_1` every 2 s to detect presence and refresh
live values — the HAL should expose this as explicit `Connect()` / `Refresh()` rather than a
hidden background poll, but a background poll is a valid option for a GUI.

## 5. Pitfalls

- Do **not** send the Modbus frame as a single multi-byte HID report — it must be one byte
  per report, else the firmware ignores it.
- **Pace the bytes (macOS).** On Windows each HID write blocks until the device accepts the
  report, which paces bytes implicitly (~1 ms+ each). On macOS writes return immediately and
  back-to-back reports overrun the device: ~50 % of frames were silently dropped (no reply,
  not applied). A **2 ms** sleep after each report fixed it (1–3 ms: 0 drops in 108 frames;
  `HidSharpTransport.DefaultWritePacing`). A dropped frame just gets no reply, so it is
  detected by the first-byte timeout and resent (register reads/writes are idempotent).
- **No pause inside a request (WebHID).** In the browser, awaiting each 1-byte `sendReport`
  let the page render between bytes; a long redraw (the web Service page's protocol log) left a
  gap mid-frame, and the logger answered nothing to any request while that page was open. The
  web transport now queues all bytes of a frame at once and awaits them together (verified
  2026-12-05: Service page stays connected). Chrome needed no extra pacing in either mode.
- **The live reading changes only when the logger measures.** Not recording, it measures every
  30 s whatever the interval (reg 37 counts 30 → 1; verified 2026-12-05 at 1 s and 2 min, logger
  warmed in the hand, polled every 2 s). **While recording at up to 30 s it measures only
  when it saves a sample**: reg 37 stops, and regs 15–16 change with the write index (regs 35–36 count
  down to the save). **Recording at more than 30 s it measures every 15 s**, between samples too, and
  reg 37 counts 15 → 1 (TERMIO 15, 2026-12-18: the countdown seen at 31 s to 5 min; at 5 min regs 15
  and 42 changed at five reloads in a row, 15 s apart, with no sample saved; the TERMIOPLUS not
  checked). Polling faster only shortens the delay before a new value shows.
- **Max 4 registers per write (function 16).** Longer frames are ignored by the firmware. The
  vendor app writes the 22-word name as 4+4+4+4+4+2; `ModbusClient` chunks automatically.
- Do **not** try FT260 feature reports (`0xA0`/`0xA1`) — unsupported; this is a custom HID.
- On macOS, other apps (Chromium/WebHID, Electron `cef_server`, Zoom) can hold USB handles on
  the device; if input reports stop arriving, check for and close competing openers, or open
  with seize.
- **Connect through a hub/dock, not directly to an Apple Silicon port (seen 2026-12-04).** Plugged
  straight into the Mac (both `usb-drd0` and `usb-drd1` ports), replies longer than ~10 bytes
  lose about one byte in three from the middle; replies of ≤9 bytes (1–2 registers) arrive
  intact. Every longer read fails its CRC → "No valid response after 3 attempt(s)". The
  same binaries work through a USB dock. The device is full speed, 1-byte reports, report
  interval 1 ms, and emits a 63-byte reply in ~65 ms; directly connected, the 42 bytes that
  arrive are spread over ~75 ms (one per ~1.8 ms), so the host polls too slowly and the
  device overwrites its 1-byte buffer. Write pacing does not change it (0–5 ms: same loss;
  ≥10 ms: the device ignores the request as a broken frame). Reader speed does not change it
  either: HidSharp reads via `IOHIDDeviceRegisterInputReportCallback` (queued, not
  `GetReport`), and sleeping 10 ms per byte in the reader or adding CPU load still yields
  exactly 42 bytes, so nothing is lost in user space. Polling is up to the macOS HID
  driver, so it can't be fixed in our code; reading 1–2 registers per request would work but
  is far too slow for `download`. C (IOKit directly, also with `ReportInterval` set to
  500/250 µs) and Python (hidapi) lose exactly the same bytes. Through a second, different
  hub (USB 3.1; the logger sits on its USB 2.0 part) all 63 bytes arrive in ~71 ms (one per
  ~1.1 ms) with a valid CRC. A USB-A to USB-C adapter is not a hub and counts as direct:
  Apple's adapter gives the same 42/63 loss. It has to be a hub (or a dock, which contains one).
  Likely reason: a USB 2.0 hub (including the USB 2.0 part of a USB 3.x hub or dock) has a
  Transaction Translator (TT). The TT talks to the full-speed logger itself, at the logger's
  1 ms interval, and passes the data on to the Mac at high speed. Plugged in directly, the logger
  is polled by the Mac's own port, which in practice gets to it only every ~1.8 ms. So any small
  hub with a hub chip inside works (cheap 2–4 port ones too, powered or not). A wire-only
  adapter or cable has no TT and counts as direct.
- Repeated aggressive open/seize/close cycles were observed to make the device drop off the
  USB bus (requiring a physical replug). Open once, keep the handle, close cleanly.
