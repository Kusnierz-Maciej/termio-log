<script setup lang="ts">
// The alarm thresholds: temperature min and max, and humidity on humidity models; locked while
// recording, as in the vendor app. The page reads the logger and passes the thresholds in; this
// panel holds the edits (exposed: dirty, revert) and writes them on Apply, then emits `applied`. On a
// logger with an alarm mode (XML) also when each channel's thresholds raise an alarm (it may be never)
// and whether it flashes on one.
import { BButton, BFormCheckbox, BFormGroup, BFormSelect, BFormText } from 'bootstrap-vue-next';
import { computed, shallowRef, watch } from 'vue';
import { fieldLimits, type ThresholdFields, thresholdFields, thresholdsDirty, thresholdsToWrite } from '../../app/live-readings';
import { temperatureDecimals } from '../../format';
import { useSession } from '../../composables/session';
import { AlarmMode, type AlarmModes, type Thresholds } from '../../hal/models';
import BusyButton from '../BusyButton.vue';
import Panel from '../Panel.vue';
import StepInput from '../StepInput.vue';

const { thresholds, hasHumidity, locked } = defineProps<{ thresholds: Thresholds | null; hasHumidity: boolean; locked: boolean }>();
const emit = defineEmits<{ applied: [] }>();
const { session, profile, features } = useSession();
const decimals = computed(() => temperatureDecimals(profile.value));
const limits = computed(() => fieldLimits(profile.value));

const fields = shallowRef<ThresholdFields>(['', '', '', '']);
const valuesDirty = computed(() => thresholdsDirty(fields.value, thresholds, hasHumidity));

/** The alarm modes on the logger and as edited; null without the feature or before they are read. */
const savedModes = shallowRef<AlarmModes | null>(null);
const modes = shallowRef<AlarmModes | null>(null);
const modesDirty = computed(
  () => modes.value?.temperature !== savedModes.value?.temperature || modes.value?.humidity !== savedModes.value?.humidity,
);
/** Whether the logger flashes (LED or screen) on an alarm, likewise. */
const savedFlash = shallowRef<boolean | null>(null);
const flash = shallowRef<boolean | null>(null);
const flashDirty = computed(() => flash.value !== savedFlash.value);
/** It is on while no channel raises an alarm: it would never flash. */
const flashIdle = computed(
  () => flash.value === true && modes.value?.temperature === AlarmMode.Off && (modes.value.humidity ?? AlarmMode.Off) === AlarmMode.Off,
);
const modeOptions = [
  { value: AlarmMode.Off, text: 'Off' },
  { value: AlarmMode.Always, text: 'Always' },
  { value: AlarmMode.Recording, text: 'Only while recording' },
];
const modeFields = computed(() => {
  const m = modes.value;
  if (!m) return [];
  return [
    { id: 'lv-tmode', label: 'Temperature alarm', value: m.temperature, set: (v: AlarmMode) => (modes.value = { ...m, temperature: v }) },
    ...(m.humidity === null
      ? []
      : [{ id: 'lv-hmode', label: 'Humidity alarm', value: m.humidity, set: (v: AlarmMode) => (modes.value = { ...m, humidity: v }) }]),
  ];
});

/** The flash is not locked while recording (seen on a TERMIOPLUS). */
const dirty = computed(() => (!locked && (valuesDirty.value || modesDirty.value)) || flashDirty.value);

function revert() {
  if (thresholds) fields.value = thresholdFields(thresholds);
  modes.value = savedModes.value;
  flash.value = savedFlash.value;
}
async function loadModes() {
  savedFlash.value = features.value?.alarmFlash ? await session.run(async (d) => (await d.alarmFlash?.read()) ?? null) : null;
  flash.value = savedFlash.value;
  savedModes.value = features.value?.alarmMode ? await session.run(async (d) => (await d.alarmMode?.read()) ?? null) : null;
  modes.value = savedModes.value;
}
// The page passes the thresholds anew after each load: the modes are read with them.
watch(
  () => thresholds,
  (t) => {
    revert();
    if (t) void loadModes().catch(() => undefined); // a lost link is reported by the page's own reads
  },
  { immediate: true },
);

