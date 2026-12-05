// Everything at a glance plus the everyday actions. Refreshes every 5 s while shown.
// Mirrors the TUI's OverviewScreen.

import { isContinuous, StartMode } from '../hal/models';
import { formatDateTime, formatDuration, formatTimeSpan, naiveNow } from '../hal/time';
import * as actions from './actions';
import { $, alarmsText, batteryTone, hasAlarm, hum, modeText, setText, temp, tempTone } from './dom';
import type { Page } from './page';
import { Poller, type Shell } from './shell';

export class OverviewPage implements Page {
  readonly id = 'overview';
  readonly title = 'Overview';
  readonly icon = 'speedometer2';
  private readonly poller: Poller;

  constructor(private readonly shell: Shell) {
    this.poller = new Poller(shell, () => this.load());
    const btn = (id: string) => $<HTMLButtonElement>(id);
    btn('ov-start').addEventListener('click', () =>
      void shell.act(btn('ov-start'), async () => {
        if (await actions.startNow(shell)) await this.load();
      }),
    );
    btn('ov-stop').addEventListener('click', () => void shell.act(btn('ov-stop'), async () => (await actions.stop(shell), this.load())));
    btn('ov-sync').addEventListener('click', () => void shell.act(btn('ov-sync'), async () => (await actions.syncClock(shell), this.load())));
    btn('ov-reset').addEventListener('click', () => void shell.act(btn('ov-reset'), async () => (await actions.resetAlarms(shell), this.load())));
  }

  shown() {
    this.poller.start(5000);
  }

  hidden() {
    this.poller.stop();
  }

  async load() {
    const s = this.shell.session;
    const live = await s.readLive();
    const { config, thresholds, stored, clock, estimate } = await s.run(async (d) => {
      const config = await d.readLoggingConfig();
      const thresholds = await d.readThresholds();
      const stored = await d.readStoredSampleCount();
      const clock = await d.readClock();
      return { config, thresholds, stored, clock, estimate: d.estimateCapture(config, stored) };
    });
    this.shell.thresholds = thresholds;

    setText('ov-temp', temp(live.temperature), tempTone(live.temperature, thresholds));
    setText('ov-thresholds', `Alarm below ${temp(thresholds.tempMin)} or above ${temp(thresholds.tempMax)}`);
    setText('ov-hum', live.humidity !== null ? hum(live.humidity) : 'not on this model', live.humidity === null ? 'secondary' : null);
    setText('ov-alarms', alarmsText(live), hasAlarm(live) ? 'danger' : 'success');
    setText('ov-battery', `${live.batteryPercent} %`, batteryTone(live.batteryPercent));

    const now = naiveNow();
    const drift = (clock.getTime() - now.getTime()) / 1000;
    setText(
      'ov-clock',
      `${formatDateTime(clock)} ` +
        (Math.abs(drift) < 3 ? '(matches this computer)' : `(${formatDuration(drift)} ${drift < 0 ? 'behind' : 'ahead of'} this computer)`),
      Math.abs(drift) < 60 ? null : 'warning',
    );

    setText(
      'ov-recording',
      config.isLogging
        ? `yes${config.scheduledStart ? `, since ${formatDateTime(config.scheduledStart, false)}` : ''}, every ${formatTimeSpan(config.intervalSeconds)}`
        : 'no',
      config.isLogging ? 'success' : null,
    );
    const at = config.scheduledStart;
    setText(
      'ov-mode',
      modeText(config.startMode) +
        (config.startMode === StartMode.Scheduled && !config.isLogging && at
          ? ` at ${formatDateTime(at)}${at < now ? ' (in the past)' : ''}`
          : ''),
    );
    const pct = estimate.maxSamples > 0 ? (100 * stored) / estimate.maxSamples : 0;
    setText('ov-stored', `${stored.toLocaleString('en')} of ${estimate.maxSamples.toLocaleString('en')} samples (${pct.toFixed(1)} %)`);
    $('ov-fill').style.width = `${pct}%`;
    setText(
      'ov-ends',
      isContinuous(estimate)
        ? 'overwrites the oldest samples'
        : config.isLogging && estimate.estimatedEnd
          ? `stops around ${formatDateTime(estimate.estimatedEnd, false)}`
          : `stops after ${formatDuration(estimate.fullDurationSeconds)} of recording`,
    );
  }
}
