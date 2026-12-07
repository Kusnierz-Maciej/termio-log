// Actions offered on more than one page (Overview, Live, Recording), with the CLI's safety rules:
// a new recording replaces the stored samples, so ask first.

import { type LoggingConfig, type StartMode, StartMode as Mode } from '../hal/models';
import { naiveNow } from '../hal/time';
import { ask, info, toast } from './dialogs';
import { $, modeText, plural } from './dom';
import type { Shell } from './shell';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Start recording now (switching to From computer if needed). False if not started. */
export async function startNow(shell: Shell): Promise<boolean> {
  if (!(await confirmReplaceStored(shell, 'Starting a new recording'))) return false;
  const previous: StartMode = await shell.session.run((d) => d.startLoggingNow());
  let started = false;
  for (let i = 0; i < 6 && !started; i++) {
    await sleep(500);
    started = (await shell.session.run((d) => d.readLoggingConfig())).isLogging;
  }
  const mode = previous === Mode.FromComputer ? '' : `\n\nStart mode switched from ${modeText(previous)} to From computer.`;
  await info(
    'Start now',
    started ? `Recording started.${mode}` : `The logger did not report recording after 3 s. Check again in a moment.${mode}`,
  );
  await shell.refreshStatus();
  return true;
}

/**
 * Stop recording, then switch the start mode to Button on the logger, so the next recording
 * starts only when asked (not again from an old schedule or start mode).
 */
export async function stop(shell: Shell) {
  await shell.session.run((d) => d.stopLoggingNow());
  // The logger clears its recording flag a moment later; wait for it, as Start now does.
  let config = await shell.session.run((d) => d.readLoggingConfig());
  for (let i = 0; i < 6 && config.isLogging; i++) {
    await sleep(500);
    config = await shell.session.run((d) => d.readLoggingConfig());
  }
  const stopped = !config.isLogging;
  const switched = stopped && config.startMode !== Mode.Button;
  if (switched) await shell.session.run((d) => d.setStart(Mode.Button));
  await shell.refreshStatus();
  if (stopped) toast(`Recording stopped.${switched ? ' Start mode is now Button on the logger.' : ''}`, 'success');
  else toast('The logger did not report stopped after 3 s. Check again in a moment.', 'warning');
}

/** A scheduled start that is still ahead (not yet recording). */
export function hasPendingSchedule(config: LoggingConfig): boolean {
  return config.startMode === Mode.Scheduled && !config.isLogging && !!config.scheduledStart && config.scheduledStart > naiveNow();
}

/**
 * Start now and Stop are one control: show the one that fits the recording state, and
 * Cancel scheduled start while a scheduled start is still ahead. `prefix` is the page's id prefix.
 */
export function showRecordingButtons(prefix: string, config: LoggingConfig) {
  $(`${prefix}-start`).classList.toggle('d-none', config.isLogging);
  $(`${prefix}-stop`).classList.toggle('d-none', !config.isLogging);
  $(`${prefix}-cancel`).classList.toggle('d-none', !hasPendingSchedule(config));
}

/** Drop a pending scheduled start by switching to Button on the logger (the start time stays stored). */
export async function cancelSchedule(shell: Shell) {
  await shell.session.run((d) => d.setStart(Mode.Button));
  await shell.refreshStatus();
  toast('Scheduled start cancelled. Start mode is now Button on the logger.', 'success');
}

export async function syncClock(shell: Shell) {
  await shell.session.run((d) => d.setClock(naiveNow()));
  toast('Clock set to this computer’s time.', 'success');
}

export async function resetAlarms(shell: Shell) {
  await shell.session.run((d) => d.resetAlarms());
  await shell.refreshStatus();
  toast('Alarm arrows cleared.', 'success');
}

/**
 * When samples are stored, say that `what` replaces them and offer to download first.
 * True to go ahead.
 */
export async function confirmReplaceStored(shell: Shell, what: string): Promise<boolean> {
  const stored = await shell.session.run((d) => d.readStoredSampleCount());
  if (stored === 0) return true;
  const answer = await ask(
    'Replace stored samples?',
    `${what} replaces the ${plural(stored, 'sample')} stored on the logger.\n\nDownload them first to keep them.`,
    [{ label: 'Download first' }, { label: 'Continue', cls: 'btn-outline-danger' }, { label: 'Cancel', cls: 'btn-outline-secondary' }],
  );
  if (answer === 0) void shell.navigate('data');
  return answer === 1;
}

/**
 * The logger keeps only the readings: download times come from the current start and interval.
 * Changing the interval while samples are stored would give them wrong times, in the vendor app
 * too, so say so and offer to download first. True to go ahead.
 */
export async function confirmIntervalChange(shell: Shell, from: string, to: string): Promise<boolean> {
  const stored = await shell.session.run((d) => d.readStoredSampleCount());
  if (stored === 0) return true;
  const answer = await ask(
    'Change the interval?',
    `The logger stores only the readings, not when each was taken: a download times them with the ` +
      `current interval. The ${plural(stored, 'sample')} stored now are timed every ${from}; after ` +
      `the change they would be timed every ${to}, which is wrong unless they were recorded that way.\n\n` +
      `Download them first to keep their times.`,
    [{ label: 'Download first' }, { label: 'Change anyway', cls: 'btn-outline-danger' }, { label: 'Cancel', cls: 'btn-outline-secondary' }],
  );
  if (answer === 0) void shell.navigate('data');
  return answer === 1;
}
