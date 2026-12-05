// The live reading at the top bar's refresh interval, a chart of the readings since the page
// opened, and the alarm thresholds (locked while recording, as in the vendor app). Mirrors the
// TUI's MeasurementsScreen.
//
// Chart span: a fixed span (1 min, 10 min, 1 h) always spans edge to edge and ends now, so with
// less data the line fills in from the right; Dynamic runs from the first reading to now.

import type { Chart } from 'chart.js';
import { type LiveReading, type Sample, type Thresholds, ThresholdLimits, isLogging } from '../hal/models';
import { formatDuration, formatTime, formatTimeSpan, naiveNow, toNaive } from '../hal/time';
import { type CountdownState, nextMeasurement } from '../app/measurement';
import * as actions from './actions';
import { createOverview, createTimeChart, destroyChart, setThresholdLines, type Overview, type Point } from './charts';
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
  /** The logger's recording interval, for its countdown to the next saved sample. */
  private intervalSeconds = 60;
  /** The logger's countdown to its next measurement, as of the last refresh; null if unknown. */
  private countdown: CountdownState | null = null;
  private readonly inputs = ['lv-tmin', 'lv-tmax', 'lv-hmin', 'lv-hmax'].map((id) => $<HTMLInputElement>(id));
  /** Chart span in seconds; 0 = Dynamic. */
  private spanSeconds = Number(localStorage.getItem('termiolog.liveSpan') ?? 600);
  /** Moves the fixed window along between readings. */
  private ticker: ReturnType<typeof setTimeout> | undefined;
  /** Scrolled back: the fixed window stays at this end time instead of following now. */
  private overview: Overview | null = null;
  /** Width the overview box was given while following the latest readings; null = the span. */
  private followWidth: number | null = null;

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
      for (const id of ['lv-min', 'lv-max', 'lv-for', 'lv-updated']) setText(id, '–');
    });
    $('lv-export').addEventListener('click', () => this.openInData());
    const reset = $<HTMLButtonElement>('lv-reset');
    reset.addEventListener('click', () => void shell.act(reset, async () => (await actions.resetAlarms(shell), this.poll())));
    const apply = $<HTMLButtonElement>('lv-apply');
    apply.addEventListener('click', () => void shell.act(apply, () => this.apply()));
    $('lv-revert').addEventListener('click', () => this.revert());
    for (const i of this.inputs) {
      i.addEventListener('input', () => this.edited());
      // Always one decimal, the logger's resolution: -1 becomes -1.0.
      i.addEventListener('change', () => {
        if (i.value.trim() !== '' && !Number.isNaN(Number(i.value))) i.value = fmt(Math.round(Number(i.value) * 10) / 10);
        this.edited();
      });
    }
    const limits = [ThresholdLimits.TempMin, ThresholdLimits.TempMax, ThresholdLimits.HumMin, ThresholdLimits.HumMax];
    this.inputs.forEach((i, n) => {
      i.min = String(n < 2 ? limits[0] : limits[2]);
      i.max = String(n < 2 ? limits[1] : limits[3]);
    });
    // − and + change a value by 0.1, within the logger's limits.
    document.querySelectorAll<HTMLButtonElement>('.lv-step').forEach((b) =>
      b.addEventListener('click', () => {
        const i = $<HTMLInputElement>(b.dataset.for!);
        const v = i.value.trim() === '' ? 0 : Number(i.value);
        if (Number.isNaN(v)) return;
        const next = Math.round(v * 10 + Number(b.dataset.step)) / 10;
        i.value = fmt(Math.min(Number(i.max || Infinity), Math.max(Number(i.min || -Infinity), next)));
        this.edited();
      }),
    );
    // A page restored from the browser's back/forward cache starts a fresh series too.
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) this.resetSeries();
    });
    shell.session.addEventListener('state', () => {
      if (shell.session.mode === 'none') this.resetSeries();
    });
  }

  refresh() {
    return this.poll();
  }

  shown() {
    this.tick();
  }

  hidden() {
    clearTimeout(this.ticker);
  }

  /** Once a second, just after the wall clock's second begins, so the panel's clocks flip on it. */
  private tick() {
    this.updateAxis();
    this.showNext();
    clearTimeout(this.ticker);
    this.ticker = setTimeout(() => this.tick(), 1000 - (Date.now() % 1000) + 20);
  }

  /**
   * The two clocks of the Reading panel: time left to the logger's next measurement, and how long
   * readings have been logged. Both come from one reading of the clock in whole seconds, so they
   * change together (Logged for may be up to a second short, from its start's fraction).
   */
  private showNext() {
    const real = Date.now();
    const now = toNaive(new Date(real)).getTime(); // whole seconds, like countdown.nextAt
    const left = this.countdown && Math.max(0, Math.round((this.countdown.nextAt - now) / 1000));
    setText('lv-next', left === null ? '–' : formatTimeSpan(left));
    const logged = Math.floor(real / 1000) - Math.floor(this.seenSince / 1000);
    setText('lv-for', this.seenMin === null ? '–' : formatDuration(logged));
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
    this.intervalSeconds = config.intervalSeconds;
    this.hasHumidity = hasHum;
    this.locked = config.isLogging;
    document.querySelectorAll('.lv-hum-field').forEach((el) => show(el, hasHum));
    show('lv-hum', hasHum);
    for (const i of this.inputs) i.disabled = this.locked;
    ($('lv-apply') as HTMLButtonElement).disabled = this.locked;
    // The ranges are in the ⓘ popover; only the lock needs saying here.
    setText('lv-note', this.locked ? 'Recording is running: stop it to change the thresholds (the vendor app locks them too).' : '', 'warning');
    document.querySelectorAll<HTMLButtonElement>('.lv-step').forEach((b) => (b.disabled = this.locked));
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

  /**
   * Read the live values and the logger's countdown to its next measurement. It measures only
   * now and then, so most refreshes bring the same reading: the chart gets a point only for a new
   * measurement, at the time it was made (app/measurement.ts). Without a countdown, every refresh
   * adds a point, as before.
   */
  private async poll() {
    const r = await this.shell.session.readLive();
    const left = await this.shell.session.run((d) => d.readSecondsToNextMeasurement(isLogging(r), this.intervalSeconds));
    const { state, measuredAt } = nextMeasurement(this.countdown, left, naiveNow().getTime());
    this.countdown = state;
    this.showNext();
    this.showLive(r, measuredAt);
  }

  private showLive(r: LiveReading, measuredAt: number | null) {
    setText('lv-temp', temp(r.temperature), tempTone(r.temperature, this.loaded));
    if (r.humidity !== null) setText('lv-hum', hum(r.humidity));
    showAlarms('lv-alarms', r);
    this.seenMin = Math.min(this.seenMin ?? r.temperature, r.temperature);
    this.seenMax = Math.max(this.seenMax ?? r.temperature, r.temperature);
    setText('lv-min', temp(this.seenMin));
    setText('lv-max', temp(this.seenMax));
    if (measuredAt === null) {
      this.updateAxis();
      return;
    }
    const t = measuredAt;
    // Updated = the time of the last point on the chart.
    setText('lv-updated', formatTime(new Date(t)));
    const chart = this.ensureChart();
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
   * Following: a fixed span ends now ([now − span, now], filling from the right while there are
   * fewer readings); Dynamic runs from the first reading to now. Zoomed or moved in the overview:
   * the range stays where the user put it until Show all.
   */
  private updateAxis() {
    const chart = this.chart;
    if (!chart) return;
    if (!this.zoomed) {
      const now = naiveNow().getTime();
      const first = this.points()[0]?.x ?? now;
      const x = chart.options.scales!.x!;
      x.max = now;
      x.min =
        this.followWidth !== null
          ? now - this.followWidth
          : this.spanSeconds > 0
            ? now - this.spanSeconds * 1000
            : Math.min(first, now - 10_000);
    }
    chart.update('none');
    this.overview?.sync();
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
        thresholds: null, // the Data page shows no thresholds (only the current ones are known)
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
        window: $('lv-window'),
        onZoom: () => {
          if (this.resettingZoom) return; // the plugin reports its own reset as a zoom
          this.setZoomed(true);
          this.setCustom();
        },
      });
      const chart = this.chart;
      this.overview?.destroy();
      this.overview = createOverview($<HTMLCanvasElement>('lv-overview'), {
        points: () => this.points(),
        extent: () => {
          const first = this.points()[0]?.x;
          if (first === undefined) return null;
          const now = naiveNow().getTime();
          // Room for the fixed span even before there are that many readings.
          return { min: Math.min(first, this.spanSeconds > 0 ? now - this.spanSeconds * 1000 : first), max: now };
        },
        shown: () => ({ min: chart.options.scales!.x!.min as number, max: chart.options.scales!.x!.max as number }),
        setRange: (min, max, how) => {
          if (how !== 'move') this.setCustom();
          const x = chart.options.scales!.x!;
          // The box's right edge at the end (moved or resized there): keep following the
          // latest readings with that width.
          if (max >= naiveNow().getTime() - 1500) {
            this.followWidth = max - min;
            this.setZoomed(false);
            this.updateAxis();
            return;
          }
          x.min = min;
          x.max = max;
          this.setZoomed(true);
          chart.update('none');
        },
        reset: () => this.resetZoom(),
      });
    }
    setThresholdLines(this.chart, this.showThresholds ? this.loaded : null);
    return this.chart;
  }

  private resettingZoom = false;

  private setZoomed(zoomed: boolean) {
    this.zoomed = zoomed;
    // Show all also undoes a custom width while following.
    $<HTMLButtonElement>('lv-zoom-reset').disabled = !zoomed && this.followWidth === null;
  }

  /** A width the span menu has no entry for: the menu shows "Custom" until Show all. */
  private setCustom() {
    $<HTMLSelectElement>('lv-span').value = 'custom';
  }

  private resetZoom() {
    this.followWidth = null;
    $<HTMLSelectElement>('lv-span').value = String(this.spanSeconds);
    this.setZoomed(false);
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
    this.countdown = null;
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
