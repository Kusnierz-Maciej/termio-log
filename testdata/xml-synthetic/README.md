# Synthetic XML-line files

**Not from a logger.** Written by hand from `docs/xml-protocol.md` and LogSoft's parsing code,
to test the XML file parsers before the first real dump. They also drive the demo with USB port and
`--mock-xml`. `expected.json` holds what
both ports read from them: C# `XmlFilesTests`, web `test/xml-files.test.ts`.

| File | Command | Root |
|---|---|---|
| `conf.xml` | `c` | `<tploggerconf>` |
| `tree.xml` | `a` | `<tploggerdata>` (whole tree) |
| `changes.xml` | `d` | `<tploggerdata>` (changing values) |
| `files.xml` | `f` | `<files>` (three recordings: temperature, temperature + humidity, empty) |
| `errors.xml` | `X` | `<errors>` |

Real dumps go in a folder of their own (`testdata/xml-<unit>/`), never over these.
