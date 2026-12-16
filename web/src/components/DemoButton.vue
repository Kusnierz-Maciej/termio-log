<script setup lang="ts">
// Demo: the button runs the temperature + humidity model; its menu picks one of the three.
import { BDropdown, BDropdownItem, type Size } from 'bootstrap-vue-next';
import { useShell } from '../composables/shell';

const { size = undefined } = defineProps<{ size?: Size }>();
const shell = useShell();
</script>

<template>
  <BDropdown
    split
    text="Demo"
    :size="size"
    variant="outline-secondary"
    split-variant="outline-secondary"
    placement="bottom-end"
    toggle-text="Choose the demo logger"
    title="Try the page on a simulated logger"
    @split-click="shell.demo('temp-hum')"
  >
    <BDropdownItem @click="shell.demo('temp-hum')">Temperature &amp; humidity</BDropdownItem>
    <BDropdownItem @click="shell.demo('temp')">Temperature only</BDropdownItem>
    <BDropdownItem @click="shell.demo('xml')">XML-like logger (simulated, not seen on hardware)</BDropdownItem>
  </BDropdown>
</template>
