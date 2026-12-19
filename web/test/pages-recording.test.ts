// @vitest-environment happy-dom
// The Recording page on the Demo logger: the form follows the logger, edits are guarded, and
// Apply writes only what changed, asking first where stored samples are at stake.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';
import { readLoggingConfig } from '../src/hal/settings';
import App from '../src/App.vue';
import { activeDialog, dialogClosed } from '../src/composables/notify';
import { resetSessionForTests, useSession } from '../src/composables/session';
import { resetShellForTests, useShell } from '../src/composables/shell';
import { MemoryFullPolicy, StartMode } from '../src/hal/models';
import { createAppRouter } from '../src/router';

let wrapper: VueWrapper | null = null;

async function openRecording(): Promise<VueWrapper> {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/recording');
  wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await router.isReady();
  await useShell().demo('temp-hum');
  await vi.waitFor(() => expect(wrapper!.text()).toContain('1,440 samples of 16,000'));
  return wrapper;
}

const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text().trim() === text)!;
const radio = (w: VueWrapper, text: string) => w.findAll('label').find((l) => l.text().trim() === text)!.element.previousElementSibling as HTMLInputElement;
const minutes = (w: VueWrapper) => w.get<HTMLInputElement>('input[aria-label="Minutes"]');
const config = () => useSession().session.run((d) => readLoggingConfig(d));
const badge = (w: VueWrapper) => w.get('.nav-link.active').text().includes('modified');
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

describe('Recording', () => {
  it('the form shows the logger settings, with nothing to apply', async () => {
    const w = await openRecording();
    expect(radio(w, 'Scheduled').checked).toBe(true);
    expect(radio(w, 'Start over').checked).toBe(true);
    expect(minutes(w).element.value).toBe('1');
    expect(button(w, 'Apply').attributes('disabled')).toBeDefined();
    expect(badge(w)).toBe(false);
    const lines = () => w.findAll('main .alert li').map((l) => l.text());
    expect(lines()[0]).toBe('16,000 samples × 00:01:00 = 11 d 2 h');
    expect(lines()[1]).toMatch(/^Starts \d{4}-\d\d-\d\d \d\d:\d\d$/);
    expect(lines()[2]).toMatch(/^Memory full around /);
    expect(lines()[3]).toBe('Then it starts over from empty');
    expect(w.text()).toContain('when full, it erases everything and starts again');
    // Modbus has no erase: a new recording replaces the samples.
    expect(w.findAll('button').some((b) => b.text().includes('Erase memory'))).toBe(false);
  });

  it('memory-full change: unsaved until Apply, which writes it and nothing else', async () => {
    const w = await openRecording();
    await w.findAll('label').find((l) => l.text() === 'Stop recording')!.trigger('click');
    await flushPromises();
    expect(badge(w)).toBe(true);
    // Scheduled: the estimate says when memory is full.
    expect(w.text()).toContain('Then recording stops');
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(() => expect(badge(w)).toBe(false));
    const c = await config();
    expect(c.memoryFull).toBe(MemoryFullPolicy.Stop);
    expect(c.intervalSeconds).toBe(60);
    expect(c.startMode).toBe(StartMode.Scheduled);
  });

  it('interval change with stored samples asks; Cancel writes nothing', async () => {
    const w = await openRecording();
    await minutes(w).setValue('5');
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Change the interval?'));
    expect(activeDialog.value?.body).toContain('timed every 00:01:00; after the change they would be timed every 00:05:00');
    await answer('Cancel');
    await flushPromises();
    expect((await config()).intervalSeconds).toBe(60);
    expect(badge(w)).toBe(true); // the edit stays
  });

  it('an invalid interval: a red estimate, and Apply refuses', async () => {
    const w = await openRecording();
    await w.get('input[aria-label="Hours"]').setValue('24');
    const estimate = w.findAll('main .alert').find((a) => a.text().startsWith('Interval:'))!;
    expect(estimate.text()).toContain('Interval: give at least one second');
    expect(estimate.classes()).toContain('alert-danger');
    expect(minutes(w).classes()).toContain('is-invalid');
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.body).toBe('The interval is not valid: give at least one second.'));
  });

  it('while recording, the form is locked; started elsewhere, the page follows', async () => {
    const w = await openRecording();
    await useSession().session.run((d) => d.startLoggingNow());
    await vi.waitFor(() => expect(w.text()).toContain('Recording is running: stop it to change these settings.'), { timeout: 4000 });
    expect(minutes(w).attributes('disabled')).toBeDefined();
    expect(radio(w, 'Scheduled').disabled).toBe(true);
    expect(button(w, 'Apply').attributes('disabled')).toBeDefined();
    expect(button(w, 'Stop')).toBeDefined();
  });

  it('Start at shows only for Scheduled, with the time left to a future start', async () => {
    const w = await openRecording();
    expect(w.find('#rc-at').exists()).toBe(true);
    await w.findAll('button').find((b) => b.text() === 'in 1 h')!.trigger('click');
    expect(w.text()).toMatch(/\(in 01:0[01]\)/);
    await w.findAll('label').find((l) => l.text() === 'From computer')!.trigger('click');
    await flushPromises();
    expect(w.find('#rc-at').exists()).toBe(false);
    expect(w.text()).toMatch(/Memory full around .+, if started now/);
  });

  it('Revert brings back the settings', async () => {
    const w = await openRecording();
    await minutes(w).setValue('7');
    expect(badge(w)).toBe(true);
    await button(w, 'Revert').trigger('click');
    expect(minutes(w).element.value).toBe('1');
    expect(badge(w)).toBe(false);
  });
});
