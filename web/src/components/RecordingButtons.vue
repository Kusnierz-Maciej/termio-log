<script setup lang="ts">
// Start now and Stop are one control: the one that fits the recording state shows, plus Cancel
// scheduled start while a scheduled start is still ahead. Emits done after an action, so the
// page reads the logger again.
import { hasPendingSchedule, useLoggerActions } from '../composables/actions';
import type { LoggingConfig } from '../hal/models';
import BusyButton from './BusyButton.vue';

const { config } = defineProps<{ config: LoggingConfig | null }>();
const emit = defineEmits<{ done: [] }>();
const actions = useLoggerActions();
</script>

<template>
  <BusyButton v-if="!config?.isLogging" variant="success" :disabled="!config" :action="actions.startNow" @done="emit('done')"
    ><i class="bi bi-record-circle"></i> Start now</BusyButton
  >
  <BusyButton v-else variant="danger" :action="actions.stop" @done="emit('done')"><i class="bi bi-stop-circle"></i> Stop</BusyButton>
  <BusyButton v-if="config && hasPendingSchedule(config)" variant="outline-danger" :action="actions.cancelSchedule" @done="emit('done')"
    ><i class="bi bi-calendar-x"></i> Cancel scheduled start</BusyButton
  >
</template>
