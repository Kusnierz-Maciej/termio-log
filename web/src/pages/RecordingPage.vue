<script setup lang="ts">
// How a recording starts, how often it samples, and what happens when memory is full, with an
// estimate that follows the edits. Locked while recording. The start mode and memory-full choices
// show only on a logger with those features; the interval keeps to the logger's profile.
import { BAlert, BButton, BButtonGroup, BFormInput, BFormRadioGroup, BFormSelect, BFormText, BInputGroup } from 'bootstrap-vue-next';
import { computed, shallowRef, watch } from 'vue';
import {
  estimateLines,
  formFromConfig,
  type IntervalLimits,
  type IntervalParts,
  isFormDirty,
  isStartEdited,
  joinInterval,
  type RecordingForm,
  shortcutTime,
  startsIn,
  splitInterval,
  StartShortcuts,
  type StartShortcut,
} from '../app/recording-form';
import BusyButton from '../components/BusyButton.vue';
import InfoItem from '../components/InfoItem.vue';
import InfoList from '../components/InfoList.vue';
import Panel from '../components/Panel.vue';
import RecordingButtons from '../components/RecordingButtons.vue';
import RecordingStatus from '../components/RecordingStatus.vue';
import { useLoggerActions } from '../composables/actions';
import { usePage } from '../composables/page';
import { useSession } from '../composables/session';
import { plural } from '../format';
import { type LoggingConfig, MemoryFullPolicy, StartMode } from '../hal/models';
import { MaxIntervalSeconds } from '../hal/codec';
import { formatDateTime, formatDuration, formatTimeSpan, naiveNow, parseNaive, toInputValue } from '../hal/time';

const { session, profile, features } = useSession();
const limits = computed<IntervalLimits>(() => profile.value?.interval ?? { minSeconds: 1, maxSeconds: MaxIntervalSeconds });
/** A start adds a recording rather than replacing the stored one. */
const keepsRecordings = computed(() => profile.value?.multipleRecordings ?? false);
const actions = useLoggerActions();

/** The logger's settings when last read; the form starts from them. */
const loaded = shallowRef<LoggingConfig | null>(null);
/** The status line: kept current every second, also while the form has edits. */
const status = shallowRef<LoggingConfig | null>(null);
const stored = shallowRef(0);
const maxSamples = shallowRef(0);

const mode = shallowRef(StartMode.Button);
const memoryFull = shallowRef(MemoryFullPolicy.Stop);
const interval = shallowRef<IntervalParts>(['0', '0', '1', '0']);
const at = shallowRef('');
const now = shallowRef(naiveNow());

const form = computed<RecordingForm>(() => ({ mode: mode.value, memoryFull: memoryFull.value, interval: interval.value, at: at.value }));
const dirty = computed(() => isFormDirty(form.value, loaded.value));
const locked = computed(() => !loaded.value || loaded.value.isLogging);
const scheduled = computed(() => mode.value === StartMode.Scheduled && !locked.value);
const seconds = computed(() => joinInterval(interval.value, limits.value));
const atInPast = computed(() => {
  const t = parseNaive(at.value);
  return scheduled.value && isStartEdited(form.value, loaded.value) && !!t && t <= now.value;
});
const estimate = computed(() => estimateLines(form.value, maxSamples.value, now.value, limits.value));
const untilStart = computed(() => startsIn(parseNaive(at.value), now.value));

const modeOptions = [
  { value: StartMode.Button, text: 'Button on the logger' },
  { value: StartMode.FromComputer, text: 'From computer' },
  { value: StartMode.Scheduled, text: 'Scheduled' },
];
const fullOptions = [
  { value: MemoryFullPolicy.Stop, text: 'Stop recording' },
  { value: MemoryFullPolicy.Overwrite, text: 'Overwrite oldest' },
];
const presets = [
  { value: '', text: 'Common…' },
  ...[10, 30, 60, 300, 600, 900, 1800, 3600].map((s) => ({ value: String(s), text: s < 60 ? `${s} s` : s < 3600 ? `${s / 60} min` : '1 h' })),
];
const units = computed(() => [
  { label: 'Days', unit: 'd', max: Math.floor(limits.value.maxSeconds / 86400) },
  { label: 'Hours', unit: 'h', max: 23 },
  { label: 'Minutes', unit: 'min', max: 59 },
  { label: 'Seconds', unit: 's', max: 59 },
]);

