<script setup lang="ts">
// Battery: icon by level, red < 20 %, yellow < 50 %.
import { computed } from 'vue';
import { batteryTone } from '../format';
import IconText from './IconText.vue';

const { percent } = defineProps<{ percent: number }>();
const icon = computed(() => (percent < 20 ? 'battery' : percent < 70 ? 'battery-half' : 'battery-full'));
</script>

<template>
  <IconText :icon="icon" :text="`${percent} %`" :icon-tone="batteryTone(percent)" />
</template>
