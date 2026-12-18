# TERMIOPLUS (XML line), serial 1301126

**From a real logger**: firmware 1.4.2 (revision 610), model `TPlogA1`, FT260 `0403:6030`, read on
2026-12-18. The files are as the logger sent them, without the padding of the last block.

| File | Command | State |
|---|---|---|
| `conf.xml` | `c` | no converters (`<units/>`), 11 commands |
| `tree.xml` | `a` | as received: memory empty, clock never set, alarms inactive |
| `changes.xml` | `d` | one second later |
| `files.xml` | `f` | two recordings started and stopped from the computer, 15 s interval, 3 and 1 samples |
| `errors.xml` | `X` | after an interval change sent while recording |

Used by C# `XmlTermioplusTests` and web `test/xml-termioplus.test.ts`.
