<script setup lang="ts">
// A heading row in an <InfoList>, for the indented <InfoItem>s under it (e.g. Temperature: Min, Max).
defineProps<{ label: string }>();
</script>

<template>
  <dt class="col-12 fw-semibold mb-1">{{ label }}</dt>
</template>
