<script setup lang="ts">
// One row of an <InfoList>: a grey label, then the value (the slot); `mono` sets the value in a
// monospace font (numbers, serials, times); `indent` sets the label in, for a row under an <InfoGroup>.
import { inject } from 'vue';

defineProps<{ label: string; mono?: boolean; indent?: boolean }>();
const narrow = inject('infoListNarrow', false);
</script>

<template>
  <dt class="fw-normal text-body-secondary" :class="[narrow ? 'col-5' : 'col-sm-4', { 'ps-4': indent }]">{{ label }}</dt>
  <dd :class="[narrow ? 'col-7' : 'col-sm-8', { 'font-monospace': mono }]"><slot /></dd>
</template>
