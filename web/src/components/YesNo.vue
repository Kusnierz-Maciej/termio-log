<script setup lang="ts">
// A yes/no value: a green check or a grey cross, then the text.
import IconText from './IconText.vue';

defineProps<{ yes: boolean; text: string }>();
</script>

<template>
  <IconText :icon="yes ? 'check-circle-fill' : 'x-circle'" :text="text" :icon-tone="yes ? 'success' : 'secondary'" />
</template>
