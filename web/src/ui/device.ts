// Name, clock and identity, plus a settings backup. The name is an edit (Apply); the clock
// buttons act straight away. Mirrors the TUI's DeviceScreen.

import { NameBytes, nameByteCount } from '../hal/codec';
import type { LoggerDevice } from '../hal/logger-device';
import { Reg } from '../hal/reg';
import { formatDate, formatDateTime, formatDuration, formatRoundTrip, formatTimeSpan, naiveNow, parseNaive, toInputValue } from '../hal/time';
import * as actions from './actions';
import { toast } from './dialogs';
import { $, fileStamp, modeText, saveFile, setIconText, setText, showYesNo } from './dom';
import type { Page } from './page';
import type { Shell } from './shell';

export class DevicePage implements Page {
  readonly id = 'device';
  readonly title = 'Device';
  readonly icon = 'cpu';
  private loadedName: string | null = null;
  /** Logger clock minus this computer's, in ms; the shown clock ticks without polling. */
  private drift: number | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly name = $<HTMLInputElement>('dv-name');

  constructor(private readonly shell: Shell) {
    const btn = (id: string) => $<HTMLButtonElement>(id);
    btn('dv-apply').addEventListener('click', () => void shell.act(btn('dv-apply'), () => this.apply()));
    btn('dv-revert').addEventListener('click', () => this.revert());
    btn('dv-sync').addEventListener('click', () => void shell.act(btn('dv-sync'), async () => (await actions.syncClock(shell), this.load())));
    btn('dv-set').addEventListener('click', () => void shell.act(btn('dv-set'), () => this.setClock()));
    btn('dv-backup').addEventListener('click', () => void shell.act(btn('dv-backup'), () => this.backup()));
    this.name.addEventListener('input', () => this.edited());
  }

  shown() {
    this.timer = setInterval(() => this.updateClocks(), 1000);
  }

  hidden() {
    clearInterval(this.timer);
  }

  isDirty() {
    return this.loadedName !== null && this.name.value !== this.loadedName;
  }

  async load() {
    const { name, clock, info } = await this.shell.session.run(async (d) => ({
      name: await d.readName(),
      clock: await d.readClock(),
      info: d.info,
    }));
    this.drift = clock.getTime() - naiveNow().getTime();
    this.loadedName = name;
    this.name.value = name;
    if (!$<HTMLInputElement>('dv-set-to').value) $<HTMLInputElement>('dv-set-to').value = toInputValue(naiveNow());
    this.updateClocks();
    this.edited();

    setText('dv-serial', info.serialNumber);
    // As the vendor app shows them: model 0x0310 as "0310", reg 22 = 286 (0x011E) as "1:30".
    setText('dv-type', info.deviceType.toString(16).toUpperCase().padStart(4, '0'));
    setText('dv-firmware', `${info.firmwareVersion >> 8}:${info.firmwareVersion & 0xff}`);
    setText('dv-produced', info.productionDate ? formatDate(info.productionDate) : '–');
    showYesNo('dv-activated', info.isActivated, info.isActivated ? `yes${info.activationDate ? `, ${formatDate(info.activationDate)}` : ''}` : 'no');
    setText('dv-sensors', info.hasHumidity ? 'temperature and humidity' : 'temperature only');
  }

  revert() {
    if (this.loadedName === null) return;
    this.name.value = this.loadedName;
    this.edited();
  }

  private edited() {
    const bytes = nameByteCount(this.name.value);
    this.name.classList.toggle('is-invalid', bytes > NameBytes);
    setText('dv-name-hint', `${bytes} of ${NameBytes} bytes (letters like ą or ł take two)`, bytes > NameBytes ? 'danger' : null);
    this.shell.refreshDirty();
  }

  private updateClocks() {
    const now = naiveNow();
    setText('dv-computer-clock', formatDateTime(now));
    if (this.drift === null) return;
    const s = this.drift / 1000;
    setIconText(
      'dv-logger-clock',
      Math.abs(s) < 3 ? 'check-circle-fill' : 'exclamation-circle-fill',
      `${formatDateTime(new Date(now.getTime() + this.drift))} ` +
        (Math.abs(s) < 3 ? '(matches)' : `(${formatDuration(s)} ${s < 0 ? 'behind' : 'ahead'})`),
      null,
      Math.abs(s) < 3 ? 'success' : Math.abs(s) < 60 ? 'secondary' : 'warning',
      true, // icon after the time, so the logger and computer times line up
    );
  }

  private async apply() {
    if (!this.isDirty()) return;
    const name = this.name.value;
    if (nameByteCount(name) > NameBytes)
      throw new RangeError(`The name is too long: the logger keeps ${NameBytes} bytes (letters like ą or ł take two).`);
    await this.shell.session.run((d) => d.setName(name));
    this.shell.session.dispatchEvent(new Event('state')); // the navbar shows the name
    await this.load();
    toast('Name saved.', 'success');
  }

  private async setClock() {
    const value = parseNaive($<HTMLInputElement>('dv-set-to').value);
    if (!value) throw new RangeError('Choose the date and time to set.');
    await this.shell.session.run((d) => d.setClock(value));
    await this.load();
    toast(`Clock set to ${formatDateTime(value)}.`, 'success');
  }

  /** All settings, decoded and as raw registers, to a JSON file. */
  private async backup() {
    const data = await this.shell.session.run(async (d) => {
      const raw = await rawBlock(d, 0, 29);
      const block2 = await rawBlock(d, Reg.Name, 90);
      const config = await d.readLoggingConfig();
      return {
        savedAt: new Date().toISOString(),
        info: { ...d.info, productionDate: d.info.productionDate && formatDate(d.info.productionDate), activationDate: d.info.activationDate && formatDate(d.info.activationDate) },
        clock: formatRoundTrip(await d.readClock()),
        logging: {
          startMode: modeText(config.startMode),
          scheduledStart: config.scheduledStart && formatRoundTrip(config.scheduledStart),
          interval: formatTimeSpan(config.intervalSeconds),
          memoryFull: config.memoryFull === 1 ? 'Overwrite' : 'Stop',
          isLogging: config.isLogging,
        },
        thresholds: await d.readThresholds(),
        calibration: await d.readCalibration(),
        storedSamples: await d.readStoredSampleCount(),
        registers: { from0: raw, from256: block2 },
      };
    });
    if (await saveFile(`termiolog-${data.info.serialNumber}-settings-${fileStamp()}.json`, JSON.stringify(data, null, 2), 'application/json', 'JSON file'))
      toast('Settings backup saved.', 'success');
  }
}

/** Raw register words as hex strings, for the backup file. */
async function rawBlock(d: LoggerDevice, start: number, count: number): Promise<string[]> {
  const words = await d.readRegisters(start, count);
  return words.map((w) => w.toString(16).toUpperCase().padStart(4, '0'));
}
