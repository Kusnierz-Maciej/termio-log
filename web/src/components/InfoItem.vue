<script setup lang="ts">
// One row of an <InfoList>: a grey label, then the value (the slot); `mono` sets the value in a
// monospace font (numbers, serials, times).
defineProps<{ label: string; mono?: boolean }>();
</script>

<template>
  <dt class="col-sm-4 fw-normal text-body-secondary">{{ label }}</dt>
  <dd class="col-sm-8" :class="{ 'font-monospace': mono }"><slot /></dd>
</template>
