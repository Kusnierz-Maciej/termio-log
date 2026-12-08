<script setup lang="ts">
// A line chart over time (ui/charts.ts: Chart.js with drag-to-zoom) with the shown range written
// above it and the #controls slot beside that (e.g. <SeriesToggles>). This component owns the
// canvas: it makes the chart, makes it again when humidity comes or goes, and destroys it. The
// page feeds data through the exposed Chart.js instance (`chart`).
import type { Chart } from 'chart.js';
import { onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue';
import { createTimeChart, destroyChart } from '../ui/charts';

const { humidity, decimate = false, height = 260 } = defineProps<{
  humidity: boolean;
  /** Thin long series for drawing (LTTB). */
  decimate?: boolean;
  /** Pixels. */
  height?: number;
}>();
const emit = defineEmits<{
  /** The user dragged across the chart to zoom in. */
  zoom: [];
  /** A new chart: the first, or after humidity came or went. */
  ready: [chart: Chart];
}>();

const canvas = useTemplateRef<HTMLCanvasElement>('canvas');
const windowText = useTemplateRef<HTMLElement>('windowText');
const chart = shallowRef<Chart | null>(null);

function build() {
  destroyChart(chart.value);
  chart.value = createTimeChart(canvas.value!, {
    humidity,
    decimate,
    onZoom: () => emit('zoom'),
    window: windowText.value ?? undefined,
  });
  emit('ready', chart.value);
}

onMounted(build);
watch(() => humidity, build);
onBeforeUnmount(() => {
  destroyChart(chart.value);
  chart.value = null;
});

defineExpose({ chart });
</script>

<template>
  <div>
    <div class="d-flex flex-wrap align-items-center column-gap-3 mb-1">
      <div ref="windowText" class="font-monospace small text-body-secondary me-auto">&nbsp;</div>
      <slot name="controls" />
    </div>
    <div class="position-relative" :style="{ height: `${height}px` }"><canvas ref="canvas"></canvas></div>
  </div>
</template>
