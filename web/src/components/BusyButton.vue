<script setup lang="ts">
// A button that runs an async action: a spinner and disabled while it runs, "working…" in the
// status strip, errors reported (useShell().act). Other BButton props (variant, size, title…)
// pass through.
import { BButton } from 'bootstrap-vue-next';
import { shallowRef } from 'vue';
import { useShell } from '../composables/shell';

const { action, disabled = false } = defineProps<{ action: () => Promise<unknown>; disabled?: boolean }>();
const emit = defineEmits<{ done: [] }>();
const shell = useShell();
const running = shallowRef(false);

async function run() {
  if (running.value) return;
  running.value = true;
  try {
    await shell.act(action);
  } finally {
    running.value = false;
    emit('done');
  }
}
</script>

<template>
  <BButton :loading="running" :disabled="disabled || running" @click="run">
    <slot />
    <!-- While running: the spinner with the same label, not a generic "Loading…". -->
    <template #loading><slot /></template>
  </BButton>
</template>
