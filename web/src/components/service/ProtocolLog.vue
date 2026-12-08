<script setup lang="ts">
// The latest 100 Modbus frames, newest first: sent (→) and received (←), with the CRC check.
// Redrawn at most once per frame (a download logs hundreds), and not while the page is hidden
// or the log is paused. Copy takes all of the last 1000.
import { BButton, BFormCheckbox } from 'bootstrap-vue-next';
import { onActivated, onDeactivated, onMounted, onUnmounted, shallowRef, watch } from 'vue';
import { frameLine, frameResult, frameTime } from '../../app/service-text';
import type { LoggedFrame } from '../../app/session';
import { toast } from '../../composables/notify';
import { useSession } from '../../composables/session';
import { toHex } from '../../hal/modbus';
import Panel from '../Panel.vue';

const { session } = useSession();
const paused = shallowRef(false);
const rows = shallowRef<LoggedFrame[]>([]);
let active = true;
let scheduled = false;

function render() {
  if (paused.value || !active) return;
  rows.value = session.frames.slice(-100).reverse();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    render();
  });
}

onMounted(() => session.addEventListener('frames', schedule));
onUnmounted(() => session.removeEventListener('frames', schedule));
onActivated(() => {
  active = true;
  render();
});
onDeactivated(() => (active = false));
watch(paused, render);

async function copy() {
  await navigator.clipboard.writeText(session.frames.map(frameLine).join('\n'));
  toast('Protocol log copied.');
}

const tone = (f: LoggedFrame) => (f.direction === 'tx' ? '' : f.ok ? 'text-success' : 'text-danger');
</script>

<template>
  <Panel title="Protocol log" no-body>
    <template #help>
      <ul class="ps-3 mb-0">
        <li>The latest 100 Modbus frames, newest first.</li>
        <li>Sent (→) and received (←), with the CRC check.</li>
        <li><em>Copy</em> takes all of the last 1000.</li>
      </ul>
    </template>
    <template #actions>
      <BFormCheckbox v-model="paused" :unchecked-value="false" switch class="mb-0 small">Pause</BFormCheckbox>
      <BButton size="sm" variant="outline-secondary" @click="copy">Copy</BButton>
      <BButton size="sm" variant="outline-secondary" @click="session.clearFrames()">Clear</BButton>
    </template>
    <div class="card-body">
      <div class="overflow-auto" style="max-height: 24rem">
        <table class="table table-sm font-monospace small mb-0">
          <thead class="sticky-top">
            <tr>
              <th class="text-nowrap">Time</th>
              <th></th>
              <th class="w-100">Bytes</th>
              <th class="text-nowrap">Result</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(f, i) in rows" :key="i">
              <td class="text-nowrap">{{ frameTime(f.time) }}</td>
              <td>{{ f.direction === 'tx' ? '→' : '←' }}</td>
              <td class="text-break">
                <template v-if="f.bytes.length">{{ toHex(f.bytes) }}</template><span v-else class="text-body-secondary">(nothing)</span>
              </td>
              <td class="text-nowrap" :class="tone(f)">{{ frameResult(f) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </Panel>
</template>
