# Session Handoff

Date: 2026-12-15. Read this first, then `docs/roadmap.md` ("XML line and HAL split").

## TL;DR

termio-log drives Termoprodukt temperature / humidity loggers without the vendor's Windows-only
software: a .NET 10 CLI (`termiolog`) and a web app in `web/` (Vue 3 + TypeScript over WebHID,
https://termio-log.kusnierz.pl). Latest release **v0.13.1** (from `main`). Both share one HAL design
(C# in `src/TermioLog.Hal`, TS port in `web/src/hal`) and the protocol vectors in
`testdata/protocol-vectors.json`.

**Termoprodukt ships two protocols**, and the same model names appear with both:

| | Modbus line (supported) | XML line (planned) |
|---|---|---|
| USB | `7878:7000` "Logger", custom HID, 1 byte per report; on our units an **external reader** (round plug → mini-USB) | FTDI FT260 `0403:6030` (HID ↔ UART 57600 8N1), or an older FT232 reader (serial) |
| Protocol | Modbus RTU, registers | one-letter commands, XML files over XMODEM-CRC |
| Vendor app | TempLogger 1.2 (2026), LogSoft v0.46 (older) | LogSoft 96 / 10.1 |
| Docs | `protocol.md`, `register-map.md` | `xml-protocol.md` (nothing verified on hardware yet) |

The plan to support both is `hal-split.md` (agreed): a common `ILoggerDevice`, recordings
(Modbus = one, reconstructed), a per-device `DeviceProfile` and optional feature objects that
the UI shows or hides. Device facts and the vendor's software list: `devices.md`.

## Where things are

- `main`: released code (v0.13.1).
- `feat/xml-logger-docs` (pushed, **not merged**): the XML protocol docs, the HAL split plan, the
  vendor software and product survey, this handoff and the roadmap. Merge it (PR) before or at the
  start of the implementation, or branch the implementation from it.

## Hardware

| Unit | Protocol | Notes |
|---|---|---|
| TERMIO 15, serial `000033651903`, made 2019 | Modbus, type `0x0310`, rev 1:30 | Temperature only. External reader |
| TERMIOPLUS, serial `000050052005`, made 2020 | Modbus, type `0x0210`, rev 1:30 | Temperature + humidity. External reader |
| Reader alone | — | Transparent bridge: no reply without a logger; 2-byte HID feature report reads `00 00`, never written (`protocol.md`) |
| **Termio-2** (ordered 2026-12-15) | expected XML | Shop: 0.01 °C, from 1 min, sampling every 30 s. The owner says the new one refreshes the live value **2 × per second**: to be tested |
| **TERMIOPLUS, current production** (ordered 2026-12-15) | **unknown** | Its USB ID tells which protocol today's TERMIOPLUS uses: `7878:7000` Modbus, `0403:6030` XML |

On Apple Silicon, connect through a USB hub or dock (`protocol.md`, Modbus reader loses bytes
when plugged in directly). Whether the FT260 needs the same is unknown.

## Reference material (outside the repo)

- `~/Downloads/TempLogger`: decompiled TempLogger (Modbus). Source of `register-map.md`.
- `~/Downloads/LogSoft`: decompiled LogSoft 96 (XML). Key files: `Komunikacja.cs` (transports,
  XMODEM state machine), `HidSharpWrapper.cs`, `LibFT260.cs`, `cBlock.cs`, `cSender.cs`,
  `cCrc16.cs`, `cDataManager.cs`, `Logi.cs`, `MainForm.cs`.
- Vendor documents (protocol 2011–2012, FT260 note 2026, bootloader, XMODEM handout): e-mail
  thread from Termoprodukt R&D, 2026-12-15, in the owner's mailbox. Not stored in the repo, by
  the owner's choice; `xml-protocol.md` summarises them.
- LogSoft 10.1 and v0.46: https://termoprodukt.com.pl/oprogramowanie (`LogSoft10_1.zip`,
  `logsoftv46.zip`). 10.1 is an Inno Setup installer (`innoextract`, installed via Homebrew).
  Earlier copies were in a session scratchpad and may be gone.

## Working rules (from the owner)

- Summarise every change (what, why, tests, docs) and commit only through the
  `present-commit-candidate` skill, one commit per run; the owner reviews before each commit.
- A failing test is a question: change a test only when its behaviour was changed on purpose,
  and say so.
- Web UI: stock Bootstrap and library CSS, no custom CSS.
- Hardware: **dump before write**; read-only first on any new unit. On XML loggers never send
  `D`, `e`, `v`, `F`, `U`, `?`, `r` (`xml-protocol.md`, safety rules). Only one program can hold a
  logger at a time (CLI, web app or vendor app).
- CSV only (no PDF); no host-clock dependency in device logic.

## Next steps

Follow `roadmap.md`, "XML line and HAL split". In short:

1. **Phase 1 — HAL split on Modbus only, no behaviour change** (can start now): recordings,
   `DeviceProfile`, optional feature objects, UI driven by them; C# and TS together; all existing
   tests keep passing.
2. **Phase 2 — XML groundwork without hardware**: FT260 transport, XMODEM-CRC client, XML tree
   and data parsers, a read-only dump command; unit tests from LogSoft's code.
3. **Phase 3 — first session with the new loggers**: identify both by USB ID, read-only dumps,
   live refresh rate test, save everything to `testdata/`, fill the unknowns in
   `xml-protocol.md`.
4. **Phase 4 — `XmlLoggerDevice`**, factory by USB ID, UI.

## Commands

```sh
dotnet build src/TermioLog.slnx && dotnet test src/TermioLog.slnx
dotnet run --project src/TermioLog.Console -- test        # read-only link test
dotnet run --project src/TermioLog.Console -- info --mock # offline
cd web && npm install && npm test && npm run typecheck && npm run dev
ioreg -p IOUSB -l -w0 | grep -E '"(USB Product Name|idVendor|idProduct)"'   # which USB ID
```

Releases: repo skill `create-release`; Pages deploys from `v*` tags only.