function setField(i: number, v: string) {
  const next = [...fields.value] as ThresholdFields;
  next[i] = v;
  fields.value = next;
}

async function apply() {
  const current = thresholds;
  if (!current || !dirty.value) return;
  if (!locked && valuesDirty.value) {
    const t = thresholdsToWrite(fields.value, current, hasHumidity);
    await session.run((d) => d.setThresholds(t));
  }
  const m = modes.value;
  if (!locked && m && modesDirty.value) await session.run(async (d) => d.alarmMode?.set(m));
  const blink = flash.value;
  if (blink !== null && flashDirty.value) await session.run(async (d) => d.alarmFlash?.set(blink));
  emit('applied');
}

const rows = computed(() => [
  [
    { i: 0, id: 'lv-tmin', label: 'Temperature min', unit: '°C' },
    { i: 1, id: 'lv-tmax', label: 'Temperature max', unit: '°C' },
  ],
  ...(hasHumidity
    ? [
        [
          { i: 2, id: 'lv-hmin', label: 'Humidity min', unit: '%RH' },
          { i: 3, id: 'lv-hmax', label: 'Humidity max', unit: '%RH' },
        ],
      ]
    : []),
]);

defineExpose({ dirty, revert });
</script>

<template>
  <Panel title="Alarm thresholds" help-title="Alarm thresholds">
    <template #help>
      <ul class="ps-3 mb-0">
        <li>The logger raises an alarm when a reading goes below min or above max.</li>
        <li>Temperature {{ limits[0].min }} to {{ limits[0].max }} °C{{ hasHumidity ? `, humidity ${limits[2].min} to ${limits[2].max} %RH` : '' }}; − and + step by 0.1.</li>
        <li v-if="modes"><em>Off</em>: the thresholds are kept but raise no alarm.</li>
        <li><em>Apply</em> writes them to the logger.</li>
        <li>Locked while recording, as in the vendor app{{ flash === null ? '' : ' (Flash on alarm is not)' }}.</li>
        <li v-if="flash !== null"><em>Flash on alarm</em>: the logger flashes its LED or its whole screen, depending on the model.</li>
      </ul>
    </template>
    <div v-for="(row, r) in rows" :key="r" class="row g-3 align-items-end" :class="{ 'mt-0': r > 0 }">
      <BFormGroup v-for="f in row" :key="f.id" class="col-12 col-sm-6 col-xl-12 col-xxl-6" :label-for="f.id">
        <template #label>{{ f.label }} <span class="text-body-secondary">{{ f.unit }}</span></template>
        <StepInput :id="f.id" :model-value="fields[f.i]" v-bind="limits[f.i]" :decimals="f.i < 2 ? decimals : 1" :disabled="locked" @update:model-value="setField(f.i, $event)" />
      </BFormGroup>
    </div>
    <div v-if="modeFields.length" class="row g-3 mt-0">
      <BFormGroup v-for="m in modeFields" :key="m.id" class="col-6" :label="m.label" :label-for="m.id">
        <BFormSelect :id="m.id" :model-value="m.value" :options="modeOptions" :disabled="locked" @update:model-value="m.set(Number($event))" />
      </BFormGroup>
    </div>
    <BFormCheckbox v-if="flash !== null" id="lv-flash" v-model="flash" :unchecked-value="false" class="mt-3">
      Flash on alarm
    </BFormCheckbox>
    <BFormText v-if="flashIdle" class="d-block">The alarms are off, so it will not flash.</BFormText>
    <BFormText v-if="locked" text-variant="warning" class="d-block mt-2">
      Recording is running: stop it to change the thresholds (the vendor app locks them too).
    </BFormText>
    <div class="d-flex gap-2 mt-3">
      <BusyButton variant="primary" :disabled="!dirty" :action="apply">Apply</BusyButton>
      <BButton variant="outline-secondary" :disabled="!dirty" @click="revert">Revert</BButton>
    </div>
  </Panel>
</template>
