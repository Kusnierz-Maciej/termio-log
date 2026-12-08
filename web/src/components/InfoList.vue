<script setup lang="ts">
// Label / value rows (a description list on Bootstrap's grid). Holds <InfoItem>s. `narrow`: for
// a narrow panel, the labels take 5 of 12 columns at every width instead of 4 from sm up.
import { provide } from 'vue';

const { narrow = false } = defineProps<{ narrow?: boolean }>();
provide('infoListNarrow', narrow);
</script>

<template>
  <dl class="row mb-0"><slot /></dl>
</template>
