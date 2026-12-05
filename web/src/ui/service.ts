// Calibration (the vendor app's hidden "Korekta" tab), the link test, and the protocol log.
// Mirrors the TUI's CalibrationScreen and ConnectionScreen; the protocol log is new.

import type { LoggedFrame } from '../app/session';
import { CorrectionMax, CorrectionMin, encodeCorrection, encodeCorrectionNotSet } from '../hal/codec';
import { linkVerdict, type LinkTestStep } from '../hal/link-test';
import { toHex } from '../hal/modbus';
import type { Calibration, LiveReading } from '../hal/models';
import { ask, toast } from './dialogs';
import { $, setText, show } from './dom';
import type { Page } from './page';
import type { Shell } from './shell';

export class ServicePage implements Page {
  readonly id = 'service';
  readonly title = 'Service';
  readonly icon = 'tools';
  readonly worksDisconnected = true;
  private loaded: Calibration | null = null;
  private reading: LiveReading | null = null;
  private hasHumidity = false;
  private readonly newTemp = $<HTMLInputElement>('sv-new-temp');
  private readonly newHum = $<HTMLInputElement>('sv-new-hum');
  private readonly unset = $<HTMLInputElement>('sv-unset');
  private logScheduled = false;

  constructor(private readonly shell: Shell) {
    const btn = (id: string) => $<HTMLButtonElement>(id);
    btn('sv-apply').addEventListener('click', () => void shell.act(btn('sv-apply'), () => this.apply()));
    btn('sv-revert').addEventListener('click', () => this.revert());
    btn('sv-test').addEventListener('click', () => void shell.act(btn('sv-test'), () => this.linkTest()));
    btn('sv-log-clear').addEventListener('click', () => shell.session.clearFrames());
    btn('sv-log-copy').addEventListener('click', () =>
      void navigator.clipboard.writeText(shell.session.frames.map(frameLine).join('\n')).then(() => toast('Protocol log copied.')),
    );
    $('sv-log-pause').addEventListener('change', () => this.renderLog());
    for (const el of [this.newTemp, this.newHum, this.unset])
      el.addEventListener('input', () => {
        shell.refreshDirty();
        this.showPreview();
      });
    shell.session.addEventListener('frames', () => this.scheduleLog());
    shell.session.addEventListener('state', () => this.showCalibrationState());
  }

  shown() {
    this.showCalibrationState();
    this.renderLog();
  }

  isDirty() {
    return this.newTemp.value.trim() !== '' || (this.hasHumidity && this.newHum.value.trim() !== '') || this.unset.checked;
  }

  /** Keeps "Reading now" current at the top bar's refresh rate. */
  async refresh() {
    if (this.loaded) await this.readNow();
  }

  async load() {
    const { cal, hasHum } = await this.shell.session.run(async (d) => ({ cal: await d.readCalibration(), hasHum: d.info.hasHumidity }));
    this.loaded = cal;
    this.hasHumidity = hasHum;
    document.querySelectorAll('.sv-hum').forEach((el) => show(el, hasHum));
    setText('sv-cur-temp', describe(cal.tempOffset, cal.tempRaw, '°C'));
    setText('sv-cur-hum', describe(cal.humOffset, cal.humRaw, '%RH'));
    this.showCalibrationState();
    await this.readNow();
  }

  private async readNow() {
    this.reading = await this.shell.session.readLive();
    this.showPreview();
  }

  /** Reading now, and the same reading with the typed offset in place of the current one. */
  private showPreview() {
    const r = this.reading;
    const cal = this.loaded;
    const fill = (k: 'temp' | 'hum', now: number | null, current: number | null, input: HTMLInputElement) => {
      $<HTMLInputElement>(`sv-now-${k}`).value = now === null ? '' : now.toFixed(1);
      const typed = input.value.trim() === '' ? null : Number(input.value);
      const next = this.unset.checked ? 0 : typed !== null && !Number.isNaN(typed) ? typed : current ?? 0;
      $<HTMLInputElement>(`sv-with-${k}`).value = now === null ? '' : (now - (current ?? 0) + next).toFixed(1);
    };
    if (!r || !cal) return;
    fill('temp', r.temperature, cal.tempOffset, this.newTemp);
    if (this.hasHumidity) fill('hum', r.humidity, cal.humOffset, this.newHum);
  }

  revert() {
    this.newTemp.value = '';
    this.newHum.value = '';
    this.unset.checked = false;
    this.shell.refreshDirty();
    this.showPreview();
  }

  private showCalibrationState() {
    const on = this.shell.isConnected && this.loaded !== null;
    show('sv-cal-on', on);
    show('sv-cal-off', !on);
  }

