<script setup lang="ts">
// One row of an <InfoList>: a grey label, then the value (the slot).
defineProps<{ label: string }>();
</script>

<template>
  <dt class="col-sm-4 fw-normal text-body-secondary">{{ label }}</dt>
  <dd class="col-sm-8"><slot /></dd>
</template>
