<script setup lang="ts">
// The diagnostics dump: everything a device lets us read, to a file the user can send us. Works
// on the session's logger, Demo, or any HID device picked with Change… (then without samples, so
// nothing is written).
import { BFormGroup, BFormInput, BFormTextarea, BInputGroup, BProgress } from 'bootstrap-vue-next';
import { computed, shallowRef } from 'vue';
import { buildDiagnosticsFile, describeHid, diagnosticsFileName, summaryText } from '../../app/diagnostics-file';
import { hex4 } from '../../app/service-text';
import { ask, toast } from '../../composables/notify';
import { useSession } from '../../composables/session';
import { saveFile } from '../../files';
import { fileStamp } from '../../format';
import { collectDiagnostics } from '../../hal/diagnostics';
import { isLogger, isWebHidSupported } from '../../hal/webhid-transport';
import BusyButton from '../BusyButton.vue';
import Panel from '../Panel.vue';

const { session, mode, info } = useSession();
/** A device picked with Change…; null = the session's logger. */
const picked = shallowRef<HIDDevice | null>(null);
const model = shallowRef('');
const issue = shallowRef('');
const progress = shallowRef<{ percent: number; step: string } | null>(null);

const deviceName = computed(() => {
  const p = picked.value;
  if (p && p !== session.hidDevice) return `${p.productName || 'unnamed device'} (USB ${hex4(p.vendorId)}:${hex4(p.productId)})`;
  if (mode.value === 'demo') return 'Demo logger';
  if (mode.value === 'device') return info.value ? `${info.value.name || 'logger'} (serial ${info.value.serialNumber})` : 'the chosen logger';
  return null;
});

/** Change…: pick any HID device (the picker lists all of them) for the dump. */
async function pick(): Promise<HIDDevice | null> {
  if (!isWebHidSupported()) throw new Error('This browser cannot talk to USB devices (WebHID): use Chrome or Edge.');
  const [chosen] = await navigator.hid.requestDevice({ filters: [] });
  if (chosen) picked.value = chosen;
  return chosen ?? null;
}

/**
 * Collect the dump and offer it as a file: from the device picked with Change…, else the
 * session's logger (or Demo); with neither, ask for a device first. Only a TermioLog logger (by
 * USB IDs) or Demo gets the samples read, the one step that writes.
 */
async function save() {
  if (!picked.value && session.mode === 'none' && !(await pick())) return;
  const other = picked.value && picked.value !== session.hidDevice ? picked.value : undefined;
  const hid = other ?? session.hidDevice;
  const isDemo = !other && session.mode === 'demo';
  // The session's own logger is closed for the dump (also when picked again in the picker).
  const reconnect = session.isConnected && !other;

  progress.value = { percent: 0, step: '' };
  const onProgress = (done: number, total: number, step: string) =>
    (progress.value = { percent: total ? Math.round((done / total) * 100) : 0, step: `${step} (${done} / ${total})` });
  let data;
  try {
    data = await session.runRaw((t) => collectDiagnostics(t, { allowWrites: isDemo || (!!hid && isLogger(hid)), onProgress }), other);
  } finally {
    progress.value = null;
    if (reconnect) await session.run(() => Promise.resolve()).catch(() => {});
  }

  const file = buildDiagnosticsFile(
    data,
    {
      app: __APP_VERSION__ ? { version: __APP_VERSION__.version, commit: __APP_VERSION__.commit } : null,
      userAgent: navigator.userAgent,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      source: isDemo ? 'demo' : 'device',
      hid: hid ? describeHid(hid) : null,
    },
    { model: model.value, issue: issue.value },
  );
  const answer = await ask('Diagnostics collected', `${summaryText(file.summary, data.durationMs)}\n\nThe file includes the logger's name and serial number.`, [
    { label: 'Save file…', variant: 'primary' },
    { label: 'Discard', variant: 'outline-secondary' },
  ]);
  if (answer !== 0) return;
  if (await saveFile(diagnosticsFileName(file, fileStamp()), JSON.stringify(file, null, 2), 'application/json', 'Diagnostics (JSON)'))
    toast('Diagnostics saved.', 'success');
}
</script>

<template>
  <Panel title="Diagnostics">
    <template #help>
      Reads every register the logger answers, a short link test and up to 100 stored samples, raw and decoded. Nothing is written
      except the download pointer, which is moved to read the samples and then put back. Works on any HID device: for other devices
      the samples are skipped, so nothing is written at all.
    </template>
    <p class="small text-body-secondary">
      For a logger we do not support, or one that misbehaves: saves all the data it lets us read to a file you can send us. Takes a few
      seconds, up to a minute if the device does not answer.
    </p>
    <BInputGroup prepend="Device" class="mb-2">
      <BusyButton variant="outline-secondary" class="text-start" title="Choose the device (any USB device)" :action="pick">{{
        deviceName ? `${deviceName} · Change…` : 'Select…'
      }}</BusyButton>
    </BInputGroup>
    <BInputGroup prepend="Model" class="mb-2">
      <BFormInput v-model="model" aria-label="Model" placeholder="optional: full name from the label or box, e.g. TERMIOPLUS-E" />
    </BInputGroup>
    <BFormGroup label="Issue (optional)" label-for="sv-dg-issue" label-class="small mb-1" class="mb-3">
      <BFormTextarea id="sv-dg-issue" v-model="issue" rows="2" placeholder="what is wrong, e.g. the display shows 21.4 °C, this page 42.8 °C" />
    </BFormGroup>
    <BusyButton variant="outline-primary" :action="save"><i class="bi bi-filetype-json"></i> Save diagnostics data…</BusyButton>
    <div v-if="progress" class="mt-3">
      <BProgress :value="progress.percent" :max="100" aria-label="Diagnostics progress" />
      <div class="font-monospace small text-body-secondary mt-1">{{ progress.step }}</div>
    </div>
  </Panel>
</template>
