<script setup lang="ts">
// Save CSV (custom): a preset, or Custom (the settings last made by hand, kept in the browser),
// with an example line. Changing any setting makes it Custom. open(format, preset) shows it;
// Save emits the format and the preset it came from.
import { BAlert, BButton, BFormCheckbox, BFormGroup, BFormSelect, BModal } from 'bootstrap-vue-next';
import { computed, shallowRef } from 'vue';
import { type CsvFormat, CsvPresets, DefaultCsvFormat, isValidFormat } from '../../app/csv';
import { csvExample, parseCsvFormat, type PresetName } from '../../app/data-view';

const emit = defineEmits<{ save: [format: CsvFormat, preset: PresetName] }>();
const CustomKey = 'termiolog.csvCustom';

const shown = shallowRef(false);
const preset = shallowRef<PresetName>('iso');
const format = shallowRef<CsvFormat>(DefaultCsvFormat);
const valid = computed(() => isValidFormat(format.value));

const presetOptions = [
  { value: 'iso', text: 'ISO (default)' },
  { value: 'excel-comma', text: 'Excel, decimal comma (e.g. Polish, German)' },
  { value: 'excel-dot', text: 'Excel, decimal point (e.g. English)' },
  { value: 'custom', text: 'Custom (your own settings)' },
];
const separatorOptions = [
  { value: ',', text: 'Comma ( , )' },
  { value: ';', text: 'Semicolon ( ; )' },
  { value: '\t', text: 'Tab' },
];
const decimalOptions = [
  { value: '.', text: 'Point ( 21.5 )' },
  { value: ',', text: 'Comma ( 21,5 )' },
];
const timeOptions = [
  { value: 'iso', text: 'ISO 8601 (2026-12-05T01:00:00)' },
  { value: 'spreadsheet', text: 'Spreadsheet (2026-12-05 01:00:00)' },
];

function open(f: CsvFormat, p: PresetName) {
  format.value = f;
  preset.value = p;
  shown.value = true;
}

/** Custom, chosen before any were made, starts from the default format. */
function pickPreset(p: PresetName) {
  preset.value = p;
  if (p === 'custom') {
    const own = parseCsvFormat(localStorage.getItem(CustomKey)) ?? DefaultCsvFormat;
    localStorage.setItem(CustomKey, JSON.stringify(own));
    format.value = own;
  } else format.value = CsvPresets[p];
}

function set<K extends keyof CsvFormat>(key: K, value: CsvFormat[K]) {
  format.value = { ...format.value, [key]: value };
  localStorage.setItem(CustomKey, JSON.stringify(format.value));
  preset.value = 'custom';
}

function save() {
  if (!valid.value) return;
  shown.value = false;
  emit('save', format.value, preset.value);
}

defineExpose({ open });
</script>

<template>
  <BModal v-model="shown" title="Save CSV (custom)" title-tag="h2" title-class="fs-5" centered>
    <BFormGroup label="Preset" label-for="csv-preset" class="mb-3">
      <BFormSelect id="csv-preset" :model-value="preset" :options="presetOptions" @update:model-value="pickPreset($event as PresetName)" />
    </BFormGroup>
    <div class="row g-3 mb-3">
      <BFormGroup class="col-sm-6" label="Column separator" label-for="csv-sep">
        <BFormSelect id="csv-sep" :model-value="format.separator" :options="separatorOptions" @update:model-value="set('separator', $event as CsvFormat['separator'])" />
      </BFormGroup>
      <BFormGroup class="col-sm-6" label="Decimal separator" label-for="csv-dec">
        <BFormSelect id="csv-dec" :model-value="format.decimal" :options="decimalOptions" @update:model-value="set('decimal', $event as CsvFormat['decimal'])" />
      </BFormGroup>
    </div>
    <BFormGroup label="Timestamps" label-for="csv-time" class="mb-3">
      <BFormSelect id="csv-time" :model-value="format.timestamps" :options="timeOptions" @update:model-value="set('timestamps', $event as CsvFormat['timestamps'])" />
    </BFormGroup>
    <BFormCheckbox :model-value="format.bom" :unchecked-value="false" class="mb-3" @update:model-value="set('bom', !!$event)">
      UTF-8 with BOM (Excel then shows letters like ą and ° correctly)
    </BFormCheckbox>
    <BFormCheckbox :model-value="format.infoLines" :unchecked-value="false" class="mb-3" @update:model-value="set('infoLines', !!$event)">
      Info lines at the top (# Logger, # Start, # Interval…), so this page and the command-line tool can read the file back fully
    </BFormCheckbox>
    <BFormCheckbox :model-value="!!format.recordingColumn" :unchecked-value="false" class="mb-3" @update:model-value="set('recordingColumn', !!$event)">
      Include the recording number (a Recording column also in a file with one recording; a file with several always has it)
    </BFormCheckbox>
    <div class="small text-body-secondary">Example line:</div>
    <pre class="small border rounded p-2 mb-2">{{ csvExample(format) }}</pre>
    <BAlert :model-value="!valid" variant="danger" class="py-2 mb-0">The column separator and the decimal separator must differ.</BAlert>
    <template #footer>
      <BButton variant="outline-secondary" @click="shown = false">Cancel</BButton>
      <BButton variant="primary" :disabled="!valid" @click="save"><i class="bi bi-filetype-csv"></i> Save</BButton>
    </template>
  </BModal>
</template>
