// Download the stored samples (in a dialog with a progress bar), or open a saved CSV file (button or drop);
// then chart, trim the start and end, add notes at points in time, look through the table, and
// save as CSV. Samples with humidity (from a humidity model) chart it too; switches above the
// chart show and hide each series. No threshold lines: the logger keeps only the current ones.

import { Dropdown, Modal } from 'bootstrap';
import type { Chart } from 'chart.js';
import { type CsvFormat, CsvPresets, DefaultCsvFormat, isValidFormat, measurementFromFileName, presetOf, readCsv, writeCsv } from '../app/csv';
import { type DownloadPlan, type Sample, type SampleRange, rangeForTimes, sampleTime } from '../hal/models';
import { formatDateTime, formatDuration, formatTimeSpan, parseNaive, toInputValue } from '../hal/time';
import { createOverview, createTimeChart, destroyChart, setAnnotations, setSeriesShown, type Overview, type Point } from './charts';
import { askWithInput, toast } from './dialogs';
import { $, plural, saveFile, setText, show } from './dom';
import type { Page } from './page';
import type { LoadedSamples, Shell } from './shell';

export class DataPage implements Page {
  readonly id = 'data';
  readonly title = 'Data';
  readonly icon = 'graph-up';
  readonly worksDisconnected = true;
  readonly worksWithoutLogger = true;
  private chart: Chart | null = null;
  private abort: AbortController | null = null;
  private fileName: string | undefined;
  /** Trimmed range: indexes into the loaded samples, inclusive. */
  private from = 0;
  private to = 0;
  private readonly nameInput = $<HTMLInputElement>('dt-name');
  private overview: Overview | null = null;
  /** Points of the trimmed range, for the overview: of the series shown (temperature first). */
  private points: Point[] = [];
  /** Series shown when the samples have humidity; remembered by the browser. */
  private showTemp = localStorage.getItem('termiolog.dataTemp') !== 'off';
  private showHum = localStorage.getItem('termiolog.dataHum') !== 'off';
  private readonly modal = Modal.getOrCreateInstance($('dt-dl-modal'));
  private readonly csvModal = Modal.getOrCreateInstance($('dt-csv-modal'));
  /** How the main Save CSV button saves; remembered by the browser. */
  private csvMode: 'default' | 'custom' = localStorage.getItem('termiolog.csvMode') === 'custom' ? 'custom' : 'default';
  private csvFormat: CsvFormat = savedPreset() ?? loadCsvFormat('termiolog.csvFormat') ?? CsvPresets['excel-comma'];

