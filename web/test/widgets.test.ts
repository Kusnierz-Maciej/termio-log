// @vitest-environment happy-dom
// The shared widgets: what they show for given values (icons, colours by threshold, tooltips).
import { flushPromises, mount } from '@vue/test-utils';
import { BApp } from 'bootstrap-vue-next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import AlarmStatus from '../src/components/AlarmStatus.vue';
import BatteryStatus from '../src/components/BatteryStatus.vue';
import BusyButton from '../src/components/BusyButton.vue';
import ClockStatus from '../src/components/ClockStatus.vue';
import IconText from '../src/components/IconText.vue';
import InfoItem from '../src/components/InfoItem.vue';
import InfoList from '../src/components/InfoList.vue';
import Panel from '../src/components/Panel.vue';
import ReadingDisplay from '../src/components/ReadingDisplay.vue';
import RecordingStatus from '../src/components/RecordingStatus.vue';
import SeriesToggles from '../src/components/SeriesToggles.vue';
import YesNo from '../src/components/YesNo.vue';
import { resetSessionForTests } from '../src/composables/session';
import { resetShellForTests, useShell } from '../src/composables/shell';
import { type AlarmState, type LiveReading, type Thresholds, noAlarms } from '../src/hal/models';

const reading = (o: Partial<LiveReading> = {}): LiveReading =>
  ({ temperature: 5, humidity: null, alarms: noAlarms, isLogging: false, battery: { kind: 'percent', percent: 90 }, ...o });
const alarms = (o: Partial<AlarmState> = {}): AlarmState => ({ ...noAlarms, ...o });
const thr: Thresholds = { tempMin: 2, tempMax: 8, humMin: 30, humMax: 60 } as Thresholds;
const icon = (w: { find(s: string): { classes(): string[] } }) => w.find('i').classes();

afterEach(() => {
  resetShellForTests();
  resetSessionForTests();
});

describe('IconText', () => {
  it('icon then text; tone colours both unless iconTone is given', () => {
    const w = mount(IconText, { props: { icon: 'battery', text: '15 %', tone: 'danger' } });
    expect(w.text()).toBe('15 %');
    expect(w.classes()).toContain('text-danger');
    expect(icon(w)).toEqual(expect.arrayContaining(['bi-battery', 'text-danger']));
    const w2 = mount(IconText, { props: { icon: 'x', text: 't', tone: null, iconTone: 'success' } });
    expect(w2.classes()).not.toContain('text-success');
    expect(icon(w2)).toContain('text-success');
  });

  it('icon after the text, and a tooltip on the icon that is read out', () => {
    const w = mount(IconText, { props: { icon: 'clock', text: '12:00', iconAfter: true, iconTitle: 'Matches' } });
    expect(w.html().indexOf('12:00')).toBeLessThan(w.html().indexOf('<i'));
    const i = w.find('i');
    expect(i.attributes('title')).toBe('Matches');
    expect(i.attributes('aria-hidden')).toBeUndefined();
    expect(mount(IconText, { props: { icon: 'x', text: 't' } }).find('i').attributes('aria-hidden')).toBe('true');
  });
});

