<script setup lang="ts">
// What a chart shows: temperature and humidity (only with humidity), and the alarm threshold
// lines (only when the thresholds model is bound). At least one of temperature and humidity
// stays on: turning off the last turns the other on. BFormCheckbox sets undefined when unticked
// unless given an unchecked-value, hence :unchecked-value="false".
import { BButtonGroup, BFormCheckbox } from 'bootstrap-vue-next';
import { watch } from 'vue';

defineProps<{ hasHumidity: boolean }>();
const temp = defineModel<boolean>('temp', { default: true });
const hum = defineModel<boolean>('hum', { default: true });
const thresholds = defineModel<boolean | undefined>('thresholds', { default: undefined });

watch(temp, (on) => {
  if (!on && !hum.value) hum.value = true;
});
watch(hum, (on) => {
  if (!on && !temp.value) temp.value = true;
});
</script>

<template>
  <BButtonGroup v-if="hasHumidity || thresholds !== undefined" size="sm" aria-label="What the chart shows">
    <template v-if="hasHumidity">
      <BFormCheckbox v-model="temp" :unchecked-value="false" button button-group button-variant="outline-secondary" size="sm">Temperature</BFormCheckbox>
      <BFormCheckbox v-model="hum" :unchecked-value="false" button button-group button-variant="outline-secondary" size="sm">Humidity</BFormCheckbox>
    </template>
    <BFormCheckbox v-if="thresholds !== undefined" v-model="thresholds" :unchecked-value="false" button button-group button-variant="outline-secondary" size="sm"
      ><i class="bi bi-bell"></i> Thresholds</BFormCheckbox
    >
  </BButtonGroup>
</template>
