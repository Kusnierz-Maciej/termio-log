// @vitest-environment happy-dom
// The Service page on the Demo logger: calibration (preview, question, write, unsaved-edit
// guard), the link test (which leaves the logger connected), the diagnostics file and the
// protocol log. Without a logger, the page still shows.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';

const saved = vi.hoisted(() => ({ files: [] as { name: string; text: string }[] }));
vi.mock('../src/files', () => ({
  saveFile: async (name: string, text: string) => {
    saved.files.push({ name, text });
    return true;
  },
}));

import App from '../src/App.vue';
import { activeDialog, dialogClosed } from '../src/composables/notify';
import { resetSessionForTests, useSession } from '../src/composables/session';
import { resetShellForTests, useShell } from '../src/composables/shell';
import { createAppRouter } from '../src/router';

let wrapper: VueWrapper | null = null;

async function openService(demo = true): Promise<VueWrapper> {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/service');
  wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await router.isReady();
  if (demo) {
    await useShell().demo('temp-hum');
    await vi.waitFor(() => expect(input(wrapper!, 'sv-now-temp').element.value).not.toBe(''));
  }
  return wrapper;
}

const input = (w: VueWrapper, id: string) => w.get<HTMLInputElement>(`#${id}`);
const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text().trim().startsWith(text))!;
const badge = (w: VueWrapper) => w.get('.nav-link.active').text().includes('modified');
const calibration = () => useSession().session.run((d) => d.offsetCalibration!.read());
async function answer(label: string) {
  await vi.waitFor(() => expect(activeDialog.value).not.toBeNull());
  const i = activeDialog.value!.buttons.findIndex((b) => b.label === label);
  expect(i, `no ${label} button`).toBeGreaterThanOrEqual(0);
  dialogClosed({ button: i, value: '' });
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  saved.files = [];
  resetShellForTests();
  resetSessionForTests();
  while (activeDialog.value) dialogClosed({ button: null, value: '' });
  document.body.innerHTML = '';
});

describe('Service', () => {
  it('without a logger: the page shows, calibration asks for one', async () => {
    const w = await openService(false);
    expect(w.text()).toContain('Connect the logger to see the calibration.');
    expect(button(w, 'Run link test').exists()).toBe(true);
    expect(button(w, 'Select…').exists()).toBe(true);
  });

  it('calibration: preview, the question, then written and the form cleared', async () => {
    const w = await openService();
    expect(w.text()).toContain('Temperature: offset now not set (raw 0xFFFF)');
    const now = Number(input(w, 'sv-now-temp').element.value);
    await input(w, 'sv-new-temp').setValue('0.5');
    expect(Number(input(w, 'sv-with-temp').element.value)).toBeCloseTo(now + 0.5);
    expect(badge(w)).toBe(true);

    await button(w, 'Apply').trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Write calibration?'));
    expect(activeDialog.value!.body).toContain('Temperature: not set (raw 0xFFFF) → +0.5 °C (raw 0xFF85)');
    await answer('Write');
    await vi.waitFor(() => expect(w.text()).toContain('Temperature: offset now +0.5 °C (raw 0xFF85)'));
    expect((await calibration()).tempOffset).toBe(0.5);
    expect(input(w, 'sv-new-temp').element.value).toBe('');
    expect(badge(w)).toBe(false);
  });

  it('calibration: Cancel writes nothing; out of range or both kinds refused', async () => {
    const w = await openService();
    await input(w, 'sv-new-hum').setValue('2');
    await button(w, 'Apply').trigger('click');
    await answer('Cancel');
    await flushPromises();
    expect((await calibration()).humOffset).toBeNull();

    await input(w, 'sv-new-hum').setValue('11');
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.body).toBe('Corrections go from -10 to 10.'));
    await answer('OK');

    await input(w, 'sv-new-hum').setValue('1');
    await w.findAll('input[type=checkbox]').find((c) => c.element.nextElementSibling?.textContent?.includes('not set'))!.setValue(true);
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.body).toBe('Either type new values or return to "not set", not both.'));
  });

  it('link test: a verdict and a row per reply size, and the logger stays connected', async () => {
    const w = await openService();
    await w.get('input[aria-label="Rounds"]').setValue('2');
    await button(w, 'Run link test').trigger('click');
    await vi.waitFor(() => expect(w.text()).toContain('OK: communication works.'));
    const rows = w.findAll('table:not(.font-monospace) tbody tr').map((r) => r.findAll('td').map((d) => d.text()));
    expect(rows.map((r) => r.slice(0, 2))).toEqual([
      ['1 reg (7 bytes)', '2 / 2'],
      ['29 reg (63 bytes)', '2 / 2'],
    ]);
    await vi.waitFor(() => expect(useSession().connected.value).toBe(true));
  });

  it('diagnostics: collected from the Demo logger, with the typed model, then saved', async () => {
    const w = await openService();
    expect(w.text()).toContain('Demo logger');
    expect(button(w, 'Change…').exists()).toBe(true);
    await w.get('#sv-dg-model').setValue('TEST-MODEL');
    await button(w, 'Save diagnostics data').trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Diagnostics collected'), { timeout: 10000 });
    await answer('Save file…');
    await vi.waitFor(() => expect(saved.files).toHaveLength(1));
    expect(saved.files[0].name).toMatch(/\.json$/);
    expect(JSON.parse(saved.files[0].text).user.model).toBe('TEST-MODEL');
    await vi.waitFor(() => expect(useSession().connected.value).toBe(true));
  }, 15000);

  it('protocol log: frames newest first; Clear empties it', async () => {
    const w = await openService();
    await vi.waitFor(() => expect(w.findAll('table.font-monospace tbody tr').length).toBeGreaterThan(0));
    expect(w.get('table.font-monospace tbody tr').text()).toMatch(/^\d\d:\d\d:\d\d\.\d{3}/);
    await button(w, 'Clear').trigger('click');
    expect(useSession().session.frames).toHaveLength(0);
  });
});
