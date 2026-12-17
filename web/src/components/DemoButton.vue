<script setup lang="ts">
// Demo: the button opens a dialog (rendered only while open) to choose the simulated logger, by family (the Modbus line, as
// tested on hardware, or the XML line, simulated from its documents) and sensors (temperature
// only, or temperature and humidity). The last choice is kept.
import { BButton, BFormRadio, BFormRadioGroup, BFormText, BModal, type Size } from 'bootstrap-vue-next';
import { computed, shallowRef } from 'vue';
import { type DemoLine, demoModel } from '../app/demo';
import { useShell } from '../composables/shell';
import { storedChoice } from '../composables/stored';

const { size = undefined } = defineProps<{ size?: Size }>();
const shell = useShell();
const shown = shallowRef(false);
const line = storedChoice<DemoLine>('termiolog.demoLine', 'xml', ['xml', 'modbus']);
const sensors = storedChoice<'temp' | 'temp-hum'>('termiolog.demoSensors', 'temp-hum', ['temp', 'temp-hum']);

const lineOptions = [
  { value: 'xml', text: 'XML line', note: 'newer loggers' },
  { value: 'modbus', text: 'Modbus line', note: 'USB docking station' },
];
const sensorOptions = [
  { value: 'temp-hum', text: 'Temperature & humidity' },
  { value: 'temp', text: 'Temperature only' },
];
const lineHelp = computed(() =>
  line.value === 'modbus'
    ? 'TERMIO 15 / TERMIOPLUS read through a USB docking station (7878:7000), as tested on hardware: start mode, memory-full setting, one recording.'
    : 'Newer loggers (FT260 reader), simulated from the vendor’s documents, not seen on hardware yet: start and stop triggers, several recordings, a low-battery flag, the display’s MIN / MAX.',
);

function start() {
  shown.value = false;
  void shell.demo(demoModel(line.value, sensors.value === 'temp-hum'));
}
</script>

<template>
  <BButton :size="size" variant="outline-secondary" title="Try the page on a simulated logger" @click="shown = true">Demo</BButton>
  <BModal v-if="shown" v-model="shown" title="Demo: a simulated logger" title-tag="h2" title-class="fs-5" centered no-footer>
    <div class="mb-3">
      <div id="demo-line" class="form-label">Logger family</div>
      <!-- Each family's note in brackets on a second line. -->
      <BFormRadioGroup v-model="line" buttons button-variant="outline-primary" aria-labelledby="demo-line">
        <BFormRadio v-for="o in lineOptions" :key="o.value" :value="o.value">{{ o.text }}<br />({{ o.note }})</BFormRadio>
      </BFormRadioGroup>
      <BFormText class="d-block">{{ lineHelp }}</BFormText>
    </div>
    <div class="mb-3">
      <div id="demo-sensors" class="form-label">Sensors</div>
      <BFormRadioGroup v-model="sensors" :options="sensorOptions" buttons button-variant="outline-primary" aria-labelledby="demo-sensors" />
    </div>
    <p class="small text-body-secondary">Changes stay in this page; nothing is sent anywhere.</p>
    <div class="d-flex gap-2 justify-content-end">
      <BButton variant="outline-secondary" @click="shown = false">Cancel</BButton>
      <BButton variant="primary" @click="start">Start demo</BButton>
    </div>
  </BModal>
</template>
