<script setup lang="ts">
// Phase 1 spike of the Vue rewrite (docs/vue-rewrite-plan.md): proves the toolchain end to end
// (SFC compile, typed templates, BootstrapVueNext, single-file build). Replaced by the shell in
// phase 2.
import { BApp, BBadge } from 'bootstrap-vue-next';

defineProps<{ label: string }>();
</script>

<template>
  <BApp>
    <BBadge variant="secondary" class="ms-1 align-middle" title="Vue rewrite in progress">{{ label }}</BBadge>
  </BApp>
</template>
