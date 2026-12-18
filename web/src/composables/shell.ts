// The logic of the frame around the pages (was the Shell class in ui/shell.ts): connect, demo
// and disconnect; the status strip's values; the shown page's hooks (load, refresh, unsaved
// edits); polling every second while connected; reporting errors.

import { computed, effectScope, shallowReactive, shallowRef, watch, type Ref } from 'vue';
import type { ExportMetadata } from '../app/csv';
import { CsvFormatError } from '../app/csv';
import { type DemoModel, DemoModels, demoModelText } from '../app/demo';
import { errorText } from '../app/session';
import { RefusedError } from '../hal/logger-device';
import type { Recording, Sample, Thresholds } from '../hal/models';
import { isWebHidSupported, requestLogger } from '../hal/webhid-transport';
import { ask, error, toast } from './notify';
import { Poller } from './poller';
import { useSession } from './session';

/** What a page gives the shell (see usePage()). All optional. */
export interface PageHooks {
  /** Read what the page shows from the logger. Called when shown and after reconnecting. */
  load?(): Promise<void>;
  /**
   * Called while shown and connected: once a second with the status strip, or, with refreshDue,
   * whenever that says so (checked every TickMs), for a page that reads at the logger's own rate.
   */
  refresh?(): Promise<void>;
  /** True when the page wants its refresh now; without it, refresh runs once a second. */
  refreshDue?(): boolean;
  /** Called in place of refresh while another page is shown, when refreshDue says so: Live keeps its readings coming. */
  background?(): Promise<void>;
  /** The connection came up or went away while this page is shown. */
  connectionChanged?(connected: boolean): void;
  /** Edits not yet written to the logger. */
  dirty?: Readonly<Ref<boolean>>;
  /** Drop the edits: show what was read from the logger again. */
  revert?(): void;
}

/** Samples on the Data page: from a download, an opened CSV file or Live. */
export interface LoadedSamples {
  samples: Sample[];
  meta: ExportMetadata;
  thresholds: Thresholds | null;
  source: 'download' | 'file' | 'live';
  /** Notes set on the chart (or read from the file), by noteKey (recording and index). */
  notes: Map<string, string>;
  /** The logger's recordings, for a download that holds several (their own intervals); else absent. */
  recordings?: Recording[];
}

/**
 * How often the status strip (and a page without its own rate) re-reads the logger: recording
 * state, alarms and battery can change at any moment, the measured values only at the logger's
 * own rate. The Live page reads at that rate (`refreshDue`), checked every TickMs.
 */
export const RefreshMs = 1000;
export const TickMs = 250;
/** A live reading this fresh is not read again for the status strip (ms). */
const FreshLiveMs = 500;

