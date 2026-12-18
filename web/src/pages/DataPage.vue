<script setup lang="ts">
// Download the stored samples (in a dialog with a progress bar), or open a saved CSV file (button
// or drop); then chart, trim the start and end, add notes at points in time, look through the
// table, and save as CSV. Samples with humidity (from a humidity model) chart it too; switches
// above the chart show and hide each series. No threshold lines: the logger keeps only the
// current ones. Samples from several recordings (a logger that keeps several) get a tab each, with
// its own trim and name (the measurement); Save writes them in one file, or one file per recording.
import type { Chart } from 'chart.js';
import { BButton, BDropdown, BDropdownItem, BFormInput, BFormRadioGroup, BInputGroup, BModal } from 'bootstrap-vue-next';
import { computed, onActivated, shallowRef, useTemplateRef, watch } from 'vue';
import { type CsvFormat, CsvPresets, DefaultCsvFormat, measurementFromFileName, noteKey, presetOf, readCsv, recordingRuns, writeCsv } from '../app/csv';
import { csvFileName, nearest, parseCsvFormat, type PresetName, presetValues, replaceText, sampleText, summaryRows, trimToTimes } from '../app/data-view';
import CsvFormatDialog from '../components/data/CsvFormatDialog.vue';
import DownloadDialog from '../components/data/DownloadDialog.vue';
import EraseButton from '../components/EraseButton.vue';
import NotesList from '../components/data/NotesList.vue';
import SamplesTable from '../components/data/SamplesTable.vue';
import InfoItem from '../components/InfoItem.vue';
import InfoList from '../components/InfoList.vue';
import OverviewChart from '../components/OverviewChart.vue';
import Panel from '../components/Panel.vue';
import SeriesToggles from '../components/SeriesToggles.vue';
import TimeChart from '../components/TimeChart.vue';
import { askWithInput, toast } from '../composables/notify';
import { usePage } from '../composables/page';
import { useSession } from '../composables/session';
import type { LoadedSamples } from '../composables/shell';
import { storedChoice, storedSwitch } from '../composables/stored';
import { saveFile } from '../files';
import { plural } from '../format';
import type { Sample } from '../hal/models';
import { formatDateTime } from '../hal/time';
import { type OverviewOptions, type Point, setAnnotations, setSeriesShown } from '../charts';

const { connected, features } = useSession();
// Trim and notes live only in this page until saved as CSV: leaving it keeps them.
const shell = usePage();
const loaded = shell.lastSamples;

/** Notes by noteKey; a new map on every change (also kept in the loaded samples). */
const notes = shallowRef<ReadonlyMap<string, string>>(new Map());
/** The file the samples came from, or a label (Live readings). */
const fileName = shallowRef<string | undefined>();
/** Trimmed range of the recording shown: positions in the loaded samples, inclusive. */
const from = shallowRef(0);
const to = shallowRef(0);
/** No trim or note changes since loading or the last save. */
const saved = shallowRef(true);
const measurement = shallowRef('');
const measurementPlaceholder = shallowRef('name');

const all = computed(() => loaded.value?.samples ?? []);
const trimmed = computed(() => all.value.slice(from.value, to.value + 1));
/** Decimals of the loaded temperatures. */
const decimals = computed(() => loaded.value?.meta.temperatureDecimals ?? 1);
const hasHumidity = computed(() => loaded.value?.meta.hasHumidity ?? false);

// --- Recordings: one tab each, with its own trim and measurement name --------------------------

/** Each recording's trim and name; the shown one's live in from, to and measurement until switching. */
interface RecordingView {
  from: number;
  to: number;
  measurement: string;
}
const runs = computed(() => recordingRuns(all.value));
const views = shallowRef<RecordingView[]>([]);
/** Position of the recording shown in runs. */
const current = shallowRef(0);
const run = computed(() => runs.value[current.value] ?? { recording: 1, first: 0, last: -1 });
const runSamples = computed(() => all.value.slice(run.value.first, run.value.last + 1));
const several = computed(() => runs.value.length > 1);

