# TermioLog

Read and set up a **Termoprodukt "Logger"** USB temperature datalogger from a Mac, PC or Linux
computer, in your browser, with nothing to install. The manufacturer's own software
(TempLogger, LogSoft) runs only on Windows; TermioLog does the same jobs anywhere.

## [**→ Open TermioLog**](https://termio-log.kusnierz.pl)  
[→ No Device? -> Demo Mode](https://termio-log.kusnierz.pl/?demo)

Works in desktop **Chrome, Edge, Opera or Brave**. To look around without a logger, open the
[**demo with a simulated logger**](https://termio-log.kusnierz.pl/?demo) (temperature and humidity;
the Demo button lets you choose temperature only, or a logger with docking station or with
USB port).

> [!NOTE]
> **Tested on macOS with four loggers:** a **TERMIO 15** (temperature) and a **TERMIOPLUS**
> (TERMIO+ on the unit; temperature and humidity), both **with docking station**, and a newer
> **TERMIOPLUS** and **Termio-2** (temperature, two decimals), both **with USB port**. Other models
> and Windows or Linux computers should work but nobody has tried them yet. Use it at your own
> risk, and note your logger's settings before you change them. Have a different model? See [Other loggers](#other-loggers).

## What you can do

- **See the temperature now** (and humidity on TERMIOPLUS), with a chart that grows as the
  logger measures (also while you use the other pages), and the alarm thresholds (min/max).
- **Start and stop recordings**: start now, at a set time, or with the logger's button (with USB
  port also stop at a set time); choose how often it saves a sample and what happens when its memory is full. It tells you how long a
  recording can run.
- **Download the recorded samples** (all, or only a time range), look at them on a
  chart, zoom in, add notes, trim the start and end, and **save as CSV** for Excel or other tools (presets for Excel with a decimal comma
  or point). Open saved CSV files again later, with or without the logger.
- **Set the logger up**: its name, clock (from your computer), alarm thresholds, and save a
  backup of its settings. On a logger with USB port also: when the thresholds raise an alarm,
  whether it flashes (its LED or whole screen) on one, and erasing its memory.
- **Service**: calibration (with a preview of the new value), a link test, and **Save diagnostics
  data**: a file with everything the logger lets us read, to send us when a logger is not
  supported or misbehaves (works with no logger chosen too: pick any USB device).

## With docking station or with USB port?

Termoprodukt makes two kinds of these loggers, sometimes **under the same name** (there is a
TERMIOPLUS of each). Both work with TermioLog, which tells them apart by itself:

| | With docking station | With USB port |
|---|---|---|
| How it connects | on its USB docking station | with a micro-USB cable, straight into the logger |
| In the browser's list | *Logger* | *FT260* |
| Recordings kept | one: a new one replaces it | several, until you erase them |
| As delivered | thresholds raise an alarm | alarms and *Flash on alarm* are **off**: turn them on under *Live* |

## Getting started

