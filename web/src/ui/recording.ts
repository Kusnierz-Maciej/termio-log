// How a recording starts, how often it samples, and what happens when memory is full, with an
// estimate that follows the edits. Locked while recording. Mirrors the TUI's RecordingScreen.

import { type LoggingConfig, MemoryFullPolicy, StartMode } from '../hal/models';
import { formatDateTime, formatDuration, formatTimeSpan, naive, naiveNow, parseNaive, parseTimeSpan, toInputValue } from '../hal/time';
import * as actions from './actions';
import { $, plural, setText } from './dom';
import type { Page } from './page';
import type { Shell } from './shell';

export class RecordingPage implements Page {
  readonly id = 'recording';
  readonly title = 'Recording';
  readonly icon = 'record-circle';
  private loaded: LoggingConfig | null = null;
  private maxSamples = 0;
  private readonly at = $<HTMLInputElement>('rc-at');
  private readonly interval = $<HTMLInputElement>('rc-interval');

  constructor(private readonly shell: Shell) {
    const btn = (id: string) => $<HTMLButtonElement>(id);
    btn('rc-apply').addEventListener('click', () => void shell.act(btn('rc-apply'), () => this.apply()));
    btn('rc-revert').addEventListener('click', () => this.revert());
    btn('rc-start').addEventListener('click', () =>
      void shell.act(btn('rc-start'), async () => {
        if (await actions.startNow(shell)) await this.load();
      }),
    );
    btn('rc-stop').addEventListener('click', () => void shell.act(btn('rc-stop'), async () => (await actions.stop(shell), this.load())));
    for (const el of document.querySelectorAll('#rc-mode input, #rc-full input, #rc-at, #rc-interval'))
      el.addEventListener('input', () => this.edited());
  }

  private get mode(): StartMode {
    return Number(document.querySelector<HTMLInputElement>('input[name="rc-mode"]:checked')?.value ?? 0) as StartMode;
  }
  private set mode(m: StartMode) {
    $<HTMLInputElement>(`rc-mode-${m}`).checked = true;
  }
  private get memoryFull(): MemoryFullPolicy {
    return Number(document.querySelector<HTMLInputElement>('input[name="rc-full"]:checked')?.value ?? 0) as MemoryFullPolicy;
  }
  private set memoryFull(p: MemoryFullPolicy) {
    $<HTMLInputElement>(`rc-full-${p}`).checked = true;
  }

  isDirty() {
    const c = this.loaded;
    if (!c || c.isLogging) return false;
    return (
      this.mode !== c.startMode ||
      this.memoryFull !== c.memoryFull ||
      this.interval.value.trim() !== formatTimeSpan(c.intervalSeconds) ||
      (this.mode === StartMode.Scheduled && parseNaive(this.at.value)?.getTime() !== defaultAt(c).getTime())
    );
  }

  async load() {
    const { config, stored, max } = await this.shell.session.run(async (d) => {
      const config = await d.readLoggingConfig();
      const stored = await d.readStoredSampleCount();
      return { config, stored, max: d.estimateCapture(config, stored).maxSamples };
    });
    this.loaded = config;
    this.maxSamples = max;
    setText(
      'rc-status',
      config.isLogging ? `yes${config.scheduledStart ? `, since ${formatDateTime(config.scheduledStart)}` : ''}` : 'no',
      config.isLogging ? 'success' : null,
    );
    setText('rc-stored', `${plural(stored, 'sample')} of ${max.toLocaleString('en')}`);
    for (const el of document.querySelectorAll<HTMLInputElement>('#rc-mode input, #rc-full input, #rc-interval'))
      el.disabled = config.isLogging;
    $<HTMLButtonElement>('rc-apply').disabled = config.isLogging;
    this.revert();
  }

  revert() {
    const c = this.loaded;
    if (!c) return;
    this.mode = c.startMode;
    this.memoryFull = c.memoryFull;
    this.interval.value = formatTimeSpan(c.intervalSeconds);
    this.at.value = toInputValue(defaultAt(c));
    this.edited();
  }

  private edited() {
    const c = this.loaded;
    this.at.disabled = !(this.mode === StartMode.Scheduled && c && !c.isLogging);
    this.updateEstimate();
    this.shell.refreshDirty();
  }

  private updateEstimate() {
    const c = this.loaded;
    if (!c) return;
    setText(
      'rc-note',
      c.isLogging
        ? 'Recording is running: stop it to change these settings.'
        : 'A new recording replaces the stored samples; you are asked first when there are any.',
      c.isLogging ? 'warning' : null,
    );
    const est = $('rc-estimate');
    const seconds = parseTimeSpan(this.interval.value);
    this.interval.classList.toggle('is-invalid', !seconds);
    if (!seconds) {
      est.className = 'alert alert-danger mb-2';
      est.textContent = 'Interval: use hh:mm:ss, e.g. 00:05:00 (or d.hh:mm:ss).';
      return;
    }
    est.className = 'alert alert-secondary mb-2';
    const full = seconds * this.maxSamples;
    const span = `${this.maxSamples.toLocaleString('en')} samples × ${formatTimeSpan(seconds)} = ${formatDuration(full)}`;
    const at = parseNaive(this.at.value);
    if (this.memoryFull === MemoryFullPolicy.Overwrite) est.textContent = `${span}, then it overwrites the oldest samples.`;
    else if (this.mode === StartMode.Scheduled && at)
      est.textContent = `${span}. Starts ${formatDateTime(at, false)}, memory full around ${formatDateTime(new Date(at.getTime() + full * 1000), false)}.`;
    else est.textContent = `${span}, then recording stops.`;
  }

  private async apply() {
    const current = this.loaded;
    if (!current || !this.isDirty()) return;
    const seconds = parseTimeSpan(this.interval.value);
    if (!seconds) throw new RangeError(`"${this.interval.value}" is not an interval. Use hh:mm:ss, e.g. 00:05:00.`);
    const m = this.mode;
    const policy = this.memoryFull;
    let at: Date | null = null;
    if (m === StartMode.Scheduled) {
      at = parseNaive(this.at.value);
      if (!at) throw new RangeError('Choose the start date and time.');
    }
    const startChanged = m !== current.startMode || (m === StartMode.Scheduled && at?.getTime() !== current.scheduledStart?.getTime());
    // A scheduled start begins a new recording by itself, replacing what is stored.
    if (
      startChanged &&
      at &&
      at > naiveNow() &&
      !(await actions.confirmReplaceStored(this.shell, `At ${formatDateTime(at)} the logger starts a new recording, which`))
    )
      return;

    await this.shell.session.run(async (d) => {
      if (seconds !== current.intervalSeconds) await d.setInterval(seconds);
      if (policy !== current.memoryFull) await d.setMemoryFullPolicy(policy);
      if (startChanged) await d.setStart(m, at);
    });
    await this.load();
    this.shell.refreshDirty();
  }
}

/** The start time to show: the scheduled one, or tomorrow 08:00 as a starting point. */
function defaultAt(c: LoggingConfig): Date {
  if (c.startMode === StartMode.Scheduled && c.scheduledStart) return c.scheduledStart;
  const now = naiveNow();
  return naive(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate() + 1, 8);
}
