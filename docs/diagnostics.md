# Diagnostics dump

This is the dump for loggers **with docking station** and unknown devices. Loggers with USB port have their
own: Service → Logger dump, or `termiolog dump` (`cli.md`; format: `xml-protocol.md` § 7).

**Service → Diagnostics → Save diagnostics data** saves everything the logger lets us read to a
JSON file. It is for a logger we do not support, or one that misbehaves: the owner sends us the
file, and we can see the raw data without having the device.

Code: `web/src/hal/diagnostics.ts` (collecting), `web/src/app/diagnostics-file.ts` (the file),
`web/src/components/service/DiagnosticsPanel.vue` (the panel). Tests: `web/test/diagnostics.test.ts`.

## Rules

- **Raw first, decoded second.** On a device we do not support, our decoding is what may be wrong,
  so every value is kept as the raw register words, with termio-log's reading next to it.
- **Never stops at an error.** Each read is on its own; a failure is recorded (kind, message,
  Modbus exception code, bytes received) and the dump goes on. It does not need termio-log to be
  able to connect.
- **Read-only, except the read index.** Reading samples needs the read index (regs 13–14) moved
  to 1, and the logger moves it on with each batch. Its two words are read first and written
  back exactly at the end. Nothing else is written.
- **Any HID device.** The button next to *Device* (**Select…**, or the device's name ·
  **Change…**) opens the browser's picker with every HID device; with no logger chosen and
  nothing picked, **Save diagnostics data…** opens it first. For a device that is not a
  TermioLog logger (USB IDs other than `7878:7000`) the samples are skipped, so nothing at all
  is written to it.

## Steps

Planned up front, one progress unit per request, so the progress bar moves evenly.

| # | Step | Requests |
|---|---|---|
| 1 | Link test: 1 and 29 registers, 3 rounds each, no retries | 6 |
| 2 | Known areas (from the full scan in `register-map.md`): regs 0–28, 29–56, 256–345, 346–380, 504–511, 65520–65535 | 6 |
| 3 | Probe sweep of regs 0–1023 in chunks of 8, skipping the known areas and reg 144 (the sample stream). 300 ms timeout, no retries | 105 |
| 4 | Regs 0–28 and 29–56 again: shows which ones change (timers, raw values) | 2 |
| 2a, 4a | A known block the device **refuses** (Modbus exception) is read again one register at a time, to find which ones it refuses. Not after a timeout: on a silent device each single read would cost seconds. The progress total grows by these reads | 28 per refused block on the tested unit (regs 29–56) |
| 2b | In the first pass of a refused block: binary search for the longest read accepted from its start, and the longest up to its end (`limits`). Shows the firmware's rule: an end address, a count, or a boundary inside | ≤ 10 for 28 registers |
| 5 | termio-log's reading, through the same calls the app uses: connect (info), clock, recording settings, live reading, thresholds, calibration, stored count, capacity | 8+ |
| 6 | Up to 100 samples from index 1: read regs 13–14, seek to 1, stream batches (62 samples each on the tested unit), write regs 13–14 back | ~5 |

**Duration:** about 6 s on the tested logger (2026-12-07): it refuses unreadable addresses at
once with exception 2, so the probe sweep takes under 2 s, and the 2 sample batches about 2 s.
Reading regs 29–56 one by one (twice) adds about 1 s, the limit search a few hundred ms. A device that answers nothing takes about
a minute: every probe chunk then waits its 300 ms timeout.

## File format

`termiolog-diag-<serial or "unknown">-<yyyyMMdd-HHmm>.json`, pretty-printed JSON.

