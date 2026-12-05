// Download the stored samples (in a dialog with a progress bar), or open a saved CSV file (button or drop);
// then chart, trim the start and end, add notes at points in time, look through the table, and
// save as CSV. Mirrors the TUI's DownloadScreen + ChartScreen in one page; trim and notes are new.

import { Modal } from 'bootstrap';
import type { Chart } from 'chart.js';
import { readCsv, writeCsv } from '../app/csv';
import type { Sample } from '../hal/models';
import { formatDateTime, formatDuration, formatTimeSpan } from '../hal/time';
import { createOverview, createTimeChart, destroyChart, setAnnotations, type Overview, type Point } from './charts';
import { askWithInput, toast } from './dialogs';
import { $, plural, saveFile, setText, show } from './dom';
import type { Page } from './page';
import type { LoadedSamples, Shell } from './shell';

export class DataPage implements Page {
  readonly id = 'data';
  readonly title = 'Data';
  readonly icon = 'graph-up';
  readonly worksDisconnected = true;
  private chart: Chart | null = null;
  private abort: AbortController | null = null;
  private fileName: string | undefined;
  /** Trimmed range: indexes into the loaded samples, inclusive. */
  private from = 0;
  private to = 0;
  private readonly nameInput = $<HTMLInputElement>('dt-name');
  private overview: Overview | null = null;
  /** Temperature points of the trimmed range, for the overview. */
  private points: Point[] = [];
  private readonly modal = Modal.getOrCreateInstance($('dt-dl-modal'));

  constructor(private readonly shell: Shell) {
    // Download runs in a dialog with its progress, so the samples card stays at the top.
    const opener = $<HTMLButtonElement>('dt-download-open');
    opener.addEventListener('click', () =>
      void shell.act(opener, async () => {
        if (this.hasUnsavedEdits() && !(await this.confirmReplace())) return;
        show('dt-progress-wrap', false);
        $<HTMLButtonElement>('dt-download').disabled = true;
        setText('dt-stored', 'Reading the logger…', 'secondary');
        this.modal.show();
        await this.load();
      }),
    );
    const download = $<HTMLButtonElement>('dt-download');
    download.addEventListener('click', () => void shell.act(download, () => this.download()));
    $('dt-cancel').addEventListener('click', () => (this.abort ? this.abort.abort() : this.modal.hide()));
    const trim = $<HTMLButtonElement>('dt-trim-zoom');
    trim.addEventListener('click', () => this.trimToShown());
    const save = $<HTMLButtonElement>('dt-save');
    save.addEventListener('click', () => void shell.act(save, () => this.save()));
    const open = $<HTMLInputElement>('dt-open');
    open.addEventListener('change', () => {
      const file = open.files?.[0];
      open.value = '';
      if (file) void shell.guard(this.openFile(file));
    });
    const drop = $('dt-drop');
    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.classList.add('border-primary');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('border-primary'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('border-primary');
      const file = e.dataTransfer?.files[0];
      if (file) void shell.guard(this.openFile(file));
    });

