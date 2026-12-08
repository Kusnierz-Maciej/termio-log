<script setup lang="ts">
// The small chart of the whole series under a <TimeChart> (ui/charts.ts createOverview): a box
// marks the range the main chart shows; drag it to move, its edges to resize, double-click for
// everything. Call the exposed sync() after the data or the main chart's range changed.
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue';
import { type Overview, type OverviewOptions, createOverview } from '../ui/charts';

const { options, title } = defineProps<{ options: OverviewOptions; title: string }>();
const canvas = useTemplateRef<HTMLCanvasElement>('canvas');
let overview: Overview | null = null;

onMounted(() => (overview = createOverview(canvas.value!, options)));
onBeforeUnmount(() => {
  overview?.destroy();
  overview = null;
});

defineExpose({ sync: () => overview?.sync() });
</script>

<template>
  <div class="position-relative mt-1" style="height: 75px" :title="title"><canvas ref="canvas"></canvas></div>
</template>
