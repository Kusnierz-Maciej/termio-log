<script setup lang="ts">
// Calibration (the vendor app's hidden "Korekta" tab), the link test, the diagnostics dump, the
// XML logger dump and the protocol log. The page shows with no logger chosen too: the dump can then pick any HID device.
import { computed, useTemplateRef } from 'vue';
import CalibrationPanel from '../components/service/CalibrationPanel.vue';
import DiagnosticsPanel from '../components/service/DiagnosticsPanel.vue';
import LinkTestPanel from '../components/service/LinkTestPanel.vue';
import ProtocolLog from '../components/service/ProtocolLog.vue';
import XmlDumpPanel from '../components/service/XmlDumpPanel.vue';
import { usePage } from '../composables/page';
import { useSession } from '../composables/session';

// The link test speaks Modbus to the chosen logger: not offered for an XML logger.
const { profile } = useSession();
const xml = computed(() => profile.value?.line === 'xml');

// The page's hooks are the calibration's: it is the only part that reads on show and has edits.
const calibration = useTemplateRef<InstanceType<typeof CalibrationPanel>>('calibration');
usePage({
  load: async () => calibration.value?.load(),
  refresh: async () => calibration.value?.refresh(),
  dirty: computed(() => calibration.value?.dirty ?? false),
  revert: () => calibration.value?.revert(),
});
</script>

<template>
  <div class="row g-3 mb-3">
    <div class="col-12 col-xl-7"><CalibrationPanel ref="calibration" /></div>
    <div v-if="!xml" class="col-12 col-xl-5"><LinkTestPanel /></div>
  </div>
  <DiagnosticsPanel class="mb-3" />
  <XmlDumpPanel class="mb-3" />
  <ProtocolLog />
</template>