function setPart(i: number, v: string | number | null | undefined) {
  const next = [...interval.value] as IntervalParts;
  next[i] = String(v ?? '');
  interval.value = next;
}

/** The "Common…" list fills in the fields, then shows "Common…" again. */
const preset = shallowRef('');
// After rendering (flush: 'post'): reset before it, and Vue would see no change to show.
watch(
  preset,
  (v) => {
    if (!v) return;
    interval.value = splitInterval(Number(v));
    preset.value = '';
  },
  { flush: 'post' },
);

function pickShortcut(s: StartShortcut) {
  at.value = toInputValue(shortcutTime(s));
}

async function readSettings() {
  return session.run(async (d) => {
    const config = await d.readLoggingConfig();
    const count = await d.readStoredSampleCount();
    return { config, count, max: d.estimateCapture(config, count).maxSamples };
  });
}

async function load() {
  const r = await readSettings();
  loaded.value = r.config;
  status.value = r.config;
  stored.value = r.count;
  maxSamples.value = r.max;
  now.value = naiveNow();
  revert();
}

function revert() {
  const c = loaded.value;
  if (!c) return;
  const f = formFromConfig(c);
  mode.value = f.mode;
  memoryFull.value = f.memoryFull;
  interval.value = f.interval as IntervalParts;
  at.value = f.at;
}

/**
 * Keep the status current (recording, stored count), e.g. when recording is started or stopped
 * elsewhere. A change of recording state or start mode reloads the form too, unless it has
 * unsaved edits.
 */
async function refresh() {
  const { config, count } = await session.run(async (d) => ({ config: await d.readLoggingConfig(), count: await d.readStoredSampleCount() }));
  now.value = naiveNow();
  const c = loaded.value;
  if (c && (config.isLogging !== c.isLogging || config.startMode !== c.startMode) && !dirty.value) return load();
  status.value = config;
  stored.value = count;
}

const shell = usePage({ load, refresh, dirty, revert });
const reload = () => void shell.guard(load());

async function apply() {
  const current = loaded.value;
  if (!current || !dirty.value) return;
  const secs = seconds.value;
  if (!secs) throw new RangeError('The interval is not valid: give at least one second.');
  const m = mode.value;
  const policy = memoryFull.value;
  let start: Date | null = null;
  if (m === StartMode.Scheduled) {
    start = parseNaive(at.value);
    if (!start) throw new RangeError('Choose the start date and time.');
  }
  const startChanged = m !== current.startMode || (m === StartMode.Scheduled && start?.getTime() !== current.scheduledStart?.getTime());
  if (startChanged && start && start <= naiveNow()) throw new RangeError('Choose a start time in the future.');
  // A scheduled start begins a new recording by itself, replacing what is stored.
  if (startChanged && start && !(await actions.confirmReplaceStored(`At ${formatDateTime(start)} the logger starts a new recording, which`))) return;
  // A new scheduled recording replaces the stored samples anyway (asked above); otherwise they
  // would keep the old interval but download with the new one.
  const replacing = startChanged && start !== null;
  if (
    secs !== current.intervalSeconds &&
    !replacing &&
    !(await actions.confirmIntervalChange(formatTimeSpan(current.intervalSeconds), formatTimeSpan(secs)))
  )
    return;

  await session.run(async (d) => {
    if (secs !== current.intervalSeconds) await d.setInterval(secs);
    if (policy !== current.memoryFull) await d.memoryFull?.set(policy);
    if (startChanged) await d.startMode?.set(m, start);
  });
  await load();
}

/** The scheduled start as the logger has it, for the status line. */
const since = computed(() => {
  const c = status.value;
  return c?.isLogging && c.scheduledStart ? ` since ${formatDateTime(c.scheduledStart)}` : '';
});
</script>