/** Every recording's view, the shown one with its current values. */
function allViews(): RecordingView[] {
  return views.value.map((v, i) => (i === current.value ? { from: from.value, to: to.value, measurement: measurement.value } : v));
}

function showRecording(i: number) {
  if (i === current.value) return;
  const next = allViews();
  views.value = next;
  current.value = i;
  ({ from: from.value, to: to.value, measurement: measurement.value } = next[i]);
  draw();
  showAll();
}

/** The tab's text: its name, or the start of the recording. */
const tabText = (i: number) => {
  const name = (i === current.value ? measurement.value : views.value[i]?.measurement)?.trim();
  return name || formatDateTime(all.value[runs.value[i].first].timestamp, false);
};

const trimmedAway = computed(() => from.value > run.value.first || to.value < run.value.last);
const anyTrimmed = () => allViews().some((v, i) => v.from > runs.value[i].first || v.to < runs.value[i].last);
const summary = computed(() => {
  if (!loaded.value)
    return connected.value
      ? 'Download from the logger, or open a saved CSV file (you can also drop it here).'
      : 'Open a saved CSV file (you can also drop it here). To download from the logger, connect it first.';
  if (trimmed.value.length > 0) return null;
  const source = fileName.value ? `${fileName.value}: ` : loaded.value.meta.loggerName ? `${loaded.value.meta.loggerName}: ` : '';
  return `${source}no samples stored.`;
});
const stats = computed(() =>
  loaded.value && trimmed.value.length
    ? summaryRows(loaded.value, trimmed.value, fileName.value, runSamples.value.length, several.value ? `${run.value.recording} of ${runs.value.length}` : undefined)
    : [],
);
const statsShown = shallowRef(false);

// --- Loading -------------------------------------------------------------------------------

const downloadDialog = useTemplateRef<InstanceType<typeof DownloadDialog>>('downloadDialog');

function hasUnsavedEdits() {
  return !!loaded.value && (notes.value.size > 0 || anyTrimmed()) && !saved.value;
}

/** Asked whenever samples are loaded here: new ones replace them (and any unsaved trim and notes). */
async function confirmReplace(): Promise<boolean> {
  if (!loaded.value) return true;
  const r = await askWithInput('Replace the samples shown?', replaceText(loaded.value.samples.length, hasUnsavedEdits()), null, [
    { label: 'Replace', variant: 'outline-danger' },
    { label: 'Cancel', variant: 'outline-secondary' },
  ]);
  return r.button === 0;
}

/** A new chart for each set of samples (the old one is dropped with its zoom). */
const chartKey = shallowRef(0);

function showSamples(l: LoadedSamples, name?: string) {
  loaded.value = l;
  fileName.value = name;
  notes.value = l.notes;
  // Empty by default: Save names the file after the logger then, so the placeholder shows it.
  // A CSV file gives its measurement, or the name its file was saved under.
  const fromFile = l.source === 'file';
  const first = l.meta.measurement || (fromFile && name && measurementFromFileName(name)) || '';
  measurementPlaceholder.value = fromFile || !l.meta.loggerName ? 'name' : l.meta.loggerName;
  // Each recording untrimmed; a file's measurement names the first (the others start unnamed).
  views.value = recordingRuns(l.samples).map((r, i) => ({ from: r.first, to: r.last, measurement: i === 0 ? first : '' }));
  current.value = 0;
  measurement.value = first;
  saved.value = true;
  chart.value = null;
  chartKey.value++;
  setTrim(run.value.first, run.value.last);
}

async function download(partial: boolean) {
  if (!(await confirmReplace())) return;
  const l = await downloadDialog.value!.run(partial);
  if (!l) return;
  showSamples(l);
  toast(`${plural(l.samples.length, 'sample')} downloaded.`, 'success');
}

async function openFile(file: File) {
  if (!(await confirmReplace())) return;
  const { meta, samples, notes: n } = readCsv(await file.text());
  showSamples({ samples, meta, thresholds: null, source: 'file', notes: n }, file.name);
}