describe('status widgets', () => {
  it('battery: icon by level, red below 20 %, yellow below 50 %', () => {
    const at = (percent: number) => icon(mount(BatteryStatus, { props: { battery: { kind: 'percent', percent } } }));
    expect(at(15)).toEqual(expect.arrayContaining(['bi-battery', 'text-danger']));
    expect(at(45)).toEqual(expect.arrayContaining(['bi-battery-half', 'text-warning']));
    expect(at(65)).toEqual(expect.arrayContaining(['bi-battery-half', 'text-success']));
    expect(at(90)).toEqual(expect.arrayContaining(['bi-battery-full', 'text-success']));
  });

  it('battery: a logger with only a low flag shows "low" in red or "OK" in green', () => {
    const low = mount(BatteryStatus, { props: { battery: { kind: 'lowFlag', low: true } } });
    expect(low.text()).toBe('low');
    expect(icon(low)).toEqual(expect.arrayContaining(['bi-battery', 'text-danger']));
    const ok = mount(BatteryStatus, { props: { battery: { kind: 'lowFlag', low: false } } });
    expect(ok.text()).toBe('OK');
    expect(icon(ok)).toEqual(expect.arrayContaining(['bi-battery-full', 'text-success']));
  });

  it('alarms: a green check when none; warning and arrows in red, words in the tooltip', () => {
    const none = mount(AlarmStatus, { props: { alarms: alarms() } });
    expect(none.text()).toBe('none');
    expect(icon(none)).toContain('bi-check-circle-fill');
    const both = mount(AlarmStatus, { props: { alarms: alarms({ tempAboveMax: true, tempBelowMin: true }) } });
    expect(both.classes()).toContain('text-danger');
    expect(both.attributes('title')).toBe('↑ above max and ↓ below min (latched)');
    expect(both.findAll('i').map((i) => i.classes().find((c) => c.startsWith('bi-')))).toEqual([
      'bi-exclamation-triangle-fill',
      'bi-thermometer-half',
      'bi-arrow-up-circle',
      'bi-arrow-down-circle',
    ]);
    const up = mount(AlarmStatus, { props: { alarms: alarms({ tempAboveMax: true }) } });
    expect(up.findAll('i')).toHaveLength(3);
  });

  it("alarms: temperature's arrows after a thermometer, humidity's after a droplet; the words name each quantity", () => {
    const hum = mount(AlarmStatus, { props: { alarms: alarms({ tempAboveMax: true, humBelowMin: true }) } });
    expect(hum.attributes('title')).toBe('temperature ↑ above max, humidity ↓ below min (latched)');
    expect(hum.findAll('i').map((i) => i.classes().find((c) => c.startsWith('bi-')))).toEqual([
      'bi-exclamation-triangle-fill',
      'bi-thermometer-half',
      'bi-arrow-up-circle',
      'bi-droplet',
      'bi-arrow-down-circle',
    ]);
    const only = mount(AlarmStatus, { props: { alarms: alarms({ humAboveMax: true }) } });
    expect(only.attributes('title')).toBe('humidity ↑ above max (latched)');
  });

  it('recording: red dot when running, grey stop when not', () => {
    const on = mount(RecordingStatus, { props: { recording: true, detail: ' since 10:00' } });
    expect(on.text()).toBe('Recording since 10:00');
    expect(icon(on)).toEqual(expect.arrayContaining(['bi-record-circle-fill', 'text-danger']));
    const off = mount(RecordingStatus, { props: { recording: false } });
    expect(off.text()).toBe('Stopped');
    expect(off.classes()).toContain('text-body-secondary');
  });

  it('clock: green within 3 s, grey up to 10 s, red beyond; the difference in the tooltip', () => {
    const at = (driftSeconds: number) => mount(ClockStatus, { props: { text: 'now', driftSeconds } }).find('i');
    expect(at(2).classes()).toContain('text-success');
    expect(at(2).attributes('title')).toBe('Matches this computer');
    expect(at(-8).classes()).toContain('text-body-secondary');
    expect(at(-8).attributes('title')).toMatch(/behind this computer$/);
    expect(at(42).classes()).toContain('text-danger');
    expect(at(42).attributes('title')).toMatch(/ahead of this computer$/);
  });

  it('yes / no', () => {
    expect(icon(mount(YesNo, { props: { yes: true, text: 'Yes' } }))).toEqual(expect.arrayContaining(['bi-check-circle-fill', 'text-success']));
    expect(icon(mount(YesNo, { props: { yes: false, text: 'No' } }))).toEqual(expect.arrayContaining(['bi-x-circle', 'text-body-secondary']));
  });
});

describe('ReadingDisplay', () => {
  it('temperature alone, large, coloured by its thresholds, with the range below', () => {
    const w = mount(ReadingDisplay, { props: { reading: reading({ temperature: 9.04 }), thresholds: thr } });
    const value = w.get('.font-monospace');
    expect(value.text()).toBe('9.0°C');
    expect(value.classes()).toEqual(expect.arrayContaining(['display-5', 'text-danger']));
    expect(w.text()).toContain('2.0 – 8.0');
  });

  it('with humidity: two columns, a little smaller; blue below min, green in range', () => {
    const w = mount(ReadingDisplay, { props: { reading: reading({ temperature: 1, humidity: 45 }), thresholds: thr } });
    const cols = w.findAll('.col');
    expect(cols).toHaveLength(2);
    expect(cols[0].get('div').classes()).toEqual(expect.arrayContaining(['display-6', 'text-primary']));
    expect(cols[1].get('div').classes()).toEqual(expect.arrayContaining(['display-6', 'text-success']));
    expect(cols[1].text()).toContain('45.0%RH');
    expect(cols[1].text()).toContain('30.0 – 60.0');
  });

  it('without thresholds: no colour and no range; without a reading: a dash', () => {
    const w = mount(ReadingDisplay, { props: { reading: reading(), thresholds: null } });
    expect(w.get('.font-monospace').classes()).not.toEqual(expect.arrayContaining([expect.stringMatching(/^text-(danger|primary|success)$/)]));
    expect(w.find('.bi-bell').exists()).toBe(false);
    expect(mount(ReadingDisplay, { props: { reading: null, thresholds: thr } }).get('.font-monospace').text()).toBe('–');
  });
});

