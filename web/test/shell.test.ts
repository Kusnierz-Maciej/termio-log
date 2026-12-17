// @vitest-environment happy-dom
// The Vue shell's logic: polling, the dialog queue, connect / demo / disconnect, page hooks and
// the unsaved-changes guard.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, shallowRef } from 'vue';
import { activeDialog, ask, dialogClosed } from '../src/composables/notify';
import { Poller } from '../src/composables/poller';
import { resetSessionForTests, useSession } from '../src/composables/session';
import { resetShellForTests, useShell } from '../src/composables/shell';

/** Answer the dialog that is shown: the button's index, or null for dismissed. */
async function answer(button: number | null) {
  await vi.waitFor(() => expect(activeDialog.value).not.toBeNull());
  dialogClosed({ button, value: '' });
}

afterEach(() => {
  resetShellForTests();
  resetSessionForTests();
  while (activeDialog.value) dialogClosed({ button: null, value: '' });
});

describe('Poller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('skips a round while it may not run, instead of queueing', async () => {
    let may = false;
    const fn = vi.fn(() => Promise.resolve());
    const p = new Poller(fn, () => may, () => {});
    p.start(1000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fn).not.toHaveBeenCalled();
    may = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(1);
    p.stop();
  });

  it('skips rounds while the previous one still runs', async () => {
    let release!: () => void;
    const fn = vi.fn(() => new Promise<void>((r) => (release = r)));
    const p = new Poller(fn, () => true, () => {});
    p.start(1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fn).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(2);
    p.stop();
  });

  it('hands a failed round to onError and keeps going', async () => {
    const onError = vi.fn();
    const p = new Poller(() => Promise.reject(new Error('boom')), () => true, onError);
    p.start(1000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(onError).toHaveBeenCalledTimes(2);
    p.stop();
  });
});

describe('dialogs', () => {
  it('queue: the second comes up only once the first is closed', async () => {
    const first = ask('One', 'first', [{ label: 'OK' }]);
    const second = ask('Two', 'second', [{ label: 'Yes' }, { label: 'No' }]);
    expect(activeDialog.value?.title).toBe('One');
    dialogClosed({ button: 0, value: '' });
    expect(await first).toBe(0);
    expect(activeDialog.value?.title).toBe('Two');
    dialogClosed({ button: null, value: '' });
    expect(await second).toBeNull();
    expect(activeDialog.value).toBeNull();
  });
});

describe('shell', () => {
  it('Demo connects; the status strip values are read; disconnect clears them', async () => {
    const shell = useShell();
    const { connected, mode, live } = useSession();
    await shell.demo('temp-hum');
    expect(connected.value).toBe(true);
    expect(mode.value).toBe('demo');
    await shell.refreshStatus();
    expect(shell.thresholds.value).not.toBeNull();
    expect(shell.storedCount.value).toBeGreaterThan(0);
    expect(live.value?.humidity).not.toBeNull();

    await shell.disconnect();
    await nextTick();
    expect(mode.value).toBe('none');
    expect(connected.value).toBe(false);
    expect(shell.thresholds.value).toBeNull();
    expect(shell.storedCount.value).toBeNull();
  });

  it('loads the shown page when shown while connected, and when the connection comes up', async () => {
    const shell = useShell();
    const load = vi.fn(() => Promise.resolve());
    const connectionChanged = vi.fn();
    shell.register('p', { load, connectionChanged });
    shell.activate('p');
    expect(load).not.toHaveBeenCalled(); // not connected yet

    await shell.demo('temp');
    await nextTick();
    expect(connectionChanged).toHaveBeenCalledWith(true);
    expect(load).toHaveBeenCalledTimes(1);

    shell.deactivate('p');
    shell.activate('p');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('leaving a page with unsaved edits asks; Stay keeps them, Leave drops them', async () => {
    const shell = useShell();
    const dirty = shallowRef(true);
    const revert = vi.fn(() => (dirty.value = false));
    shell.register('rec', { dirty, revert });
    shell.activate('rec');
    expect(shell.isDirty('rec')).toBe(true);
    expect(shell.anyDirty()).toBe(true);

    const stay = shell.confirmLeave('Recording');
    await answer(0);
    expect(await stay).toBe(false);
    expect(revert).not.toHaveBeenCalled();

    const leave = shell.confirmLeave('Recording');
    await answer(1);
    expect(await leave).toBe(true);
    expect(revert).toHaveBeenCalledOnce();
    expect(shell.anyDirty()).toBe(false);
  });

  it('a page with its own rate is refreshed when due; the status strip once a second', async () => {
    vi.useFakeTimers();
    try {
      const shell = useShell();
      const { session } = useSession();
      let due = false;
      const refresh = vi.fn(async () => {
        await session.readLive(); // as Live does
      });
      shell.register('live', { refresh, refreshDue: () => due });
      shell.activate('live');
      await shell.demo('temp');
      await vi.advanceTimersByTimeAsync(10); // the read at connect
      const reads = vi.spyOn(session, 'readLive');

      await vi.advanceTimersByTimeAsync(2990);
      expect(refresh).not.toHaveBeenCalled();
      expect(reads).toHaveBeenCalledTimes(3); // the status strip, once a second

      reads.mockClear();
      due = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(refresh).toHaveBeenCalledTimes(4); // every tick (250 ms)
      expect(reads).toHaveBeenCalledTimes(4); // the strip takes the page's fresh reading
    } finally {
      vi.useRealTimers();
    }
  });

  it('a page without its own rate is refreshed once a second', async () => {
    vi.useFakeTimers();
    try {
      const shell = useShell();
      const refresh = vi.fn(() => Promise.resolve());
      shell.register('ov', { refresh });
      shell.activate('ov');
      await shell.demo('temp');
      await nextTick();
      await vi.advanceTimersByTimeAsync(3000);
      expect(refresh).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a page without edits is left without asking', async () => {
    const shell = useShell();
    shell.register('ov', { dirty: shallowRef(false) });
    shell.activate('ov');
    expect(await shell.confirmLeave('Overview')).toBe(true);
    expect(activeDialog.value).toBeNull();
  });

  it('disconnecting with unsaved edits asks first', async () => {
    const shell = useShell();
    await shell.demo('temp');
    shell.register('rec', { dirty: shallowRef(true) });
    shell.activate('rec');
    const stay = shell.disconnect();
    await answer(0);
    await stay;
    expect(useSession().connected.value).toBe(true);
    const go = shell.disconnect();
    await answer(1);
    await go;
    expect(useSession().mode.value).toBe('none');
  });
});
