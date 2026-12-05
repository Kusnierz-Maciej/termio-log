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
import type { Thresholds } from '../hal/models';

Chart.register(LineController, LineElement, PointElement, LinearScale, TimeScale, Tooltip, Legend, Decimation, annotationPlugin);

export interface Point {
  x: number; // naive time, ms
  y: number;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const charts = new Set<Chart>();

export function createTimeChart(canvas: HTMLCanvasElement, opts: { humidity: boolean; decimate?: boolean }): Chart {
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
        y: { title: { display: true, text: '°C' } },
        ...(opts.humidity ? { y1: { position: 'right' as const, title: { display: true, text: '%RH' }, grid: { drawOnChartArea: false } } } : {}),
      },
      plugins: {
        legend: { display: opts.humidity },
        decimation: { enabled: opts.decimate ?? false, algorithm: 'lttb', samples: 1000 },
        annotation: { annotations: {} },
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
