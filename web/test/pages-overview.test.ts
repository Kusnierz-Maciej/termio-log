// @vitest-environment happy-dom
// The Overview page on the Demo logger, and the shared recording actions behind its buttons.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type Router } from 'vue-router';
import { readLoggingConfig } from '../src/hal/settings';
import { naiveNow, parseNaive } from '../src/hal/time';
import App from '../src/App.vue';
import { activeDialog, dialogClosed } from '../src/composables/notify';
import { resetSessionForTests, useSession } from '../src/composables/session';
import { resetShellForTests, useShell } from '../src/composables/shell';
import { createAppRouter } from '../src/router';

let wrapper: VueWrapper | null = null;

async function openOverview(): Promise<{ w: VueWrapper; router: Router }> {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/overview');
  wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await router.isReady();
  await useShell().demo('temp-hum');
  await vi.waitFor(() => expect(wrapper!.text()).toContain('of 16,000 samples'));
  return { w: wrapper, router };
}

const row = (w: VueWrapper, label: string) => w.findAll('dt').find((d) => d.text() === label)!.element.nextElementSibling!.textContent!.trim();
const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text().trim() === text);
async function answer(label: string) {
  await vi.waitFor(() => expect(activeDialog.value).not.toBeNull());
  const i = activeDialog.value!.buttons.findIndex((b) => b.label === label);
  expect(i, `no ${label} button`).toBeGreaterThanOrEqual(0);
  dialogClosed({ button: i, value: '' });
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  resetShellForTests();
  resetSessionForTests();
  while (activeDialog.value) dialogClosed({ button: null, value: '' });
  document.body.innerHTML = '';
});

describe('Overview', () => {
  it('shows the reading, the recording state and the memory of the Demo logger', async () => {
    const { w } = await openOverview();
    expect(w.text()).toMatch(/\d+\.\d°C/);
    expect(w.text()).toMatch(/\d+\.\d%RH/);
    expect(row(w, 'Recording')).toBe('Stopped');
    expect(row(w, 'Start mode')).toMatch(/^Scheduled at \d{4}-\d\d-\d\d \d\d:\d\d:\d\d \(in the past\)$/);
    expect(row(w, 'Stored')).toBe('1,440 of 16,000 samples (9.0 %)');
    expect(row(w, 'Memory full')).toBe('erases everything and starts again');
    expect(row(w, 'Battery')).toBe('100 %');
    expect(button(w, 'Start now')).toBeDefined();
    expect(button(w, 'Stop')).toBeUndefined();
    // The page's thresholds colour the status strip too.
    expect(useShell().thresholds.value).not.toBeNull();
  });

  it('Start now with stored samples asks first; Download first opens Data and starts nothing', async () => {
    const { w, router } = await openOverview();
    await button(w, 'Start now')!.trigger('click');
    await answer('Download first');
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('data'));
    const config = await useSession().session.run((d) => readLoggingConfig(d));
    expect(config.isLogging).toBe(false);
  });

  it('Start now, Continue: recording; then Stop switches the start mode to Button', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { w } = await openOverview();
      await button(w, 'Start now')!.trigger('click');
      await answer('Continue');
      await vi.waitFor(() => expect(activeDialog.value?.body).toContain('Recording started.'), { timeout: 5000 });
      expect(activeDialog.value?.body).toContain('Start mode switched from Scheduled to From computer.');
      await answer('OK');
      await vi.waitFor(() => expect(button(w, 'Stop')).toBeDefined());
      expect(row(w, 'Recording')).toBe('Recording, every 00:01:00');
      // When it erases everything: 16,000 minutes from the start, by the logger's clock.
      const around = /^erases everything and starts again around (\S+ \S+)$/.exec(row(w, 'Memory full'))?.[1];
      expect(Math.abs(parseNaive(around!.replace(' ', 'T'))!.getTime() - naiveNow().getTime() - 16000 * 60_000)).toBeLessThan(3 * 60_000);

      await button(w, 'Stop')!.trigger('click');
      await vi.waitFor(() => expect(button(w, 'Start now')).toBeDefined(), { timeout: 5000 });
      await flushPromises();
      expect(row(w, 'Start mode')).toBe('Button on the logger');
    } finally {
      vi.useRealTimers();
    }
  });

  it('Reset alarms clears the alarm arrows', async () => {
    const { w } = await openOverview();
    expect(w.findAll('dt').find((d) => d.text() === 'Alarms')!.element.nextElementSibling!.querySelector('.text-danger')).not.toBeNull();
    await button(w, 'Reset alarms')!.trigger('click');
    await vi.waitFor(() => expect(row(w, 'Alarms')).toBe('none'));
  });
});
