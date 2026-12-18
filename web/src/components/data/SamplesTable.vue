<script setup lang="ts">
// The samples as a table, folded away until opened (a long download has thousands of rows; they
// are drawn only while it is open).
import { shallowRef } from 'vue';
import { noteKey } from '../../app/csv';
import type { Sample } from '../../hal/models';
import { formatDateTime } from '../../hal/time';

const { samples, notes, hasHumidity, decimals } = defineProps<{ decimals: number; samples: readonly Sample[]; notes: ReadonlyMap<string, string>; hasHumidity: boolean }>();
const opened = shallowRef(false);
</script>

<template>
  <details class="mt-3" @toggle="opened = ($event.target as HTMLDetailsElement).open">
    <summary>Table</summary>
    <div v-if="opened" class="overflow-auto mt-2" style="max-height: 24rem">
      <table class="table table-sm table-striped font-monospace small mb-0">
        <thead class="sticky-top">
          <tr>
            <th class="text-end">#</th>
            <th>Time</th>
            <th class="text-end">Temperature</th>
            <th v-if="hasHumidity" class="text-end">Humidity</th>
            <th>Note</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in samples" :key="noteKey(s)">
            <td class="text-end">{{ s.index }}</td>
            <td>{{ formatDateTime(s.timestamp) }}</td>
            <td class="text-end">{{ s.temperature.toFixed(decimals) }} °C</td>
            <td v-if="hasHumidity" class="text-end">{{ (s.humidity ?? 0).toFixed(1) }} %RH</td>
            <td>{{ notes.get(noteKey(s)) ?? '' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </details>
</template>
