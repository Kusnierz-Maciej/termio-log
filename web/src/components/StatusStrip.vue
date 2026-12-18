<script setup lang="ts">
// The strip under the top bar while connected: the latest reading, alarms, battery, recording
// and stored samples, re-read every second by the shell; "working…" while an action runs.
import { BSpinner } from 'bootstrap-vue-next';
import { useSession } from '../composables/session';
import { useShell } from '../composables/shell';
import { hum, humTone, storedText, temp, temperatureDecimals, tempTone, toneClass } from '../format';
import AlarmStatus from './AlarmStatus.vue';
import BatteryStatus from './BatteryStatus.vue';
import RecordingStatus from './RecordingStatus.vue';
import StatusItem from './StatusItem.vue';

const { connected, live, profile } = useSession();
const { thresholds, storedCount, busy } = useShell();
</script>

<template>
  <div v-if="connected" class="container-fluid small py-1 d-flex flex-wrap column-gap-4 row-gap-1">
    <StatusItem label="Temperature">
      <strong class="font-monospace" :class="live ? toneClass(tempTone(live.temperature, thresholds)) : ''">{{ live ? temp(live.temperature, temperatureDecimals(profile)) : '–' }}</strong>
    </StatusItem>
    <StatusItem v-if="live && live.humidity !== null" label="Humidity">
      <strong :class="toneClass(humTone(live.humidity, thresholds))">{{ hum(live.humidity) }}</strong>
    </StatusItem>
    <StatusItem label="Alarms">
      <AlarmStatus v-if="live" class="font-monospace" :alarms="live.alarms" />
      <span v-else class="font-monospace">–</span>
    </StatusItem>
    <StatusItem label="Battery">
      <BatteryStatus v-if="live" class="font-monospace" :battery="live.battery" />
      <span v-else class="font-monospace">–</span>
    </StatusItem>
    <StatusItem label="Recording">
      <RecordingStatus v-if="live" :recording="live.isLogging" />
      <span v-else>–</span>
    </StatusItem>
    <StatusItem label="Stored">
      <span class="font-monospace">{{ storedCount === null ? '–' : storedText(storedCount, profile) }}</span>
    </StatusItem>
    <span v-if="busy" class="text-body-secondary"><BSpinner small /> working…</span>
  </div>
</template>
