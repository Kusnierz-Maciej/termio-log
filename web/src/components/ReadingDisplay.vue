<script setup lang="ts">
// The big reading of Overview and Live: temperature, and humidity beside it in a column of the
// same width and size, each coloured by its alarm thresholds, with the range (min – max) below.
import { computed } from 'vue';
import { useSession } from '../composables/session';
import { humTone, temperatureDecimals, tempTone, threshold, toneClass } from '../format';
import type { LiveReading, Thresholds } from '../hal/models';

const { reading, thresholds } = defineProps<{ reading: LiveReading | null; thresholds: Thresholds | null }>();
const { profile } = useSession();

interface Value {
  key: string;
  value: string;
  unit: string;
  tone: string;
  range: string | null;
  rangeTitle: string;
}

const range = (lo: number | null | undefined, hi: number | null | undefined) =>
  lo === null || lo === undefined || hi === null || hi === undefined ? null : `${threshold(lo)} – ${threshold(hi)}`;

const values = computed<Value[]>(() => {
  const r = reading;
  const t = thresholds;
  if (!r) return [{ key: 't', value: '–', unit: '', tone: '', range: null, rangeTitle: '' }];
  const out: Value[] = [
    {
      key: 't',
      value: r.temperature.toFixed(temperatureDecimals(profile.value)),
      unit: '°C',
      tone: toneClass(tempTone(r.temperature, t)),
      range: range(t?.tempMin, t?.tempMax),
      rangeTitle: 'Alarm thresholds (°C)',
    },
  ];
  if (r.humidity !== null)
    out.push({
      key: 'h',
      value: r.humidity.toFixed(1),
      unit: '%RH',
      tone: toneClass(humTone(r.humidity, t)),
      range: range(t?.humMin, t?.humMax),
      rangeTitle: 'Alarm thresholds (%RH)',
    });
  return out;
});
</script>

<template>
  <div class="row g-2">
    <div v-for="v in values" :key="v.key" class="col">
      <!-- A little smaller with two values, so they fit side by side. -->
      <div class="font-monospace text-nowrap" :class="[values.length > 1 ? 'display-6' : 'display-5', v.tone]">
        {{ v.value }}<span v-if="v.unit" class="fs-4 ms-1">{{ v.unit }}</span>
      </div>
      <div class="small font-monospace text-body-secondary" :title="v.rangeTitle">
        <template v-if="v.range"><i class="bi bi-bell me-1"></i>{{ v.range }}</template>
        <template v-else>&nbsp;</template>
      </div>
    </div>
  </div>
</template>
