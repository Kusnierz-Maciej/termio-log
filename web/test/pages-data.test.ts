// @vitest-environment happy-dom
// The Data page on the Demo logger: full and partial download, opening a CSV file, notes and trim
// from a click on the chart, saving CSV (default and custom), and taking Live's readings. Chart.js
// is stood in for (no canvas in happy-dom): a chart here is its data, x range and click handler.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type Router } from 'vue-router';

interface FakeChart {
  data: { datasets: { data: { x: number; y: number }[] }[] };
  options: { onClick?: (e: { x: number }) => void; scales: { x: { min?: number; max?: number } } };
  scales: { x: { min: number; max: number; getValueForPixel(px: number): number } };
  update(): void;
  resetZoom(): void;
  zoomScale(axis: string, r: { min: number; max: number }): void;
}
const fake = vi.hoisted(() => ({ chart: null as FakeChart | null, markers: [] as unknown[], files: [] as { name: string; text: string }[] }));
vi.mock('../src/ui/charts', async (original) => ({
  ...(await original<typeof import('../src/ui/charts')>()),
  createTimeChart: (_c: HTMLCanvasElement, o: { humidity: boolean; onZoom?: () => void }) => {
    const chart: FakeChart = {
      data: { datasets: o.humidity ? [{ data: [] }, { data: [] }] : [{ data: [] }] },
      options: { scales: { x: {} } },
      // The pixel is the time: a click at x picks the sample nearest that time.
      scales: { x: { min: 0, max: 0, getValueForPixel: (px: number) => px } },
      update() {},
      resetZoom() {
        const d = chart.data.datasets[0].data;
        chart.scales.x.min = d[0]?.x ?? 0;
        chart.scales.x.max = d.at(-1)?.x ?? 0;
      },
      zoomScale(_a, r) {
        chart.scales.x.min = r.min;
        chart.scales.x.max = r.max;
        o.onZoom?.();
      },
    };
    return (fake.chart = chart);
  },
  createOverview: () => ({ sync() {}, destroy() {} }),
  destroyChart: () => {},
  setSeriesShown: () => {},
  setThresholdLines: () => {},
  setAnnotations: (_c: unknown, _t: unknown, m: unknown[]) => (fake.markers = m),
}));
vi.mock('../src/files', () => ({
  saveFile: async (name: string, text: string) => {
    fake.files.push({ name, text });
    return true;
  },
}));

import App from '../src/App.vue';
import { activeDialog, dialogClosed } from '../src/composables/notify';
import { resetSessionForTests } from '../src/composables/session';
import { resetShellForTests, useShell } from '../src/composables/shell';
import { createAppRouter } from '../src/router';

let wrapper: VueWrapper | null = null;

async function openData(demo = true): Promise<{ w: VueWrapper; router: Router }> {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/data');
  wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await router.isReady();
  if (demo) await useShell().demo('temp-hum');
  await flushPromises();
  return { w: wrapper, router };
}

const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text().trim().startsWith(text))!;
const item = (text: string) => [...document.querySelectorAll<HTMLElement>('.dropdown-item')].find((i) => i.textContent?.trim().startsWith(text))!;
async function answer(label: string, value = '') {
  await vi.waitFor(() => expect(activeDialog.value).not.toBeNull());
  const i = activeDialog.value!.buttons.findIndex((b) => b.label === label);
  expect(i, `no ${label} button`).toBeGreaterThanOrEqual(0);
  dialogClosed({ button: i, value });
}
const toasts = () => [...document.querySelectorAll('.toast')].map((t) => t.textContent?.trim());

