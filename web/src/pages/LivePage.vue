<script setup lang="ts">
// The live reading (a chart point per measurement the logger makes), a chart of the readings
// since the page opened, and the alarm thresholds (locked while recording, as in the vendor app).
// Humidity models show humidity too: in the reading, as a second line, and with its thresholds.
// A logger whose display keeps a MIN / MAX (displayMinMax feature) shows them beside the min and
// max seen since the page opened.
//
// Chart span: a fixed span (1 min … 6 h) always spans edge to edge and ends now, so with less
// data the line fills in from the right; Dynamic runs from the first reading to now.
import type { Chart } from 'chart.js';
import { BButton, BFormSelect } from 'bootstrap-vue-next';
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, shallowRef, useTemplateRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { liveSamples, MaxPoints, type Point, type Seen, seenNothing, seenWith } from '../app/live-readings';
import { type CountdownState, nextMeasurement } from '../app/measurement';
import AlarmStatus from '../components/AlarmStatus.vue';
import BusyButton from '../components/BusyButton.vue';
import InfoGroup from '../components/InfoGroup.vue';
import InfoItem from '../components/InfoItem.vue';
import InfoList from '../components/InfoList.vue';
import OverviewChart from '../components/OverviewChart.vue';
import Panel from '../components/Panel.vue';
import ReadingDisplay from '../components/ReadingDisplay.vue';
import SeriesToggles from '../components/SeriesToggles.vue';
import ThresholdsPanel from '../components/live/ThresholdsPanel.vue';
import TimeChart from '../components/TimeChart.vue';
import { useLoggerActions } from '../composables/actions';
import { toast } from '../composables/notify';
import { usePage } from '../composables/page';
import { TickMs } from '../composables/shell';
import { useSession } from '../composables/session';
import { storedChoice, storedSwitch } from '../composables/stored';
import { hum, temp as fixedTemp, temperatureDecimals } from '../format';
import type { LiveReading, MinMaxValues, Thresholds } from '../hal/models';
import { readLoggingConfig } from '../hal/settings';
import { formatDuration, formatTime, formatTimeSpan, naiveNow, toNaive } from '../hal/time';
import { type OverviewOptions, setSeriesShown, setThresholdLines } from '../charts';

const { session, mode, info, live, profile } = useSession();
const router = useRouter();
const actions = useLoggerActions();

const thresholds = shallowRef<Thresholds | null>(null);
const hasHumidity = shallowRef(false);
const locked = shallowRef(false);
/** The logger's recording interval, for its countdown to the next measurement. */
let intervalSeconds = 60;
/** Recording at the last read: when one starts, the interval is read anew (it may have been changed on another page). */
let wasLogging = false;
/** Another logger may be connected while this page is hidden: load before reading on. */
let needLoad = true;
/** This page is the one shown; hidden, it goes on collecting readings without drawing them. */
let shown = false;
/** The logger's countdown to its next measurement, as of the last refresh; null if unknown. */
let countdown: CountdownState | null = null;
/** How often the live value changes (the profile's liveRefreshSeconds), in ms. */
const rateMs = shallowRef(1000);
/** The logger counts down to its measurements (Modbus); without, the page reads at a chosen rate. */
const hasCountdown = shallowRef(true);
/** It measures at the same rate while recording. */
const steady = shallowRef(false);
/** When this page last read the logger (Date.now() ms); 0: read at the next tick. */
let readAt = 0;
/** Read this long after the time the countdown gives (ms), and again each RetryMs until it has measured. */
const AfterMeasurementMs = 1000;
const RetryMs = 1000;

/** Without a countdown: how often to read, 'device' = the logger's own rate. */
const ReadEvery = ['device', '1000', '2000', '5000', '10000', '30000', '60000'] as const;
const readEvery = storedChoice('termiolog.liveReadEvery', 'device', ReadEvery);
const readEveryMenu = computed(() => [
  { value: 'device', text: `Logger's rate (${formatSeconds(rateMs.value)})` },
  ...ReadEvery.slice(1).map((v) => ({ value: v, text: formatSeconds(Number(v)) })),
]);
function formatSeconds(ms: number) {
  return ms < 60_000 ? `${ms / 1000} s` : `${ms / 60_000} min`;
}