```jsonc
{
  "format": "termiolog-diagnostics",
  "formatVersion": 1,                       // bump on incompatible changes
  "createdAt": "2026-12-07T14:03:11.402+01:00", // computer's local time with its offset
  "user": {                                 // typed in the panel, both optional
    "model": "TERMIOPLUS-E",                // full model name from the label or box
    "issue": "Display shows 21.4, app shows 42.8"
  },
  "environment": {
    "app": { "version": "0.9.0", "commit": "f19f5e9" }, // null in a dev build
    "userAgent": "Mozilla/5.0 …",
    "timeZone": "Europe/Warsaw",
    "source": "device",                     // or "demo"
    "hid": {                                // as the browser describes the device; null in Demo
      "vendorId": "7878", "productId": "7000", "productName": "Logger",
      "collections": [{ "usagePage": "FFA0", "usage": "0001", "type": 1,
        "inputReports": [{ "reportId": 0, "bits": 8 }], "outputReports": [{ "reportId": 0, "bits": 8 }],
        "featureReports": [], "children": [] }]
    }
  },
  "summary": {                              // the facts to look at first (also shown before saving)
    "linkVerdict": "ok",                    // ok | noReply | losesBytes | unreliable | null
    "termioLogConnects": true,
    "deviceType": "0310", "firmware": "011E",
    "knownAreasRead": "5 / 6",
    "refusedRegisters": [],                 // refused on their own too, in a refused known block
    "blockLimits": [{ "address": 29, "count": 28, "longestFromStart": 21, "longestToEnd": 1 }],
    "probeReadable": [],                    // start addresses of probe chunks that answered
    "samplesRead": 100, "samplesStored": 10443,
    "readIndexRestored": true,
    "failedSteps": 0
  },
  "data": {
    "durationMs": 6330,
    "linkTest": {
      "verdict": "ok",
      "steps": [{ "registers": 1, "expectedBytes": 7, "ok": 3, "attempts": 3, "avgMs": 41,
                  "outcomes": ["ok", "ok", "ok"] }]  // or "incomplete (42 bytes)", "noReply (0 bytes)"
    },
    "interpreted": {                        // each key: { ok: true, value } or { ok: false, error }
      "info": { "ok": true, "value": { "name": "Lodówka", "deviceType": 784, "firmwareVersion": 286,
                "serialNumber": "000033651903", "productionDate": "2019-03-13T00:00:00", "…": "…" } },
      "clock": { "ok": true, "value": { "device": "2026-12-07T14:03:09", "computer": "2026-12-07T14:03:11" } },
      "logging": { "…": "…" }, "live": { "…": "…" }, "thresholds": { "…": "…" },
      "calibration": { "…": "…" }, "downloadPlan": { "…": "…" }, "capacity": { "…": "…" }
    },
    "registers": {
      "blocks": [
        { "address": 0, "count": 29, "pass": 1, "atMs": 640, "ok": true, "words": "0602 07EA 0C04 …" },
        { "address": 29, "count": 28, "pass": 1, "atMs": 700, "ok": false,
          "error": { "kind": "exception", "code": 2, "message": "…", "bytesReceived": 5 },
          "oneByOne": [{ "address": 29, "count": 1, "atMs": 790, "ok": true, "words": "0200" }, "…"],
          "limits": { "longestFromStart": 21, "longestToEnd": 1,   // illustrative numbers
                      "tries": [{ "address": 29, "count": 14, "ok": true, "…": "…" }, "…"] } },
        { "address": 65520, "count": 16, "pass": 1, "atMs": 900, "ok": false,
          "error": { "kind": "timeout", "message": "No valid response after 2 attempt(s): …", "bytesReceived": 0 } }
      ],
      "probe": { "range": [0, 1023], "chunk": 8, "timeoutMs": 300, "skipped": [144],
                 "results": [{ "address": 57, "count": 7, "atMs": 1000, "ok": false, "error": { "…": "…" } }] }
    },
    "samples": {
      "stored": 10443, "requested": 100,
      "readIndexBefore": { "words": "0000 BB00", "index": 187 },
      "readIndexRestored": true,
      "batches": [{ "readIndex": 1, "ok": true, "wordCount": 124, "words": "048A 0000 …" }],
      "decoded": [{ "index": 1, "raw": "048A 0000", "time": "2025-08-31T09:00:00", "temperature": 24.5, "humidity": null }]
      // "skipped": "…" when samples were not read, with the reason
    },
    "exchanges": [                          // every request and the raw bytes that came back
      { "atMs": 12, "tx": "FF 03 00 00 00 01 91 D4", "rx": "01 03 02 06 02 3B 05", "ms": 38 }
    ]
  }
}
```

Notes:

- **Words** are space-separated 4-digit hex strings, the notation of `register-map.md`; byte
  strings (`tx`, `rx`) are 2-digit hex. Device times are wall-clock times without a zone, like
  the CSV files.
- **Error kinds**: `timeout` (no reply), `exception` (Modbus exception, with `code`), `crc`,
  `garbled` (too short, wrong length, wrong function), `other` (e.g. the browser refused the
  report on a non-logger device).
- `exchanges` holds the raw bytes of every attempt, retries included; `rx` is whatever arrived,
  even when it did not parse.
- Sample times are computed as in a download: start time (regs 5–8) + interval × (index − 1).

## Command line (future)

Not implemented yet. A `termiolog diag [--output FILE] [--model TEXT] [--issue TEXT]` command should collect
the same steps with the C# HAL and write the same format (same `format`, `formatVersion`,
sections and field names). `environment` differs: no `userAgent`/`hid` collections, and instead
the OS, the .NET runtime and the HidSharp device path. Files from both should open in the same
tools.
