<script setup lang="ts">
// The notes set on the chart, in time order, with Edit and Remove. Notes outside the trimmed
// range are greyed: they are not saved.
import { BButton } from 'bootstrap-vue-next';
import { computed } from 'vue';
import type { Sample } from '../../hal/models';
import { formatDateTime } from '../../hal/time';

const { samples, notes, from, to } = defineProps<{
  samples: readonly Sample[];
  notes: ReadonlyMap<number, string>;
  /** The trimmed range: positions in samples, inclusive. */
  from: number;
  to: number;
}>();
const emit = defineEmits<{ edit: [sample: Sample]; remove: [index: number] }>();

const rows = computed(() => {
  const byIndex = new Map(samples.map((s, i) => [s.index, i] as const));
  return [...notes.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, note]) => {
      const pos = byIndex.get(index);
      const sample = pos !== undefined ? samples[pos] : undefined;
      return { index, note, sample, outside: pos === undefined || pos < from || pos > to };
    });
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
      <tr v-for="r in rows" :key="r.index" :class="{ 'text-body-secondary': r.outside }">
        <td>{{ r.sample ? formatDateTime(r.sample.timestamp) : `#${r.index}` }}</td>
        <td class="text-end">{{ r.sample ? `${r.sample.temperature.toFixed(1)} °C` : '' }}</td>
        <td>{{ r.note }}{{ r.outside ? ' (outside the trimmed range: not saved)' : '' }}</td>
        <td class="text-end text-nowrap">
          <BButton size="sm" variant="outline-secondary" class="me-1" :disabled="!r.sample" @click="emit('edit', r.sample!)">Edit</BButton>
          <BButton size="sm" variant="outline-danger" @click="emit('remove', r.index)">Remove</BButton>
        </td>
      </tr>
    </tbody>
  </table>
</template>