  private async apply() {
    const current = this.loaded;
    if (!current || !this.isDirty()) return;
    const parse = (input: HTMLInputElement) => {
      const t = input.value.trim();
      if (t === '') return null;
      const v = Number(t);
      if (Number.isNaN(v)) throw new RangeError('Corrections are numbers, e.g. -0.5 or 1.2.');
      if (v < CorrectionMin || v > CorrectionMax) throw new RangeError(`Corrections go from ${CorrectionMin} to ${CorrectionMax}.`);
      return v;
    };
    const temp = parse(this.newTemp);
    const hum = this.hasHumidity ? parse(this.newHum) : null;
    const unset = this.unset.checked;
    if (unset && (temp !== null || hum !== null)) throw new RangeError('Either type new values or return to "not set", not both.');

    const lines = unset
      ? [
          `Temperature: ${describe(current.tempOffset, current.tempRaw, '°C')} → not set (raw 0x${hex4(encodeCorrectionNotSet(current.tempRaw ?? 0))})`,
          ...(this.hasHumidity ? [`Humidity: ${describe(current.humOffset, current.humRaw, '%RH')} → not set`] : []),
        ]
      : [
          ...(temp !== null
            ? [`Temperature: ${describe(current.tempOffset, current.tempRaw, '°C')} → ${describe(temp, encodeCorrection(current.tempRaw ?? 0, temp), '°C')}`]
            : []),
          ...(hum !== null
            ? [`Humidity: ${describe(current.humOffset, current.humRaw, '%RH')} → ${describe(hum, encodeCorrection(current.humRaw ?? 0, hum), '%RH')}`]
            : []),
        ];
    const answer = await ask(
      'Write calibration?',
      `${lines.join('\n')}\n\nHave you noted the current values? The logger keeps no other copy.`,
      [{ label: 'Write', cls: 'btn-danger' }, { label: 'Cancel', cls: 'btn-outline-secondary' }],
    );
    if (answer !== 0) return;
    await this.shell.session.run((d) => (unset ? d.unsetCalibration() : d.setCalibration({ tempOffset: temp, humOffset: hum })));
    this.revert();
    await this.load();
    toast('Calibration written.', 'success');
  }

  private async linkTest() {
    const rounds = Math.max(1, Math.min(100, Number($<HTMLInputElement>('sv-rounds').value) || 10));
    show('sv-test-result', false);
    const steps = await this.shell.session.runLinkTest(rounds, (done, total) => setText('sv-test-progress', `${done} / ${total}`));
    setText('sv-test-progress', '');
    this.showLinkTest(steps);
  }

  private showLinkTest(steps: LinkTestStep[]) {
    const rows = steps.map((s) => {
      const ok = s.attempts.filter((a) => a.outcome === 'ok');
      const none = s.attempts.filter((a) => a.outcome === 'noReply').length;
      const partial = s.attempts.filter((a) => a.outcome === 'incomplete');
      const parts: string[] = [];
      if (ok.length) parts.push(`avg ${Math.round(ok.reduce((t, a) => t + a.elapsedMs, 0) / ok.length)} ms`);
      if (none) parts.push(`${none} no reply`);
      if (partial.length)
        parts.push(
          `${partial.length} incomplete (got ${Math.min(...partial.map((a) => a.bytesReceived))}–${Math.max(...partial.map((a) => a.bytesReceived))} of ${s.expectedBytes} bytes)`,
        );
      const tr = document.createElement('tr');
      for (const text of [`${s.registers} reg (${s.expectedBytes} bytes)`, `${ok.length} / ${s.attempts.length}`, parts.join(', ')]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    });
    $('sv-test-rows').replaceChildren(...rows);

    const verdict = linkVerdict(steps);
    const [text, advice] = {
      ok: ['OK: communication works.', ''],
      noReply: [
        'FAIL: the logger does not answer.',
        'Check the cable, and that no other program (the termiolog CLI or TUI, the vendor app) has it open. Then unplug and replug it.',
      ],
      losesBytes: [
        'FAIL: longer replies lose bytes.',
        'Seen on Apple Silicon Macs with the logger plugged in directly or through an adapter. Connect it through a USB hub or dock.',
      ],
      unreliable: ['FAIL: some reads failed.', 'Try another USB port or a hub, then run the test again.'],
    }[verdict];
    const el = $('sv-verdict');
    el.className = `alert mb-2 ${verdict === 'ok' ? 'alert-success' : 'alert-danger'}`;
    el.replaceChildren(Object.assign(document.createElement('strong'), { textContent: text }), advice ? ` ${advice}` : '');
    show('sv-test-result', true);
  }

  /** Render at most once per frame: a download logs hundreds of frames. */
  private scheduleLog() {
    if (this.logScheduled) return;
    this.logScheduled = true;
    requestAnimationFrame(() => {
      this.logScheduled = false;
      this.renderLog();
    });
  }

  private renderLog() {
    if ($<HTMLInputElement>('sv-log-pause').checked || $('page-service').classList.contains('d-none')) return;
    const frames = this.shell.session.frames.slice(-100).reverse();
    $('sv-log-rows').innerHTML = frames
      .map((f) => {
        const tone = f.direction === 'tx' ? '' : f.ok ? 'text-success' : 'text-danger';
        const bytes = f.bytes.length ? toHex(f.bytes) : '<span class="text-body-secondary">(nothing)</span>';
        return `<tr><td class="text-nowrap">${time(f.time)}</td><td>${f.direction === 'tx' ? '→' : '←'}</td><td class="text-break">${bytes}</td><td class="text-nowrap ${tone}">${escape(result(f))}</td></tr>`;
      })
      .join('');
  }
}

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

function describe(value: number | null, raw: number | null | undefined, unit: string) {
  const v = value === null ? 'not set' : `${value > 0 ? '+' : ''}${value.toFixed(1)} ${unit}`;
  return raw !== null && raw !== undefined ? `${v} (raw 0x${hex4(raw)})` : v;
}

const time = (d: Date) => d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
const result = (f: LoggedFrame) => (f.direction === 'tx' ? '' : f.ok ? 'CRC OK' : (f.error ?? 'failed').replace(/\.$/, ''));
const frameLine = (f: LoggedFrame) => `${time(f.time)} ${f.direction === 'tx' ? '->' : '<-'} ${toHex(f.bytes)} ${result(f)}`.trim();
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