  constructor(private readonly shell: Shell) {
    // Download runs in a dialog with its progress, so the samples card stays at the top.
    const opener = $<HTMLButtonElement>('dt-download-open');
    const menu = $<HTMLButtonElement>('dt-download-menu');
    new Dropdown(menu);
    const start = (partial: boolean) =>
      void shell.act(opener, async () => {
        if (this.shell.lastSamples && !(await this.confirmReplace())) return;
        menu.disabled = true;
        show('dt-progress-wrap', false);
        show('dt-range', false);
        show('dt-range-go', false);
        setText('dt-cancel', 'Cancel');
        setText('dt-stored', 'Reading the logger…', 'secondary');
        // Wait until it is fully open: Bootstrap ignores hide() during the opening animation, so a
        // quick download would leave the dialog open.
        const opened = new Promise((r) => $('dt-dl-modal').addEventListener('shown.bs.modal', r, { once: true }));
        this.modal.show();
        await opened;
        if (partial) {
          // Partial: choose the range first; the readIndex then starts there.
          const range = await this.pickRange();
          if (range) await this.download(range);
        }
        // Downloading only reads, and Cancel stops it, so it starts straight away.
        else if ((await this.readStored()) > 0) await this.download();
        else setText('dt-cancel', 'Close');
      }).then(() => this.connectionChanged(shell.isConnected)); // busy() re-enables the button
    opener.addEventListener('click', () => start(false));
    $('dt-download-partial').addEventListener('click', () => start(true));
    $('dt-cancel').addEventListener('click', () => {
      if (this.abort) this.abort.abort();
      else {
        this.rangeChosen?.(null);
        this.modal.hide();
      }
    });
    $('dt-range-go').addEventListener('click', () => this.rangeChosen?.(this.range));
    for (const id of ['dt-range-from', 'dt-range-to']) $(id).addEventListener('input', () => this.showRange());
    const trim = $<HTMLButtonElement>('dt-trim-zoom');
    trim.addEventListener('click', () => this.trimToShown());
    // Save CSV: the main button saves in the last used way (default or the custom format); the
    // menu switches between them, and custom asks for the format first.
    const save = $<HTMLButtonElement>('dt-save');
    save.addEventListener('click', () => void shell.act(save, () => this.save(this.csvMode === 'custom' ? this.csvFormat : DefaultCsvFormat)));
    new Dropdown($('dt-save-menu'));
    // The label changes after the save: while busy, the button shows a spinner and then puts back
    // the content it had before.
    $('dt-save-default').addEventListener('click', () =>
      void shell.act(save, () => this.save(DefaultCsvFormat)).then(() => this.setCsvMode('default')),
    );
    $('dt-save-custom').addEventListener('click', () => this.openCsvDialog());
    // Custom is a preset of its own: the settings last made by hand, remembered by the browser.
    // Chosen before any were made, it starts from the default format.
    $('csv-preset').addEventListener('change', () => {
      const name = $<HTMLSelectElement>('csv-preset').value;
      if (name === 'custom') {
        const own = loadCsvFormat('termiolog.csvCustom') ?? DefaultCsvFormat;
        localStorage.setItem('termiolog.csvCustom', JSON.stringify(own));
        this.showCsvForm(own, 'custom');
      } else this.showCsvForm(CsvPresets[name as keyof typeof CsvPresets], name);
    });
    for (const id of ['csv-sep', 'csv-dec', 'csv-time', 'csv-bom', 'csv-info'])
      $(id).addEventListener('change', () => {
        const own = this.readCsvForm();
        localStorage.setItem('termiolog.csvCustom', JSON.stringify(own));
        this.showCsvForm(own, 'custom');
      });
    const csvSave = $<HTMLButtonElement>('csv-save');
    csvSave.addEventListener('click', () =>
      void shell.act(csvSave, async () => {
        const format = this.readCsvForm();
        if (!isValidFormat(format)) return;
        this.csvFormat = format;
        localStorage.setItem('termiolog.csvFormat', JSON.stringify(format));
        localStorage.setItem('termiolog.csvPreset', $<HTMLSelectElement>('csv-preset').value);
        this.setCsvMode('custom');
        this.csvModal.hide();
        await this.save(format);
      }),
    );
    this.setCsvMode(this.csvMode);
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
    // Temperature and Humidity: at least one stays on (turning off the last turns the other on).
    const showTemp = $<HTMLInputElement>('dt-show-temp');
    const showHum = $<HTMLInputElement>('dt-show-hum');
    if (!this.showTemp && !this.showHum) this.showTemp = true;
    showTemp.checked = this.showTemp;
    showHum.checked = this.showHum;
    const series = (changed: HTMLInputElement, other: HTMLInputElement) => () => {
      if (!changed.checked && !other.checked) other.checked = true;
      this.showTemp = showTemp.checked;
      this.showHum = showHum.checked;
      localStorage.setItem('termiolog.dataTemp', this.showTemp ? 'on' : 'off');
      localStorage.setItem('termiolog.dataHum', this.showHum ? 'on' : 'off');
      this.render();
    };
    showTemp.addEventListener('change', series(showTemp, showHum));
    showHum.addEventListener('change', series(showHum, showTemp));
    $('dt-stats-open').addEventListener('click', () => Modal.getOrCreateInstance($('dt-stats-modal')).show());
    shell.showInData = async (loaded, label) => {
      if (this.shell.lastSamples && !(await this.confirmReplace())) return;
      this.showSamples(loaded, label);
    };
    $('dt-trim-reset').addEventListener('click', () => {
      const n = this.shell.lastSamples?.samples.length ?? 0;
      this.setTrim(0, n - 1);
    });
  }

