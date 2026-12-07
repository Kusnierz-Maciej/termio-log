// How a recording starts, how often it samples, and what happens when memory is full, with an
// estimate that follows the edits. Locked while recording.

import { type LoggingConfig, MemoryFullPolicy, StartMode } from '../hal/models';
import { formatDateTime, formatDuration, formatTimeSpan, naive, naiveNow, parseNaive, toInputValue } from '../hal/time';

/** The interval is stored as seconds × 256 in 32 bits: at most 2^24 − 1 s (about 194 days). */
const MaxIntervalSeconds = 0xffffff;
import * as actions from './actions';
import { $, plural, setText, showRecording } from './dom';
import type { Page } from './page';
import type { Shell } from './shell';

export class RecordingPage implements Page {
  readonly id = 'recording';
  readonly title = 'Recording';
  readonly icon = 'record-circle';
  private loaded: LoggingConfig | null = null;
  private maxSamples = 0;
  private readonly at = $<HTMLInputElement>('rc-at');
  /** Interval as days / hours / minutes / seconds fields. */
  private readonly parts = ['rc-int-d', 'rc-int-h', 'rc-int-m', 'rc-int-s'].map((id) => $<HTMLInputElement>(id));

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
    btn('rc-cancel').addEventListener('click', () => void shell.act(btn('rc-cancel'), async () => (await actions.cancelSchedule(shell), this.load())));
    for (const el of document.querySelectorAll('#rc-mode input, #rc-full input, #rc-at, #rc-int-d, #rc-int-h, #rc-int-m, #rc-int-s'))
      el.addEventListener('input', () => this.edited());
    const preset = $<HTMLSelectElement>('rc-int-preset');
    preset.addEventListener('change', () => {
      if (preset.value) this.intervalSeconds = Number(preset.value);
      preset.value = '';
      this.edited();
    });
    // Shortcuts fill in the start time; nothing is written before Apply.
    for (const b of document.querySelectorAll<HTMLButtonElement>('#rc-at-shortcuts button'))
      b.addEventListener('click', () => {
        this.at.value = toInputValue(shortcut(b.dataset));
        this.edited();
      });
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

  /** Seconds from the four fields; null when they don't make a valid interval. */
  private get intervalSeconds(): number | null {
    const [d, h, m, sec] = this.parts.map((p) => (p.value.trim() === '' ? 0 : Number(p.value)));
    if ([d, h, m, sec].some((v) => !Number.isInteger(v) || v < 0) || h > 23 || m > 59 || sec > 59) return null;
    const total = d * 86400 + h * 3600 + m * 60 + sec;
    return total > 0 && total <= MaxIntervalSeconds ? total : null;
  }
  private set intervalSeconds(total: number) {
    const v = [Math.floor(total / 86400), Math.floor((total % 86400) / 3600), Math.floor((total % 3600) / 60), total % 60];
    this.parts.forEach((p, i) => (p.value = String(v[i])));
  }

  isDirty() {
    const c = this.loaded;
    if (!c || c.isLogging) return false;
    return (
      this.mode !== c.startMode ||
      this.memoryFull !== c.memoryFull ||
      this.intervalSeconds !== c.intervalSeconds ||
      (this.mode === StartMode.Scheduled && parseNaive(this.at.value)?.getTime() !== defaultAt(c).getTime())
    );
  }

  /**
   * Keep the status current (recording, stored count), e.g. when recording is started or stopped
   * elsewhere. A change of recording state or start mode reloads the form too, unless it has
   * unsaved edits.
   */
  async refresh() {
    const { config, stored } = await this.shell.session.run(async (d) => ({
      config: await d.readLoggingConfig(),
      stored: await d.readStoredSampleCount(),
    }));
    const changed = this.loaded && (config.isLogging !== this.loaded.isLogging || config.startMode !== this.loaded.startMode);
    if (changed && !this.isDirty()) return this.load();
    this.showStatus(config, stored);
  }

  private showStatus(config: LoggingConfig, stored: number) {
    showRecording('rc-status', config.isLogging, config.isLogging && config.scheduledStart ? ` since ${formatDateTime(config.scheduledStart)}` : '');
    setText('rc-stored', `${plural(stored, 'sample')} of ${this.maxSamples.toLocaleString('en')}`);
    actions.showRecordingButtons('rc', config);
  }

