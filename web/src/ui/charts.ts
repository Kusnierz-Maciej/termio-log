// Chart.js setup shared by the Live and Data pages: a time axis in the logger's wall-clock time
// (naive times are kept in UTC fields, so the axis is told to use UTC), threshold lines, and
// colours taken from Bootstrap's CSS variables so the chart follows light and dark mode.

import {
  Chart,
  Decimation,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  TimeScale,
  Tooltip,
} from 'chart.js';
import 'chartjs-adapter-luxon';
import annotationPlugin from 'chartjs-plugin-annotation';
import zoomPlugin from 'chartjs-plugin-zoom';
import type { Thresholds } from '../hal/models';

Chart.register(LineController, LineElement, PointElement, LinearScale, TimeScale, Tooltip, Legend, Decimation, annotationPlugin, zoomPlugin);

export interface Point {
  x: number; // naive time, ms
  y: number;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const charts = new Set<Chart>();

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
  opts: { humidity: boolean; decimate?: boolean; onZoom?: () => void },
): Chart {
  const chart = new Chart(canvas, {
    type: 'line',
    data: {
      datasets: [
        { label: 'Temperature (°C)', data: [] as Point[], yAxisID: 'y', pointRadius: 0, borderWidth: 1.5 },
        ...(opts.humidity
          ? [{ label: 'Humidity (%RH)', data: [] as Point[], yAxisID: 'y1', pointRadius: 0, borderWidth: 1.5 }]
          : []),
      ],
    },
    options: {
      animation: false,
      maintainAspectRatio: false,
      parsing: false,
      normalized: true,
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
      scales: {
        x: {
          type: 'time',
          adapters: { date: { zone: 'UTC' } },
          ticks: { maxRotation: 0, autoSkipPadding: 12 },
          time: {
            minUnit: 'second',
            tooltipFormat: 'yyyy-MM-dd HH:mm:ss',
            // 24-hour wall-clock labels, whatever the browser's region.
            displayFormats: { second: 'HH:mm:ss', minute: 'HH:mm', hour: 'HH:mm', day: 'MM-dd', week: 'yyyy-MM-dd', month: 'yyyy-MM', year: 'yyyy' },
          },
        },
        // At least 1 °C tall, in tenths: steady readings otherwise give ticks like 5.510.
        y: { title: { display: true, text: '°C' }, ticks: { precision: 1 }, afterDataLimits: atLeast(1) },
        ...(opts.humidity
          ? { y1: { position: 'right' as const, title: { display: true, text: '%RH' }, grid: { drawOnChartArea: false }, ticks: { precision: 1 }, afterDataLimits: atLeast(1) } }
          : {}),
      },
      plugins: {
        legend: { display: opts.humidity },
        decimation: { enabled: opts.decimate ?? false, algorithm: 'lttb', samples: 1000 },
        annotation: { annotations: {} },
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

/** A note shown on the chart at a sample. */
export interface Marker {
  x: number;
  y: number;
  label: string;
}

/** Dashed lines at the alarm thresholds (none when null), and note markers. */
export function setAnnotations(chart: Chart, t: Thresholds | null, markers: readonly Marker[] = []) {
  const danger = css('--bs-danger');
  const warning = css('--bs-warning');
  const text = css('--bs-body-color');
  const line = (value: number, label: string) => ({
    type: 'line' as const,
    yMin: value,
    yMax: value,
    yScaleID: 'y',
    borderColor: danger,
    borderWidth: 1,
    borderDash: [6, 4],
    label: { display: true, content: label, position: 'start' as const, backgroundColor: 'transparent', color: danger, font: { size: 11 }, yAdjust: -8 },
  });
  const annotations: Record<string, object> = t
    ? { max: line(t.tempMax, `max ${t.tempMax.toFixed(1)}`), min: line(t.tempMin, `min ${t.tempMin.toFixed(1)}`) }
    : {};
  markers.forEach((m, i) => {
    annotations[`m${i}`] = { type: 'point', xValue: m.x, yValue: m.y, yScaleID: 'y', radius: 5, backgroundColor: warning, borderColor: text, borderWidth: 1 };
    annotations[`l${i}`] = {
      type: 'label', xValue: m.x, yValue: m.y, yScaleID: 'y', yAdjust: -18, content: m.label,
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
  /** Redraw from the main chart: its data and the range it shows now. */
  sync(): void;
  destroy(): void;
}

/**
 * A small chart of the main chart's whole temperature series. A shaded box marks the range the
 * main chart shows: drag the box to move that range, or drag elsewhere to pick a new one (a click
 * centres the range there). Moves go through chartjs-plugin-zoom's zoomScale, so the main chart's
 * own Reset zoom still works. onChange is told after the user moved the range.
 */
export function createOverview(
  canvas: HTMLCanvasElement,
  main: Chart,
  /** The whole series. Not read from the main chart: its decimation keeps only the shown part. */
  points: () => Point[],
  onChange?: () => void,
): Overview {
  const chart = new Chart(canvas, {
    type: 'line',
    data: { datasets: [{ data: [] as Point[], pointRadius: 0, borderWidth: 1 }] },
    options: {
      animation: false,
      maintainAspectRatio: false,
      parsing: false,
      normalized: true,
      events: [], // the pointer handlers below do the interaction
      scales: {
        x: {
          type: 'time',
          adapters: { date: { zone: 'UTC' } },
          ticks: { maxRotation: 0, autoSkipPadding: 24, font: { size: 10 } },
          time: { displayFormats: { second: 'HH:mm:ss', minute: 'HH:mm', hour: 'HH:mm', day: 'MM-dd', week: 'yyyy-MM-dd', month: 'yyyy-MM', year: 'yyyy' } },
        },
        y: { display: false },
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

  const data = points;
  const extent = () => {
    const d = data();
    return d.length ? { min: d[0].x, max: d[d.length - 1].x } : null;
  };
  const shown = () => ({ min: main.scales.x.min, max: main.scales.x.max });

  const sync = () => {
    chart.data.datasets[0].data = [...data()]; // its own copy: decimation rewrites the array it draws
    const all = extent();
    const s = shown();
    if (all) {
      chart.options.scales!.x!.min = all.min;
      chart.options.scales!.x!.max = all.max;
    }
    const primary = css('--bs-primary');
    chart.options.plugins!.annotation!.annotations = all
      ? {
          window: {
            type: 'box',
            xMin: Math.max(s.min, all.min),
            xMax: Math.min(s.max, all.max),
            backgroundColor: `color-mix(in srgb, ${primary} 25%, transparent)`,
            borderColor: primary,
            borderWidth: 1,
          },
        }
      : {};
    chart.update('none');
  };

  const show = (min: number, max: number) => {
    const all = extent();
    if (!all || max <= min) return;
    const width = Math.min(max - min, all.max - all.min);
    min = Math.min(Math.max(min, all.min), all.max - width);
    main.zoomScale('x', { min, max: min + width }, 'none');
    sync();
    onChange?.();
  };

  // Drag state: moving the box (offset from its start) or picking a new range (from anchor).
  let drag: { kind: 'move'; offset: number } | { kind: 'pick'; anchor: number; px: number } | null = null;
  const valueAt = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return chart.scales.x.getValueForPixel(e.clientX - r.left) ?? 0;
  };
  canvas.style.cursor = 'pointer';
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => {
    const all = extent();
    if (!all) return;
    const x = valueAt(e);
    const s = shown();
    const whole = s.min <= all.min && s.max >= all.max;
    drag = !whole && x >= s.min && x <= s.max ? { kind: 'move', offset: x - s.min } : { kind: 'pick', anchor: x, px: e.clientX };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const x = valueAt(e);
    if (drag.kind === 'move') {
      const s = shown();
      show(x - drag.offset, x - drag.offset + (s.max - s.min));
    } else if (Math.abs(e.clientX - drag.px) > 4) show(Math.min(drag.anchor, x), Math.max(drag.anchor, x));
  });
  canvas.addEventListener('pointerup', (e) => {
    if (drag?.kind === 'pick' && Math.abs(e.clientX - drag.px) <= 4) {
      // A click: centre the shown range there (when zoomed in; the whole range has nowhere to go).
      const s = shown();
      const width = s.max - s.min;
      show(drag.anchor - width / 2, drag.anchor + width / 2);
    }
    drag = null;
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
