// @vitest-environment happy-dom
// The pages on the XML-like Demo logger (hal/fake-device.ts): they show or refuse by the logger's
// features and profile, not by model. No start mode, memory-full choice, partial download or
// offset calibration; a start adds a recording instead of replacing the stored samples; limits
// come from the profile. The XML-only controls: the triggers editor (Recording), start and stop
// triggers and the low-battery Clear (Overview), Erase memory (Device, Data), the display's MIN /
// MAX (Live); none of them on the Modbus demo. Chart.js is stood in for (no canvas in happy-dom),
// as in pages-data.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';

const fake = vi.hoisted(() => ({ files: [] as { name: string; text: string }[] }));
vi.mock('../src/charts', async (original) => ({
  ...(await original<typeof import('../src/charts')>()),
  createTimeChart: () => {
    const chart = {
      data: { datasets: [{ data: [] as unknown[] }] },
      options: { scales: { x: {} } },
      scales: { x: { min: 0, max: 0, getValueForPixel: (px: number) => px } },
      update() {},
      resetZoom() {},
      zoomScale() {},
    };
    return chart;
  },
  createOverview: () => ({ sync() {}, destroy() {} }),
  destroyChart: () => {},
  setSeriesShown: () => {},
  setThresholdLines: () => {},
  setAnnotations: () => {},
}));
vi.mock('../src/files', () => ({
  saveFile: async (name: string, text: string) => {
    fake.files.push({ name, text });
    return true;
  },
}));

import App from '../src/App.vue';
import { activeDialog, dialogClosed } from '../src/composables/notify';
import { resetSessionForTests, useSession } from '../src/composables/session';
import { resetShellForTests, useShell } from '../src/composables/shell';
import { createAppRouter } from '../src/router';
import type { DemoModel } from '../src/app/demo';
import type { TriggerSetting } from '../src/hal/models';
import { naiveNow, toInputValue } from '../src/hal/time';

let wrapper: VueWrapper | null = null;

async function open(path: string, ready: (w: VueWrapper) => void, model: DemoModel = 'xml'): Promise<VueWrapper> {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await router.isReady();
  await useShell().demo(model);
  await vi.waitFor(() => ready(wrapper!));
  return wrapper;
}