  async load() {
    const { config, stored, max } = await this.shell.session.run(async (d) => {
      const config = await d.readLoggingConfig();
      const stored = await d.readStoredSampleCount();
      return { config, stored, max: d.estimateCapture(config, stored).maxSamples };
    });
    this.loaded = config;
    this.maxSamples = max;
    this.showStatus(config, stored);
    for (const el of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      '#rc-mode input, #rc-full input, #rc-int-d, #rc-int-h, #rc-int-m, #rc-int-s, #rc-int-preset',
    ))
      el.disabled = config.isLogging;
    $<HTMLButtonElement>('rc-apply').disabled = config.isLogging;
    this.revert();
  }

  revert() {
    const c = this.loaded;
    if (!c) return;
    this.mode = c.startMode;
    this.memoryFull = c.memoryFull;
    this.intervalSeconds = c.intervalSeconds;
    this.at.value = toInputValue(defaultAt(c));
    this.edited();
  }

  private edited() {
    const c = this.loaded;
    const scheduled = this.mode === StartMode.Scheduled && !!c && !c.isLogging;
    this.at.disabled = !scheduled;
    // Only a time still ahead: the picker offers nothing earlier, and an edited past time is flagged.
    const now = naiveNow();
    this.at.min = toInputValue(now);
    const at = parseNaive(this.at.value);
    this.at.classList.toggle('is-invalid', scheduled && this.startEdited() && !!at && at <= now);
    document.querySelectorAll<HTMLButtonElement>('#rc-at-shortcuts button').forEach((b) => (b.disabled = !scheduled));
    this.updateEstimate();
    this.shell.refreshDirty();
  }

  /** The scheduled start differs from what the logger has. */
  private startEdited(): boolean {
    const c = this.loaded;
    return !!c && parseNaive(this.at.value)?.getTime() !== c.scheduledStart?.getTime();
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
    const seconds = this.intervalSeconds;
    for (const p of this.parts) p.classList.toggle('is-invalid', !seconds);
    if (!seconds) {
      est.className = 'alert alert-danger mb-2';
      est.textContent = 'Interval: give at least one second (hours up to 23, minutes and seconds up to 59).';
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
    const seconds = this.intervalSeconds;
    if (!seconds) throw new RangeError('The interval is not valid: give at least one second.');
    const m = this.mode;
    const policy = this.memoryFull;
    let at: Date | null = null;
    if (m === StartMode.Scheduled) {
      at = parseNaive(this.at.value);
      if (!at) throw new RangeError('Choose the start date and time.');
    }
    const startChanged = m !== current.startMode || (m === StartMode.Scheduled && at?.getTime() !== current.scheduledStart?.getTime());
    if (startChanged && at && at <= naiveNow()) throw new RangeError('Choose a start time in the future.');
    // A scheduled start begins a new recording by itself, replacing what is stored.
    if (
      startChanged &&
      at &&
      at > naiveNow() &&
      !(await actions.confirmReplaceStored(this.shell, `At ${formatDateTime(at)} the logger starts a new recording, which`))
    )
      return;

    // A new scheduled recording replaces the stored samples anyway (asked above); otherwise
    // they would keep the old interval but download with the new one.
    const replacing = startChanged && at !== null;
    if (
      seconds !== current.intervalSeconds &&
      !replacing &&
      !(await actions.confirmIntervalChange(this.shell, formatTimeSpan(current.intervalSeconds), formatTimeSpan(seconds)))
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

/** A start time from a shortcut button: data-in = seconds from now, data-at = a named time. */
function shortcut(data: DOMStringMap): Date {
  const now = naiveNow();
  const y = now.getUTCFullYear();
  const mo = now.getUTCMonth() + 1;
  const d = now.getUTCDate();
  if (data.in) return new Date(Math.ceil((now.getTime() + Number(data.in) * 1000) / 60000) * 60000); // whole minute
  if (data.at === 'next-hour') return naive(y, mo, d, now.getUTCHours() + 1);
  return naive(y, mo, d + 1, 0); // next-day: the coming midnight
}