async function download(w: VueWrapper) {
  await button(w, 'Download from logger').trigger('click');
  await vi.waitFor(() => expect(fake.chart?.data.datasets[0].data.length).toBe(1440), { timeout: 10000 });
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  fake.chart = null;
  fake.files = [];
  fake.markers = [];
  resetShellForTests();
  resetSessionForTests();
  while (activeDialog.value) dialogClosed({ button: null, value: '' });
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('Data', () => {
  it('without a logger: open a file, download needs the logger', async () => {
    const { w } = await openData(false);
    expect(w.text()).toContain('To download from the logger, connect it first.');
    expect(button(w, 'Download from logger').attributes('disabled')).toBeDefined();
  });

  it('download: all stored samples, charted with humidity, then a toast', async () => {
    const { w } = await openData();
    await download(w);
    expect(fake.chart!.data.datasets[1].data).toHaveLength(1440);
    await vi.waitFor(() => expect(toasts().join()).toContain('1,440 samples downloaded.'));
    expect(useShell().lastSamples.value?.source).toBe('download');
    expect(w.get<HTMLInputElement>('input[aria-label="Measurement"]').attributes('placeholder')).toBe('DEMO');
  });

  it('partial download: the range by time, then only those samples', async () => {
    const { w } = await openData();
    await w.findAll('.dropdown-toggle').find((b) => b.element.previousElementSibling?.textContent?.includes('Download'))!.trigger('click');
    item('Partial download').click();
    const to = await vi.waitFor(() => {
      const el = document.querySelector<HTMLInputElement>('#dt-range-to');
      expect(el).not.toBeNull();
      return el!;
    });
    to.value = '2026-12-05T01:09:00';
    to.dispatchEvent(new Event('input'));
    await flushPromises();
    expect(document.querySelector('.modal')!.textContent).toContain('10 samples (no. 1–10)');
    [...document.querySelectorAll<HTMLButtonElement>('.modal button')].find((b) => b.textContent?.includes('Download'))!.click();
    await vi.waitFor(() => expect(fake.chart?.data.datasets[0].data.length).toBe(10), { timeout: 10000 });
  });

  it('a click on the chart adds a note; another trims the start there; Undo trim', async () => {
    const { w } = await openData();
    await download(w);
    const t = (i: number) => useShell().lastSamples.value!.samples[i].timestamp.getTime();
    fake.chart!.options.onClick!({ x: t(100) });
    await vi.waitFor(() => expect(activeDialog.value?.body).toMatch(/^Sample #101: /));
    await answer('Add note', 'door opened');
    await vi.waitFor(() => expect(w.text()).toContain('door opened'));
    expect(fake.markers).toHaveLength(1);

    fake.chart!.options.onClick!({ x: t(50) });
    await answer('Trim start here');
    await vi.waitFor(() => expect(fake.chart!.data.datasets[0].data).toHaveLength(1390));
    await button(w, 'Undo trim').trigger('click');
    expect(fake.chart!.data.datasets[0].data).toHaveLength(1440);
  });

  it('Trim to selection keeps the zoomed range', async () => {
    const { w } = await openData();
    await download(w);
    const s = useShell().lastSamples.value!.samples;
    fake.chart!.zoomScale('x', { min: s[10].timestamp.getTime(), max: s[19].timestamp.getTime() });
    await flushPromises();
    await button(w, 'Trim to selection').trigger('click');
    expect(fake.chart!.data.datasets[0].data).toHaveLength(10);
  });

  it('Save CSV: the trimmed samples with their notes, named after the logger', async () => {
    const { w } = await openData();
    await download(w);
    await w.findAll('button').find((b) => b.text().includes('Save CSV'))!.trigger('click');
    await vi.waitFor(() => expect(fake.files).toHaveLength(1));
    expect(fake.files[0].name).toMatch(/^DEMO-\d{8}-\d{4}-\d{8}-\d{4}\.csv$/);
    expect(fake.files[0].text.split(/\r?\n/)[0]).toBe('Index,Timestamp,Temperature,Humidity');
  });

  it('Save CSV custom: the chosen preset is used, and the main button remembers it', async () => {
    const { w } = await openData();
    await download(w);
    await w.findAll('.dropdown-toggle').find((b) => b.element.previousElementSibling?.textContent?.includes('Save CSV'))!.trigger('click');
    item('Custom').click();
    const preset = await vi.waitFor(() => {
      const el = document.querySelector<HTMLSelectElement>('#csv-preset');
      expect(el).not.toBeNull();
      return el!;
    });
    preset.value = 'excel-comma';
    preset.dispatchEvent(new Event('change'));
    await flushPromises();
    [...document.querySelectorAll<HTMLButtonElement>('.modal button')].find((b) => b.textContent?.trim().endsWith('Save'))!.click();
    await vi.waitFor(() => expect(fake.files).toHaveLength(1));
    expect(fake.files[0].text.split(/\r?\n/)[0]).toBe('\ufeffIndex;Timestamp;Temperature;Humidity'); // excel-comma: BOM, ';'
    await vi.waitFor(() => expect(w.text()).toContain('Save CSV (custom)'));
    expect(localStorage.getItem('termiolog.csvPreset')).toBe('excel-comma');
  });

  it('opening a file replaces the samples shown after asking; its notes and measurement come along', async () => {
    const { w } = await openData();
    await download(w);
    const csv = '# Measurement: Fridge\nIndex,Timestamp,Temperature,Note\n1,2026-12-05T01:00:00,21.5,\n2,2026-12-05T01:01:00,21.7,hello\n';
    const input = w.get<HTMLInputElement>('input[type=file]');
    Object.defineProperty(input.element, 'files', { value: [new File([csv], 'x.csv')], configurable: true });
    await input.trigger('change');
    await answer('Replace');
    await vi.waitFor(() => expect(fake.chart?.data.datasets[0].data.length).toBe(2));
    expect(w.text()).toContain('hello');
    expect(w.get<HTMLInputElement>('input[aria-label="Measurement"]').element.value).toBe('Fridge');
  });

  it("Live's readings: taken when the page shows, asking first when samples are shown", async () => {
    const { w, router } = await openData();
    await download(w);
    await router.push('/live');
    const live = { ...useShell().lastSamples.value!, samples: useShell().lastSamples.value!.samples.slice(0, 3), source: 'live' as const };
    useShell().incoming.value = { loaded: live, label: 'Live readings' };
    await router.push('/data');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Replace the samples shown?'));
    await answer('Replace');
    await vi.waitFor(() => expect(useShell().lastSamples.value?.source).toBe('live'));
    expect(useShell().incoming.value).toBeNull();
  });
});
