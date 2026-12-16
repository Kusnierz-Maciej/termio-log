<script setup lang="ts">
// Calibration (the vendor app's hidden "Korekta" tab): the offsets now, new ones with a preview
// on the reading now, or back to "not set". The Service page forwards its page hooks (load,
// refresh, unsaved edits) to this panel.
import { BAlert, BButton, BFormCheckbox, BFormGroup, BFormInput } from 'bootstrap-vue-next';
import { computed, shallowRef } from 'vue';
import { calibrationChangeLines, describeCorrection, parseCorrection, withNewOffset } from '../../app/service-text';
import { ask, toast } from '../../composables/notify';
import { useSession } from '../../composables/session';
import type { Calibration, LiveReading } from '../../hal/models';
import BusyButton from '../BusyButton.vue';
import Panel from '../Panel.vue';

const { session, connected, features } = useSession();
/** Connected to a logger without offset calibration (features.offsetCalibration). */
const unsupported = computed(() => connected.value && features.value !== null && !features.value.offsetCalibration);
const loaded = shallowRef<Calibration | null>(null);
const reading = shallowRef<LiveReading | null>(null);
const hasHumidity = shallowRef(false);
const newTemp = shallowRef<string | number>('');
const newHum = shallowRef<string | number>('');
const unset = shallowRef(false);

const filled = (v: string | number) => String(v).trim() !== '';
const dirty = computed(() => filled(newTemp.value) || (hasHumidity.value && filled(newHum.value)) || unset.value);
const shown = computed(() => connected.value && loaded.value !== null);

interface Row {
  key: 'temp' | 'hum';
  name: string;
  unit: string;
  current: string;
  now: string;
  with: string;
}

const rows = computed<Row[]>(() => {
  const cal = loaded.value;
  if (!cal) return [];
  const r = reading.value;
  const row = (key: 'temp' | 'hum', name: string, unit: string, now: number | null, offset: number | null, raw: number | null | undefined, typed: string | number): Row => ({
    key,
    name,
    unit,
    current: describeCorrection(offset, raw, unit),
    now: now === null ? '' : now.toFixed(1),
    with: now === null ? '' : withNewOffset(now, offset, typed, unset.value).toFixed(1),
  });
  return [
    row('temp', 'Temperature', '°C', r?.temperature ?? null, cal.tempOffset, cal.tempRaw, newTemp.value),
    ...(hasHumidity.value ? [row('hum', 'Humidity', '%RH', r?.humidity ?? null, cal.humOffset, cal.humRaw, newHum.value)] : []),
  ];
});

async function load() {
  const r = await session.run(async (d) => ({ cal: d.offsetCalibration ? await d.offsetCalibration.read() : null, hasHum: d.info.hasHumidity }));
  loaded.value = r.cal;
  hasHumidity.value = r.hasHum;
  await refresh();
}

/** Keeps "Reading now" current at the top bar's refresh rate. */
async function refresh() {
  if (loaded.value) reading.value = await session.readLive();
}

function revert() {
  newTemp.value = '';
  newHum.value = '';
  unset.value = false;
}

async function apply() {
  const current = loaded.value;
  if (!current || !dirty.value) return;
  const temp = parseCorrection(newTemp.value);
  const hum = hasHumidity.value ? parseCorrection(newHum.value) : null;
  const toUnset = unset.value;
  if (toUnset && (temp !== null || hum !== null)) throw new RangeError('Either type new values or return to "not set", not both.');
  const lines = calibrationChangeLines(current, temp, hum, toUnset, hasHumidity.value);
  const answer = await ask('Write calibration?', `${lines.join('\n')}\n\nHave you noted the current values? The logger keeps no other copy.`, [
    { label: 'Write', variant: 'danger' },
    { label: 'Cancel', variant: 'outline-secondary' },
  ]);
  if (answer !== 0) return;
  await session.run((d) => {
    const cal = d.offsetCalibration;
    if (!cal) throw new Error('This logger has no offset calibration.');
    return toUnset ? cal.unset() : cal.set({ tempOffset: temp, humOffset: hum });
  });
  revert();
  await load();
  toast('Calibration written.', 'success');
}

defineExpose({ load, refresh, dirty, revert });
</script>

<template>
  <Panel title="Calibration" class="h-100">
    <template #help>
      <ul class="ps-3 mb-0">
        <li>Offsets go from −10 to 10.</li>
        <li>Leave a box empty to keep its value.</li>
        <li><em>If applied</em>: the reading now plus the offset the logger would hold after Apply.</li>
      </ul>
    </template>
    <p v-if="unsupported" class="text-body-secondary mb-0">This logger has no offset calibration.</p>
    <template v-else>
      <BAlert :model-value="true" variant="warning">
        <p class="mb-1"><strong>Service setting</strong>, normally set once at production.</p>
        <p class="mb-0">Write down the current values before you change them: the logger keeps no other copy, so your note is the only way back.</p>
      </BAlert>
      <BAlert :model-value="true" variant="info">
        <p class="mb-1"><strong>May have no effect.</strong> The offsets are written and read back correctly, as by the vendor app.</p>
        <p class="mb-0">
          But on a tested TERMIOPLUS even +10 changed nothing: not the reading here, not the recorded samples, not the display. Check
          your logger's display after Apply.
        </p>
      </BAlert>
      <p v-if="!shown" class="text-body-secondary mb-0">Connect the logger to see the calibration.</p>
      <template v-else>
        <div v-for="r in rows" :key="r.key" class="row g-2 align-items-end mb-2">
          <div class="col-12 small text-body-secondary">{{ r.name }}: offset now {{ r.current }}</div>
          <BFormGroup class="col-sm-4" :label="`Reading now (${r.unit})`" label-class="small mb-1" :label-for="`sv-now-${r.key}`">
            <BFormInput :id="`sv-now-${r.key}`" :model-value="r.now" class="font-monospace" readonly tabindex="-1" />
          </BFormGroup>
          <BFormGroup class="col-sm-4" :label="`New offset (${r.unit})`" label-class="small mb-1" :label-for="`sv-new-${r.key}`">
            <BFormInput
              v-if="r.key === 'temp'"
              :id="`sv-new-${r.key}`"
              v-model="newTemp"
              type="number"
              step="0.1"
              min="-10"
              max="10"
              placeholder="keep"
            />
            <BFormInput v-else :id="`sv-new-${r.key}`" v-model="newHum" type="number" step="0.1" min="-10" max="10" placeholder="keep" />
          </BFormGroup>
          <BFormGroup class="col-sm-4" :label="`If applied (${r.unit})`" label-class="small mb-1" :label-for="`sv-with-${r.key}`">
            <BFormInput :id="`sv-with-${r.key}`" :model-value="r.with" class="font-monospace" readonly tabindex="-1" />
          </BFormGroup>
        </div>
        <BFormCheckbox v-model="unset" :unchecked-value="false" class="mt-2">Return to "not set", as from the factory</BFormCheckbox>
        <div class="d-flex gap-2 mt-3">
          <BusyButton variant="primary" :disabled="!dirty" :action="apply">Apply…</BusyButton>
          <BButton variant="outline-secondary" :disabled="!dirty" @click="revert">Revert</BButton>
        </div>
      </template>
    </template>
  </Panel>
</template>