1. Plug the logger in: on its USB docking station, or with a cable if it has a USB port.
2. Open [termio-log.kusnierz.pl](https://termio-log.kusnierz.pl) and choose **Connect**, then
   pick *Logger* (with docking station) or *FT260* (with USB port) in the browser's list. Next time the page
   reconnects by itself, except that a logger with USB port has to be picked again after it was unplugged.
3. Close other programs that use the logger first (the vendor app, the command-line tool): only
   one program can talk to it at a time.

**Apple Silicon Macs: connect a logger with a docking station through a USB hub or dock.** Plugged
in directly, or through a plain USB-A to USB-C adapter (even Apple's), it loses data on the way and
nothing works. (A logger with USB port needs no hub.)
The page's **Service → Link test** tells you if the connection is good.

## Good to know

- **With docking station, a new recording replaces the samples stored on the logger**, and there
  is no separate erase. Download first; the page asks before it starts a new recording when
  samples are stored. With USB port, recordings add up until you erase them.
- **The logger does not remember when each sample was taken**, only the start time and the
  interval. With docking station, download a recording **before** you change the interval, or its
  times come out wrong (in the vendor app too). The page warns you. With USB port, each recording
  keeps its own interval.
- **The logger measures only now and then**: with docking station every 30 s, and while
  recording every 15 s (at an interval of 30 s or less, only when it saves a sample); with USB
  port every 15 s (TERMIOPLUS) or 30 s (Termio-2). The Live page shows when the next reading comes.

## Your data stays with you

The page runs entirely in your browser and talks to the logger over USB directly. Your readings,
files and settings are never sent to or shared with anyone: no account, no server. Your
preferences (such as CSV formats and the chart span) are kept in your browser only.

## Command-line tool

For scripts and terminals there is also `termiolog`, a command-line tool for macOS, Windows and
Linux that does the same as the page. Download it from
[Releases](https://github.com/Kusnierz-Maciej/termio-log/releases); see the
[command-line guide](docs/cli.md).

## Other loggers

- **TERMIO** (e.g. Termio-1, -2, -15, -31) measures temperature only. **Tested:** TERMIO 15 with
  docking station and Termio-2 with USB port.
- **TERMIOPLUS** (TERMIO+ on the unit) measures temperature and relative humidity. **Tested:** one
  with docking station and one with USB port.

**When memory is full** you can choose to stop, or to go on recording. Going on, a logger with USB port drops
its oldest samples, but one with docking station **erases everything and starts again** (seen on a
TERMIO 15), so choose *Stop recording* there if you need the data. Stopping was tested on one logger of each kind: both
stopped by themselves and kept every sample.

Still to be tested: the low-battery sign on loggers with USB port.

Have a Termoprodukt logger that does not work, or a model nobody has tried? Please
[open an issue](https://github.com/Kusnierz-Maciej/termio-log/issues) with the model and what you
see, and we can work out together whether and how it can be supported.

## For Termoprodukt

TermioLog is an independent project, made to keep a good logger in use after its software
stopped running on current computers. If you'd like to work together (support for more models,
an official version, or anything else), I'd be glad to hear from you: please get in touch
through [GitHub](https://github.com/Kusnierz-Maciej).

## Termio software for Mac, Linux or the browser

**Is there a Mac or Linux version of the Termio software?** Termoprodukt's programs for these
loggers (*LogSoft*, *Program Termio, Termio+*, TempLogger) run only on Windows. TermioLog is an
independent replacement that runs in Chrome, Edge, Opera or Brave on **macOS** (Intel and
Apple Silicon), **Linux** and **Windows**, with nothing to install. For terminals and scripts
there is also a [command-line tool](docs/cli.md).

**Which loggers?** Termoprodukt USB temperature data loggers **Termio-1, Termio-2, Termio-15,
Termio-31** and temperature + humidity loggers **Termioplus (Termio+)**, with docking station or
with USB port. See [Other loggers](#other-loggers) for what has been tested.

**Can I open the data in Excel?** Yes: download the samples and save them as CSV, with presets
for Excel with a decimal comma or a decimal point.

**Po polsku:** program do rejestratorów temperatury **Termio-1, Termio-2, Termio-15, Termio-31**
i temperatury z wilgotnością **Termioplus (Termio+)** firmy Termoprodukt, na **Maca, Linuksa**
i Windows, w przeglądarce (Chrome, Edge, Opera, Brave), bez instalacji. Zamiennik programów
LogSoft i Program Termio, Termio+, które działają tylko w Windows: odczyt bieżącej temperatury
i wilgotności, start i stop rejestracji, ustawienia i alarmy, pobieranie pomiarów i zapis do
CSV (Excel). [Otwórz TermioLog](https://termio-log.kusnierz.pl).

## More

- [Command-line guide](docs/cli.md)
- [Development](docs/development.md): building the apps, the web code, releases
- Protocol notes: [with docking station](docs/protocol.md) ([register map](docs/register-map.md)),
  [with USB port](docs/xml-protocol.md)

## License

[PolyForm Noncommercial 1.0.0](LICENSE). Not affiliated with Termoprodukt
([termoprodukt.com.pl](http://www.termoprodukt.com.pl)).
