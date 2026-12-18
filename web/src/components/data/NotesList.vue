<script setup lang="ts">
// The notes set on the chart, in time order, with Edit and Remove. Notes outside the trimmed
// range are greyed: they are not saved. Only the notes of the samples given (one recording's).
import { BButton } from 'bootstrap-vue-next';
import { computed } from 'vue';
import { noteKey } from '../../app/csv';
import type { Sample } from '../../hal/models';
import { formatDateTime } from '../../hal/time';

const { samples, notes, from, to, decimals } = defineProps<{
  decimals: number;
  samples: readonly Sample[];
  notes: ReadonlyMap<string, string>;
  /** The trimmed range: positions in samples, inclusive. */
  from: number;
  to: number;
}>();
const emit = defineEmits<{ edit: [sample: Sample]; remove: [key: string] }>();

const rows = computed(() => {
  const byKey = new Map(samples.map((s, i) => [noteKey(s), i] as const));
  return [...notes.entries()]
    .filter(([key]) => byKey.has(key))
    .map(([key, note]) => {
      const pos = byKey.get(key)!;
      return { key, note, pos, sample: samples[pos], outside: pos < from || pos > to };
    })
    .sort((a, b) => a.pos - b.pos);
});
</script>

<template>
  <h3 class="h6 mt-3">Notes</h3>
  <p v-if="rows.length === 0" class="small text-body-secondary mb-0">None yet.</p>
  <table v-else class="table table-sm align-middle mb-0">
    <thead>
      <tr>
        <th>Time</th>
        <th class="text-end">Temperature</th>
        <th>Note</th>
        <th></th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="r in rows" :key="r.key" :class="{ 'text-body-secondary': r.outside }">
        <td>{{ formatDateTime(r.sample.timestamp) }}</td>
        <td class="text-end">{{ `${r.sample.temperature.toFixed(decimals)} °C` }}</td>
        <td>{{ r.note }}{{ r.outside ? ' (outside the trimmed range: not saved)' : '' }}</td>
        <td class="text-end text-nowrap">
          <BButton size="sm" variant="outline-secondary" class="me-1" @click="emit('edit', r.sample)">Edit</BButton>
          <BButton size="sm" variant="outline-danger" @click="emit('remove', r.key)">Remove</BButton>
        </td>
      </tr>
    </tbody>
  </table>
</template>