function create() {
  const { session, mode, connected } = useSession();

  /** Thresholds last read by any page, for colouring the status strip. */
  const thresholds = shallowRef<Thresholds | null>(null);
  /** Samples stored on the logger, for the status strip. */
  const storedCount = shallowRef<number | null>(null);
  /** Samples on the Data page. */
  const lastSamples = shallowRef<LoadedSamples | null>(null);
  /**
   * Samples another page hands to the Data page (Live's Open in Data), with a label for them; the
   * Data page takes them when it shows, asking first when it already holds samples.
   */
  const incoming = shallowRef<{ loaded: LoadedSamples; label: string } | null>(null);
  const activeActions = shallowRef(0);
  const pages = shallowReactive(new Map<string, PageHooks>());
  /** Route name of the shown page. */
  const current = shallowRef<string | null>(null);
  const currentHooks = () => (current.value ? pages.get(current.value) : undefined);

  function report(e: unknown) {
    if (e instanceof RefusedError || e instanceof RangeError || e instanceof CsvFormatError)
      void error('Not done', errorText(e));
    else toast(errorText(e), 'danger');
  }

  /** Report a failed promise to the user; resolves undefined then. */
  async function guard<T>(p: Promise<T>): Promise<T | undefined> {
    try {
      return await p;
    } catch (e) {
      report(e);
      return undefined;
    }
  }

  /** Run a user action: the status strip shows "working…", errors are reported. */
  async function act<T>(action: () => Promise<T>): Promise<T | undefined> {
    activeActions.value++;
    try {
      return await guard(action());
    } finally {
      activeActions.value--;
    }
  }

  /** Read the live values and stored count for the status strip. */
  async function refreshStatus() {
    if (!thresholds.value) thresholds.value = await session.run((d) => d.readThresholds());
    if (Date.now() - session.lastLiveAt >= FreshLiveMs) await session.readLive();
    storedCount.value = await session.run((d) => d.readStoredSampleCount());
  }

  /** When the status strip was last read (Date.now() ms). */
  let statusAt = 0;
  const poller = new Poller(
    async () => {
      const now = Date.now();
      const statusDue = now - statusAt >= RefreshMs - TickMs / 2;
      const page = currentHooks();
      // The page first: a live reading it takes serves the status strip too.
      if (page?.refresh && (page.refreshDue ? page.refreshDue() : statusDue)) await page.refresh();
      for (const [name, p] of pages) if (name !== current.value && p.background && p.refreshDue?.()) await p.background();
      if (statusDue) {
        statusAt = now;
        await refreshStatus();
      }
    },
    () => session.isConnected && !session.isBusy,
    // A lost link shows as "not connected"; anything else is worth a notice.
    (e) => {
      if (session.isConnected) report(e);
    },
  );

  const scope = effectScope(true);
  scope.run(() => {
    watch(connected, (now, was) => {
      currentHooks()?.connectionChanged?.(now);
      if (now && !was) {
        statusAt = Date.now(); // read just below
        poller.start(TickMs);
        void guard(refreshStatus());
        const load = currentHooks()?.load;
        if (load) void guard(load());
      } else if (!now) poller.stop();
    });
    watch(mode, (m) => {
      if (m === 'none') {
        thresholds.value = null;
        storedCount.value = null;
      }
    });
  });

  function register(name: string, hooks: PageHooks) {
    pages.set(name, hooks);
  }

  function unregister(name: string) {
    pages.delete(name);
    if (current.value === name) current.value = null;
  }

  /** A page was shown: it becomes the one refreshed, and loads when connected. */
  function activate(name: string) {
    current.value = name;
    const load = pages.get(name)?.load;
    if (session.isConnected && load) void guard(load());
  }

  function deactivate(name: string) {
    if (current.value === name) current.value = null;
  }

  const isDirty = (name: string) => pages.get(name)?.dirty?.value ?? false;
  const anyDirty = () => [...pages.values()].some((h) => h.dirty?.value);

  /**
   * Leaving the shown page: asks first when it has unsaved edits, and drops them when the user
   * leaves anyway. False: stay.
   */
  async function confirmLeave(title: string): Promise<boolean> {
    const hooks = currentHooks();
    if (!hooks?.dirty?.value) return true;
    const answer = await ask('Unsaved changes', `${title} has changes that are not written to the logger. Leave them unsaved?`, [
      { label: 'Stay' },
      { label: 'Leave without saving', variant: 'outline-danger' },
    ]);
    if (answer !== 1) return false;
    hooks.revert?.();
    return true;
  }

  async function connect() {
    try {
      const device = await requestLogger();
      if (!device) return;
      await session.useDevice(device);
    } catch (e) {
      report(e);
    }
  }

  async function demo(model: DemoModel) {
    await guard(session.useDemo(model));
    toast(`Demo mode: a simulated logger (${demoModelText(model)}). Changes stay in this page.`, 'secondary');
  }

  async function disconnect() {
    if (currentHooks()?.dirty?.value) {
      const answer = await ask('Unsaved changes', 'Disconnect and drop the changes not written to the logger?', [
        { label: 'Stay' },
        { label: 'Disconnect', variant: 'outline-danger' },
      ]);
      if (answer !== 1) return;
    }
    await session.disconnect();
  }

  /** Try the connection again after it failed. */
  const retry = () => guard(session.run(() => Promise.resolve()));

  /**
   * At page load: ?demo starts Demo mode (a link for trying the page without a logger),
   * temperature + humidity, ?demo=temp for the temperature-only model, ?demo=xml or ?demo=xml-hum
   * for the XML ones. Otherwise reopen a
   * logger the browser already has permission for.
   */
  function start(search: string) {
    localStorage.removeItem('termiolog.refreshMs'); // the old refresh menu's setting
    const model = new URLSearchParams(search).get('demo');
    if (model !== null) void guard(session.useDemo((DemoModels as readonly string[]).includes(model) ? (model as DemoModel) : 'temp-hum'));
    else void guard(session.resumeKnown());
  }

  return {
    thresholds,
    storedCount,
    lastSamples,
    incoming,
    current,
    busy: computed(() => activeActions.value > 0),
    webHidSupported: isWebHidSupported(),
    report,
    guard,
    act,
    refreshStatus,
    register,
    unregister,
    activate,
    deactivate,
    isDirty,
    anyDirty,
    confirmLeave,
    connect,
    demo,
    disconnect,
    retry,
    start,
    /** Tests: stop the timer and watchers. */
    dispose() {
      poller.stop();
      scope.stop();
    },
  };
}

export type Shell = ReturnType<typeof create>;

let shell: Shell | null = null;

export function useShell(): Shell {
  return (shell ??= create());
}

/** Tests: start over (call resetSessionForTests() too). */
export function resetShellForTests() {
  shell?.dispose();
  shell = null;
}
