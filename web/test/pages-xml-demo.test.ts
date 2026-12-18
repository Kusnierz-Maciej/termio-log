// @vitest-environment happy-dom
// The pages on the XML-like device-level fake (hal/fake-device.ts, set up in fake-xml-logger.ts): they show or refuse by the logger's
// features and profile, not by model. No start mode, memory-full choice, partial download or
// offset calibration; a start adds a recording instead of replacing the stored samples; limits
// come from the profile. The XML-only controls: the triggers editor (Recording), start and stop
// triggers and the low-battery Clear (Overview), Erase memory (Device, Data), the display's MIN /
// MAX (Live); none of them on the Modbus demo. Data: a tab per recording, saved in one file or one
// file per recording. Service: the XML logger dump reads the synthetic files in Demo. Chart.js is stood in for (no canvas in happy-dom),
// as in pages-data.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';

const fake = vi.hoisted(() => ({ files: [] as { name: string; text: string }[], chart: null as { data: { datasets: { data: unknown[] }[] } } | null }));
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
    return (fake.chart = chart);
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
import { createFakeXmlLogger } from './fake-xml-logger';

let wrapper: VueWrapper | null = null;

async function open(path: string, ready: (w: VueWrapper) => void, model: DemoModel = 'xml'): Promise<VueWrapper> {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await router.isReady();
  // The XML-like fake for the XML models: the pages on every XML-only control (see fake-xml-logger.ts).
  if (model === 'xml' || model === 'xml-hum') await useSession().session.useDeviceForTests(createFakeXmlLogger(model === 'xml-hum'));
  else await useShell().demo(model);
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

/** The Data page with the XML demo's two recordings (1,440 and 48 samples) downloaded. */
async function downloadXml(): Promise<VueWrapper> {
  const w = await open('/data', (w) => expect(button(w, 'Download from logger')?.attributes('disabled')).toBeUndefined());
  await button(w, 'Download from logger')!.trigger('click');
  await vi.waitFor(() => expect(w.findAll('.nav-tabs .nav-link')).toHaveLength(2), { timeout: 10000 });
  return w;
}
const saveCsv = (w: VueWrapper) => w.findAll('button').find((b) => b.text().includes('Save CSV'))!.trigger('click');

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  fake.files = [];
  fake.chart = null;
  localStorage.clear();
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

  it('Recording: the interval keeps to the profile (at most 30 days)', async () => {
    const w = await open('/recording', (w) => expect(w.text()).toContain('1,488 samples of 32,000'));
    expect(w.get<HTMLInputElement>('input[aria-label="Days"]').attributes('max')).toBe('30');
    await w.get('input[aria-label="Days"]').setValue('31');
    await flushPromises();
    expect(w.findAll('main .alert').map((a) => a.text())).toContain(
      'Interval: give at least one second, at most 30 d 0 h (hours up to 23, minutes and seconds up to 59).',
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
    expect(w.text()).toContain('8 of 31 bytes');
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
    expect(activeDialog.value!.body).toContain('erases every recording stored on the logger (1,488 samples)');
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

  it('Recording: Erase memory beside Start now; the Stored row follows', async () => {
    const w = await open('/recording', (w) => expect(button(w, 'Erase memory')).toBeDefined());
    await vi.waitFor(() => expect(row(w, 'Stored')).toBe('1,488 samples of 32,000'));
    await button(w, 'Erase memory')!.trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Erase the logger’s memory?'));
    dialogClosed({ button: 0, value: '' }); // Erase
    await vi.waitFor(() => expect(row(w, 'Stored')).toBe('0 samples of 32,000'));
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

  it('Live: "Read every" where the logger does not tell its measuring times', async () => {
    const w = await open('/live', (w) => expect(row(w, 'Display MIN')).toBe('2.3 °C'));
    const menu = w.get<HTMLSelectElement>('#live-read-every');
    expect([...menu.element.options].map((o) => o.text)).toEqual(['1 s', '2 s', '5 s', '10 s', '15 s', '30 s', '1 min']);
    expect(menu.element.value).toBe('1000');
    const readings = () => fake.chart!.data.datasets[0].data.length;
    const before = readings();
    await vi.waitFor(() => expect(readings()).toBeGreaterThanOrEqual(before + 2), { timeout: 3500 });
    await menu.setValue('60000');
    const slow = readings();
    await new Promise((r) => setTimeout(r, 1600)); // at 1 s there would be another
    expect(readings()).toBe(slow);
    expect(localStorage.getItem('termiolog.liveReadEvery')).toBe('60000');
  });

  it('Live: the display MIN / MAX', async () => {
    const w = await open('/live', (w) => expect(row(w, 'Display MIN')).toBe('2.3 °C'));
    expect(row(w, 'Display MAX')).toBe('11.1 °C');
    expect(labels(w)).not.toContain('Humidity display MIN'); // temperature only
  });

  it('Data: a tab per recording, each with its own trim and name', async () => {
    const w = await downloadXml();
    const tabs = w.findAll('.nav-tabs .nav-link');
    expect(tabs.map((t) => t.text().split(' ').slice(0, 2).join(' '))).toEqual(['Recording 1', 'Recording 2']);
    expect(fake.chart!.data.datasets[0].data).toHaveLength(1440);
    await w.get('input[aria-label="Measurement"]').setValue('Fridge');
    await tabs[1].trigger('click');
    expect(fake.chart!.data.datasets[0].data).toHaveLength(48);
    expect(w.get<HTMLInputElement>('input[aria-label="Measurement"]').element.value).toBe('');
    expect(tabs[0].text()).toContain('Fridge');
    await tabs[0].trigger('click');
    expect(w.get<HTMLInputElement>('input[aria-label="Measurement"]').element.value).toBe('Fridge');
    expect(fake.chart!.data.datasets[0].data).toHaveLength(1440);
  });

  it('Data: one file holds both recordings, with a Recording column', async () => {
    const w = await downloadXml();
    expect(w.get<HTMLInputElement>('input[type=radio][value="one"]').element.checked).toBe(true);
    await saveCsv(w);
    await vi.waitFor(() => expect(fake.files).toHaveLength(1));
    const lines = fake.files[0].text.trim().split('\r\n');
    expect(lines[0]).toBe('Index,Timestamp,Temperature,Recording');
    expect(lines).toHaveLength(1 + 1488);
    expect(lines.at(-1)).toMatch(/^48,.*,2$/);
  });

  it('Data: one file per recording, named by its measurement or its start', async () => {
    const w = await downloadXml();
    await w.get('input[aria-label="Measurement"]').setValue('Fridge');
    await w.get('input[type=radio][value="each"]').setValue(true);
    await saveCsv(w);
    await vi.waitFor(() => expect(fake.files).toHaveLength(2));
    expect(fake.files[0].name).toMatch(/^Fridge-\d{8}-\d{4}-\d{8}-\d{4}\.csv$/);
    expect(fake.files[1].name).not.toMatch(/^Fridge/);
    expect(fake.files[1].name).toMatch(/-\d{8}-\d{4}-\d{8}-\d{4}\.csv$/);
    // One recording in a file: no Recording column unless asked.
    expect(fake.files.map((f) => f.text.trim().split('\r\n').length)).toEqual([1 + 1440, 1 + 48]);
    expect(fake.files[1].text.split('\r\n')[0]).toBe('Index,Timestamp,Temperature');
    expect(localStorage.getItem('termiolog.saveMode')).toBe('each');
    await vi.waitFor(() => expect(document.body.textContent).toContain('Saved 2 files, 1,488 samples.'));
  });

  it('Data: Include the recording number adds the column to a file with one recording', async () => {
    const w = await downloadXml();
    await w.get('input[type=radio][value="each"]').setValue(true);
    await w.findAll('.dropdown-toggle').find((b) => b.element.previousElementSibling?.textContent?.includes('Save CSV'))!.trigger('click');
    [...document.querySelectorAll<HTMLElement>('.dropdown-item')].find((i) => i.textContent?.trim().startsWith('Custom'))!.click();
    const box = await vi.waitFor(() => {
      const label = [...document.querySelectorAll('.modal label')].find((l) => l.textContent?.includes('Include the recording number'))!;
      return document.getElementById(label.getAttribute('for')!) as HTMLInputElement;
    });
    box.click();
    await flushPromises();
    // The dialog starts from the Excel preset with a decimal comma: ';' between columns, a BOM.
    expect(document.querySelector('.modal pre')!.textContent).toContain('Temperature;Recording');
    [...document.querySelectorAll<HTMLButtonElement>('.modal button')].find((b) => b.textContent?.trim().endsWith('Save'))!.click();
    await vi.waitFor(() => expect(fake.files).toHaveLength(2));
    expect(fake.files.map((f) => f.text.split('\r\n').slice(0, 2))).toEqual([
      ['\ufeffIndex;Timestamp;Temperature;Recording', expect.stringMatching(/^1;.*;1$/)],
      ['\ufeffIndex;Timestamp;Temperature;Recording', expect.stringMatching(/^1;.*;2$/)],
    ]);
  });

  it('a download keeps the firmware as the logger writes it, for the info lines', async () => {
    const w = await open('/data', (w) => expect(button(w, 'Download from logger')?.attributes('disabled')).toBeUndefined(), 'temp');
    await useShell().demo('xml'); // the XML device on the XML mock: firmware text 1.42
    await flushPromises();
    await button(w, 'Download from logger')!.trigger('click');
    await vi.waitFor(() => expect(useShell().lastSamples.value).not.toBeNull(), { timeout: 10000 });
    expect(useShell().lastSamples.value!.meta.firmwareText).toBe('1.42');
  });

  it('Data on the Modbus demo: one recording, no tabs and no save choice', async () => {
    const w = await open('/data', (w) => expect(button(w, 'Download from logger')?.attributes('disabled')).toBeUndefined(), 'temp');
    await button(w, 'Download from logger')!.trigger('click');
    await vi.waitFor(() => expect(w.text()).toMatch(/samples downloaded|Save CSV/));
    await vi.waitFor(() => expect(fake.chart).not.toBeNull(), { timeout: 10000 });
    expect(w.find('.nav-tabs').exists()).toBe(false);
    expect(w.find('input[type=radio][value="each"]').exists()).toBe(false);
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
    expect(w.find('#live-read-every').exists()).toBe(false); // its countdown says when
    expect(labels(w)).not.toContain('Display MIN');
  });

  it('Service: the XML logger dump reads the sample files in Demo and saves them', async () => {
    const w = await open('/service', (w) => expect(button(w, 'Read and save')).toBeTruthy());
    await button(w, 'Read and save')!.trigger('click');
    await vi.waitFor(() => expect(fake.files).toHaveLength(1), { timeout: 10000 });
    expect(fake.files[0].name).toMatch(/^termiolog-dump-.+\.json$/);
    const file = JSON.parse(fake.files[0].text);
    expect(file.format).toBe('termiolog-xml-dump');
    expect(file.device.transport).toBe('mock (synthetic files)');
    expect(file.replies.map((r: { command: string; ok: boolean }) => [r.command, r.ok])).toEqual(
      ['c', 'a', 'd', 'X', 'x', 'f'].map((c) => [c, true]),
    );
    await flushPromises();
    const rows = w.findAll('tbody tr').filter((r) => r.find('td.font-monospace').exists());
    expect(rows.map((r) => r.findAll('td').map((d) => d.text())[4])).toContain('data: 3 recordings, 7 samples');
  });
});
