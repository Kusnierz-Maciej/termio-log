// Chart.js setup shared by the Live and Data pages: a time axis in the logger's wall-clock time
// (naive times are kept in UTC fields, so the axis is told to use UTC), threshold lines, and
// colours taken from Bootstrap's CSS variables so the chart follows light and dark mode.

import { threshold } from './format';
import {
  Chart,
  type ChartType,
  Decimation,
  type InteractionItem,
  type InteractionModeFunction,
  Interaction,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  type Scale,
  TimeScale,
  Tooltip,
} from 'chart.js';
import { toFont } from 'chart.js/helpers';
import 'chartjs-adapter-luxon';
import annotationPlugin from 'chartjs-plugin-annotation';
import zoomPlugin from 'chartjs-plugin-zoom';
import type { Thresholds } from './hal/models';

declare module 'chart.js' {
  interface InteractionModeMap {
    nearestLine: InteractionModeFunction;
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface PluginOptionsByType<TType extends ChartType> {
    windowText?: { target?: HTMLElement };
  }
}

/** Writes the shown range ("10 min: 2026-12-05 21:20:00 to 21:30:00") into options.plugins.windowText.target. */
const windowTextPlugin = {
  id: 'windowText',
  afterUpdate(chart: Chart, _args: unknown, options: { target?: HTMLElement }) {
    if (!options.target) return;
    const { min, max } = chart.scales.x;
    const has = chart.data.datasets[0]?.data.length > 0;
    options.target.textContent = has && max > min ? describeWindow(min, max) : '\u00a0';
  },
};

/** Each value axis's unit (its title text), written level above the axis. */
const unitLabelPlugin = {
  id: 'unitLabel',
  afterDraw(chart: Chart) {
    const { ctx, chartArea } = chart;
    for (const id of ['y', 'y1']) {
      const scale = chart.scales[id];
      const text = (scale?.options as { title?: { text?: string } } | undefined)?.title?.text;
      if (!scale || !text || chart.options.scales?.[id]?.display === false) continue;
      ctx.save();
      ctx.font = `12px ${getComputedStyle(document.body).fontFamily}`;
      ctx.fillStyle = css('--bs-secondary-color');
      ctx.textAlign = id === 'y' ? 'right' : 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(text, id === 'y' ? scale.right - 8 : scale.left + 8, chartArea.top - 6);
      ctx.restore();
    }
  },
};

/**
 * The tooltip's point: on each shown line the reading nearest the pointer in time, then of those
 * the one nearest the pointer in height, so with two lines the tooltip follows the line the
 * pointer is on (plain 'nearest' along x would pick whichever line comes first).
 */
Interaction.modes.nearestLine = (chart, e, _options, useFinalPosition) => {
  if (e.x == null || e.y == null) return [];
  let best: InteractionItem | null = null;
  let bestDy = Infinity;
  chart.getSortedVisibleDatasetMetas().forEach((meta) => {
    let pick: InteractionItem | null = null;
    let pickDx = Infinity;
    meta.data.forEach((element, index) => {
      const { x } = element.getProps(['x'], useFinalPosition);
      const dx = Math.abs(x - e.x!);
      if (dx < pickDx) {
        pickDx = dx;
        pick = { element, datasetIndex: meta.index, index };
      }
    });
    if (!pick) return;
    const { y } = (pick as InteractionItem).element.getProps(['y'], useFinalPosition);
    const dy = Math.abs(y - e.y!);
    if (dy < bestDy) {
      bestDy = dy;
      best = pick;
    }
  });
  return best ? [best] : [];
};

Chart.register(LineController, LineElement, PointElement, LinearScale, TimeScale, Tooltip, Legend, Decimation, annotationPlugin, zoomPlugin, windowTextPlugin, unitLabelPlugin);

export interface Point {
  x: number; // naive time, ms
  y: number;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const charts = new Set<Chart>();

const pad = (n: number) => String(n).padStart(2, '0');
const dateText = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/**
 * Time-axis labels in 24-hour wall-clock time (naive times in UTC fields). The date goes on a
 * second line only at the first tick and where the day changes, so it reads as a group heading.
 * Over more than two days the ticks are days: the date alone.
 */
function timeTickLabel(this: { min: number; max: number }, value: number | string, index: number, ticks: { value: number }[]) {
  const d = new Date(Number(value));
  const span = this.max - this.min;
  if (span > 2 * 86_400_000) return dateText(d);
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${span < 5 * 60_000 ? `:${pad(d.getUTCSeconds())}` : ''}`;
  const prev = index > 0 ? new Date(ticks[index - 1].value) : null;
  return !prev || dateText(prev) !== dateText(d) ? [time, dateText(d)] : time;
}

/**
 * Steps to thin time ticks to, per tick unit (Chart.js makes one tick per unit). Each step divides
 * a day, so ticks kept by alignTimeTicks land on round times that include every midnight.
 */
const tickSteps = [
  { size: 1000, steps: [1, 2, 5, 10, 15, 30, 60] },
  { size: 60_000, steps: [1, 2, 5, 10, 15, 30, 60] },
  { size: 3_600_000, steps: [1, 2, 3, 4, 6, 12, 24] },
];

/**
 * Thin the time ticks ourselves, before Chart.js's auto-skip does, so the ticks shown keep an even
 * step lined up with midnight and 00:00 (with its date) is never skipped. Auto-skip counts from
 * the first tick, so with only one midnight in view it would skip 00:00, or space the ticks
 * unevenly around it. The room per tick is worked out the same way as in Chart.js: the widest
 * label (the date line) plus autoSkipPadding. If the ticks still don't fit, auto-skip thins them
 * further and keeps the major (midnight) ticks.
 */
function alignTimeTicks(scale: Scale) {
  const ticks = scale.ticks;
  if (ticks.length < 2) return;
  const unit = tickSteps.find((u) => u.size === ticks[1].value - ticks[0].value);
  if (!unit) return; // days or longer: labels are dates, nothing to keep aligned
  const opts = (scale.options as unknown as { ticks: { font: unknown; autoSkipPadding?: number } }).ticks;
  const { ctx } = scale;
  ctx.save();
  ctx.font = toFont(opts.font as Parameters<typeof toFont>[0]).string;
  const widest = Math.max(ctx.measureText(dateText(new Date(ticks[0].value))).width, ctx.measureText('00:00:00').width);
  ctx.restore();
  const capacity = Math.max(2, Math.floor(scale.width / (widest + (opts.autoSkipPadding ?? 0))) + 1);
  const step = unit.steps.find((s) => ticks.length / s <= capacity) ?? unit.steps[unit.steps.length - 1];
  if (step === 1) return;
  const every = step * unit.size;
  const kept = ticks.filter((t) => t.value % every === 0);
  if (kept.length >= 2) scale.ticks = kept;
}

/**
 * A fixed width for the value axes, so the plot area does not shift when the labels change
 * length (9.5 → 10.0, or a minus sign). Room for "-100.0" (TERMIO 1 / 2 probes go from −100 to
 * 270 °C, see docs/devices.md); the unit is drawn above the axis.
 */
const fixedWidth = (scale: { width: number }) => {
  scale.width = 52;
};

/** "10 min shown: 2026-12-05 21:20:00 to 21:30:00" (the end's date only when it differs). */
export function describeWindow(min: number, max: number): string {
  // Whole seconds first, so the length matches the two times shown.
  const a = new Date(Math.round(min / 1000) * 1000);
  const b = new Date(Math.round(max / 1000) * 1000);
  const time = (d: Date) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  const seconds = (b.getTime() - a.getTime()) / 1000;
  const s = seconds % 60;
  const m = Math.floor(seconds / 60) % 60;
  const h = Math.floor(seconds / 3600) % 24;
  const d = Math.floor(seconds / 86400);
  const length = [d && `${d} d`, h && `${h} h`, m && `${m} min`, s && `${s} s`].filter(Boolean).join(' ') || '0 s';
  // No-break space between date and time, so a wrap never splits them.
  return `${length} shown: ${dateText(a)}\u00a0${time(a)} to ${dateText(b) === dateText(a) ? '' : `${dateText(b)}\u00a0`}${time(b)}`;
}

/**
 * Lines have no dots, but a series with a single reading would then show nothing: the Live
 * chart's first reading, right after the page opens, until the logger measures again.
 */
const loneDot = (ctx: { dataset: { data: unknown[] } }) => (ctx.dataset.data.length === 1 ? 3 : 0);

/** Widen a value axis around its middle to at least `span`. */
const atLeast = (span: number) => (scale: { min: number; max: number }) => {
  if (scale.max - scale.min >= span) return;
  const mid = (scale.max + scale.min) / 2;
  scale.min = mid - span / 2;
  scale.max = mid + span / 2;
};

/**
 * A line chart over time. Dragging across it zooms in on that time range (chartjs-plugin-zoom,
 * x only); onZoom is told when the user zoomed, so the page can offer "Reset zoom".
 */
export function createTimeChart(
  canvas: HTMLCanvasElement,
  opts: { humidity: boolean; decimate?: boolean; onZoom?: () => void; window?: HTMLElement },
): Chart {
  const chart = new Chart(canvas, {
    type: 'line',
    data: {
      datasets: [
        { label: 'Temperature (°C)', data: [] as Point[], yAxisID: 'y', pointRadius: loneDot, borderWidth: 1.5 },
        ...(opts.humidity
          ? [{ label: 'Humidity (%RH)', data: [] as Point[], yAxisID: 'y1', pointRadius: loneDot, borderWidth: 1.5 }]
          : []),
      ],
    },
    options: {
      animation: false,
      maintainAspectRatio: false,
      parsing: false,
      normalized: true,
      interaction: { mode: 'nearestLine', intersect: false },
      layout: { padding: { top: 18 } }, // room for the units above the value axes
      scales: {
        x: {
          type: 'time',
          adapters: { date: { zone: 'UTC' } },
          ticks: { maxRotation: 0, autoSkipPadding: 12, callback: timeTickLabel, major: { enabled: true } },
          afterBuildTicks: alignTimeTicks,
          time: { minUnit: 'second', tooltipFormat: 'yyyy-MM-dd HH:mm:ss' },
        },
        // At least 1 °C tall, in tenths: steady readings otherwise give ticks like 5.510.
        // The unit is drawn level above the axis (unitLabelPlugin), not as Chart.js's rotated title.
        y: { title: { display: false, text: '°C' }, ticks: { precision: 1 }, afterDataLimits: atLeast(1), afterFit: fixedWidth },
        ...(opts.humidity
          ? { y1: { position: 'right' as const, title: { display: false, text: '%RH' }, grid: { drawOnChartArea: false }, ticks: { precision: 1 }, afterDataLimits: atLeast(1), afterFit: fixedWidth } }
          : {}),
      },
      plugins: {
        // Only with two series, to tell their colours apart; the switches above the chart show
        // and hide them, so a click on the legend does nothing.
        legend: { display: opts.humidity, onClick: () => {} },
        decimation: { enabled: opts.decimate ?? false, algorithm: 'lttb', samples: 1000 },
        annotation: { annotations: {} },
        windowText: { target: opts.window },
        zoom: {
          zoom: {
            mode: 'x',
            drag: { enabled: true, threshold: 8 },
            onZoomComplete: () => opts.onZoom?.(),
          },
        },
      },
    },
  });
  charts.add(chart);
  applyTheme(chart);
  return chart;
}

export function destroyChart(chart: Chart | null) {
  if (!chart) return;
  charts.delete(chart);
  chart.destroy();
}

/** A note shown on the chart at a sample: on the temperature line, or on humidity when only that is shown. */
export interface Marker {
  x: number;
  y: number;
  hum?: number | null;
  label: string;
}

/** Which series a chart shows: temperature (dataset 0, axis y) and humidity (dataset 1, axis y1). */
export interface SeriesShown {
  temp: boolean;
  hum: boolean;
}

/** Shown series of a chart; humidity only when the chart has it. */
export const seriesShown = (chart: Chart): SeriesShown => ({
  temp: chart.isDatasetVisible(0),
  hum: chart.data.datasets.length > 1 && chart.isDatasetVisible(1),
});

/**
 * Show or hide the temperature and humidity lines with their axes. Call setAnnotations after, so
 * threshold lines and notes follow the series shown.
 */
export function setSeriesShown(chart: Chart, shown: SeriesShown) {
  const hasHum = chart.data.datasets.length > 1;
  chart.setDatasetVisibility(0, shown.temp);
  chart.options.scales!.y!.display = shown.temp;
  if (hasHum) {
    chart.setDatasetVisibility(1, shown.hum);
    chart.options.scales!.y1!.display = shown.hum;
  }
  chart.update('none');
}

/**
 * Dashed lines at the alarm thresholds (none when null) of each series shown — humidity ones on
 * the %RH axis — and note markers.
 */
export function setAnnotations(chart: Chart, t: Thresholds | null, markers: readonly Marker[] = []) {
  const danger = css('--bs-danger');
  const warning = css('--bs-warning');
  const text = css('--bs-body-color');
  const shown = seriesShown(chart);
  const line = (value: number, label: string, scale: 'y' | 'y1') => ({
    type: 'line' as const,
    yMin: value,
    yMax: value,
    yScaleID: scale,
    borderColor: danger,
    borderWidth: 1,
    borderDash: scale === 'y' ? [6, 4] : [2, 3],
    label: {
      display: true, content: label, position: scale === 'y' ? ('start' as const) : ('end' as const),
      backgroundColor: 'transparent', color: danger, font: { size: 11 }, yAdjust: -8,
    },
  });
  const annotations: Record<string, object> = {};
  if (t && shown.temp) {
    annotations.max = line(t.tempMax, `max ${threshold(t.tempMax)} °C`, 'y');
    annotations.min = line(t.tempMin, `min ${threshold(t.tempMin)} °C`, 'y');
  }
  if (t && shown.hum && t.humMin !== null && t.humMax !== null) {
    annotations.humMax = line(t.humMax, `max ${threshold(t.humMax)} %RH`, 'y1');
    annotations.humMin = line(t.humMin, `min ${threshold(t.humMin)} %RH`, 'y1');
  }
  markers.forEach((m, i) => {
    // On the temperature line; on humidity when only that is shown.
    const onHum = !shown.temp && shown.hum && m.hum !== null && m.hum !== undefined;
    const at = { xValue: m.x, yValue: onHum ? m.hum! : m.y, yScaleID: onHum ? 'y1' : 'y' };
    annotations[`m${i}`] = { type: 'point', ...at, radius: 5, backgroundColor: warning, borderColor: text, borderWidth: 1 };
    annotations[`l${i}`] = {
      type: 'label', ...at, yAdjust: -18, content: m.label,
      color: text, backgroundColor: css('--bs-body-bg'), borderColor: warning, borderWidth: 1, borderRadius: 4, padding: 3, font: { size: 11 },
    };
  });
  chart.options.plugins!.annotation!.annotations = annotations;
  chart.update('none');
}

/** Threshold lines only. */
export const setThresholdLines = (chart: Chart, t: Thresholds | null) => setAnnotations(chart, t);

export function applyTheme(chart: Chart) {
  const text = css('--bs-secondary-color');
  const grid = css('--bs-border-color-translucent');
  const colors = [css('--bs-primary'), css('--bs-teal')];
  chart.data.datasets.forEach((ds, i) => {
    ds.borderColor = colors[i];
    ds.backgroundColor = colors[i];
  });
  for (const scale of Object.values(chart.options.scales ?? {})) {
    if (!scale) continue;
    scale.ticks = { ...scale.ticks, color: text };
    scale.grid = { ...scale.grid, color: grid };
    const title = (scale as { title?: { color?: string } }).title;
    if (title) title.color = text;
  }
  chart.options.plugins!.legend!.labels = { ...chart.options.plugins!.legend!.labels, color: text };
  chart.update('none');
}

/** Re-colour every chart, e.g. after the system switched between light and dark. */
export function applyThemeToAll() {
  charts.forEach(applyTheme);
}

/** The overview under a chart: all its data, with the part the chart shows as a box to drag. */
export interface Overview {
  /** Redraw: the data and the range the main chart shows now. */
  sync(): void;
  destroy(): void;
}

export interface OverviewOptions {
  /** The whole series (temperature). */
  points: () => Point[];
  /** The whole time range; the points' first to last when not given. */
  extent?: () => { min: number; max: number } | null;
  /** The range the main chart shows. */
  shown: () => { min: number; max: number };
  /** Show this range in the main chart. `how`: the box was moved, resized, or a new range picked. */
  setRange: (min: number, max: number, how: 'move' | 'resize' | 'pick') => void;
  /** Back to the whole range (double-click). */
  reset: () => void;
}

/** Pixels around a box edge that grab it for resizing. */
const EdgeGrab = 8;

/**
 * A small chart of the whole series under the main chart. A shaded box with thick edges marks
 * the range the main chart shows: drag the box to move it, drag an edge to resize it, drag
 * elsewhere to pick a new range (a click centres the box there), double-click for everything.
 */
export function createOverview(canvas: HTMLCanvasElement, o: OverviewOptions): Overview {
  const chart = new Chart(canvas, {
    type: 'line',
    data: { datasets: [{ data: [] as Point[], pointRadius: 0, borderWidth: 1 }] },
    options: {
      animation: false,
      maintainAspectRatio: false,
      parsing: false,
      normalized: true,
      events: [], // the pointer handlers below do the interaction
      layout: { padding: { left: 4, right: 4 } },
      scales: {
        x: {
          type: 'time',
          adapters: { date: { zone: 'UTC' } },
          ticks: { maxRotation: 0, autoSkipPadding: 24, font: { size: 10 }, callback: timeTickLabel, major: { enabled: true } },
          afterBuildTicks: alignTimeTicks,
        },
        y: { display: false, afterDataLimits: atLeast(1) },
      },
      plugins: {
        legend: { display: false },
        tooltip: { enabled: false },
        decimation: { enabled: true, algorithm: 'lttb', samples: 300 },
        annotation: { annotations: {} },
      },
    },
  });
  charts.add(chart);
  applyTheme(chart);

  const extent = () => {
    if (o.extent) return o.extent();
    const d = o.points();
    return d.length ? { min: d[0].x, max: d[d.length - 1].x } : null;
  };
  /** The shown range, clipped to the whole range. */
  const box = () => {
    const all = extent();
    const s = o.shown();
    return all ? { min: Math.max(s.min, all.min), max: Math.min(s.max, all.max) } : s;
  };

  const sync = () => {
    chart.data.datasets[0].data = [...o.points()]; // its own copy: decimation rewrites what it draws
    const all = extent();
    if (all) {
      chart.options.scales!.x!.min = all.min;
      chart.options.scales!.x!.max = all.max;
    }
    const primary = css('--bs-primary');
    const b = box();
    const edge = (x: number) => ({ type: 'line' as const, xMin: x, xMax: x, borderColor: primary, borderWidth: 6 });
    chart.options.plugins!.annotation!.annotations = all
      ? {
          window: {
            type: 'box',
            xMin: b.min,
            xMax: b.max,
            backgroundColor: `color-mix(in srgb, ${primary} 25%, transparent)`,
            borderWidth: 0,
          },
          left: edge(b.min),
          right: edge(b.max),
        }
      : {};
    chart.update('none');
  };

  const px = (v: number) => chart.scales.x.getPixelForValue(v);
  const valueAt = (clientX: number) => chart.scales.x.getValueForPixel(clientX - canvas.getBoundingClientRect().left) ?? 0;
  const xAt = (clientX: number) => clientX - canvas.getBoundingClientRect().left;

  /** What the pointer is over: an edge, the box, or elsewhere. */
  const hit = (clientX: number): 'left' | 'right' | 'inside' | 'outside' => {
    const b = box();
    const x = xAt(clientX);
    const l = px(b.min);
    const r = px(b.max);
    if (Math.abs(x - l) <= EdgeGrab && Math.abs(x - l) <= Math.abs(x - r)) return 'left';
    if (Math.abs(x - r) <= EdgeGrab) return 'right';
    const all = extent();
    const whole = !!all && b.min <= all.min && b.max >= all.max;
    return x > l && x < r && !whole ? 'inside' : 'outside';
  };

  /** Apply a range, kept inside the whole range and at least a few pixels wide. */
  const apply = (min: number, max: number, how: 'move' | 'resize' | 'pick') => {
    const all = extent();
    if (!all) return;
    const minWidth = Math.abs(chart.scales.x.getValueForPixel(EdgeGrab * 2)! - chart.scales.x.getValueForPixel(0)!);
    if (how === 'move') {
      const width = Math.min(max - min, all.max - all.min);
      min = Math.min(Math.max(min, all.min), all.max - width);
      max = min + width;
    } else {
      min = Math.max(min, all.min);
      max = Math.min(max, all.max);
      if (max - min < minWidth) return;
    }
    o.setRange(min, max, how);
    sync();
  };

  type Drag =
    | { kind: 'move'; offset: number; width: number }
    | { kind: 'left' | 'right' }
    | { kind: 'pick'; anchor: number; clientX: number };
  let drag: Drag | null = null;
  const cursors = { left: 'ew-resize', right: 'ew-resize', inside: 'grab', outside: 'crosshair' };
  canvas.style.touchAction = 'none';

  canvas.addEventListener('pointerdown', (e) => {
    if (!extent()) return;
    const h = hit(e.clientX);
    const b = box();
    const x = valueAt(e.clientX);
    drag =
      h === 'left' || h === 'right'
        ? { kind: h }
        : h === 'inside'
          ? { kind: 'move', offset: x - b.min, width: b.max - b.min }
          : { kind: 'pick', anchor: x, clientX: e.clientX };
    if (drag.kind === 'move') canvas.style.cursor = 'grabbing';
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) {
      canvas.style.cursor = extent() ? cursors[hit(e.clientX)] : 'default';
      return;
    }
    const x = valueAt(e.clientX);
    const b = box();
    if (drag.kind === 'move') apply(x - drag.offset, x - drag.offset + drag.width, 'move');
    else if (drag.kind === 'left') apply(Math.min(x, b.max), b.max, 'resize');
    else if (drag.kind === 'right') apply(b.min, Math.max(x, b.min), 'resize');
    else if (drag.kind === 'pick' && Math.abs(e.clientX - drag.clientX) > 4) apply(Math.min(drag.anchor, x), Math.max(drag.anchor, x), 'pick');
  });
  canvas.addEventListener('pointerup', (e) => {
    if (drag?.kind === 'pick' && Math.abs(e.clientX - drag.clientX) <= 4) {
      // A click: centre the box there (nothing to do when it already shows everything).
      const b = box();
      const all = extent();
      if (all && (b.min > all.min || b.max < all.max)) {
        const width = b.max - b.min;
        apply(drag.anchor - width / 2, drag.anchor + width / 2, 'move');
      }
    }
    drag = null;
    canvas.style.cursor = cursors[hit(e.clientX)];
  });
  canvas.addEventListener('dblclick', () => {
    o.reset();
    sync();
  });

  sync();
  return {
    sync,
    destroy: () => {
      charts.delete(chart);
      chart.destroy();
    },
  };
}
