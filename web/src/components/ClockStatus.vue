<script setup lang="ts">
// The logger's clock with an icon for how far it is from this computer: a green check within
// 3 s, a grey mark up to 10 s, red beyond; the difference is the icon's tooltip.
import { computed } from 'vue';
import { formatDuration } from '../hal/time';
import IconText from './IconText.vue';

const { text, driftSeconds, iconAfter = false } = defineProps<{ text: string; driftSeconds: number; iconAfter?: boolean }>();

const off = computed(() => Math.abs(driftSeconds));
const title = computed(() =>
  off.value < 3 ? 'Matches this computer' : `${formatDuration(driftSeconds)} ${driftSeconds < 0 ? 'behind' : 'ahead of'} this computer`,
);
</script>

<template>
  <IconText
    :icon="off < 3 ? 'check-circle-fill' : 'exclamation-circle-fill'"
    :text="text"
    :icon-tone="off < 3 ? 'success' : off <= 10 ? 'secondary' : 'danger'"
    :icon-after="iconAfter"
    :icon-title="title"
  />
</template>