const reading = shallowRef<LiveReading | null>(null);
/** What the logger's display shows as MIN / MAX; null without the feature or before the first read. */
const display = shallowRef<MinMaxValues | null>(null);
const seenTemp = shallowRef<Seen>(seenNothing());
const seenHum = shallowRef<Seen>(seenNothing());
/** When the first of them came: the page may be open long before a logger is connected. */
const seenSince = shallowRef(Date.now());
/** When the last point on the chart was measured. */
const updated = shallowRef<number | null>(null);
/** The wall clock, ticking once a second just after each second begins. */
const now = shallowRef(Date.now());

/** Time left to the logger's next measurement, and how long readings have been logged: from one
 * reading of the clock in whole seconds, so they change together. */
const nextText = computed(() => {
  const naiveNowMs = toNaive(new Date(now.value)).getTime();
  return countdownLeft.value === null ? '–' : formatTimeSpan(Math.max(0, Math.round((countdownLeft.value - naiveNowMs) / 1000)));
});
const countdownLeft = shallowRef<number | null>(null);
const loggedFor = computed(() =>
  seenTemp.value.min === null ? '–' : formatDuration(Math.floor(now.value / 1000) - Math.floor(seenSince.value / 1000)),
);

// --- The chart ---------------------------------------------------------------------------

const Spans = ['60', '300', '600', '1800', '3600', '10800', '21600', '0'] as const;
const spanOptions = [
  { value: '60', text: '1 min' },
  { value: '300', text: '5 min' },
  { value: '600', text: '10 min' },
  { value: '1800', text: '30 min' },
  { value: '3600', text: '1 h' },
  { value: '10800', text: '3 h' },
  { value: '21600', text: '6 h' },
  { value: '0', text: 'Dynamic (all)' },
];
/** Chart span in seconds; '0' = Dynamic. */
const span = storedChoice('termiolog.liveSpan', '600', Spans);
const spanSeconds = computed(() => Number(span.value));
/** Zoomed or resized to a width the menu has no entry for: the menu shows "Custom" until Show all. */
const custom = shallowRef(false);
const spanShown = computed({
  get: () => (custom.value ? 'custom' : span.value),
  set: (v: string) => {
    if (v === 'custom') return;
    span.value = v as (typeof Spans)[number];
    resetZoom();
  },
});
const spanMenu = computed(() => (custom.value ? [...spanOptions, { value: 'custom', text: 'Custom', disabled: true }] : spanOptions));

/** Off by default: on a wide axis the two threshold labels overlap. */
const showThresholds = storedSwitch('termiolog.thresholds', false);
const showTemp = storedSwitch('termiolog.liveTemp', true);
const showHum = storedSwitch('termiolog.liveHum', true);
if (!showTemp.value && !showHum.value) showTemp.value = true;

const chart = shallowRef<Chart | null>(null);
const overview = useTemplateRef<InstanceType<typeof OverviewChart>>('overview');
/** Zoomed by dragging, or the overview box moved back: the axis stays put until Show all. */
const zoomed = shallowRef(false);
/** Width the overview box was given while following the latest readings; null = the span. */
let followWidth: number | null = null;
const followCustom = shallowRef(false);
let resettingZoom = false;

function points(i = 0): Point[] {
  return (chart.value?.data.datasets[i]?.data as Point[] | undefined) ?? [];
}

/**
 * Following: a fixed span ends now ([now − span, now], filling from the right while there are
 * fewer readings); Dynamic runs from the first reading to now. Zoomed or moved in the overview:
 * the range stays where the user put it until Show all.
 */
function updateAxis() {
  const c = chart.value;
  if (!c) return;
  if (!zoomed.value) {
    const t = naiveNow().getTime();
    const first = points()[0]?.x ?? t;
    const x = c.options.scales!.x!;
    x.max = t;
    x.min = followWidth !== null ? t - followWidth : spanSeconds.value > 0 ? t - spanSeconds.value * 1000 : Math.min(first, t - 10_000);
  }
  c.update('none');
  overview.value?.sync();
}

/** The switches above the chart: which series it shows, and the threshold lines of those. */
function applyChartView() {
  const c = chart.value;
  if (!c) return;
  setSeriesShown(c, hasHumidity.value ? { temp: showTemp.value, hum: showHum.value } : { temp: true, hum: false });
  setThresholdLines(c, showThresholds.value ? thresholds.value : null);
  overview.value?.sync();
}
watch([showTemp, showHum, showThresholds, thresholds], applyChartView);

function chartReady(c: Chart) {
  chart.value = c;
  applyChartView();
  updateAxis();
}