  shown() {
    this.connectionChanged(this.shell.isConnected);
  }

  /** Download needs the logger; opening and saving CSV files do not. */
  connectionChanged(connected: boolean) {
    $<HTMLButtonElement>('dt-download-open').disabled = !connected;
    $<HTMLButtonElement>('dt-download-menu').disabled = !connected;
    $('dt-download-wrap').title = connected ? '' : 'Connect the logger to download from it.';
    if (!this.shell.lastSamples)
      setText(
        'dt-summary',
        connected
          ? 'Download from the logger, or open a saved CSV file (you can also drop it here).'
          : 'Open a saved CSV file (you can also drop it here). To download from the logger, connect it first.',
      );
  }

  /** Called when the page is shown connected. */
  async load() {
    this.connectionChanged(true);
  }

  /** The download dialog's first step: how many samples there are to download. */
  private async readStored(): Promise<number> {
    const stored = await this.shell.session.run((d) => d.readStoredSampleCount());
    // Only the count: the interval and start are the logger's current settings, which need not
    // be those of the recording. The summary gives the spacing of the loaded samples instead.
    setText('dt-stored', stored ? `Downloading ${plural(stored, 'sample')}` : 'No samples stored on the logger.', null);
    return stored;
  }

  /** Partial download: the logger's timing, the chosen range, and the resolver of pickRange(). */
  private plan: DownloadPlan | null = null;
  private range: SampleRange | null = null;
  private rangeChosen: ((r: SampleRange | null) => void) | null = null;

  /**
   * The partial download dialog's first step: show the stored count and the times they get from
   * the logger's current settings, and let the user choose From and To. Null when cancelled or
   * nothing is stored.
   */
  private async pickRange(): Promise<SampleRange | null> {
    const plan = await this.shell.session.run((d) => d.readDownloadPlan());
    if (plan.total < 1) {
      setText('dt-stored', 'No samples stored on the logger.', null);
      setText('dt-cancel', 'Close');
      return null;
    }
    this.plan = plan;
    const end = sampleTime(plan, plan.total);
    setText('dt-stored', 'Choose the time range to download.', null);
    setText('dt-range-total', plan.total.toLocaleString('en'));
    setText('dt-range-start', formatDateTime(plan.start));
    setText('dt-range-interval', formatDuration(plan.intervalSeconds));
    setText('dt-range-end', formatDateTime(end));
    for (const id of ['dt-range-from', 'dt-range-to']) {
      const input = $<HTMLInputElement>(id);
      input.min = toInputValue(plan.start);
      input.max = toInputValue(end);
    }
    $<HTMLInputElement>('dt-range-from').value = toInputValue(plan.start);
    $<HTMLInputElement>('dt-range-to').value = toInputValue(end);
    this.showRange();
    show('dt-range', true);
    show('dt-range-go', true);
    try {
      return await new Promise<SampleRange | null>((r) => (this.rangeChosen = r));
    } finally {
      this.rangeChosen = null;
      show('dt-range', false);
      show('dt-range-go', false);
    }
  }

  /** The range the From and To fields give, with its count and times. */
  private showRange() {
    const plan = this.plan;
    if (!plan) return;
    const from = parseNaive($<HTMLInputElement>('dt-range-from').value);
    const to = parseNaive($<HTMLInputElement>('dt-range-to').value);
    // Like a range selector: From can't go past To, nor To before From (the pickers grey out the rest).
    const first = toInputValue(plan.start);
    const last = toInputValue(sampleTime(plan, plan.total));
    $<HTMLInputElement>('dt-range-from').max = to ? toInputValue(to) : last;
    $<HTMLInputElement>('dt-range-to').min = from ? toInputValue(from) : first;
    this.range = from && to ? rangeForTimes(plan, from, to) : null;
    const r = this.range;
    $<HTMLButtonElement>('dt-range-go').disabled = !r;
    if (!from || !to) setText('dt-range-count', 'Enter both times.', 'danger');
    else if (!r) setText('dt-range-count', to < from ? 'To is before From.' : 'No samples in this range.', 'danger');
    else
      setText(
        'dt-range-count',
        `${plural(r.last - r.first + 1, 'sample')} (no. ${r.first.toLocaleString('en')}–${r.last.toLocaleString('en')}): ` +
          `${formatDateTime(sampleTime(plan, r.first))} to ${formatDateTime(sampleTime(plan, r.last))}`,
        null,
      );
  }

