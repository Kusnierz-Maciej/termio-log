// Actions offered on more than one page (Overview, Live, Recording), with the CLI's safety rules:
// a new recording replaces the stored samples, so ask first. Call useLoggerActions() in a
// component's setup ("Download first" opens the Data page through the router).

import { useRouter } from 'vue-router';
import type { CommonLoggerDevice } from '../hal/device';
import { readLoggingConfig } from '../hal/settings';
import { modeText, plural } from '../format';
import { type LoggingConfig, type StartMode, StartMode as Mode } from '../hal/models';
import { naiveNow } from '../hal/time';
import { ask, info, toast } from './notify';
import { useSession } from './session';
import { useShell } from './shell';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A scheduled start that is still ahead (not yet recording). */
export function hasPendingSchedule(config: LoggingConfig): boolean {
  return config.startMode === Mode.Scheduled && !config.isLogging && !!config.scheduledStart && config.scheduledStart > naiveNow();
}

export function useLoggerActions() {
  const shell = useShell();
  const { session } = useSession();
  const router = useRouter();
  const run = <T>(op: (d: CommonLoggerDevice) => Promise<T>) => session.run(op);
  /** A start adds a recording instead of replacing the one stored (profile.multipleRecordings). */
  const keepsRecordings = () => session.profile?.multipleRecordings ?? false;

  /**
   * When samples are stored, say that `what` replaces them and offer to download first.
   * True to go ahead.
   */
  async function confirmReplaceStored(what: string): Promise<boolean> {
    if (keepsRecordings()) return true;
    const stored = await run((d) => d.readStoredSampleCount());
    if (stored === 0) return true;
    const answer = await ask(
      'Replace stored samples?',
      `${what} replaces the ${plural(stored, 'sample')} stored on the logger.\n\nDownload them first to keep them.`,
      [{ label: 'Download first' }, { label: 'Continue', variant: 'outline-danger' }, { label: 'Cancel', variant: 'outline-secondary' }],
    );
    if (answer === 0) void router.push({ name: 'data' });
    return answer === 1;
  }

  /**
   * The logger keeps only the readings: download times come from the current start and interval.
   * Changing the interval while samples are stored would give them wrong times, in the vendor app
   * too, so say so and offer to download first. True to go ahead.
   */
  async function confirmIntervalChange(from: string, to: string): Promise<boolean> {
    if (keepsRecordings()) return true; // each recording keeps its own interval
    const stored = await run((d) => d.readStoredSampleCount());
    if (stored === 0) return true;
    const answer = await ask(
      'Change the interval?',
      `The logger stores only the readings, not when each was taken: a download times them with the ` +
        `current interval. The ${plural(stored, 'sample')} stored now are timed every ${from}; after ` +
        `the change they would be timed every ${to}, which is wrong unless they were recorded that way.\n\n` +
        `Download them first to keep their times.`,
      [{ label: 'Download first' }, { label: 'Change anyway', variant: 'outline-danger' }, { label: 'Cancel', variant: 'outline-secondary' }],
    );
    if (answer === 0) void router.push({ name: 'data' });
    return answer === 1;
  }

  /** Start recording now (switching to From computer if needed). False if not started. */
  async function startNow(): Promise<boolean> {
    if (!(await confirmReplaceStored('Starting a new recording'))) return false;
    // A logger with a start mode is switched to From computer to start: say so when it was another.
    const previous: StartMode | null = await run(async (d) => {
      const mode = d.startMode ? (await d.startMode.read()).mode : null;
      await d.startLoggingNow();
      return mode;
    });
    let started = false;
    for (let i = 0; i < 6 && !started; i++) {
      await sleep(500);
      started = (await run((d) => d.readLive())).isLogging;
    }
    const mode = previous === null || previous === Mode.FromComputer ? '' : `\n\nStart mode switched from ${modeText(previous)} to From computer.`;
    await info(
      'Start now',
      started ? `Recording started.${mode}` : `The logger did not report recording after 3 s. Check again in a moment.${mode}`,
    );
    await shell.refreshStatus();
    return true;
  }

  /**
   * Stop recording, then (on a logger with a start mode) switch it to Button, so the next recording
   * starts only when asked (not again from an old schedule or start mode).
   */
  async function stop() {
    await run((d) => d.stopLoggingNow());
    // The logger clears its recording flag a moment later; wait for it, as Start now does.
    let config = await run((d) => readLoggingConfig(d));
    for (let i = 0; i < 6 && config.isLogging; i++) {
      await sleep(500);
      config = await run((d) => readLoggingConfig(d));
    }
    const stopped = !config.isLogging;
    const switched = stopped && !!session.features?.startMode && config.startMode !== Mode.Button;
    if (switched) await run((d) => d.startMode!.set(Mode.Button));
    await shell.refreshStatus();
    if (stopped) toast(`Recording stopped.${switched ? ' Start mode is now Button on the logger.' : ''}`, 'success');
    else toast('The logger did not report stopped after 3 s. Check again in a moment.', 'warning');
  }

  /** Drop a pending scheduled start by switching to Button on the logger (the start time stays stored). */
  async function cancelSchedule() {
    await run((d) => {
      if (!d.startMode) throw new Error('This logger has no start mode.');
      return d.startMode.set(Mode.Button);
    });
    await shell.refreshStatus();
    toast('Scheduled start cancelled. Start mode is now Button on the logger.', 'success');
  }

  async function syncClock() {
    await run((d) => d.setClock(naiveNow()));
    toast('Clock set to this computer’s time.', 'success');
  }

  async function resetAlarms() {
    await run((d) => d.resetAlarms());
    await shell.refreshStatus();
    toast('Alarm arrows cleared.', 'success');
  }

  /** Clear the latched low-battery flag (lowBattery feature). */
  async function clearLowBattery() {
    await run((d) => {
      if (!d.lowBattery) throw new Error('This logger has no low-battery flag to clear.');
      return d.lowBattery.clear();
    });
    await shell.refreshStatus();
    toast('Low-battery flag cleared.', 'success');
  }

  return { confirmReplaceStored, confirmIntervalChange, startNow, stop, cancelSchedule, syncClock, resetAlarms, clearLowBattery };
}