function onZoom() {
  if (resettingZoom) return; // the plugin reports its own reset as a zoom
  zoomed.value = true;
  custom.value = true;
}

function resetZoom() {
  followWidth = null;
  followCustom.value = false;
  custom.value = false;
  zoomed.value = false;
  resettingZoom = true;
  try {
    chart.value?.resetZoom('none');
  } finally {
    resettingZoom = false;
  }
  updateAxis();
}

const overviewOptions: OverviewOptions = {
  // The series shown: humidity when temperature is switched off.
  points: () => points(hasHumidity.value && !showTemp.value ? 1 : 0),
  extent: () => {
    const first = points()[0]?.x;
    if (first === undefined) return null;
    const t = naiveNow().getTime();
    // Room for the fixed span even before there are that many readings.
    return { min: Math.min(first, spanSeconds.value > 0 ? t - spanSeconds.value * 1000 : first), max: t };
  },
  shown: () => {
    const x = chart.value?.options.scales?.x;
    return { min: (x?.min as number) ?? 0, max: (x?.max as number) ?? 0 };
  },
  setRange: (min, max, how) => {
    const c = chart.value;
    if (!c) return;
    if (how !== 'move') custom.value = true;
    // The box's right edge at the end (moved or resized there): keep following the latest
    // readings with that width.
    if (max >= naiveNow().getTime() - 1500) {
      followWidth = max - min;
      followCustom.value = true;
      zoomed.value = false;
      updateAxis();
      return;
    }
    c.options.scales!.x!.min = min;
    c.options.scales!.x!.max = max;
    zoomed.value = true;
    c.update('none');
  },
  reset: resetZoom,
};

function resetSeries() {
  seenTemp.value = seenNothing();
  seenHum.value = seenNothing();
  seenSince.value = Date.now();
  updated.value = null;
  countdown = null;
  countdownLeft.value = null;
  readAt = 0;
  chart.value?.data.datasets.forEach((d) => (d.data = []));
  resetZoom();
}

/** Hand the readings to the Data page as samples, to trim, add notes and save as CSV. */
function openInData() {
  const loaded = liveSamples(points(0), points(1), info.value, hasHumidity.value, temperatureDecimals(profile.value));
  if (!loaded) {
    toast('No readings yet.', 'warning');
    return;
  }
  shell.incoming.value = { loaded, label: 'Live readings' };
  void router.push({ name: 'data' });
}

// --- Reading the logger --------------------------------------------------------------------

async function load() {
  const r = await session.run(async (d) => ({
    thresholds: await d.readThresholds(),
    config: await readLoggingConfig(d),
    hasHum: d.info.hasHumidity,
    rate: d.profile.liveRefreshSeconds,
    countdown: d.measurementCountdown !== null,
    steady: d.measurementCountdown?.steady ?? false,
  }));
  rateMs.value = r.rate * 1000;
  hasCountdown.value = r.countdown;
  steady.value = r.steady;
  thresholds.value = r.thresholds;
  shell.thresholds.value = r.thresholds;
  intervalSeconds = r.config.intervalSeconds;
  hasHumidity.value = r.hasHum;
  locked.value = r.config.isLogging;
  wasLogging = r.config.isLogging;
  needLoad = false;
  await poll();
}

/**
 * Read the live values and the logger's countdown to its next measurement. It measures only now
 * and then, so most refreshes bring the same reading: the chart gets a point only for a new
 * measurement, at the time it was made (app/measurement.ts). Without a countdown, every refresh
 * adds a point.
 */
async function poll() {
  readAt = Date.now();
  const r = await session.readLive();
  if (r.isLogging && !wasLogging) intervalSeconds = await session.run((d) => d.readInterval());
  wasLogging = r.isLogging;
  const { left, minMax } = await session.run(async (d) => ({
    left: d.measurementCountdown ? await d.measurementCountdown.secondsToNext(r.isLogging, intervalSeconds) : null,
    minMax: d.displayMinMax ? await d.displayMinMax.read() : null,
  }));
  display.value = minMax;
  const { state, measuredAt } = nextMeasurement(countdown, left, naiveNow().getTime());
  countdown = state;
  countdownLeft.value = state?.nextAt ?? null;
  showLive(r, measuredAt);
}

