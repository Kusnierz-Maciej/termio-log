<script setup lang="ts">
// A number field with − and + on either side: 0.1 down or up within min and max. A typed number
// is tidied to the logger's decimals (one) when the field is left (-1 → -1.0, a decimal comma becomes a point),
// by BFormInput's lazy formatter. A text field with a decimal keypad rather than type="number":
// − and + do the stepping, so the browser's own up/down arrows would only repeat them.
import { BButton, BFormInput, BInputGroup } from 'bootstrap-vue-next';
import { stepField, tidyField } from '../app/live-readings';

const { id, min, max, disabled = false, decimals = 1 } = defineProps<{ id: string; min: number; max: number; disabled?: boolean; decimals?: number }>();
const value = defineModel<string>({ required: true });
</script>

<template>
  <BInputGroup class="flex-nowrap">
    <BButton variant="outline-secondary" class="px-2" :disabled="disabled" aria-label="0.1 lower" @click="value = stepField(value, -1, { min, max }, decimals)"
      ><i class="bi bi-dash-lg"></i
    ></BButton>
    <BFormInput
      :id="id"
      :model-value="value"
      inputmode="decimal"
      autocomplete="off"
      class="px-1 text-center font-monospace"
      :disabled="disabled"
      :formatter="(v: string) => tidyField(v, decimals)"
      lazy-formatter
      @update:model-value="value = String($event ?? '')"
    />
    <BButton variant="outline-secondary" class="px-2" :disabled="disabled" aria-label="0.1 higher" @click="value = stepField(value, 1, { min, max }, decimals)"
      ><i class="bi bi-plus-lg"></i
    ></BButton>
  </BInputGroup>
</template>
