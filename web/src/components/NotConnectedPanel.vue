<script setup lang="ts">
// Shown instead of a page that needs the logger while there is no connection.
import { BAlert, BButton, BCard } from 'bootstrap-vue-next';
import { RouterLink } from 'vue-router';
import { useSession } from '../composables/session';
import { useShell } from '../composables/shell';
import DemoButton from './DemoButton.vue';

const shell = useShell();
const { mode, lastError } = useSession();
</script>

<template>
  <div>
    <BAlert :model-value="!!lastError" variant="danger">Could not talk to the logger: {{ lastError }}</BAlert>
    <BCard>
      <h2 class="h5 card-title">Connect the logger</h2>
      <p>
        Plug in the Termoprodukt Logger, then choose <strong>Connect</strong> and pick <em>Logger</em> or <em>FT260</em> in the browser's list. A
        logger with docking station (<em>Logger</em>) is remembered and next time connects by itself; one with USB port (<em>FT260</em>)
        has to be picked again after it was unplugged.
      </p>
      <p class="mb-2">
        To look at readings saved earlier, <strong>Open a saved CSV</strong> needs no logger. To try the page without one,
        <strong>Demo</strong> runs on a simulated logger; nothing is written anywhere.
      </p>
      <ul class="small text-body-secondary mb-3">
        <li>
          On Apple Silicon Macs, connect a logger with a docking station through a USB hub or dock; with an adapter it loses
          bytes and every command fails. <em>Service → Link test</em> checks this. A logger with USB port needs no hub.
        </li>
        <li>Close the <code>termiolog</code> command-line tool first; only one program can use the logger.</li>
      </ul>
      <div class="d-flex gap-2">
        <BButton variant="primary" :disabled="!shell.webHidSupported" @click="shell.connect()"
          ><i class="bi bi-usb-symbol"></i> Connect</BButton
        >
        <RouterLink class="btn btn-outline-primary" :to="{ name: 'data' }"><i class="bi bi-folder2-open"></i> Open a saved CSV</RouterLink>
        <DemoButton class="ms-auto" />
        <BButton v-if="mode === 'device'" variant="outline-secondary" @click="shell.retry()">Try again</BButton>
      </div>
    </BCard>
  </div>
</template>
