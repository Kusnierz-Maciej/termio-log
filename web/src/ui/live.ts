// The live reading every second, a rolling 10-minute chart, and the alarm thresholds (locked
// while recording, as in the vendor app). Mirrors the TUI's MeasurementsScreen.

import type { Chart } from 'chart.js';
import { type LiveReading, type Thresholds, ThresholdLimits } from '../hal/models';
import { formatDuration, formatTime, naiveNow } from '../hal/time';
import * as actions from './actions';
import { createTimeChart, setThresholdLines, type Point } from './charts';
import { $, alarmsText, hasAlarm, hum, setText, show, temp, tempTone } from './dom';
import type { Page } from './page';
import { Poller, type Shell } from './shell';

const WindowMs = 10 * 60 * 1000;

export class LivePage implements Page {
  readonly id = 'live';
  readonly title = 'Live';
  readonly icon = 'thermometer-half';
  private readonly poller: Poller;
  private chart: Chart | null = null;
  private loaded: Thresholds | null = null;
  private hasHumidity = false;
  private locked = false;
  private seenMin: number | null = null;
  private seenMax: number | null = null;
  private seenSince = Date.now();
  private readonly inputs = ['lv-tmin', 'lv-tmax', 'lv-hmin', 'lv-hmax'].map((id) => $<HTMLInputElement>(id));

  constructor(private readonly shell: Shell) {
    this.poller = new Poller(shell, () => this.poll());
    const reset = $<HTMLButtonElement>('lv-reset');
    reset.addEventListener('click', () => void shell.act(reset, async () => (await actions.resetAlarms(shell), this.poll())));
    const apply = $<HTMLButtonElement>('lv-apply');
    apply.addEventListener('click', () => void shell.act(apply, () => this.apply()));
    $('lv-revert').addEventListener('click', () => this.revert());
    for (const i of this.inputs) i.addEventListener('input', () => this.edited());
    shell.session.addEventListener('state', () => {
      if (shell.session.mode === 'none') this.resetSeries();
    });
  }

  shown() {
    this.poller.start(1000);
  }

  hidden() {
    this.poller.stop();
  }

  isDirty() {
    const t = this.loaded;
    if (!t || this.locked) return false;
    const [a, b, c, d] = this.inputs.map((i) => i.value);
    return a !== fmt(t.tempMin) || b !== fmt(t.tempMax) || (this.hasHumidity && (c !== fmt(t.humMin) || d !== fmt(t.humMax)));
  }

  async load() {
    const { thresholds, config, hasHum } = await this.shell.session.run(async (d) => ({
      thresholds: await d.readThresholds(),
      config: await d.readLoggingConfig(),
      hasHum: d.info.hasHumidity,
    }));
    this.loaded = thresholds;
    this.shell.thresholds = thresholds;
    this.hasHumidity = hasHum;
    this.locked = config.isLogging;
    document.querySelectorAll('.lv-hum-field').forEach((el) => show(el, hasHum));
    show('lv-hum', hasHum);
    for (const i of this.inputs) i.disabled = this.locked;
    ($('lv-apply') as HTMLButtonElement).disabled = this.locked;
    setText(
      'lv-note',
      this.locked
        ? 'Recording is running: stop it to change the thresholds (the vendor app locks them too).'
        : `Temperature ${ThresholdLimits.TempMin} to ${ThresholdLimits.TempMax} °C. Apply writes them to the logger.`,
      this.locked ? 'warning' : null,
    );
    this.ensureChart();
    this.revert();
    await this.poll();
  }

  revert() {
    const t = this.loaded;
    if (!t) return;
    [t.tempMin, t.tempMax, t.humMin, t.humMax].forEach((v, i) => (this.inputs[i].value = fmt(v)));
    this.edited();
  }

  private edited() {
    this.shell.refreshDirty();
  }

  private async poll() {
    const r = await this.shell.session.readLive();
    this.showLive(r);
  }

  private showLive(r: LiveReading) {
    setText('lv-temp', temp(r.temperature), tempTone(r.temperature, this.loaded));
    if (r.humidity !== null) setText('lv-hum', hum(r.humidity));
    setText('lv-alarms', alarmsText(r), hasAlarm(r) ? 'danger' : 'success');
    this.seenMin = Math.min(this.seenMin ?? r.temperature, r.temperature);
    this.seenMax = Math.max(this.seenMax ?? r.temperature, r.temperature);
    setText('lv-range', `${this.seenMin.toFixed(1)} to ${this.seenMax.toFixed(1)} °C over ${formatDuration((Date.now() - this.seenSince) / 1000)}`);
    const now = naiveNow();
    setText('lv-updated', formatTime(now));

    const chart = this.ensureChart();
    const t = now.getTime();
    const push = (i: number, y: number) => {
      const data = chart.data.datasets[i].data as Point[];
      data.push({ x: t, y });
      while (data.length && data[0].x < t - WindowMs) data.shift();
    };
    push(0, r.temperature);
    if (r.humidity !== null && chart.data.datasets[1]) push(1, r.humidity);
    chart.update('none');
  }

  private ensureChart(): Chart {
    if (!this.chart || (this.chart.data.datasets.length > 1) !== this.hasHumidity) {
      this.chart?.destroy();
      this.chart = createTimeChart($<HTMLCanvasElement>('lv-chart'), { humidity: this.hasHumidity });
    }
    setThresholdLines(this.chart, this.loaded);
    return this.chart;
  }

  private resetSeries() {
    this.seenMin = this.seenMax = null;
    this.seenSince = Date.now();
    this.chart?.data.datasets.forEach((d) => (d.data = []));
    this.chart?.update('none');
  }

  private async apply() {
    const current = this.loaded;
    if (!current || !this.isDirty()) return;
    const values = this.inputs.map((i) => (i.value.trim() === '' ? null : Number(i.value)));
    if (values[0] === null || values[1] === null) throw new RangeError('Give both temperature thresholds.');
    if (values.some((v) => v !== null && Number.isNaN(v))) throw new RangeError('The thresholds must be numbers.');
    await this.shell.session.run((d) =>
      d.setThresholds({
        tempMin: values[0]!,
        tempMax: values[1]!,
        humMin: this.hasHumidity ? values[2] : current.humMin,
        humMax: this.hasHumidity ? values[3] : current.humMax,
      }),
    );
    await this.load();
    this.shell.refreshDirty();
  }
}

const fmt = (v: number | null) => (v === null ? '' : v.toFixed(1));