describe('layout widgets', () => {
  it('Panel: title, help button only with help, actions in the header', () => {
    const w = mount(Panel, {
      props: { title: 'Protocol log' },
      slots: { default: 'body', actions: '<button class="act">Copy</button>', help: 'Some <em>help</em>' },
    });
    expect(w.get('.card-header').text()).toContain('Protocol log');
    expect(w.get('.card-header .act').text()).toBe('Copy');
    expect(w.find('[aria-label="About protocol log"]').exists()).toBe(true);
    expect(w.get('.card-body').text()).toBe('body');
    expect(mount(Panel, { props: { title: 'X' } }).find('[aria-label^="About"]').exists()).toBe(false);
  });

  it('InfoList / InfoItem: label and value rows', () => {
    const w = mount(InfoList, { slots: { default: () => h(InfoItem, { label: 'Battery' }, () => '80 %') } });
    expect(w.get('dt').text()).toBe('Battery');
    expect(w.get('dd').text()).toBe('80 %');
  });

  it('SeriesToggles: temperature / humidity only with humidity; thresholds only when bound', async () => {
    expect(mount(SeriesToggles, { props: { hasHumidity: false } }).find('input').exists()).toBe(false);
    const onlyThr = mount(SeriesToggles, { props: { hasHumidity: false, thresholds: false } });
    expect(onlyThr.findAll('input')).toHaveLength(1);
    const w = mount(SeriesToggles, {
      props: { hasHumidity: true, temp: true, hum: true, 'onUpdate:hum': (v: boolean) => w.setProps({ hum: v }) },
    });
    expect(w.findAll('input')).toHaveLength(2);
    await w.findAll('input')[1].setValue(false);
    expect(w.emitted('update:hum')?.[0]).toEqual([false]);
  });

  it('SeriesToggles: turning off the last of temperature and humidity turns the other on', async () => {
    const w = mount(SeriesToggles, {
      props: {
        hasHumidity: true,
        temp: true,
        hum: false,
        'onUpdate:temp': (v: boolean) => w.setProps({ temp: v }),
        'onUpdate:hum': (v: boolean) => w.setProps({ hum: v }),
      },
    });
    await w.findAll('input')[0].setValue(false);
    expect(w.emitted('update:temp')?.at(-1)).toEqual([false]);
    expect(w.emitted('update:hum')?.at(-1)).toEqual([true]);
  });
});

describe('BusyButton', () => {
  /** BusyButton inside BApp, as in the app. */
  const mountBusy = (action: () => Promise<unknown>) =>
    mount(defineComponent({ render: () => h(BApp, () => h(BusyButton, { action }, () => 'Sync clock')) }));

  it('runs the action: disabled with a spinner and its label while running, "working…" for the shell', async () => {
    let release!: () => void;
    const action = vi.fn(() => new Promise<void>((r) => (release = r)));
    const w = mountBusy(action);
    const btn = w.get('button');
    await btn.trigger('click');
    await nextTick();
    expect(action).toHaveBeenCalledOnce();
    expect(btn.attributes('disabled')).toBeDefined();
    expect(btn.text()).toContain('Sync clock');
    expect(useShell().busy.value).toBe(true);
    await btn.trigger('click'); // ignored while running
    expect(action).toHaveBeenCalledOnce();
    release();
    await flushPromises();
    expect(btn.attributes('disabled')).toBeUndefined();
    expect(useShell().busy.value).toBe(false);
  });

  it('a failed action is reported, and the button is usable again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const w = mountBusy(() => Promise.reject(new Error('link lost')));
    await w.get('button').trigger('click');
    await flushPromises();
    expect(warn).toHaveBeenCalledWith('[toast danger] link lost'); // no toast host mounted here
    expect(w.get('button').attributes('disabled')).toBeUndefined();
    warn.mockRestore();
  });
});
