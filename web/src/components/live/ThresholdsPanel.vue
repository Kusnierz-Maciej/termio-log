<script setup lang="ts">
// The alarm thresholds: temperature min and max, and humidity on humidity models; locked while
// recording, as in the vendor app. The page reads the logger and passes the thresholds in; this
// panel holds the edits (exposed: dirty, revert) and writes them on Apply, then emits `applied`.
import { BButton, BFormGroup, BFormText } from 'bootstrap-vue-next';
import { computed, shallowRef, watch } from 'vue';
import { fieldLimits, type ThresholdFields, thresholdFields, thresholdsDirty, thresholdsToWrite } from '../../app/live-readings';
import { useSession } from '../../composables/session';
import type { Thresholds } from '../../hal/models';
import BusyButton from '../BusyButton.vue';
import Panel from '../Panel.vue';
import StepInput from '../StepInput.vue';

const { thresholds, hasHumidity, locked } = defineProps<{ thresholds: Thresholds | null; hasHumidity: boolean; locked: boolean }>();
const emit = defineEmits<{ applied: [] }>();
const { session, profile } = useSession();
const limits = computed(() => fieldLimits(profile.value));

const fields = shallowRef<ThresholdFields>(['', '', '', '']);
const dirty = computed(() => !locked && thresholdsDirty(fields.value, thresholds, hasHumidity));

function revert() {
  if (thresholds) fields.value = thresholdFields(thresholds);
}
watch(() => thresholds, revert, { immediate: true });

function setField(i: number, v: string) {
  const next = [...fields.value] as ThresholdFields;
  next[i] = v;
  fields.value = next;
}

async function apply() {
  const current = thresholds;
  if (!current || !dirty.value) return;
  const t = thresholdsToWrite(fields.value, current, hasHumidity);
  await session.run((d) => d.setThresholds(t));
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
        <li>Temperature −99 to 200 °C, humidity 0 to 100 %RH, in steps of 0.1.</li>
        <li><em>Apply</em> writes them to the logger.</li>
        <li>Locked while recording, as in the vendor app.</li>
      </ul>
    </template>
    <div v-for="(row, r) in rows" :key="r" class="row g-3 align-items-end" :class="{ 'mt-0': r > 0 }">
      <BFormGroup v-for="f in row" :key="f.id" class="col-6" :label-for="f.id">
        <template #label>{{ f.label }} <span class="text-body-secondary">{{ f.unit }}</span></template>
        <StepInput :id="f.id" :model-value="fields[f.i]" v-bind="limits[f.i]" :disabled="locked" @update:model-value="setField(f.i, $event)" />
      </BFormGroup>
    </div>
    <BFormText v-if="locked" text-variant="warning" class="d-block mt-2">
      Recording is running: stop it to change the thresholds (the vendor app locks them too).
    </BFormText>
    <div class="d-flex gap-2 mt-3">
      <BusyButton variant="primary" :disabled="locked || !dirty" :action="apply">Apply</BusyButton>
      <BButton variant="outline-secondary" :disabled="!dirty" @click="revert">Revert</BButton>
    </div>
  </Panel>
</template>
