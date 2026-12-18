# Termio-2 (XML line, temperature only), serial 131226

**From a real logger**: firmware 1.4.2 (revision 610), model `TPlogA1` (the same text as the
TERMIOPLUS), FT260 `0403:6030`, read on 2026-12-18 before anything was written to it. The files are
as the logger sent them, without the padding of the last block.

| File | Command | State |
|---|---|---|
| `conf.xml` | `c` | one converter (°C and °F, 2 decimals, its values as `<prop name="…">`), 11 commands |
| `tree.xml` | `a` | as received: memory empty, clock never set, alarms inactive |
| `changes.xml` | `d` | about a second later |

Used by C# `XmlTermio2Tests` and web `test/xml-termio-2.test.ts`.
