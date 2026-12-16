// @vitest-environment happy-dom
// The pages on the XML-like Demo logger (hal/fake-device.ts): they show or refuse by the logger's
// features and profile, not by model. No start mode, memory-full choice, partial download or
// offset calibration; a start adds a recording instead of replacing the stored samples; limits
// come from the profile. Chart.js is stood in for (no canvas in happy-dom), as in pages-data.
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

let wrapper: VueWrapper | null = null;

async function open(path: string, ready: (w: VueWrapper) => void): Promise<VueWrapper> {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await router.isReady();
  await useShell().demo('xml');
  await vi.waitFor(() => ready(wrapper!));
  return wrapper;
}

const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text().trim().startsWith(text));
const labels = (w: VueWrapper) => w.findAll('dt').map((d) => d.text());
const row = (w: VueWrapper, label: string) => w.findAll('dt').find((d) => d.text() === label)!.element.nextElementSibling!.textContent!.trim();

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
});
