<script setup lang="ts">
// One item of the status strip: a grey label, then the value (the slot).
defineProps<{ label: string }>();
</script>

<template>
  <span><span class="text-body-secondary">{{ label }}</span>{{ ' ' }}<slot /></span>
</template>
