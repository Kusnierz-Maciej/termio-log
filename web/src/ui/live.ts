// The live reading at the top bar's refresh interval, a chart of the readings since the page
// opened, and the alarm thresholds (locked while recording, as in the vendor app). Mirrors the
// TUI's MeasurementsScreen.
//
// Chart span: a fixed span (1 min, 10 min, 1 h) always spans edge to edge and ends now, so with
// less data the line fills in from the right; Dynamic runs from the first reading to now.

import type { Chart } from 'chart.js';
import { type LiveReading, type Sample, type Thresholds, ThresholdLimits } from '../hal/models';
import { formatDuration, formatTime, naiveNow } from '../hal/time';
import * as actions from './actions';
import { createTimeChart, destroyChart, setThresholdLines, type Point } from './charts';
import { toast } from './dialogs';
import { $, hum, setText, show, showAlarms, temp, tempTone } from './dom';
import type { Page } from './page';
import type { Shell } from './shell';

/** Readings kept for the chart (Dynamic can show them all): 6 hours at one per second. */
const MaxPoints = 6 * 3600;

export class LivePage implements Page {
  readonly id = 'live';
  readonly title = 'Live';
  readonly icon = 'thermometer-half';
  private chart: Chart | null = null;
  private loaded: Thresholds | null = null;
  private hasHumidity = false;
  private locked = false;
  private seenMin: number | null = null;
  private seenMax: number | null = null;
  private seenSince = Date.now();
  private readonly inputs = ['lv-tmin', 'lv-tmax', 'lv-hmin', 'lv-hmax'].map((id) => $<HTMLInputElement>(id));
  /** Chart span in seconds; 0 = Dynamic. */
  private spanSeconds = Number(localStorage.getItem('termiolog.liveSpan') ?? 600);
  /** Moves the fixed window along between readings. */
  private ticker: ReturnType<typeof setInterval> | undefined;
  /** Scrolled back: the fixed window stays at this end time instead of following now. */
  private pinnedEnd: number | null = null;
  private readonly scroll = $<HTMLInputElement>('lv-scroll');

  /** Zoomed by dragging: the axis stays where the zoom put it until Reset zoom. */
  private zoomed = false;
  private showThresholds = localStorage.getItem('termiolog.thresholds') !== 'off';

  constructor(private readonly shell: Shell) {
    const span = $<HTMLSelectElement>('lv-span');
    span.value = String(this.spanSeconds);
    if (span.selectedIndex < 0) span.value = String((this.spanSeconds = 600));
    span.addEventListener('change', () => {
      this.spanSeconds = Number(span.value);
      localStorage.setItem('termiolog.liveSpan', span.value);
      this.pinnedEnd = null;
      this.resetZoom();
    });
    const thr = $<HTMLInputElement>('lv-thr');
    thr.checked = this.showThresholds;
    thr.addEventListener('change', () => {
      this.showThresholds = thr.checked;
      localStorage.setItem('termiolog.thresholds', thr.checked ? 'on' : 'off');
      if (this.chart) setThresholdLines(this.chart, this.showThresholds ? this.loaded : null);
    });
    $('lv-zoom-reset').addEventListener('click', () => this.resetZoom());
    $('lv-clear').addEventListener('click', () => {
      this.resetSeries();
      setText('lv-range', '–');
    });
    // Slider at the right end = follow now; anywhere else pins the window there.
    this.scroll.addEventListener('input', () => {
      const r = this.scrollRange();
      const v = Number(this.scroll.value);
      this.pinnedEnd = !r || v >= 1000 ? null : r.oldestEnd + ((r.now - r.oldestEnd) * v) / 1000;
      this.updateAxis();
    });
    $('lv-follow').addEventListener('click', () => {
      this.pinnedEnd = null;
      this.updateAxis();
    });
    $('lv-export').addEventListener('click', () => this.openInData());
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

  refresh() {
    return this.poll();
  }

  shown() {
    this.ticker = setInterval(() => this.updateAxis(), 1000);
  }

  hidden() {
    clearInterval(this.ticker);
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
    showAlarms('lv-alarms', r);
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
      if (data.length > MaxPoints) data.splice(0, data.length - MaxPoints);
    };
    push(0, r.temperature);
    if (r.humidity !== null && chart.data.datasets[1]) push(1, r.humidity);
    this.updateAxis();
  }

