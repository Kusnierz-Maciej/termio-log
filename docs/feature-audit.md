# Reference App Feature Audit

> **Historical** (December 2026, before the HAL was written), and only about loggers with docking station.
> What was built: `roadmap.md`.

This audits every feature exposed by the working Windows reference app
(`~/Downloads/TempLogger`, "ThermoLogger") against the originally requested feature list, so
the HAL + a future UI don't silently drop capabilities the hardware already supports.

The app has four tabs: **Pomiary** (Measurements), **Rejestracja** (Registration), **Logi**
(Logs), **Urządzenie** (Device), **Korekta** (Correction), plus a **Plik/Język/Pomoc** menu.

## Requested features — status

| Requested feature              | Supported? | How (reference app) |
|--------------------------------|------------|---------------------|
| Connect to device              | ✅ | Open HID "Logger", read config blocks (regs 0–28, 256–345) |
| Set device name                | ✅ | Measurements tab → name field → write regs 256–277 (UTF-8) |
| Set device time                | ✅ | Measurements tab → clock → write regs 1–4 |
| Set recording start/end time   | ◑ | **Start** time: regs 5–8 + start-mode 2 ("scheduled"). **End** time is *not* a register — recording ends when memory fills or logging is stopped. "End time" must be derived (start + interval×count) or implemented as stop-at-time in host software. |
| Set recording to start on button | ✅ | Registration tab → "Przyciskiem na loggerze" = start mode **0** (regs 80/81) |
| Start recording now            | ✅ | "Start" button → logging reg 82 = 1 (with start mode 0 = from computer) |
| End recording now              | ✅ | "Stop" button → logging reg 82 = 0 (this misses recordings started by the button; termio-log rewrites the start mode, `register-map.md`) |
| Set recording interval         | ✅ | Registration tab → write-frequency → regs 9–10 (`sec = u32>>8`) |
| Get data from device           | ✅ | Logs tab → "Rozpocznij odczyt od nowa" → readIndex=1, stream reg 144; "Wznów odczyt" resumes |
| Remove data from device        | ❌ | **No erase command exists.** Data is overwritten by a new run / wrap-around. See register-map "Erasing data". |

Legend: ✅ fully supported · ◑ partial / needs host-side handling · ❌ not in firmware/app.

## Extra features the reference app exposes (not in your list)

These are worth carrying into the HAL because the hardware already supports them:

**Measurements / thresholds**
- Live **current temperature** readout (regs 15–16).
- Live **current humidity** readout (regs 15–16; only if the model has a humidity sensor — `GM.bIsHum`).
- **Temperature alarm thresholds** — lower (regs 18–19) and upper (regs 20–21), editable.
- **Humidity alarm thresholds** — lower / upper (same double words, humidity field).
- **Logger state / status** word (reg 0) and connection status display.

**Registration behaviour**
- **Wrap-around policy** (reg 83): start over from empty vs. stop-when-full. Important operational choice.
- **Stored-sample count** (write index, regs 11–12) — fill level / "how many samples".
- **Stop registration from computer** (explicit stop button, reg 82 = 0).

**Device / provenance tab**
- **Battery status** (reg 23).
- **Total measurements since start** (log counter, reg 23 area).
- **Activation status** (reg 28) and **activation date** (regs 283+).
- **Serial number** (regs 280–282).
- **Firmware version** (reg 22).
- **Production date** (reg 25).
- **Device type** (reg 17) — drives per-production selection.

**Correction (calibration) tab**
- Hidden by default; shown with **Ctrl+Shift+S** (service/production setting).
- **Temperature correction / offset** (reg 300).
- **Humidity correction / offset** (reg 301).

**Logs / output**
- **Chart view** of downloaded data ("Pokaż wykres").
- **Save results** to file ("Zapisz wyniki") — the app uses MigraDoc/PdfSharp (PDF) and its
  own file format; a revived tool should at minimum export **CSV**.
- **Resume** an interrupted download.

**App-level (not device features, lower priority for a HAL)**
- Save/load parameters to a file ("Zapisz parametry do pliku").
- Language switch (PL/EN).
- Firmware update ("Zmień firmware", auto-update) — out of scope unless you have firmware images.

## Recommended HAL surface (feature verbs)

Based on the above, `ILoggerDevice` should expose at least:

```
Connect() / Disconnect() / IsConnected
RefreshLiveValues()                      // current temp/hum, state, battery
ReadClock() / SetClock(DateTime)
ReadName() / SetName(string)
ReadInterval() / SetInterval(TimeSpan)
ReadStartConfig() / SetStart(StartMode, DateTime?)   // StartMode: FromComputer|Scheduled|Button
StartLoggingNow() / StopLoggingNow()
ReadWrapAround() / SetWrapAround(bool overwriteOldest)
ReadThresholds() / SetTempThresholds(min,max) / SetHumThresholds(min,max)
ReadCalibration() / SetTempCorrection(x) / SetHumCorrection(x)
ReadDeviceInfo()                         // serial, firmware, type, production date, activation
ReadBattery() / ReadStoredSampleCount()
DownloadData(progress) -> IReadOnlyList<Sample>   // + ResumeDownload()
ExportCsv(samples, path)
```

`RemoveData` is intentionally omitted (no firmware command). If needed, model it as
`StartFreshRun()` (which resets the write index) and document that it overwrites rather than
erases.