    $('dt-zoom-reset').addEventListener('click', () => this.showAll());
    shell.showInData = async (loaded, label) => {
      if (this.hasUnsavedEdits() && !(await this.confirmReplace())) return;
      this.showSamples(loaded, label);
    };
    $('dt-trim-reset').addEventListener('click', () => {
      const n = this.shell.lastSamples?.samples.length ?? 0;
      this.setTrim(0, n - 1);
    });
  }

  shown() {
    $<HTMLButtonElement>('dt-download-open').disabled = !this.shell.isConnected;
  }

  /** Called when the page is shown connected, and when the download dialog opens. */
  async load() {
    $<HTMLButtonElement>('dt-download-open').disabled = false;
    const { stored, config } = await this.shell.session.run(async (d) => ({
      stored: await d.readStoredSampleCount(),
      config: await d.readLoggingConfig(),
    }));
    setText(
      'dt-stored',
      `${plural(stored, 'sample')}, one every ${formatTimeSpan(config.intervalSeconds)}` +
        (stored > 0 && config.scheduledStart ? `, from ${formatDateTime(config.scheduledStart, false)}` : ''),
      null,
    );
    $<HTMLButtonElement>('dt-download').disabled = stored === 0;
  }

  /** Trim and notes live only in this page until saved as CSV. */
  isDirty() {
    return false;
  }

  private async download() {
    this.abort = new AbortController();
    const signal = this.abort.signal;
    $<HTMLButtonElement>('dt-download').disabled = true;
    show('dt-progress-wrap', true);
    const bar = $('dt-progress-bar');
    bar.style.width = '0%';
    setText('dt-progress-text', 'starting…');
    // Time left: from the rate since the first batch (the first one also carries the setup).
    let firstAt = 0;
    let firstRead = 0;
    try {
      const result = await this.shell.session.run(async (d) => {
        const samples: Sample[] = [];
        for await (const s of d.download((p) => {
          bar.style.width = `${p.total ? (100 * p.read) / p.total : 100}%`;
          const now = performance.now();
          let left = '';
          if (!firstAt) [firstAt, firstRead] = [now, p.read];
          else if (p.read > firstRead) {
            const seconds = ((now - firstAt) / (p.read - firstRead)) * (p.total - p.read) / 1000;
            left = p.read < p.total ? ` · about ${formatDuration(Math.max(1, Math.round(seconds)))} left` : '';
          }
          setText('dt-progress-text', `${p.read.toLocaleString('en')} / ${p.total.toLocaleString('en')}${left}`);
        }, signal))
          samples.push(s);
        const config = await d.readLoggingConfig();
        const info = d.info;
        return {
          samples,
          // Start = first sample's timestamp, as in the CLI.
          meta: {
            loggerName: info.name,
            serialNumber: info.serialNumber,
            firmwareVersion: info.firmwareVersion,
            start: samples[0]?.timestamp ?? null,
            intervalSeconds: config.intervalSeconds,
            hasHumidity: info.hasHumidity,
          },
          // Not the thresholds: the logger only has the current ones, not those of the recording.
          thresholds: null,
          source: 'download' as const,
          notes: new Map<number, string>(),
        };
      });
      this.modal.hide();
      this.showSamples(result);
      toast(`${plural(result.samples.length, 'sample')} downloaded.`, 'success');
    } catch (e) {
      this.modal.hide();
      if (e instanceof DOMException && e.name === 'AbortError') {
        toast('Download cancelled.');
        return;
      }
      throw e;
    } finally {
      this.abort = null;
      $<HTMLButtonElement>('dt-download').disabled = false;
    }
  }

  private async openFile(file: File) {
    if (this.hasUnsavedEdits() && !(await this.confirmReplace())) return;
    const { meta, samples, notes } = readCsv(await file.text());
    this.showSamples({ samples, meta, thresholds: null, source: 'file', notes }, file.name);
  }

  private hasUnsavedEdits() {
    const l = this.shell.lastSamples;
    return !!l && (l.notes.size > 0 || this.from > 0 || this.to < l.samples.length - 1) && !this.saved;
  }

  private saved = true;

  private async confirmReplace(): Promise<boolean> {
    const r = await askWithInput('Replace the samples shown?', 'The trim and notes on the current samples are not saved.', null, [
      { label: 'Replace', cls: 'btn-outline-danger' },
      { label: 'Cancel', cls: 'btn-outline-secondary' },
    ]);
    return r.button === 0;
  }

  private showSamples(loaded: LoadedSamples, fileName?: string) {
    this.shell.lastSamples = loaded;
    this.fileName = fileName;
    this.nameInput.value = loaded.meta.measurement || loaded.meta.loggerName;
    this.saved = true;
    const n = loaded.samples.length;
    this.overview?.destroy();
    this.overview = null;
    destroyChart(this.chart);
    this.chart = null;
    if (n > 0) {
      const zoomed = () => {
        this.setZoomed(true);
        this.overview?.sync();
      };
      this.chart = createTimeChart($<HTMLCanvasElement>('dt-chart'), {
        humidity: loaded.meta.hasHumidity,
        decimate: true,
        onZoom: zoomed,
        window: $('dt-window'),
      });
      const chart = this.chart;
      this.overview = createOverview($<HTMLCanvasElement>('dt-overview'), {
        points: () => this.points,
        shown: () => ({ min: chart.scales.x.min, max: chart.scales.x.max }),
        setRange: (min, max) => {
          chart.zoomScale('x', { min, max }, 'none');
          this.setZoomed(true);
        },
        reset: () => this.showAll(),
      });
      this.chart.options.onClick = (e) => {
        const chart = this.chart;
        if (!chart || e.x === null || e.x === undefined) return;
        const x = chart.scales.x.getValueForPixel(e.x);
        if (x !== undefined) void this.shell.guard(this.clickedAt(x));
      };
    }
    this.setTrim(0, n - 1);
  }

  private setTrim(from: number, to: number) {
    this.from = Math.max(0, from);
    this.to = Math.max(this.from, to);
    const n = this.shell.lastSamples?.samples.length ?? 0;
    show('dt-trim-reset', this.from > 0 || this.to < n - 1);
    this.render();
    this.showAll(); // a new range starts unzoomed
  }

  /** The whole (trimmed) range in the chart: Show all, or a double-click on the overview. */
  private showAll() {
    this.chart?.resetZoom('none');
    this.overview?.sync();
    this.setZoomed(false);
  }

  private setZoomed(zoomed: boolean) {
    $<HTMLButtonElement>('dt-zoom-reset').disabled = !zoomed;
    $<HTMLButtonElement>('dt-trim-zoom').disabled = !zoomed;
  }

  /** Trim to the samples inside the range the chart shows. */
  private trimToShown() {
    const chart = this.chart;
    const s = this.shell.lastSamples?.samples;
    if (!chart || !s?.length) return;
    const { min, max } = chart.scales.x;
    let from = this.from;
    while (from < this.to && s[from].timestamp.getTime() < min) from++;
    let to = this.to;
    while (to > from && s[to].timestamp.getTime() > max) to--;
    this.saved = false;
    this.setTrim(from, to);
  }

  /** The samples in the trimmed range. */
  private get trimmed(): Sample[] {
    return this.shell.lastSamples?.samples.slice(this.from, this.to + 1) ?? [];
  }


  /** Summary, chart, notes list and table for the trimmed range. */
  private render() {
    const loaded = this.shell.lastSamples;
    if (!loaded) return;
    const { meta, notes } = loaded;
    const samples = this.trimmed;
    const all = loaded.samples.length;
    $<HTMLButtonElement>('dt-save').disabled = samples.length === 0;
    show('dt-chart-wrap', samples.length > 0);
    show('dt-edit', all > 0);
    show('dt-table-wrap', samples.length > 0);

    const from = this.fileName ? `${this.fileName}: ` : meta.loggerName ? `${meta.loggerName}: ` : '';
    if (samples.length === 0) {
      setText('dt-summary', `${from}no samples stored.`, 'warning');
    } else {
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of samples) {
        lo = Math.min(lo, s.temperature);
        hi = Math.max(hi, s.temperature);
      }
      setText(
        'dt-summary',
        `${from}${plural(samples.length, 'sample')}${samples.length < all ? ` (trimmed from ${all.toLocaleString('en')})` : ''}, ` +
          `${formatDateTime(samples[0].timestamp, false)} to ${formatDateTime(samples[samples.length - 1].timestamp, false)}, ` +
          `${lo.toFixed(1)} to ${hi.toFixed(1)} °C`,
        null,
      );
    }

    if (this.chart) {
      this.points = samples.map((s): Point => ({ x: s.timestamp.getTime(), y: s.temperature }));
      this.chart.data.datasets[0].data = [...this.points];
      if (meta.hasHumidity)
        this.chart.data.datasets[1].data = samples.map((s): Point => ({ x: s.timestamp.getTime(), y: s.humidity ?? 0 }));
      const markers = samples
        .filter((s) => notes.has(s.index))
        .map((s) => ({ x: s.timestamp.getTime(), y: s.temperature, label: notes.get(s.index)! }));
      setAnnotations(this.chart, null, markers); // no thresholds: see download()
      this.overview?.sync();
    }
    this.renderNotes();

    document.querySelectorAll('.dt-hum-col').forEach((el) => show(el, meta.hasHumidity));
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    $('dt-rows').innerHTML = samples
      .map(
        (s) =>
          `<tr><td class="text-end">${s.index}</td><td>${formatDateTime(s.timestamp)}</td><td class="text-end">${s.temperature.toFixed(1)} °C</td>` +
          (meta.hasHumidity ? `<td class="text-end">${(s.humidity ?? 0).toFixed(1)} %</td>` : '') +
          `<td>${esc(notes.get(s.index) ?? '')}</td></tr>`,
      )
      .join('');
  }

  private renderNotes() {
    const loaded = this.shell.lastSamples;
    if (!loaded) return;
    const byIndex = new Map(loaded.samples.map((s, i) => [s.index, i] as const));
    const entries = [...loaded.notes.entries()].sort((a, b) => a[0] - b[0]);
    show('dt-notes-empty', entries.length === 0);
    show('dt-notes-table', entries.length > 0);
    $('dt-notes').replaceChildren(
      ...entries.map(([index, note]) => {
        const pos = byIndex.get(index);
        const s = pos !== undefined ? loaded.samples[pos] : undefined;
        const outside = pos === undefined || pos < this.from || pos > this.to;
        const tr = document.createElement('tr');
        if (outside) tr.className = 'text-body-secondary';
        const cells = [
          s ? formatDateTime(s.timestamp) : `#${index}`,
          s ? `${s.temperature.toFixed(1)} °C` : '',
          note + (outside ? ' (outside the trimmed range: not saved)' : ''),
        ];
        cells.forEach((text, i) => {
          const td = document.createElement('td');
          if (i === 1) td.className = 'text-end';
          td.textContent = text;
          tr.append(td);
        });
        const actions = document.createElement('td');
        actions.className = 'text-end text-nowrap';
        const edit = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-sm btn-outline-secondary me-1', textContent: 'Edit' });
        edit.addEventListener('click', () => s && void this.shell.guard(this.editNote(s)));
        const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-sm btn-outline-danger', textContent: 'Remove' });
        remove.addEventListener('click', () => {
          loaded.notes.delete(index);
          this.saved = false;
          this.render();
        });
        actions.append(edit, remove);
        tr.append(actions);
        return tr;
      }),
    );
  }

  /** A click on the chart: add a note at the nearest sample, or trim there. */
  private async clickedAt(x: number) {
    const loaded = this.shell.lastSamples;
    if (!loaded) return;
    const pos = nearest(loaded.samples, x, this.from, this.to);
    const s = loaded.samples[pos];
    const existing = loaded.notes.get(s.index) ?? '';
    const r = await askWithInput(
      formatDateTime(s.timestamp),
      `Sample #${s.index}: ${s.temperature.toFixed(1)} °C${s.humidity !== null ? `, ${s.humidity.toFixed(1)} %RH` : ''}`,
      { label: 'Note', value: existing, placeholder: 'e.g. door opened' },
      [
        { label: existing ? 'Save note' : 'Add note' },
        { label: 'Trim start here', cls: 'btn-outline-secondary' },
        { label: 'Trim end here', cls: 'btn-outline-secondary' },
        { label: 'Cancel', cls: 'btn-outline-secondary' },
      ],
    );
    if (r.button === 0) this.setNote(s, r.value);
    else if (r.button === 1) this.setTrim(pos, this.to);
    else if (r.button === 2) this.setTrim(this.from, pos);
    if (r.button === 1 || r.button === 2) this.saved = false;
  }

  private async editNote(s: Sample) {
    const notes = this.shell.lastSamples!.notes;
    const r = await askWithInput(formatDateTime(s.timestamp), `Sample #${s.index}: ${s.temperature.toFixed(1)} °C`, { label: 'Note', value: notes.get(s.index) ?? '' }, [
      { label: 'Save note' },
      { label: 'Cancel', cls: 'btn-outline-secondary' },
    ]);
    if (r.button === 0) this.setNote(s, r.value);
  }

  /** An empty note removes it. */
  private setNote(s: Sample, text: string) {
    const notes = this.shell.lastSamples!.notes;
    if (text) notes.set(s.index, text);
    else notes.delete(s.index);
    this.saved = false;
    this.render();
  }

  private async save() {
    const loaded = this.shell.lastSamples;
    const samples = this.trimmed;
    if (!loaded || samples.length === 0) return;
    const measurement = this.nameInput.value.trim();
    const meta = { ...loaded.meta, start: samples[0].timestamp, measurement };
    const name = `${fileSafe(measurement || loaded.meta.loggerName || 'termiolog')}-${stamp(samples[0].timestamp)}-${stamp(samples[samples.length - 1].timestamp)}.csv`;
    if (await saveFile(name, writeCsv(meta, samples, loaded.notes), 'text/csv', 'CSV file')) {
      this.saved = true;
      toast(`Saved ${plural(samples.length, 'sample')}.`, 'success');
    }
  }
}

/** Position of the sample nearest to time x within [from, to]; samples are in time order. */
function nearest(samples: readonly Sample[], x: number, from: number, to: number): number {
  let lo = from;
  let hi = to;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].timestamp.getTime() < x) lo = mid + 1;
    else hi = mid;
  }
  if (lo > from && Math.abs(samples[lo - 1].timestamp.getTime() - x) <= Math.abs(samples[lo].timestamp.getTime() - x)) return lo - 1;
  return lo;
}

/** yyyyMMdd-HHmm of a naive time, for file names. */
function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
}

/** A name usable as a file name on Windows, macOS and Linux. */
function fileSafe(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'termiolog';
}
