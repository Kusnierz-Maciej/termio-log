// @vitest-environment happy-dom
// The Live page on the Demo logger: the reading, a chart point per new measurement, the threshold
// form (steps, unsaved-edit guard, Apply), Clear, and Open in Data. Chart.js is stood in for (no
// canvas in happy-dom): a chart here is its data and x range.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type Router } from 'vue-router';

interface FakeChart {
  data: { datasets: { data: { x: number; y: number }[] }[] };
  options: { scales: { x: { min?: number; max?: number } } };
  scales: { x: { min: number; max: number } };
  update(): void;
  resetZoom(): void;
}
const charts = vi.hoisted(() => ({ last: null as FakeChart | null, thresholdLines: [] as unknown[] }));
vi.mock('../src/charts', () => ({
  createTimeChart: (_c: HTMLCanvasElement, o: { humidity: boolean }) =>
    (charts.last = {
      data: { datasets: o.humidity ? [{ data: [] }, { data: [] }] : [{ data: [] }] },
      options: { scales: { x: {} } },
      scales: { x: { min: 0, max: 0 } },
      update() {},
      resetZoom() {},
    }),
  destroyChart: () => {},
  createOverview: () => ({ sync() {}, destroy() {} }),
  setSeriesShown: () => {},
  setThresholdLines: (_c: unknown, t: unknown) => charts.thresholdLines.push(t),
  setAnnotations: () => {}, // the Data page, after Open in Data
  applyThemeToAll: () => {},
}));

import App from '../src/App.vue';
import { activeDialog, dialogClosed } from '../src/composables/notify';
import { resetSessionForTests, useSession } from '../src/composables/session';
import { resetShellForTests, useShell } from '../src/composables/shell';
import { createAppRouter } from '../src/router';
import { AlarmMode } from '../src/hal/models';
import { XmlLoggerDevice } from '../src/hal/xml-device';
import { XmodemCommandClient } from '../src/hal/xmodem';
import { termioplusMock } from './termioplus-mock';

let wrapper: VueWrapper | null = null;

async function openLive(): Promise<{ w: VueWrapper; router: Router }> {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/live');
  wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await router.isReady();
  await useShell().demo('temp-hum');
  await vi.waitFor(() => expect(field(wrapper!, 'lv-tmin').element.value).toBe('0.0'));
  return { w: wrapper, router };
}

