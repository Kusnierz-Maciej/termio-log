<script setup lang="ts">
// Alarms as icons: a warning sign and an arrow up (above max) and/or down (below min), the same
// size as the text around them; the words are in the tooltip.
import { computed } from 'vue';
import { type LiveReading, wentAboveMax, wentBelowMin } from '../hal/models';
import { alarmsText, hasAlarm } from '../format';
import IconText from './IconText.vue';

const { reading } = defineProps<{ reading: LiveReading }>();
const words = computed(() => alarmsText(reading));
</script>

<template>
  <IconText v-if="!hasAlarm(reading)" icon="check-circle-fill" text="none" icon-tone="success" />
  <span v-else class="text-danger" :title="words" :aria-label="words"
    ><i class="bi bi-exclamation-triangle-fill d-inline-block text-center" style="width: 1.25em" aria-hidden="true"></i>
    <i v-if="wentAboveMax(reading)" class="bi bi-arrow-up-circle me-1" aria-hidden="true"></i
    ><i v-if="wentBelowMin(reading)" class="bi bi-arrow-down-circle me-1" aria-hidden="true"></i
  ></span>
</template>
