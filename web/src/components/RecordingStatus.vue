<script setup lang="ts">
// Recording: red dot when running (as on a recorder), stop symbol when not.
import IconText from './IconText.vue';

const { recording, detail = '' } = defineProps<{ recording: boolean; detail?: string }>();
</script>

<template>
  <IconText v-if="recording" icon="record-circle-fill" :text="`Recording${detail}`" icon-tone="danger" />
  <IconText v-else icon="stop-circle" :text="`Stopped${detail}`" tone="secondary" />
</template>