  /**
   * Fixed span: [end − span, end], where end is now (following) or where the slider pinned it.
   * Dynamic: [first reading, now].
   */
  private updateAxis() {
    const chart = this.chart;
    if (!chart) return;
    if (this.zoomed) {
      chart.update('none');
      return;
    }
    const now = naiveNow().getTime();
    const first = this.points()[0]?.x ?? now;
    const x = chart.options.scales!.x!;
    const r = this.scrollRange();
    show('lv-scroll-wrap', !!r);
    if (this.spanSeconds > 0) {
      const end = r && this.pinnedEnd !== null ? Math.min(Math.max(this.pinnedEnd, r.oldestEnd), now) : now;
      x.max = end;
      x.min = end - this.spanSeconds * 1000;
      if (r) {
        const following = this.pinnedEnd === null;
        this.scroll.value = following ? '1000' : String(Math.round((1000 * (end - r.oldestEnd)) / Math.max(1, now - r.oldestEnd)));
        setText('lv-scroll-text', following ? 'now' : `to ${formatTime(new Date(end))}`);
        show('lv-follow', !following);
      }
    } else {
      x.max = now;
      x.min = Math.min(first, now - 10_000);
    }
    chart.update('none');
  }

  /** With a fixed span and more readings than fit: the window's possible end times. */
  private scrollRange(): { oldestEnd: number; now: number } | null {
    const first = this.points()[0]?.x;
    if (this.spanSeconds <= 0 || first === undefined) return null;
    const now = naiveNow().getTime();
    const oldestEnd = first + this.spanSeconds * 1000;
    return oldestEnd < now ? { oldestEnd, now } : null;
  }

  private points(i = 0): Point[] {
    return (this.chart?.data.datasets[i]?.data as Point[] | undefined) ?? [];
  }

  /** Hand the readings to the Data page as samples, to trim, add notes and save as CSV. */
  private openInData() {
    const temps = this.points(0);
    if (temps.length === 0) {
      toast('No readings yet.', 'warning');
      return;
    }
    const hums = this.points(1);
    const info = this.shell.session.info;
    const samples: Sample[] = temps.map((p, i) => ({
      index: i + 1,
      timestamp: new Date(p.x),
      temperature: p.y,
      humidity: this.hasHumidity ? (hums[i]?.y ?? null) : null,
    }));
    // Readings are not evenly spaced; the CSV's Interval is the average step.
    const step = temps.length > 1 ? Math.round((temps[temps.length - 1].x - temps[0].x) / 1000 / (temps.length - 1)) : 0;
    this.shell.openSamples(
      {
        samples,
        meta: {
          loggerName: info?.name ?? '',
          serialNumber: info?.serialNumber ?? '',
          firmwareVersion: info?.firmwareVersion ?? 0,
          start: samples[0].timestamp,
          intervalSeconds: step,
          hasHumidity: this.hasHumidity,
        },
        thresholds: this.loaded,
        source: 'live',
        notes: new Map(),
      },
      'Live readings',
    );
  }

  private ensureChart(): Chart {
    if (!this.chart || (this.chart.data.datasets.length > 1) !== this.hasHumidity) {
      destroyChart(this.chart);
      this.chart = createTimeChart($<HTMLCanvasElement>('lv-chart'), {
        humidity: this.hasHumidity,
        onZoom: () => {
          if (this.resettingZoom) return; // the plugin reports its own reset as a zoom
          this.zoomed = true;
          show('lv-zoom-reset', true);
          show('lv-scroll-wrap', false);
        },
      });
    }
    setThresholdLines(this.chart, this.showThresholds ? this.loaded : null);
    return this.chart;
  }

  private resettingZoom = false;

  private resetZoom() {
    this.zoomed = false;
    show('lv-zoom-reset', false);
    this.resettingZoom = true;
    try {
      this.chart?.resetZoom('none');
    } finally {
      this.resettingZoom = false;
    }
    this.updateAxis();
  }

  private resetSeries() {
    this.seenMin = this.seenMax = null;
    this.seenSince = Date.now();
    this.pinnedEnd = null;
    this.chart?.data.datasets.forEach((d) => (d.data = []));
    this.resetZoom();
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
