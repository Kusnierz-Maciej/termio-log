// @vitest-environment happy-dom
// The whole Vue frame mounted with a router: which panel shows, Demo from the top bar, the status
// strip, navigation with unsaved edits, and old #page links.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import { createMemoryHistory, type Router } from 'vue-router';

// Pages with charts (Live) are shown too: Chart.js is stood in for, as happy-dom has no canvas.
vi.mock('../src/charts', async (original) => ({
  ...(await original<typeof import('../src/charts')>()),
  createTimeChart: () => ({ data: { datasets: [{ data: [] }] }, options: { scales: { x: {} } }, update() {}, resetZoom() {} }),
  createOverview: () => ({ sync() {}, destroy() {} }),
  destroyChart: () => {},
  setSeriesShown: () => {},
  setThresholdLines: () => {},
}));

import App from '../src/App.vue';
import { activeDialog, dialogClosed } from '../src/composables/notify';
import { resetSessionForTests, useSession } from '../src/composables/session';
import { resetShellForTests, useShell } from '../src/composables/shell';
import { createAppRouter, upgradeOldHash } from '../src/router';

let wrapper: VueWrapper | null = null;

async function mountApp(path = '/overview'): Promise<{ w: VueWrapper; router: Router }> {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body });
  await router.isReady();
  await flushPromises();
  return { w: wrapper, router };
}

const panel = (w: VueWrapper) => w.findAll('.card').find((c) => c.text().includes('Connect the logger'))!;
const pageArea = (w: VueWrapper) => w.get('main > div:nth-child(2)');
/** A button in the open dialog (teleported to the body), by its text. */
const modalButton = (text: string) => [...document.querySelectorAll<HTMLElement>('.modal button, .modal label')].find((b) => b.textContent!.trim() === text)!;

/** Demo in the top bar opens the dialog; pick the family and sensors, then Start demo. */
async function startDemo(w: VueWrapper, family?: string, sensors?: string) {
  await w.get('nav.navbar').findAll('button').find((b) => b.text() === 'Demo')!.trigger('click');
  await vi.waitFor(() => expect(modalButton('Start demo')).toBeDefined());
  if (family) modalButton(family).click();
  if (sensors) modalButton(sensors).click();
  await flushPromises();
  modalButton('Start demo').click();
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  resetShellForTests();
  resetSessionForTests();
  while (activeDialog.value) dialogClosed({ button: null, value: '' });
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('App frame', () => {
  it('without a logger, a page that needs one shows the connect panel', async () => {
    const { w } = await mountApp('/overview');
    expect(panel(w).isVisible()).toBe(true);
    expect(pageArea(w).isVisible()).toBe(false);
    expect(w.text()).toContain('Not connected');
  });

  it('Data and Service work without a logger', async () => {
    for (const path of ['/data', '/service']) {
      const { w } = await mountApp(path);
      expect(panel(w).isVisible()).toBe(false);
      expect(pageArea(w).isVisible()).toBe(true);
      wrapper!.unmount();
      wrapper = null;
    }
  });

  it('this browser (no WebHID) gets the warning and no Connect', async () => {
    const { w } = await mountApp();
    expect(w.text()).toContain('This browser cannot talk to USB devices.');
    const connect = w.findAll('button').filter((b) => b.text() === 'Connect');
    expect(connect.length).toBeGreaterThan(0);
    for (const b of connect) expect(b.attributes('disabled')).toBeDefined();
  });

  it('Demo in the top bar connects; the status strip and the page appear', async () => {
    const { w } = await mountApp('/overview');
    await startDemo(w); // the defaults: with USB port (the newer loggers, the owner's choice), temperature & humidity
    await vi.waitFor(() => expect(useSession().connected.value).toBe(true));
    expect(useSession().profile.value).toMatchObject({ line: 'xml', channels: { humidity: true } });
    await useShell().refreshStatus();
    await flushPromises();
    expect(w.text()).toContain('Demo: DEMO XML · connected');
    expect(w.text()).toMatch(/Temperature \d+\.\d\d °C/);
    expect(w.text()).toMatch(/Stored [\d,]+ samples/);
    expect(pageArea(w).isVisible()).toBe(true);
    expect(panel(w).isVisible()).toBe(false);
    expect(w.findAll('button').some((b) => b.text() === 'Disconnect')).toBe(true);
  });

  it('the Demo dialog picks the family and sensors, and keeps the choice', async () => {
    const { w } = await mountApp('/overview');
    await startDemo(w, 'With docking station(older loggers)', 'Temperature only');
    await vi.waitFor(() => expect(useSession().connected.value).toBe(true));
    expect(useSession().profile.value).toMatchObject({ line: 'modbus', channels: { humidity: false } });
    expect(useSession().features.value?.startMode).toBe(true);
    expect(localStorage.getItem('termiolog.demoLine')).toBe('modbus');
    expect(localStorage.getItem('termiolog.demoSensors')).toBe('temp');
  });

  it('the XML-line demo with humidity has a humidity channel and display MIN / MAX', async () => {
    const { w } = await mountApp('/overview');
    await startDemo(w, 'With USB port(newer loggers)', 'Temperature & humidity');
    await vi.waitFor(() => expect(useSession().connected.value).toBe(true));
    expect(useSession().profile.value).toMatchObject({ line: 'xml', channels: { humidity: true } });
    const live = await useSession().session.readLive();
    expect(live.humidity).toEqual(expect.any(Number));
    // The real XML device on the synthetic tree (testdata/xml-synthetic): its display MAX is 61.2 %RH.
    expect((await useSession().session.run((d) => d.displayMinMax!.read())).humMax).toBe(61.2);
  });

  it('the active page is highlighted; a page with edits gets the modified badge', async () => {
    const { w } = await mountApp('/live');
    const links = w.findAll('.nav-pills .nav-link');
    expect(links.map((a) => a.text().trim())).toEqual(['Overview', 'Live', 'Recording', 'Data', 'Device', 'Service']);
    expect(links[1].classes()).toContain('active');
    useShell().register('recording', { dirty: shallowRef(true) });
    await flushPromises();
    expect(w.findAll('.nav-pills .nav-link')[2].text()).toContain('modified');
  });

  it('navigating away from unsaved edits asks; Stay keeps the page', async () => {
    const { router } = await mountApp('/recording');
    const dirty = shallowRef(true);
    useShell().register('recording', { dirty, revert: () => (dirty.value = false) });

    const stay = router.push('/overview');
    await vi.waitFor(() => expect(activeDialog.value?.title).toBe('Unsaved changes'));
    expect(activeDialog.value?.body).toContain('Recording has changes');
    dialogClosed({ button: 0, value: '' });
    await stay;
    expect(router.currentRoute.value.name).toBe('recording');

    const leave = router.push('/overview');
    await vi.waitFor(() => expect(activeDialog.value).not.toBeNull());
    dialogClosed({ button: 1, value: '' });
    await leave;
    expect(router.currentRoute.value.name).toBe('overview');
    expect(dirty.value).toBe(false);
  });

  it('unknown paths go to Overview', async () => {
    const { router } = await mountApp('/nope');
    expect(router.currentRoute.value.name).toBe('overview');
  });
});

describe('old links', () => {
  it('#live becomes #/live; router-style and empty hashes stay', () => {
    const at = (hash: string) => {
      history.replaceState(null, '', `/index.html?demo${hash}`);
      upgradeOldHash();
      return location.hash;
    };
    expect(at('#live')).toBe('#/live');
    expect(location.search).toBe('?demo');
    expect(at('#/data')).toBe('#/data');
    expect(at('')).toBe('');
  });
});