const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text().trim().startsWith(text));
const labels = (w: VueWrapper) => w.findAll('dt').map((d) => d.text());
const row = (w: VueWrapper, label: string) => w.findAll('dt').find((d) => d.text() === label)!.element.nextElementSibling!.textContent!.trim();
/** The checkbox labelled `text` in the group labelled by `groupId` (the triggers editor). */
const checkbox = (w: VueWrapper, groupId: string, text: string) => {
  const label = w.findAll(`[aria-labelledby="${groupId}"] label`).find((l) => l.text() === text)!;
  return w.get<HTMLInputElement>(`input[id="${label.attributes('for')}"]`);
};
const readTriggers = () => useSession().session.run((d) => d.triggers!.read());
const setTriggers = (s: TriggerSetting) => useSession().session.run((d) => d.triggers!.set(s));
const stored = () => useSession().session.run((d) => d.readStoredSampleCount());
/** A naive time `hours` from now, as the datetime-local fields take it (whole seconds). */
const inHours = (hours: number) => new Date(Math.floor(naiveNow().getTime() / 1000 + hours * 3600) * 1000);

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  fake.files = [];
  resetShellForTests();
  resetSessionForTests();
  while (activeDialog.value) dialogClosed({ button: null, value: '' });
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('XML-like demo', () => {
  it('the session reports the XML profile and features', async () => {
    await open('/overview', (w) => expect(w.text()).toContain('of 32,000 samples'));
    const { profile, features } = useSession();
    expect(profile.value?.line).toBe('xml');
    expect(features.value).toMatchObject({ startMode: false, memoryFull: false, partialDownload: false, triggers: true, erase: true, lowBattery: true });
  });

  it('Overview: no start mode row, the low-battery flag, both recordings counted', async () => {
    const w = await open('/overview', (w) => expect(w.text()).toContain('of 32,000 samples'));
    expect(labels(w)).not.toContain('Start mode');
    expect(row(w, 'Stored')).toMatch(/^1,488 of 32,000 samples/);
    expect(row(w, 'Battery')).toContain('low');
  });

  it('Recording: no start mode or memory-full choice; start now adds a recording without asking', async () => {
    const w = await open('/recording', (w) => expect(w.text()).toContain('1,488 samples of 32,000'));
    expect(w.text()).not.toContain('Start mode');
    expect(w.text()).not.toContain('When memory is full');
    expect(w.text()).toContain('A new recording is added after those stored');

    await button(w, 'Start now')!.trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Start now'));
    expect(activeDialog.value!.body).toBe('Recording started.'); // no question about replacing, no mode switch
    dialogClosed({ button: 0, value: '' });
    const recordings = await useSession().session.run((d) => d.listRecordings());
    expect(recordings.map((r) => r.number)).toEqual([1, 2, 3]);
  });

  it('Recording: the interval keeps to the profile (at most 24 h)', async () => {
    const w = await open('/recording', (w) => expect(w.text()).toContain('1,488 samples of 32,000'));
    expect(w.get<HTMLInputElement>('input[aria-label="Days"]').attributes('max')).toBe('1');
    await w.get('input[aria-label="Days"]').setValue('2');
    await flushPromises();
    expect(w.findAll('main .alert').map((a) => a.text())).toContain(
      'Interval: give at least one second, at most 1 d 0 h (hours up to 23, minutes and seconds up to 59).',
    );
  });

  it('Data: a plain download button, no partial download', async () => {
    const w = await open('/data', (w) => expect(button(w, 'Download from logger')?.attributes('disabled')).toBeUndefined());
    expect(w.text()).not.toContain('More ways to download');
    await button(w, 'Download from logger')!.trigger('click');
    await vi.waitFor(() => expect(w.text()).toContain('1,488 samples'), { timeout: 10000 });
  });

  it('Device: the name limit and the backup come from the profile and features', async () => {
    const w = await open('/device', (w) => expect(w.get<HTMLInputElement>('input[aria-label="Logger name"]').element.value).toBe('DEMO XML'));
    expect(w.text()).toContain('8 of 32 bytes');
    await button(w, 'Save settings backup')!.trigger('click');
    await vi.waitFor(() => expect(fake.files).toHaveLength(1));
    const data = JSON.parse(fake.files[0].text);
    expect(data.profile.line).toBe('xml');
    expect(data.logging.triggers.start.button).toBe(true);
    expect(data.logging).not.toHaveProperty('startMode');
    expect(data).not.toHaveProperty('registers');
    expect(data).not.toHaveProperty('calibration');
  });

  it('Live: the reading and the temperature thresholds', async () => {
    const w = await open('/live', (w) => expect(w.get<HTMLInputElement>('#lv-tmin').element.value).toBe('0.0'));
    await vi.waitFor(() => expect(row(w, 'Min')).toMatch(/°C$/));
    expect(w.find('#lv-hmin').exists()).toBe(false);
  });

  it('Service: no offset calibration', async () => {
    const w = await open('/service', (w) => expect(w.text()).toContain('This logger has no offset calibration.'));
    expect(w.find('#sv-new-temp').exists()).toBe(false);
  });
  it('Recording: a triggers editor in place of the start mode; Apply writes the triggers', async () => {
    const w = await open('/recording', (w) => expect(w.text()).toContain('1,488 samples of 32,000'));
    expect(w.text()).toContain('Start by');
    expect(w.text()).toContain('Stop by');
    expect(checkbox(w, 'rc-start-by', 'Button on the logger').element.checked).toBe(true);
    expect(checkbox(w, 'rc-start-by', 'Clock').element.checked).toBe(false);
    expect(w.find('#rc-start-at').exists()).toBe(false); // a time only with the clock trigger
    expect(button(w, 'Apply')!.attributes('disabled')).toBeDefined();

    const start = inHours(2);
    const stop = inHours(5);
    await checkbox(w, 'rc-start-by', 'Button on the logger').setValue(false);
    await checkbox(w, 'rc-start-by', 'Clock').setValue(true);
    await checkbox(w, 'rc-start-by', 'Power-on').setValue(true);
    await checkbox(w, 'rc-stop-by', 'Button on the logger').setValue(true);
    await checkbox(w, 'rc-stop-by', 'Clock').setValue(true);
    await w.get('#rc-start-at').setValue(toInputValue(start));
    await w.get('#rc-stop-at').setValue(toInputValue(stop));
    await flushPromises();
    expect(w.text()).toContain('Starts ' + toInputValue(start).replace('T', ' ').slice(0, 16)); // the estimate counts from the clock start
    await button(w, 'Apply')!.trigger('click');
    await vi.waitFor(async () =>
      expect(await readTriggers()).toEqual({
        start: { button: false, clock: true, powerOn: true },
        stop: { button: true, clock: true },
        startTime: start,
        stopTime: stop,
      }),
    );
    await vi.waitFor(() => expect(button(w, 'Apply')!.attributes('disabled')).toBeDefined()); // reloaded: no edits left
  });

  it('Recording: a clock start in the past, or a stop before the start, is refused', async () => {
    const w = await open('/recording', (w) => expect(w.text()).toContain('1,488 samples of 32,000'));
    await checkbox(w, 'rc-start-by', 'Clock').setValue(true);
    await w.get('#rc-start-at').setValue(toInputValue(inHours(-1)));
    await button(w, 'Apply')!.trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.body).toBe('Choose a start time in the future.'));
    dialogClosed({ button: 0, value: '' });

    await w.get('#rc-start-at').setValue(toInputValue(inHours(3)));
    await checkbox(w, 'rc-stop-by', 'Clock').setValue(true);
    await w.get('#rc-stop-at').setValue(toInputValue(inHours(2)));
    await button(w, 'Apply')!.trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.body).toBe('Choose a stop time after the start time.'));
    dialogClosed({ button: 0, value: '' });
    expect((await readTriggers()).start.clock).toBe(false); // nothing written
  });

  it('Recording: the triggers editor is locked while recording', async () => {
    await open('/overview', (w) => expect(w.text()).toContain('of 32,000 samples'));
    await useSession().session.run((d) => d.startLoggingNow());
    wrapper!.unmount();
    const w = await open('/recording', (w) => expect(w.text()).toContain('Recording is running'));
    expect(checkbox(w, 'rc-start-by', 'Button on the logger').attributes('disabled')).toBeDefined();
  });

  it('Overview: how a recording starts and stops, by the triggers', async () => {
    const start = inHours(2);
    const w = await open('/overview', (w) => expect(row(w, 'Starts by')).toBe('Button'));
    expect(row(w, 'Stops by')).toBe('From computer only');
    await setTriggers({ start: { button: false, clock: true, powerOn: true }, stop: { button: true, clock: false }, startTime: start, stopTime: null });
    await vi.waitFor(() => expect(row(w, 'Starts by')).toBe(`Clock at ${toInputValue(start).replace('T', ' ')}, power-on`), { timeout: 3000 });
    expect(row(w, 'Stops by')).toBe('Button');
  });

  it('Overview: Clear resets the low-battery flag', async () => {
    const w = await open('/overview', (w) => expect(row(w, 'Battery')).toContain('low'));
    await button(w, 'Clear')!.trigger('click');
    await vi.waitFor(() => expect(row(w, 'Battery')).toBe('OK'));
    expect(button(w, 'Clear')).toBeUndefined();
    expect(await useSession().session.run((d) => d.lowBattery!.read())).toBe(false);
  });

  it('Device: Erase memory asks first, then erases every recording', async () => {
    const w = await open('/device', (w) => expect(button(w, 'Erase memory')).toBeDefined());
    await button(w, 'Erase memory')!.trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Erase the logger’s memory?'));
    expect(activeDialog.value!.body).toContain('erases the 1,488 samples stored on the logger');
    expect(activeDialog.value!.buttons.map((b) => b.label)).toEqual(['Erase', 'Cancel']);
    dialogClosed({ button: 1, value: '' }); // Cancel
    await flushPromises();
    expect(await stored()).toBe(1488);

    await button(w, 'Erase memory')!.trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Erase the logger’s memory?'));
    dialogClosed({ button: 0, value: '' });
    await vi.waitFor(async () => expect(await stored()).toBe(0));
    expect(await useSession().session.run((d) => d.listRecordings())).toEqual([]);
  });

  it('Device: Erase memory is refused while recording', async () => {
    const w = await open('/device', (w) => expect(button(w, 'Erase memory')).toBeDefined());
    await useSession().session.run((d) => d.startLoggingNow());
    await useShell().refreshStatus();
    await vi.waitFor(() => expect(button(w, 'Erase memory')!.attributes('disabled')).toBeDefined());
    expect(button(w, 'Erase memory')!.element.parentElement!.title).toBe('Stop recording first: the logger cannot erase while recording.');
    expect(await stored()).toBeGreaterThan(1488); // nothing erased: the new recording's first sample is added
  });

  it('Data: Erase memory offers to download first, and then erases nothing', async () => {
    const w = await open('/data', (w) => expect(button(w, 'Erase memory')).toBeDefined());
    await button(w, 'Erase memory')!.trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Erase the logger’s memory?'));
    expect(activeDialog.value!.buttons.map((b) => b.label)).toEqual(['Download first', 'Erase', 'Cancel']);
    dialogClosed({ button: 0, value: '' });
    await vi.waitFor(() => expect(w.text()).toContain('1,488 samples'), { timeout: 10000 });
    expect(await stored()).toBe(1488);
  });

  it('Live: the display MIN / MAX', async () => {
    const w = await open('/live', (w) => expect(row(w, 'Display MIN')).toBe('2.3 °C'));
    expect(row(w, 'Display MAX')).toBe('11.1 °C');
    expect(labels(w)).not.toContain('Humidity display MIN'); // temperature only
  });

  it('the Modbus demo has none of the XML-only controls', async () => {
    let w = await open('/overview', (w) => expect(w.text()).toContain('of 16,000 samples'), 'temp-hum');
    expect(labels(w)).toContain('Start mode');
    expect(labels(w)).not.toContain('Starts by');
    expect(button(w, 'Clear')).toBeUndefined();
    wrapper!.unmount();
    w = await open('/recording', (w) => expect(w.text()).toContain('Start mode'), 'temp-hum');
    expect(w.text()).not.toContain('Start by');
    wrapper!.unmount();
    w = await open('/device', (w) => expect(w.text()).toContain('Settings backup'), 'temp-hum');
    expect(button(w, 'Erase memory')).toBeUndefined();
    wrapper!.unmount();
    w = await open('/live', (w) => expect(row(w, 'Min')).toMatch(/°C$/), 'temp-hum');
    expect(labels(w)).not.toContain('Display MIN');
  });
});
