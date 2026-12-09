<script setup lang="ts">
// Alarms as icons: a warning sign and an arrow up (above max) and/or down (below min), the same
// size as the text around them; the words are in the tooltip. Temperature's arrows follow a
// thermometer and humidity's a droplet, so the two read apart.
import { computed } from 'vue';
import { type LiveReading, humWentAboveMax, humWentBelowMin, wentAboveMax, wentBelowMin } from '../hal/models';
import { alarmsText, hasAlarm } from '../format';
import IconText from './IconText.vue';

const { reading } = defineProps<{ reading: LiveReading }>();
const words = computed(() => alarmsText(reading));
</script>

<template>
  <IconText v-if="!hasAlarm(reading)" icon="check-circle-fill" text="none" icon-tone="success" />
  <span v-else class="text-danger" :title="words" :aria-label="words"
    ><i class="bi bi-exclamation-triangle-fill d-inline-block text-center" style="width: 1.25em" aria-hidden="true"></i>
    <template v-if="wentAboveMax(reading) || wentBelowMin(reading)"
      ><i class="bi bi-thermometer-half" aria-hidden="true"></i
      ><i v-if="wentAboveMax(reading)" class="bi bi-arrow-up-circle me-1" aria-hidden="true"></i
      ><i v-if="wentBelowMin(reading)" class="bi bi-arrow-down-circle me-1" aria-hidden="true"></i></template
    ><template v-if="humWentAboveMax(reading) || humWentBelowMin(reading)"
      ><i class="bi bi-droplet" aria-hidden="true"></i
      ><i v-if="humWentAboveMax(reading)" class="bi bi-arrow-up-circle me-1" aria-hidden="true"></i
      ><i v-if="humWentBelowMin(reading)" class="bi bi-arrow-down-circle me-1" aria-hidden="true"></i></template
  ></span>
</template>
