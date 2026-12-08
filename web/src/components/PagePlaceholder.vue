<script setup lang="ts">
// Vue rewrite: stands in for a page not yet rewritten (phase 4 of docs/vue-rewrite-plan.md).
import { BAlert } from 'bootstrap-vue-next';

defineProps<{ title: string }>();
</script>

<template>
  <h1 class="h4">{{ title }}</h1>
  <BAlert :model-value="true" variant="info">
    This page is being rewritten in Vue. Until then, use the released version of TermioLog.
  </BAlert>
</template>
