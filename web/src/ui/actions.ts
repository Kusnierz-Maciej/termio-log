// Actions offered on more than one page (Overview, Live, Recording), with the CLI's safety rules:
// a new recording replaces the stored samples, so ask first. Mirrors the TUI's DeviceActions.

import { type StartMode, StartMode as Mode } from '../hal/models';
import { naiveNow } from '../hal/time';
import { ask, info, toast } from './dialogs';
import { modeText, plural } from './dom';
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

export async function stop(shell: Shell) {
  await shell.session.run((d) => d.stopLoggingNow());
  // The logger clears its recording flag a moment later; wait for it, as Start now does.
  let stopped = false;
  for (let i = 0; i < 6 && !stopped; i++) {
    await sleep(500);
    stopped = !(await shell.session.run((d) => d.readLoggingConfig())).isLogging;
  }
  await shell.refreshStatus();
  if (stopped) toast('Recording stopped.', 'success');
  else toast('The logger did not report stopped after 3 s. Check again in a moment.', 'warning');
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