  /** Trim and notes live only in this page until saved as CSV. */
  isDirty() {
    return false;
  }

  private async download(range?: SampleRange) {
    if (range) setText('dt-stored', `Downloading ${plural(range.last - range.first + 1, 'sample')}`, null);
    setText('dt-cancel', 'Cancel');
    this.abort = new AbortController();
    const signal = this.abort.signal;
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
        }, signal, range))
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
    }
  }

  private async openFile(file: File) {
    if (this.shell.lastSamples && !(await this.confirmReplace())) return;
    const { meta, samples, notes } = readCsv(await file.text());
    this.showSamples({ samples, meta, thresholds: null, source: 'file', notes }, file.name);
  }

  private hasUnsavedEdits() {
    const l = this.shell.lastSamples;
    return !!l && (l.notes.size > 0 || this.from > 0 || this.to < l.samples.length - 1) && !this.saved;
  }

  private saved = true;

  /** Asked whenever samples are loaded here: new ones replace them (and any unsaved trim and notes). */
  private async confirmReplace(): Promise<boolean> {
    const n = this.shell.lastSamples?.samples.length ?? 0;
    const text = this.hasUnsavedEdits()
      ? `The ${plural(n, 'sample')} shown are replaced, and their trim and notes are not saved yet. Save CSV first to keep them.`
      : `The ${plural(n, 'sample')} shown here are replaced. Save them as CSV first if you need them.`;
    const r = await askWithInput('Replace the samples shown?', text, null, [
      { label: 'Replace', cls: 'btn-outline-danger' },
      { label: 'Cancel', cls: 'btn-outline-secondary' },
    ]);
    return r.button === 0;
  }

  private showSamples(loaded: LoadedSamples, fileName?: string) {
    this.shell.lastSamples = loaded;
    this.fileName = fileName;
    // Empty by default: Save names the file after the logger then, so the placeholder shows it.
    // A CSV file gives its measurement, or the name its file was saved under.
    const fromFile = loaded.source === 'file';
    this.nameInput.value = loaded.meta.measurement || (fromFile && fileName && measurementFromFileName(fileName)) || '';
    this.nameInput.placeholder = fromFile || !loaded.meta.loggerName ? 'name' : loaded.meta.loggerName;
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
    $<HTMLButtonElement>('dt-save-menu').disabled = samples.length === 0;
    $<HTMLButtonElement>('dt-stats-open').disabled = samples.length === 0;
    show('dt-chart-wrap', samples.length > 0);
    show('dt-edit', all > 0);
    show('dt-table-wrap', samples.length > 0);

    // Only when there is nothing to chart; the samples' summary is behind the Data summary button.
    show('dt-summary', samples.length === 0);
    if (samples.length === 0) {
      const from = this.fileName ? `${this.fileName}: ` : meta.loggerName ? `${meta.loggerName}: ` : '';
      setText('dt-summary', `${from}no samples stored.`, 'warning');
    } else {
      let lo = Infinity;
      let hi = -Infinity;
      let hLo = Infinity;
      let hHi = -Infinity;
      for (const s of samples) {
        lo = Math.min(lo, s.temperature);
        hi = Math.max(hi, s.temperature);
        if (s.humidity !== null) {
          hLo = Math.min(hLo, s.humidity);
          hHi = Math.max(hHi, s.humidity);
        }
      }
      // No-break space between date and time, so a wrap never splits them.
      const at = (d: Date) => formatDateTime(d, false).replace(' ', '\u00a0');
      // The interval only for a download: from a CSV file or Live, the gaps between samples need
      // not be the logger's interval.
      const fromDevice = loaded.source === 'download';
      const gap = fromDevice ? spacing(samples) : 0;
      showStats([
        // From a CSV file, the file stands in for the logger.
        loaded.source === 'file' ? (this.fileName ? ['File', this.fileName] : null) : meta.loggerName ? ['Logger', meta.loggerName] : null,
        ['Samples', `${samples.length.toLocaleString('en')}${samples.length < all ? ` (trimmed from ${all.toLocaleString('en')})` : ''}`],
        ['From', at(samples[0].timestamp)],
        ['To', at(samples[samples.length - 1].timestamp)],
        gap ? ['Interval', formatTimeSpan(gap)] : null,
        ['Temperature', `${lo.toFixed(1)} to ${hi.toFixed(1)} °C`],
        meta.hasHumidity && hLo <= hHi ? ['Humidity', `${hLo.toFixed(1)} to ${hHi.toFixed(1)} %RH`] : null,
      ]);
    }

    document.querySelectorAll('.dt-hum-field').forEach((el) => show(el, meta.hasHumidity));
    if (this.chart) {
      const temps = samples.map((s): Point => ({ x: s.timestamp.getTime(), y: s.temperature }));
      this.chart.data.datasets[0].data = temps;
      let hums: Point[] = [];
      if (meta.hasHumidity) {
        hums = samples.map((s): Point => ({ x: s.timestamp.getTime(), y: s.humidity ?? 0 }));
        this.chart.data.datasets[1].data = hums;
      }
      const shown = meta.hasHumidity ? { temp: this.showTemp, hum: this.showHum } : { temp: true, hum: false };
      setSeriesShown(this.chart, shown);
      // The overview draws the series shown (its own copy: decimation rewrites what it draws).
      this.points = shown.temp ? [...temps] : [...hums];
      const markers = samples
        .filter((s) => notes.has(s.index))
        .map((s) => ({ x: s.timestamp.getTime(), y: s.temperature, hum: s.humidity, label: notes.get(s.index)! }));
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
          (meta.hasHumidity ? `<td class="text-end">${(s.humidity ?? 0).toFixed(1)} %RH</td>` : '') +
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
    const r = await askWithInput(formatDateTime(s.timestamp), `Sample #${s.index}: ${s.temperature.toFixed(1)} °C${s.humidity !== null ? `, ${s.humidity.toFixed(1)} %RH` : ''}`, { label: 'Note', value: notes.get(s.index) ?? '' }, [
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

  private setCsvMode(mode: 'default' | 'custom') {
    this.csvMode = mode;
    localStorage.setItem('termiolog.csvMode', mode);
    $('dt-save-label').textContent = mode === 'custom' ? 'Save CSV (custom)' : 'Save CSV';
  }

  private openCsvDialog() {
    const preset = localStorage.getItem('termiolog.csvPreset');
    // A named preset opens with its own values (they may have changed since it was saved).
    const named = savedPreset();
    this.showCsvForm(named ?? this.csvFormat, preset === 'custom' || named ? preset! : (presetOf(this.csvFormat) ?? 'custom'));
    this.csvModal.show();
  }

  private readCsvForm(): CsvFormat {
    const v = (id: string) => $<HTMLSelectElement>(id).value;
    return {
      separator: v('csv-sep') === 'tab' ? '\t' : (v('csv-sep') as ',' | ';'),
      decimal: v('csv-dec') as '.' | ',',
      timestamps: v('csv-time') as 'iso' | 'spreadsheet',
      bom: $<HTMLInputElement>('csv-bom').checked,
      infoLines: $<HTMLInputElement>('csv-info').checked,
    };
  }

  /** Fill the dialog from a format and the preset it came from: fields, an example line, validity. */
  private showCsvForm(f: CsvFormat, preset: string) {
    $<HTMLSelectElement>('csv-preset').value = preset;
    $<HTMLSelectElement>('csv-sep').value = f.separator === '\t' ? 'tab' : f.separator;
    $<HTMLSelectElement>('csv-dec').value = f.decimal;
    $<HTMLSelectElement>('csv-time').value = f.timestamps;
    $<HTMLInputElement>('csv-bom').checked = f.bom;
    $<HTMLInputElement>('csv-info').checked = f.infoLines;
    const valid = isValidFormat(f);
    show('csv-invalid', !valid);
    $<HTMLButtonElement>('csv-save').disabled = !valid;
    const time = f.timestamps === 'iso' ? '2026-12-05T01:00:00' : '2026-12-05 01:00:00';
    const num = (v: string) => (f.decimal === ',' ? v.replace('.', ',') : v);
    const sep = f.separator === '\t' ? '→' : f.separator; // a visible stand-in for the tab
    $('csv-example').textContent =
      (f.infoLines ? '# Logger: …\n' : '') + ['Index', 'Timestamp', 'Temperature'].join(sep) + '\n' + ['1', time, num('21.5')].join(sep);
  }

  private async save(format: CsvFormat) {
    const loaded = this.shell.lastSamples;
    const samples = this.trimmed;
    if (!loaded || samples.length === 0) return;
    const measurement = this.nameInput.value.trim();
    const meta = { ...loaded.meta, start: samples[0].timestamp, measurement };
    const name = `${fileSafe(measurement || loaded.meta.loggerName || 'termiolog')}-${stamp(samples[0].timestamp)}-${stamp(samples[samples.length - 1].timestamp)}.csv`;
    if (await saveFile(name, writeCsv(meta, samples, loaded.notes, format), 'text/csv', 'CSV file')) {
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

/** The values of the preset last chosen in the dialog, or null when that was Custom (or none). */
function savedPreset(): CsvFormat | null {
  const name = localStorage.getItem('termiolog.csvPreset');
  return name && Object.hasOwn(CsvPresets, name) ? CsvPresets[name as keyof typeof CsvPresets] : null;
}

/** A CSV format saved in the browser under `key`, or null when there is none (or it is damaged). */
function loadCsvFormat(key: string): CsvFormat | null {
  try {
    const f = JSON.parse(localStorage.getItem(key) ?? 'null') as CsvFormat | null;
    if (f && [',', ';', '\t'].includes(f.separator) && ['.', ','].includes(f.decimal) && ['iso', 'spreadsheet'].includes(f.timestamps))
      return { ...f, bom: !!f.bom, infoLines: f.infoLines === true }; // settings from before the option: off
  } catch {
    // ignore a damaged setting
  }
  return null;
}

/** "one every 00:02:00, " from the loaded samples' own spacing (the most common gap), or "". */
/** The most common gap between samples, in seconds; 0 when there is none. */
function spacing(samples: { timestamp: Date }[]): number {
  const counts = new Map<number, number>();
  for (let i = 1; i < samples.length; i++) {
    const gap = Math.round((samples[i].timestamp.getTime() - samples[i - 1].timestamp.getTime()) / 1000);
    if (gap > 0) counts.set(gap, (counts.get(gap) ?? 0) + 1);
  }
  let best = 0;
  let most = 0;
  for (const [gap, n] of counts) if (n > most) [best, most] = [gap, n];
  return best;
}

/** The Data summary dialog: one labelled line each, skipping nulls. */
function showStats(rows: ([string, string] | null)[]) {
  $('dt-stats').replaceChildren(
    ...rows.filter((r): r is [string, string] => r !== null).flatMap(([label, value]) => {
      const dt = Object.assign(document.createElement('dt'), { className: 'col-sm-4 fw-normal text-body-secondary', textContent: label });
      const dd = Object.assign(document.createElement('dd'), { className: 'col-sm-8 mb-1', textContent: value });
      return [dt, dd];
    }),
  );
}
