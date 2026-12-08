<script setup lang="ts">
import PagePlaceholder from '../components/PagePlaceholder.vue';
import { usePage } from '../composables/page';

usePage();
</script>

<template>
  <PagePlaceholder title="Overview" />
</template>