<template>
  <Panel title="Recording">
    <InfoList class="mb-3">
      <InfoItem label="Recording"><RecordingStatus v-if="status" :recording="status.isLogging" :detail="since" /><template v-else>–</template></InfoItem>
      <InfoItem label="Stored">{{ plural(stored, 'sample') }} of {{ maxSamples.toLocaleString('en') }}</InfoItem>
    </InfoList>

    <div v-if="features?.startMode" class="mb-3">
      <div class="form-label">Start mode</div>
      <BFormRadioGroup v-model="mode" :options="modeOptions" buttons button-variant="outline-primary" :disabled="locked" class="flex-wrap" />
    </div>

    <div v-if="features?.startMode && mode === StartMode.Scheduled" class="mb-3">
      <label class="form-label" for="rc-at">Start at</label>
      <div class="d-flex flex-wrap gap-2 align-items-center">
        <BFormInput
          id="rc-at"
          v-model="at"
          type="datetime-local"
          step="1"
          class="w-auto"
          :min="toInputValue(now)"
          :disabled="!scheduled"
          :state="atInPast ? false : null"
        />
        <BButtonGroup size="sm" class="flex-wrap" aria-label="Start time shortcuts">
          <BButton v-for="s in StartShortcuts" :key="s.label" variant="outline-secondary" :disabled="!scheduled" @click="pickShortcut(s.shortcut)">{{
            s.label
          }}</BButton>
        </BButtonGroup>
      </div>
      <div v-if="untilStart" class="small mt-1">({{ untilStart }})</div>
      <BFormText>The logger's clock, in the future; written when you press Apply.</BFormText>
    </div>

    <div class="mb-3">
      <div id="rc-interval-label" class="form-label">Interval</div>
      <div class="d-flex flex-wrap gap-2 align-items-center" role="group" aria-labelledby="rc-interval-label">
        <BInputGroup v-for="(u, i) in units" :key="u.unit" :append="u.unit" class="w-auto">
          <BFormInput
            :model-value="interval[i]"
            type="number"
            min="0"
            :max="u.max"
            :aria-label="u.label"
            :disabled="locked"
            :state="seconds ? null : false"
            style="width: 5rem"
            @update:model-value="setPart(i, $event)"
          />
        </BInputGroup>
        <BFormSelect v-model="preset" :options="presets" class="w-auto" aria-label="Common intervals" :disabled="locked" />
      </div>
    </div>

    <div v-if="features?.memoryFull" class="mb-3">
      <div class="form-label">When memory is full</div>
      <BFormRadioGroup v-model="memoryFull" :options="fullOptions" buttons button-variant="outline-primary" :disabled="locked" />
    </div>

    <BAlert :model-value="true" :variant="estimate ? 'secondary' : 'danger'" class="mb-2">
      <ul v-if="estimate" class="mb-0 ps-3">
        <li v-for="line in estimate" :key="line">{{ line }}</li>
      </ul>
      <template v-else
        >Interval: give at least {{ limits.minSeconds === 1 ? 'one second' : formatTimeSpan(limits.minSeconds) }}, at most
        {{ formatDuration(limits.maxSeconds) }} (hours up to 23, minutes and seconds up to 59).</template
      >
    </BAlert>
    <BFormText v-if="loaded" class="d-block mb-3" :text-variant="loaded.isLogging ? 'warning' : undefined">
      {{
        loaded.isLogging
          ? 'Recording is running: stop it to change these settings.'
          : keepsRecordings
            ? 'A new recording is added after those stored; the logger keeps each with its own start and interval.'
            : 'A new recording replaces the stored samples; you are asked first when there are any.'
      }}
    </BFormText>

    <div class="d-flex flex-wrap gap-2">
      <BusyButton variant="primary" :disabled="locked || !dirty" :action="apply">Apply</BusyButton>
      <BButton variant="outline-secondary" :disabled="!dirty" @click="revert">Revert</BButton>
      <div class="vr mx-1"></div>
      <RecordingButtons :config="status" @done="reload" />
    </div>
  </Panel>
</template>