const field = (w: VueWrapper, id: string) => w.get<HTMLInputElement>(`#${id}`);
const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text().trim() === text)!;
const row = (w: VueWrapper, label: string) => w.findAll('dt').find((d) => d.text() === label)!.element.nextElementSibling!.textContent!.trim();
/** Every row with this label, in order (Min / Max repeat under Temperature and Humidity). */
const rows = (w: VueWrapper, label: string) => w.findAll('dt').filter((d) => d.text() === label).map((d) => d.element.nextElementSibling!.textContent!.trim());
const badge = (w: VueWrapper) => w.get('.nav-link.active').text().includes('modified');
const points = () => charts.last!.data.datasets[0].data;

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  resetShellForTests();
  resetSessionForTests();
  while (activeDialog.value) dialogClosed({ button: null, value: '' });
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('Live', () => {
  it('the reading, with one chart point for the measurement so far', async () => {
    const { w } = await openLive();
    await vi.waitFor(() => expect(row(w, 'Min')).toMatch(/°C$/));
    // Min under Temperature, then under Humidity.
    expect(rows(w, 'Min')).toEqual([expect.stringMatching(/°C$/), expect.stringMatching(/%RH$/)]);
    expect(row(w, 'Updated')).toMatch(/^\d\d:\d\d:\d\d$/);
    expect(points()).toHaveLength(1);
    expect(charts.last!.data.datasets[1].data).toHaveLength(1);
    // A fixed span (10 min by default) ends now.
    const x = charts.last!.options.scales.x;
    expect(x.max! - x.min!).toBe(600_000);
  });

  it('"Logged for" counts from the first reading, not from opening the page', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 3 * 3_600_000 });
    try {
      const router = createAppRouter(createMemoryHistory());
      await router.push('/live');
      wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
      await router.isReady();
      await flushPromises(); // the page is there, without a logger
      vi.useRealTimers(); // 3 hours later
      await useShell().demo('temp-hum');
      // From 1 s on the page's own clock has ticked since the jump.
      await vi.waitFor(() => expect(row(wrapper!, 'Logged for')).toMatch(/^([1-9]\d*) s$/), { timeout: 4000 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('goes on collecting while another page is shown', async () => {
    const { w, router } = await openLive();
    await vi.waitFor(() => expect(points()).toHaveLength(1));
    await router.push('/overview');
    await flushPromises();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 32_000 }); // past the next measurement
    try {
      await vi.waitFor(() => expect(points()).toHaveLength(2), { timeout: 3000 });
      expect(points()[1].x - points()[0].x).toBeLessThanOrEqual(31_000); // dated when it was measured
      await router.push('/live');
      await flushPromises();
      expect(points().length).toBeGreaterThanOrEqual(2);
      expect(w.text()).toContain('Readings since this page opened');
    } finally {
      vi.useRealTimers();
    }
  });

  it('another logger connected while hidden: its own readings only, from its own settings', async () => {
    const { w, router } = await openLive();
    await vi.waitFor(() => expect(points()).toHaveLength(1));
    await router.push('/overview');
    await useShell().disconnect();
    await flushPromises();
    expect(points()).toHaveLength(0);
    await useShell().demo('temp');
    await vi.waitFor(() => expect(points()).toHaveLength(1), { timeout: 3000 });
    await router.push('/live');
    await flushPromises();
    expect(rows(w, 'Min')).toHaveLength(1); // no humidity
  });

  it('thresholds: − / + step by 0.1, the page shows unsaved, Apply writes them', async () => {
    const { w } = await openLive();
    await w.findAll('[aria-label="0.1 higher"]')[1].trigger('click');
    expect(field(w, 'lv-tmax').element.value).toBe('10.1');
    expect(badge(w)).toBe(true);
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(() => expect(badge(w)).toBe(false));
    expect((await useSession().session.run((d) => d.readThresholds())).tempMax).toBeCloseTo(10.1);
    expect(useShell().thresholds.value?.tempMax).toBeCloseTo(10.1); // the status strip's tones follow
  });

  it('thresholds: no alarm mode on the Modbus line; on an XML logger it is shown, edited and written', async () => {
    const { w } = await openLive();
    expect(w.find('#lv-tmode').exists()).toBe(false);

    const device = new XmlLoggerDevice(new XmodemCommandClient(termioplusMock(), { replyTimeoutMs: 5 }));
    await device.connect();
    await useSession().session.useDeviceForTests(device);
    await vi.waitFor(() => expect(w.find('#lv-tmode').exists()).toBe(true));
    const select = w.get<HTMLSelectElement>('#lv-tmode');
    expect(select.element.selectedOptions[0].text).toBe('Off');
    expect(w.find('#lv-hmode').exists()).toBe(true);
    expect(button(w, 'Apply').attributes('disabled')).toBeDefined();

    await select.setValue(String(AlarmMode.Always));
    expect(badge(w)).toBe(true);
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(async () => expect(await device.alarmMode!.read()).toEqual({ temperature: AlarmMode.Always, humidity: AlarmMode.Off }));
    await vi.waitFor(() => expect(badge(w)).toBe(false));

    // Flash on alarm: off as delivered; its own tick, written with the same Apply.
    const flash = w.get<HTMLInputElement>('#lv-flash');
    expect(flash.element.checked).toBe(false);
    await flash.setValue(true);
    expect(w.text()).not.toContain('it will not flash'); // the temperature alarm is on
    expect(badge(w)).toBe(true);
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(async () => expect(await device.alarmFlash!.read()).toBe(true));
    await vi.waitFor(() => expect(badge(w)).toBe(false));

    // While recording the thresholds and modes are locked, the flash is not.
    await useSession().session.run((d) => d.startLoggingNow());
    for (const on of [false, true]) {
      await w.get<HTMLInputElement>('#lv-flash').setValue(on);
      await button(w, 'Apply').trigger('click');
      await vi.waitFor(async () => expect(await device.alarmFlash!.read()).toBe(on));
      // Apply reads the logger again: the page now knows of the recording.
      await vi.waitFor(() => expect(w.get('#lv-tmode').attributes('disabled')).toBeDefined());
      await vi.waitFor(() => expect(badge(w)).toBe(false));
    }
  });

  it('the flash on alarm is the same setting on Live and on Device: each shows what the other wrote', async () => {
    const { w, router } = await openLive();
    const device = new XmlLoggerDevice(new XmodemCommandClient(termioplusMock(), { replyTimeoutMs: 5 }));
    await device.connect();
    await useSession().session.useDeviceForTests(device);
    const tick = () => w.get<HTMLInputElement>('#lv-flash');
    await vi.waitFor(() => expect(tick().element.checked).toBe(false));

    await router.push('/device');
    await vi.waitFor(() => expect(button(w, 'Turn on')).toBeDefined());
    await button(w, 'Turn on').trigger('click');
    await vi.waitFor(() => expect(button(w, 'Turn off')).toBeDefined());
    await router.push('/live');
    await vi.waitFor(() => expect(tick().element.checked).toBe(true));

    await tick().setValue(false);
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(() => expect(badge(w)).toBe(false));
    await router.push('/device');
    await vi.waitFor(() => expect(button(w, 'Turn on')).toBeDefined());
  });

  it('Recording: offers only the common intervals the logger takes', async () => {
    const { w, router } = await openLive();
    const device = new XmlLoggerDevice(new XmodemCommandClient(termioplusMock(), { replyTimeoutMs: 5 }));
    await device.connect();
    await useSession().session.useDeviceForTests(device);
    await router.push('/recording');
    await vi.waitFor(() => expect(w.text()).toContain('0 samples of 16,002'));
    const options = w.get('select[aria-label="Common intervals"]').findAll('option').map((o) => o.text());
    expect(options.slice(0, 3)).toEqual(['Common…', '30 s', '1 min']); // steps of 15 s: no 10 s
    expect(w.text()).not.toContain('a full memory also stops'); // it overwrites
    expect(w.text()).toContain('Overwrite oldest'); // with USB port: only the oldest go
    expect(w.text()).not.toContain('Start over');
  });

  it('thresholds: leaving with edits asks; Leave drops them', async () => {
    const { w, router } = await openLive();
    await w.findAll('[aria-label="0.1 lower"]')[0].trigger('click');
    void router.push('/overview');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Unsaved changes'));
    const i = activeDialog.value!.buttons.findIndex((b) => /leave/i.test(b.label));
    dialogClosed({ button: i, value: '' });
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('overview'));
  });

  it('thresholds: locked while recording', async () => {
    const { w, router } = await openLive();
    await useSession().session.run((d) => d.startLoggingNow());
    await router.push('/overview');
    await router.push('/live');
    await vi.waitFor(() => expect(w.text()).toContain('Recording is running: stop it to change the thresholds'));
    expect(field(w, 'lv-tmin').attributes('disabled')).toBeDefined();
    expect(button(w, 'Apply').attributes('disabled')).toBeDefined();
  });

  it('Clear forgets the readings; Open in Data without readings says so', async () => {
    const { w, router } = await openLive();
    await vi.waitFor(() => expect(points()).toHaveLength(1));
    await button(w, 'Clear').trigger('click');
    expect(points()).toHaveLength(0);
    expect(row(w, 'Min')).toBe('–');
    await button(w, 'Open in Data').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('live');
  });

  it('Open in Data hands the readings over and shows the Data page', async () => {
    const { w, router } = await openLive();
    await vi.waitFor(() => expect(points()).toHaveLength(1));
    await button(w, 'Open in Data').trigger('click');
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('data'));
    await vi.waitFor(() => expect(useShell().lastSamples.value).not.toBeNull());
    const loaded = useShell().lastSamples.value!;
    expect(loaded.source).toBe('live');
    expect(loaded.samples).toHaveLength(1);
    expect(loaded.meta.loggerName).toBe('DEMO');
  });

  it('the threshold lines follow the switch, which is remembered', async () => {
    const { w } = await openLive();
    const before = charts.thresholdLines.length;
    await w.findAll('label').find((l) => l.text().includes('Thresholds'))!.trigger('click');
    await flushPromises();
    expect(charts.thresholdLines.length).toBeGreaterThan(before);
    expect(charts.thresholdLines.at(-1)).toMatchObject({ tempMin: 0, tempMax: 10 });
    expect(localStorage.getItem('termiolog.thresholds')).toBe('on');
  });
});