function fileChosen(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void shell.guard(openFile(file));
}

const dragging = shallowRef(false);
function dropped(e: DragEvent) {
  dragging.value = false;
  const file = e.dataTransfer?.files[0];
  if (file) void shell.guard(openFile(file));
}

/** Samples handed over by another page (Live's Open in Data). */
async function takeIncoming() {
  const incoming = shell.incoming.value;
  if (!incoming) return;
  shell.incoming.value = null;
  if (await confirmReplace()) showSamples(incoming.loaded, incoming.label);
}
onActivated(() => void shell.guard(takeIncoming()));

// --- The chart -----------------------------------------------------------------------------

const showTemp = storedSwitch('termiolog.dataTemp', true);
const showHum = storedSwitch('termiolog.dataHum', true);
if (!showTemp.value && !showHum.value) showTemp.value = true;

const chart = shallowRef<Chart | null>(null);
const overview = useTemplateRef<InstanceType<typeof OverviewChart>>('overview');
const zoomed = shallowRef(false);
/** Points of the trimmed range, for the overview: of the series shown (its own copy: decimation
 * rewrites what the chart draws). */
let overviewPoints: Point[] = [];

/** Chart and overview for the trimmed range: the series shown, and the notes as markers. */
function draw() {
  const c = chart.value;
  if (!c) return;
  const samples = trimmed.value;
  const temps = samples.map((s): Point => ({ x: s.timestamp.getTime(), y: s.temperature }));
  c.data.datasets[0].data = temps;
  let hums: Point[] = [];
  if (hasHumidity.value) {
    hums = samples.map((s): Point => ({ x: s.timestamp.getTime(), y: s.humidity ?? 0 }));
    c.data.datasets[1].data = hums;
  }
  const shown = hasHumidity.value ? { temp: showTemp.value, hum: showHum.value } : { temp: true, hum: false };
  setSeriesShown(c, shown);
  overviewPoints = shown.temp ? [...temps] : [...hums];
  const markers = samples
    .filter((s) => notes.value.has(noteKey(s)))
    .map((s) => ({ x: s.timestamp.getTime(), y: s.temperature, hum: s.humidity, label: notes.value.get(noteKey(s))! }));
  setAnnotations(c, null, markers); // no thresholds: see DownloadDialog
  overview.value?.sync();
}
watch([showTemp, showHum, notes], draw);

function chartReady(c: Chart) {
  chart.value = c;
  // A click on the chart: add a note at the nearest sample, or trim there.
  c.options.onClick = (e) => {
    if (e.x === null || e.x === undefined) return;
    const x = c.scales.x.getValueForPixel(e.x);
    if (x !== undefined) void shell.guard(clickedAt(x));
  };
  draw();
  showAll();
}

/** The whole (trimmed) range in the chart: Show all, or a double-click on the overview. */
function showAll() {
  chart.value?.resetZoom('none');
  overview.value?.sync();
  zoomed.value = false;
}

function onZoom() {
  zoomed.value = true;
  overview.value?.sync();
}

const overviewOptions: OverviewOptions = {
  points: () => overviewPoints,
  shown: () => ({ min: chart.value?.scales.x.min ?? 0, max: chart.value?.scales.x.max ?? 0 }),
  setRange: (min, max) => {
    chart.value?.zoomScale('x', { min, max }, 'none');
    zoomed.value = true;
  },
  reset: showAll,
};

// --- Trim and notes ------------------------------------------------------------------------

/** Within the recording shown. */
function setTrim(f: number, t: number) {
  from.value = Math.max(run.value.first, f);
  to.value = Math.max(from.value, Math.min(run.value.last, t));
  draw();
  showAll(); // a new range starts unzoomed
}

/** Keep only the samples inside the range the chart shows. */
function trimToShown() {
  const c = chart.value;
  if (!c || !all.value.length) return;
  const [f, t] = trimToTimes(all.value, from.value, to.value, c.scales.x.min, c.scales.x.max);
  saved.value = false;
  setTrim(f, t);
}

