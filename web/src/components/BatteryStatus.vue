<script setup lang="ts">
// Battery: a level gets an icon by level, red < 20 %, yellow < 50 %; a logger that reports only
// a low flag shows "low" in red or "OK" in green.
import { computed } from 'vue';
import type { Battery } from '../hal/models';
import { batteryTone } from '../format';
import IconText from './IconText.vue';

const { battery } = defineProps<{ battery: Battery }>();
const shown = computed(() => {
  if (battery.kind === 'lowFlag')
    return battery.low
      ? { icon: 'battery', text: 'low', tone: 'danger' as const }
      : { icon: 'battery-full', text: 'OK', tone: 'success' as const };
  const p = battery.percent;
  return { icon: p < 20 ? 'battery' : p < 70 ? 'battery-half' : 'battery-full', text: `${p} %`, tone: batteryTone(p) };
});
</script>

<template>
  <IconText :icon="shown.icon" :text="shown.text" :icon-tone="shown.tone" />
</template>
