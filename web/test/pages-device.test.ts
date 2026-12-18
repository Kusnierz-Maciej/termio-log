// @vitest-environment happy-dom
// The Device page on the Demo logger: the name edit (byte limit, unsaved-edit guard, Apply), the
// clock and the settings backup.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type Router } from 'vue-router';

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
import { nameByteCount } from '../src/hal/codec';
import { XmlLoggerDevice } from '../src/hal/xml-device';
import { XmodemCommandClient } from '../src/hal/xmodem';
import { termioplusMock } from './termioplus-mock';

let wrapper: VueWrapper | null = null;

async function openDevice(): Promise<{ w: VueWrapper; router: Router }> {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/device');
  wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await router.isReady();
  await useShell().demo('temp-hum');
  await vi.waitFor(() => expect(nameInput(wrapper!).element.value).toBe('DEMO'));
  return { w: wrapper, router };
}

const nameInput = (w: VueWrapper) => w.get<HTMLInputElement>('input[aria-label="Logger name"]');
const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text().trim() === text)!;
const row = (w: VueWrapper, label: string) => w.findAll('dt').find((d) => d.text() === label)!.element.nextElementSibling!.textContent!.trim();

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  resetShellForTests();
  resetSessionForTests();
  while (activeDialog.value) dialogClosed({ button: null, value: '' });
  document.body.innerHTML = '';
  saved.files.length = 0;
});

describe('Device', () => {
  it('shows the identity of the logger', async () => {
    const { w } = await openDevice();
    expect(row(w, 'Serial')).toMatch(/^\d{12}$/);
    expect(row(w, 'Model')).toMatch(/^[0-9A-F]{4}$/);
    expect(row(w, 'Hardware revision')).toMatch(/^\d+:\d+$/);
    expect(row(w, 'Sensors')).toBe('temperature and humidity');
    expect(button(w, 'Apply').attributes('disabled')).toBeDefined(); // nothing edited
  });

  it('Flash on alarm: only on a logger with the setting; the button writes it at once, keeps a name edit', async () => {
    const { w } = await openDevice();
    expect(w.text()).not.toContain('Flash on alarm');

    const device = new XmlLoggerDevice(new XmodemCommandClient(termioplusMock(), { replyTimeoutMs: 5 }));
    await device.connect();
    await useSession().session.useDeviceForTests(device);
    await vi.waitFor(() => expect(w.text()).toContain('Off. On an alarm the logger can flash')); // off as delivered
    await nameInput(w).setValue('Fridge');
    await button(w, 'Turn on').trigger('click');
    await vi.waitFor(() => expect(button(w, 'Turn off')).toBeDefined());
    expect(await device.alarmFlash!.read()).toBe(true);
    expect(w.text()).toContain('The alarms are off, so it will not flash');
    expect(nameInput(w).element.value).toBe('Fridge');
  });

  it('counts the name in bytes; past the limit the field is invalid and Apply refuses', async () => {
    const { w } = await openDevice();
    await nameInput(w).setValue('Łódź');
    expect(w.text()).toContain(`${nameByteCount('Łódź')} of 44 bytes`);
    expect(nameByteCount('Łódź')).toBeGreaterThan(4); // Polish letters take two
    await nameInput(w).setValue('ą'.repeat(23));
    expect(nameInput(w).classes()).toContain('is-invalid');
    expect(w.text()).toContain('46 of 44 bytes');
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Not done'));
    expect(activeDialog.value?.body).toContain('The name is too long');
    expect(await useSession().session.run((d) => d.readName())).toBe('DEMO');
  });

  it('an edited name is unsaved: badge, leaving asks; Revert drops it', async () => {
    const { w, router } = await openDevice();
    await nameInput(w).setValue('Fridge');
    expect(w.get('.nav-link.active').text()).toContain('modified');
    const leave = router.push('/overview');
    await vi.waitFor(() => expect(activeDialog.value?.body).toContain('Device has changes'));
    dialogClosed({ button: 0, value: '' }); // Stay
    await leave;
    expect(router.currentRoute.value.name).toBe('device');
    await button(w, 'Revert').trigger('click');
    expect(nameInput(w).element.value).toBe('DEMO');
    expect(w.get('.nav-link.active').text()).not.toContain('modified');
  });

  it('Apply writes the name and the top bar shows it', async () => {
    const { w } = await openDevice();
    await nameInput(w).setValue('Fridge left');
    await button(w, 'Apply').trigger('click');
    await vi.waitFor(() => expect(w.get('.navbar-text').text()).toBe('Demo: Fridge left · connected'));
    expect(await useSession().session.run((d) => d.readName())).toBe('Fridge left');
    expect(w.get('.nav-link.active').text()).not.toContain('modified');
  });

  it('Set clock without a date says so', async () => {
    const { w } = await openDevice();
    await w.get('input[type="datetime-local"]').setValue('');
    await button(w, 'Set clock').trigger('click');
    await vi.waitFor(() => expect(activeDialog.value?.body).toBe('Choose the date and time to set.'));
  });

  it('the settings backup holds the settings and raw registers', async () => {
    const { w } = await openDevice();
    await button(w, 'Save settings backup').trigger('click');
    await vi.waitFor(() => expect(saved.files).toHaveLength(1));
    const { name, text } = saved.files[0];
    expect(name).toMatch(/^termiolog-\d{12}-settings-\d{8}-\d{4}\.json$/);
    const data = JSON.parse(text);
    expect(data.info.name).toBe('DEMO');
    expect(data.logging.interval).toBe('00:01:00');
    expect(data.registers.from0).toHaveLength(29);
    expect(data.registers.from256).toHaveLength(90);
    await flushPromises();
  });
});