function undoTrim() {
  setTrim(run.value.first, run.value.last);
}

/** An empty note removes it. */
function setNote(s: Sample, text: string) {
  const next = new Map(notes.value);
  if (text) next.set(noteKey(s), text);
  else next.delete(noteKey(s));
  notes.value = next;
  if (loaded.value) loaded.value.notes = next;
  saved.value = false;
}

async function clickedAt(x: number) {
  const pos = nearest(all.value, x, from.value, to.value);
  const s = all.value[pos];
  const existing = notes.value.get(noteKey(s)) ?? '';
  const r = await askWithInput(formatDateTime(s.timestamp), sampleText(s, decimals.value), { label: 'Note', value: existing, placeholder: 'e.g. door opened' }, [
    { label: existing ? 'Save note' : 'Add note' },
    { label: 'Trim start here', variant: 'outline-secondary' },
    { label: 'Trim end here', variant: 'outline-secondary' },
    { label: 'Cancel', variant: 'outline-secondary' },
  ]);
  if (r.button === 0) setNote(s, r.value);
  else if (r.button === 1) setTrim(pos, to.value);
  else if (r.button === 2) setTrim(from.value, pos);
  if (r.button === 1 || r.button === 2) saved.value = false;
}

async function editNote(s: Sample) {
  const r = await askWithInput(formatDateTime(s.timestamp), sampleText(s, decimals.value), { label: 'Note', value: notes.value.get(noteKey(s)) ?? '' }, [
    { label: 'Save note' },
    { label: 'Cancel', variant: 'outline-secondary' },
  ]);
  if (r.button === 0) setNote(s, r.value);
}

function removeNote(key: string) {
  const next = new Map(notes.value);
  next.delete(key);
  notes.value = next;
  if (loaded.value) loaded.value.notes = next;
  saved.value = false;
}

// --- Saving --------------------------------------------------------------------------------

/** How the main Save CSV button saves: the default format, or the custom one last chosen. */
const csvMode = storedChoice('termiolog.csvMode', 'default', ['default', 'custom'] as const);
let csvFormat: CsvFormat =
  presetValues(localStorage.getItem('termiolog.csvPreset')) ?? parseCsvFormat(localStorage.getItem('termiolog.csvFormat')) ?? CsvPresets['excel-comma'];
const csvDialog = useTemplateRef<InstanceType<typeof CsvFormatDialog>>('csvDialog');

/** With several recordings: all in one file (with a Recording column), or one file each. */
const saveMode = storedChoice('termiolog.saveMode', 'one', ['one', 'each'] as const);
const saveModeOptions = [
  { value: 'one', text: 'One file' },
  { value: 'each', text: 'File per recording' },
];

async function save(format: CsvFormat) {
  const l = loaded.value;
  if (!l || trimmed.value.length === 0) return;
  // Each recording's trimmed samples and name; an unnamed one is named by its start in the file name.
  const parts = allViews().map((v, i) => ({ recording: runs.value[i].recording, samples: all.value.slice(v.from, v.to + 1), name: v.measurement.trim() }));
  const write = (name: string, samples: Sample[], intervalSeconds = l.meta.intervalSeconds) =>
    saveFile(
      csvFileName(name, l.meta.loggerName, samples),
      writeCsv({ ...l.meta, start: samples[0].timestamp, measurement: name, intervalSeconds }, samples, notes.value, format),
      'text/csv',
      'CSV file',
    );
  if (parts.length === 1 || saveMode.value === 'one') {
    const samples = parts.flatMap((p) => p.samples);
    const name = [...new Set(parts.map((p) => p.name).filter((n) => n))].join(', ');
    if (await write(name, samples)) {
      saved.value = true;
      toast(`Saved ${plural(samples.length, 'sample')}.`, 'success');
    }
    return;
  }
  // One file each, one after another (each asks where to save, where the browser asks).
  let files = 0;
  let count = 0;
  for (const p of parts) {
    const interval = l.recordings?.find((r) => r.number === p.recording)?.intervalSeconds;
    if (!(await write(p.name, p.samples, interval))) break;
    files++;
    count += p.samples.length;
  }
  if (files === parts.length) {
    saved.value = true;
    toast(`Saved ${plural(files, 'file')}, ${plural(count, 'sample')}.`, 'success');
  } else if (files > 0) toast(`Saved ${files} of ${plural(parts.length, 'file')}; the rest were not saved.`, 'warning');
}

