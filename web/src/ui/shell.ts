// The frame around the pages: navigation, connect / demo / disconnect, the status strip, the
// "not connected" panel, the unsaved-changes guard, and error reporting.

import type { ExportMetadata } from '../app/csv';
import { Dropdown } from 'bootstrap';
import { CsvFormatError } from '../app/csv';
import type { DemoModel } from '../app/demo';
import { Session, errorText } from '../app/session';
import { RefusedError } from '../hal/logger-device';
import { isLogging, type Sample, type Thresholds } from '../hal/models';
import { isWebHidSupported, requestLogger } from '../hal/webhid-transport';
import { ask, error, toast } from './dialogs';
import { $, busy, hum, plural, setText, show, showAlarms, showBattery, showRecording, temp, tempTone, humTone } from './dom';
import type { Page } from './page';

/** Samples on the Data page: from a download or an opened CSV file. */
export interface LoadedSamples {
  samples: Sample[];
  meta: ExportMetadata;
  thresholds: Thresholds | null;
  source: 'download' | 'file' | 'live';
  /** Notes set on the chart (or read from the file), by sample index. */
  notes: Map<number, string>;
}

/** How often the status strip and the shown page re-read the logger. */
const RefreshMs = 1000;

export class Shell {
  readonly session = new Session();
  lastSamples: LoadedSamples | null = null;
  /** Thresholds last read by any page, for colouring the status strip. */
  thresholds: Thresholds | null = null;

  private pages: Page[] = [];
  private current: Page | null = null;
  /**
   * One timer for the status strip and the shown page's refresh(), every second. The logger
   * measures only every 30 s (or at each saved sample), and Live dates each reading from the
   * logger's own countdown, so a fixed, short interval is all that is needed.
   */
  private readonly poller = new Poller(this, async () => {
    await this.refreshStatus();
    await this.current?.refresh?.();
  });
  private activeActions = 0;