function showLive(r: LiveReading, measuredAt: number | null) {
  reading.value = r;
  if (seenTemp.value.min === null) seenSince.value = Date.now();
  seenTemp.value = seenWith(seenTemp.value, r.temperature);
  if (r.humidity !== null) seenHum.value = seenWith(seenHum.value, r.humidity);
  const c = chart.value;
  if (measuredAt !== null && c) {
    updated.value = measuredAt;
    const push = (i: number, y: number) => {
      const data = c.data.datasets[i].data as Point[];
      data.push({ x: measuredAt, y });
      if (data.length > MaxPoints) data.splice(0, data.length - MaxPoints);
    };
    push(0, r.temperature);
    if (r.humidity !== null && c.data.datasets[1]) push(1, r.humidity);
  }
  if (shown) updateAxis();
}

/**
 * Read at the logger's own rate, not every second. With a countdown: just after the measurement
 * it gives, then each second until the countdown shows the logger has measured (the reading is
 * dated by the countdown, its next one too); at the latest every 2 × liveRefreshSeconds, should
 * the countdown be off (e.g. the clock was set). Without: every liveRefreshSeconds, or the rate
 * chosen in the Reading panel. The clocks on the page tick every second regardless.
 */
function refreshDue(): boolean {
  if (readAt === 0) return true;
  const since = Date.now() - readAt + TickMs / 2;
  if (!hasCountdown.value) return since >= (readEvery.value === 'device' ? rateMs.value : Number(readEvery.value));
  if (since >= 2 * rateMs.value) return true;
  return countdown !== null && since >= RetryMs && naiveNow().getTime() >= countdown.nextAt + AfterMeasurementMs;
}

// Alarms, recording state and battery follow the status strip's reading, every second.
watch(live, (r) => {
  if (r) reading.value = r;
});

const shell = usePage({ load, refresh: poll, refreshDue, background: () => (needLoad ? load() : poll()), dirty: computed(() => thresholdsPanel.value?.dirty ?? false), revert: () => thresholdsPanel.value?.revert() });
const thresholdsPanel = useTemplateRef<InstanceType<typeof ThresholdsPanel>>('thresholdsPanel');
const reload = () => void shell.guard(load());

async function resetAlarms() {
  await actions.resetAlarms();
  await poll();
}

// --- Clocks and lifetime ---------------------------------------------------------------------

let ticker: ReturnType<typeof setTimeout> | undefined;
/** Once a second, just after the wall clock's second begins, so the panel's clocks flip on it. */
function tick() {
  now.value = Date.now();
  updateAxis();
  clearTimeout(ticker);
  ticker = setTimeout(tick, 1000 - (Date.now() % 1000) + 20);
}
onActivated(() => {
  shown = true;
  tick();
});
onDeactivated(() => {
  shown = false;
  clearTimeout(ticker);
});
onUnmounted(() => clearTimeout(ticker));

// Disconnected, or a page restored from the browser's back/forward cache: a fresh series.
watch(mode, (m) => {
  if (m !== 'none') return;
  needLoad = true;
  resetSeries();
});
const pageShow = (e: PageTransitionEvent) => {
  if (e.persisted) resetSeries();
};
onMounted(() => window.addEventListener('pageshow', pageShow));
onUnmounted(() => window.removeEventListener('pageshow', pageShow));

const temp = (v: number) => fixedTemp(v, temperatureDecimals(profile.value));
const seenText = (s: Seen, f: (v: number) => string) => (s.min === null ? ['–', '–'] : [f(s.min), f(s.max!)]);
</script>