const saveAsChosen = () => shell.act(() => save(csvMode.value === 'custom' ? csvFormat : DefaultCsvFormat));

async function saveDefault() {
  await shell.act(() => save(DefaultCsvFormat));
  csvMode.value = 'default';
}

/** A named preset opens with its own values (they may have changed since it was saved). */
function openCsvDialog() {
  const preset = localStorage.getItem('termiolog.csvPreset');
  const named = presetValues(preset);
  csvDialog.value!.open(named ?? csvFormat, preset === 'custom' || named ? (preset as PresetName) : (presetOf(csvFormat) ?? 'custom'));
}

async function saveCustom(format: CsvFormat, preset: PresetName) {
  csvFormat = format;
  localStorage.setItem('termiolog.csvFormat', JSON.stringify(format));
  localStorage.setItem('termiolog.csvPreset', preset);
  csvMode.value = 'custom';
  await shell.act(() => save(format));
}
</script>

<template>
  <Panel
    title="Samples"
    :class="{ 'border-primary': dragging }"
    @dragover.prevent="dragging = true"
    @dragleave="dragging = false"
    @drop.prevent="dropped"
  >
    <template #help>
      <ul class="ps-3 mb-0">
        <li><strong>Zoom:</strong> drag across the chart.</li>
        <li><strong>Small chart:</strong> the whole recording. Drag its box to move it, its edges to resize.</li>
        <li><strong>Everything:</strong> <em>Show all</em>, or double-click the small chart.</li>
        <li><strong>Click the chart:</strong> add a note at that time, or trim the start or end there.</li>
        <li><strong>Trim to selection:</strong> keeps just the range shown.</li>
        <li><strong>Save CSV:</strong> the trimmed range, with the notes in a <em>Note</em> column.</li>
        <li>
          <strong>Several recordings:</strong> a tab each, with its own trim and measurement name. Save them in one file (with a <em>Recording</em> column)
          or one file per recording (named by its measurement, or by its start).
        </li>
      </ul>
    </template>
    <template #actions>
      <!-- The wrapper shows why while the button is disabled (a disabled button gets no hover). -->
      <span class="d-inline-block" :title="connected ? '' : 'Connect the logger to download from it.'">
        <!-- Partial download only where the logger can read part of its memory (partialDownload). -->
        <BButton v-if="connected && !features?.partialDownload" size="sm" variant="primary" :disabled="shell.busy.value" @click="shell.act(() => download(false))"
          ><i class="bi bi-download"></i> Download from logger</BButton
        >
        <BDropdown
          v-else
          split
          size="sm"
          variant="primary"
          split-variant="primary"
          :disabled="!connected || shell.busy.value"
          toggle-text="More ways to download"
          @split-click="shell.act(() => download(false))"
        >
          <template #button-content><i class="bi bi-download"></i> Download from logger</template>
          <BDropdownItem @click="shell.act(() => download(true))">Partial download…</BDropdownItem>
        </BDropdown>
      </span>
      <label class="btn btn-sm btn-outline-secondary mb-0"
        ><i class="bi bi-folder2-open"></i> Open CSV…<input type="file" accept=".csv,text/csv" class="d-none" @change="fileChosen"
      /></label>
      <!-- On a logger that can erase its memory; offers to download first when samples are stored. -->
      <EraseButton v-if="connected && features?.erase" size="sm" :download-first="() => download(false)" />
    </template>

    <!-- Several recordings: one tab each (stock Bootstrap tabs, as buttons). -->
    <ul v-if="several" class="nav nav-tabs mb-3" aria-label="Recordings">
      <li v-for="(r, i) in runs" :key="r.recording" class="nav-item">
        <button type="button" class="nav-link" :class="{ active: i === current }" :aria-current="i === current ? 'true' : undefined" @click="showRecording(i)">
          Recording {{ r.recording }} <small class="text-body-secondary">{{ tabText(i) }}</small>
        </button>
      </li>
    </ul>

    <div class="d-flex flex-wrap gap-2 align-items-center mb-3">
      <BButton size="sm" variant="outline-secondary" :disabled="!zoomed" title="Keep only the range shown in the chart" @click="trimToShown"
        ><i class="bi bi-scissors"></i> Trim to selection</BButton
      >
      <BButton v-if="trimmedAway" size="sm" variant="outline-secondary" @click="undoTrim"><i class="bi bi-arrow-counterclockwise"></i> Undo trim</BButton>
      <BButton size="sm" variant="outline-secondary" :disabled="!zoomed" @click="showAll"><i class="bi bi-arrows-angle-expand"></i> Show all</BButton>
      <BButton size="sm" variant="outline-secondary" :disabled="trimmed.length === 0" @click="statsShown = true"
        ><i class="bi bi-card-list"></i> Data summary</BButton
      >
      <BFormRadioGroup
        v-if="several"
        v-model="saveMode"
        :options="saveModeOptions"
        buttons
        button-variant="outline-secondary"
        size="sm"
        class="ms-auto"
        aria-label="Save as"
      />
      <BInputGroup size="sm" prepend="Measurement" class="flex-nowrap" :class="{ 'ms-auto': !several }" style="width: 27rem">
        <BFormInput v-model="measurement" :placeholder="measurementPlaceholder" aria-label="Measurement" />
        <BDropdown
          split
          size="sm"
          variant="primary"
          split-variant="primary"
          placement="bottom-end"
          :disabled="trimmed.length === 0"
          toggle-text="More ways to save"
          @split-click="saveAsChosen"
        >
          <template #button-content><i class="bi bi-filetype-csv"></i> {{ csvMode === 'custom' ? 'Save CSV (custom)' : 'Save CSV' }}</template>
          <BDropdownItem @click="saveDefault">Default</BDropdownItem>
          <BDropdownItem @click="openCsvDialog">Custom…</BDropdownItem>
        </BDropdown>
      </BInputGroup>
    </div>

    <p v-if="summary" :class="loaded ? 'text-warning' : 'text-body-secondary'">{{ summary }}</p>
    <div v-if="loaded && trimmed.length > 0">
      <TimeChart :key="chartKey" :humidity="hasHumidity" decimate :height="360" @ready="chartReady" @zoom="onZoom">
        <template #controls>
          <SeriesToggles v-model:temp="showTemp" v-model:hum="showHum" :has-humidity="hasHumidity" class="ms-auto" />
        </template>
      </TimeChart>
      <OverviewChart
        :key="chartKey"
        ref="overview"
        :options="overviewOptions"
        title="Whole recording: drag the box to move, its edges to resize, double-click for everything"
      />
    </div>
    <div v-if="loaded && runSamples.length > 0" class="mt-3">
      <NotesList :decimals="decimals" :samples="runSamples" :notes="notes" :from="from - run.first" :to="to - run.first" @edit="(s) => void shell.guard(editNote(s))" @remove="removeNote" />
    </div>
    <SamplesTable v-if="trimmed.length > 0" :decimals="decimals" :samples="trimmed" :notes="notes" :has-humidity="hasHumidity" />
  </Panel>

  <DownloadDialog ref="downloadDialog" />
  <CsvFormatDialog ref="csvDialog" @save="saveCustom" />
  <BModal v-model="statsShown" title="Data summary" title-tag="h2" title-class="fs-5" centered no-footer>
    <InfoList>
      <InfoItem v-for="[label, value] in stats" :key="label" :label="label">{{ value }}</InfoItem>
    </InfoList>
  </BModal>
</template>