  constructor() {
    $('btn-connect').addEventListener('click', () => void this.connect());
    // Demo: the button runs the temperature + humidity model; its menu picks either.
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-demo]'))
      b.addEventListener('click', () => void this.demo(b.dataset.demo === 'temp' ? 'temp' : 'temp-hum'));
    document.querySelectorAll('.demo-menu').forEach((b) => new Dropdown(b));
    $('btn-disconnect').addEventListener('click', () => void this.disconnect());
    document.querySelectorAll('[data-action="connect"]').forEach((b) => b.addEventListener('click', () => void this.connect()));
    $('nc-retry').addEventListener('click', () => void this.guard(this.session.run(() => Promise.resolve())));
    this.session.addEventListener('state', () => this.onState());
    this.session.addEventListener('live', () => this.showLive());
    window.addEventListener('hashchange', () => void this.navigate(location.hash.slice(1)));
    window.addEventListener('beforeunload', (e) => {
      if (this.pages.some((p) => p.isDirty?.())) e.preventDefault();
    });
    localStorage.removeItem('termiolog.refreshMs'); // the old refresh menu's setting
    if (!isWebHidSupported()) {
      show('unsupported', true);
      ($('btn-connect') as HTMLButtonElement).disabled = true;
      document.querySelectorAll<HTMLButtonElement>('[data-action="connect"]').forEach((b) => (b.disabled = true));
    }
  }

  /** Set by the Data page: show samples there (from Live). */
  showInData: ((loaded: LoadedSamples, label: string) => Promise<void>) | null = null;

  /** Open samples on the Data page. */
  async openSamples(loaded: LoadedSamples, label: string) {
    await this.navigate('data');
    if (this.current?.id === 'data') await this.guard(this.showInData?.(loaded, label) ?? Promise.resolve());
  }

  register(pages: Page[]) {
    this.pages = pages;
    const nav = $('pages-nav');
    for (const p of pages) {
      const a = document.createElement('a');
      a.className = 'nav-link';
      a.href = `#${p.id}`;
      a.id = `nav-${p.id}`;
      a.innerHTML = `<i class="bi bi-${p.icon}"></i> <span></span> <span class="badge text-bg-warning d-none">modified</span>`;
      a.querySelector('span')!.textContent = p.title;
      nav.append(a);
    }
  }

  /** Open a page; asks first when the current one has unsaved edits. */
  async navigate(id: string) {
    const page = this.pages.find((p) => p.id === id) ?? this.pages[0];
    if (page === this.current) return;
    if (this.current?.isDirty?.()) {
      const answer = await ask(
        'Unsaved changes',
        `${this.current.title} has changes that are not written to the logger. Leave them unsaved?`,
        [{ label: 'Stay' }, { label: 'Leave without saving', cls: 'btn-outline-danger' }],
      );
      if (answer !== 1) {
        history.replaceState(null, '', `#${this.current.id}`);
        return;
      }
      // The edits are dropped, so the "modified" badge goes too.
      this.current.revert?.();
      this.refreshDirty();
    }
    this.current?.hidden?.();
    this.current = page;
    if (location.hash.slice(1) !== page.id) history.replaceState(null, '', `#${page.id}`);
    for (const p of this.pages) $(`nav-${p.id}`).classList.toggle('active', p === page);
    this.updateVisibility();
    page.shown?.();
    if (this.session.isConnected) await this.guard(page.load());
  }

  /** Update the "modified" badges in the navigation. */
  refreshDirty() {
    for (const p of this.pages) show($(`nav-${p.id}`).querySelector('.badge')!, p.isDirty?.() ?? false);
  }

  get isConnected() {
    return this.session.isConnected;
  }

  /**
   * Run a user action: the button shows a spinner, errors are reported. Resolves undefined when
   * the action failed.
   */
  act<T>(button: HTMLButtonElement, action: () => Promise<T>): Promise<T | undefined> {
    return busy(button, async () => {
      this.activeActions++;
      show('st-busy', true);
      try {
        return await this.guard(action());
      } finally {
        if (--this.activeActions === 0) show('st-busy', false);
      }
    });
  }

  /** Report a failed promise to the user; resolves undefined then. */
  async guard<T>(p: Promise<T>): Promise<T | undefined> {
    try {
      return await p;
    } catch (e) {
      this.report(e);
      return undefined;
    }
  }

  report(e: unknown) {
    if (e instanceof RefusedError || e instanceof RangeError || e instanceof CsvFormatError)
      void error('Not done', errorText(e));
    else toast(errorText(e), 'danger');
  }

  /** Read the live values and stored count for the status strip. */
  async refreshStatus() {
    if (!this.thresholds) this.thresholds = await this.session.run((d) => d.readThresholds());
    await this.session.readLive();
    const stored = await this.session.run((d) => d.readStoredSampleCount());
    setText('st-stored', plural(stored, 'sample'));
  }

  private showLive() {
    const r = this.session.lastLive;
    if (!r) return;
    setText('st-temp', temp(r.temperature), tempTone(r.temperature, this.thresholds));
    show('st-hum-wrap', r.humidity !== null);
    if (r.humidity !== null) setText('st-hum', hum(r.humidity), humTone(r.humidity, this.thresholds));
    showAlarms('st-alarms', r);
    showBattery('st-battery', r.batteryPercent);
    showRecording('st-recording', isLogging(r));
  }

  private async connect() {
    try {
      const device = await requestLogger();
      if (!device) return;
      await this.session.useDevice(device);
    } catch (e) {
      this.report(e);
    }
  }

  private async demo(model: DemoModel) {
    await this.guard(this.session.useDemo(model));
    const kind = model === 'temp' ? 'temperature only' : 'temperature and humidity';
    toast(`Demo mode: a simulated logger (${kind}). Changes stay in this page.`, 'secondary');
  }

  private async disconnect() {
    if (this.current?.isDirty?.()) {
      const answer = await ask('Unsaved changes', 'Disconnect and drop the changes not written to the logger?', [
        { label: 'Stay' },
        { label: 'Disconnect', cls: 'btn-outline-danger' },
      ]);
      if (answer !== 1) return;
    }
    await this.session.disconnect();
  }

  private wasConnected = false;

  private onState() {
    const s = this.session;
    const name = s.info?.name || 'Logger';
    const where = s.mode === 'demo' ? `Demo: ${name}` : name;
    if (s.isConnected) setText('conn-text', `${where} · connected`, 'success');
    else if (s.mode !== 'none') setText('conn-text', `${where} · not connected`, 'danger');
    else setText('conn-text', 'Not connected', null);
    show('btn-disconnect', s.mode !== 'none');
    show('btn-connect', s.mode === 'none');
    show('btn-demo-group', s.mode === 'none');
    show('status', s.isConnected);

    this.updateVisibility();
    if (s.isConnected !== this.wasConnected) this.current?.connectionChanged?.(s.isConnected);
    if (s.isConnected && !this.wasConnected) {
      this.startPolling();
      void this.guard(this.refreshStatus());
      if (this.current) void this.guard(this.current.load());
    } else if (!s.isConnected) {
      this.poller.stop();
      if (s.mode === 'none') this.thresholds = null;
    }
    this.wasConnected = s.isConnected;
  }

  private startPolling() {
    if (this.session.isConnected) this.poller.start(RefreshMs);
    else this.poller.stop();
  }

  private updateVisibility() {
    const s = this.session;
    const page = this.current;
    const visible =
      !!page && (s.isConnected || !!page.worksWithoutLogger || (!!page.worksDisconnected && s.mode !== 'none'));
    for (const p of this.pages) show(`page-${p.id}`, visible && p === page);
    show('not-connected', !visible);
    show('nc-error', !!s.lastError);
    $('nc-error').textContent = s.lastError ? `Could not talk to the logger: ${s.lastError}` : '';
    show('nc-retry', s.mode === 'device');
  }
}

/**
 * Runs a refresh on a timer while a page is shown. Skips a round while the logger is busy (e.g.
 * a download) or the previous round is still running, instead of queueing behind it.
 */
export class Poller {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(
    private readonly shell: Shell,
    private readonly fn: () => Promise<void>,
  ) {}

  start(ms: number) {
    this.stop();
    this.timer = setInterval(() => void this.tick(), ms);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick() {
    const s = this.shell.session;
    if (this.running || !s.isConnected || s.isBusy) return;
    this.running = true;
    try {
      await this.fn();
    } catch (e) {
      // A lost link shows as "not connected"; anything else is worth a notice.
      if (s.isConnected) this.shell.report(e);
    } finally {
      this.running = false;
    }
  }
}