<template>
  <div class="row g-3">
    <div class="col-xl-4">
      <Panel title="Reading" help-title="How the reading updates" class="h-100">
        <template #help>
          <ul class="ps-3 mb-0">
            <li v-if="steady">The logger measures every {{ formatSeconds(rateMs) }}, recording or not.</li>
            <template v-else-if="hasCountdown">
              <li><strong>Not recording:</strong> the logger measures every 30 s.</li>
              <li><strong>Recording:</strong> every 15 s; at an interval of 30 s or less, only when it saves a sample.</li>
            </template>
            <li v-if="hasCountdown">The page reads the logger just after each measurement; a new point appears for each.</li>
            <li v-else>The page reads the logger at its own rate, or as chosen under <em>Read every</em>: a new point each time.</li>
            <li v-if="hasCountdown"><em>Updated</em>: when that reading was measured.<br /><em>Next update</em>: the logger's countdown to the next one.</li>
            <li v-else><em>Updated</em>: when that reading was read.</li>
            <li><em>Min</em> / <em>Max</em>: seen since this page opened. <em>Display MIN</em> / <em>MAX</em> (some loggers): what the logger's own display shows.</li>
          </ul>
        </template>
        <ReadingDisplay :reading="reading" :thresholds="thresholds" />
        <InfoList narrow class="mt-3">
          <InfoItem v-if="!hasCountdown" label="Read every"
            ><BFormSelect id="live-read-every" v-model="readEvery" :options="readEveryMenu" size="sm" class="w-auto" aria-label="Read every"
          /></InfoItem>
          <InfoItem label="Alarms" mono><AlarmStatus v-if="reading" :alarms="reading.alarms" /><template v-else>–</template></InfoItem>
          <InfoGroup label="Temperature" />
          <InfoItem label="Min" mono indent>{{ seenText(seenTemp, temp)[0] }}</InfoItem>
          <InfoItem label="Max" mono indent>{{ seenText(seenTemp, temp)[1] }}</InfoItem>
          <template v-if="display">
            <InfoItem label="Display MIN" mono indent>{{ temp(display.tempMin) }}</InfoItem>
            <InfoItem label="Display MAX" mono indent>{{ temp(display.tempMax) }}</InfoItem>
          </template>
          <template v-if="hasHumidity">
            <InfoGroup label="Humidity" />
            <InfoItem label="Min" mono indent>{{ seenText(seenHum, hum)[0] }}</InfoItem>
            <InfoItem label="Max" mono indent>{{ seenText(seenHum, hum)[1] }}</InfoItem>
            <template v-if="display && display.humMin !== null && display.humMax !== null">
              <InfoItem label="Display MIN" mono indent>{{ hum(display.humMin) }}</InfoItem>
              <InfoItem label="Display MAX" mono indent>{{ hum(display.humMax) }}</InfoItem>
            </template>
          </template>
          <InfoItem label="Logged for" mono>{{ loggedFor }}</InfoItem>
          <InfoItem label="Updated" mono>{{ updated === null ? '–' : formatTime(new Date(updated)) }}</InfoItem>
          <InfoItem v-if="hasCountdown" label="Next update" mono>{{ nextText }}</InfoItem>
        </InfoList>
        <BusyButton variant="outline-secondary" size="sm" class="mt-2" :action="resetAlarms"><i class="bi bi-bell-slash"></i> Reset alarms</BusyButton>
      </Panel>
    </div>
    <div class="col-xl-8">
      <Panel title="Readings since this page opened" help-label="About the chart" class="h-100">
        <template #help>
          <ul class="ps-3 mb-0">
            <li>Once opened, this page goes on collecting while you use the other pages, until you disconnect or reload. Downloading pauses it.</li>
            <li>Drag across the chart to zoom in.</li>
            <li>The small chart below shows all readings: drag its box to look back, its edges to resize.</li>
            <li>A box at the right end keeps following new readings.</li>
            <li>Double-click it, or <em>Show all</em>, to go back to the chosen span.</li>
          </ul>
        </template>
        <template #actions>
          <BFormSelect v-model="spanShown" :options="spanMenu" size="sm" class="w-auto" aria-label="Time span" />
          <BButton size="sm" variant="outline-secondary" :disabled="!zoomed && !followCustom" @click="resetZoom"
            ><i class="bi bi-arrows-angle-expand"></i> Show all</BButton
          >
          <BButton size="sm" variant="outline-secondary" title="Forget the readings shown so far" @click="resetSeries"><i class="bi bi-eraser"></i> Clear</BButton>
          <BButton size="sm" variant="outline-secondary" title="Open these readings on the Data page, to trim, add notes and save as CSV" @click="openInData"
            ><i class="bi bi-filetype-csv"></i> Open in Data</BButton
          >
        </template>
        <TimeChart :humidity="hasHumidity" @ready="chartReady" @zoom="onZoom">
          <template #controls>
            <SeriesToggles v-model:temp="showTemp" v-model:hum="showHum" v-model:thresholds="showThresholds" :has-humidity="hasHumidity" class="ms-auto" />
          </template>
        </TimeChart>
        <OverviewChart ref="overview" :options="overviewOptions" title="All readings: drag the box to move, its edges to resize, double-click for everything" />
      </Panel>
    </div>
  </div>
  <!-- As wide as the Reading panel above (min and max of each value on one line). -->
  <div class="row g-3 mt-0">
    <div class="col-xl-4">
      <ThresholdsPanel ref="thresholdsPanel" :thresholds="thresholds" :has-humidity="hasHumidity" :locked="locked" @applied="reload" />
    </div>
  </div>
</template>
