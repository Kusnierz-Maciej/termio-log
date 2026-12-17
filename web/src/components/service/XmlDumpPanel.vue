<script setup lang="ts">
// The read-only dump of an XML logger (FT260 bridge, 0403:6030), for the first session with the
// new loggers: only the reading commands (c a d X x f), every reply saved as bytes and text in one
// JSON file. When the session holds an XML logger, the dump goes through the session (its
// connection closed for the dump); otherwise the bridge is picked here. In Demo it reads the
// synthetic files instead.
import { computed, shallowRef } from 'vue';
import { toast } from '../../composables/notify';
import { useSession } from '../../composables/session';
import { saveFile } from '../../files';
import { fileStamp } from '../../format';
import { Ft260Filter, WebFt260Transport } from '../../hal/ft260';
import type { ByteTransport } from '../../hal/transport';
import { DumpAllowed, dumpJson, readDumpReply, type XmlDumpDevice, type XmlDumpReply } from '../../hal/xml-dump';
import { xmlSampleMock } from '../../hal/xml-samples';
import { XmodemCommandClient } from '../../hal/xmodem';
import { isWebHidSupported } from '../../hal/webhid-transport';
import BusyButton from '../BusyButton.vue';
import Panel from '../Panel.vue';

const { session, mode, profile } = useSession();
const step = shallowRef('');
const device = shallowRef<XmlDumpDevice | null>(null);
const replies = shallowRef<XmlDumpReply[]>([]);
const demo = computed(() => mode.value === 'demo');

const uartText = computed(() => {
  const d = device.value;
  if (!d || d.uartSetupConfirmed === null) return null;
  const u = d.uartSettings;
  return u ? `${u.baudRate} bps, ${u.dataBits} data bits, parity ${u.parity}, flow control ${u.flowControl}` : 'the bridge did not report its settings';
});

async function openBridge(): Promise<WebFt260Transport | null> {
  if (!isWebHidSupported()) throw new Error('This browser cannot talk to USB devices (WebHID): use Chrome or Edge.');
  const [bridge] = await navigator.hid.requestDevice({ filters: [Ft260Filter] });
  if (!bridge) return null;
  const transport = new WebFt260Transport(bridge);
  await transport.open();
  return transport;
}

const bridgeDevice = (b: WebFt260Transport): XmlDumpDevice => ({
  transport: 'FT260 0403:6030 (WebHID)',
  uartSettings: b.uartSettings,
  uartSetupConfirmed: b.uartSetupConfirmed,
});

async function readAll(transport: ByteTransport) {
  const client = new XmodemCommandClient(transport);
  try {
    for (const c of DumpAllowed) {
      step.value = `Reading ${c}…`;
      const reply = await readDumpReply(client, c, (n) => (step.value = `Reading ${c}: ${n} blocks`));
      replies.value = [...replies.value, reply];
    }
  } finally {
    step.value = '';
  }
}

async function dump() {
  replies.value = [];
  device.value = null;
  if (session.line === 'xml') {
    // The session's own XML logger (or the XML demo): the session lends its link for the dump.
    await session.runRaw(
      async (t) => {
        device.value = t instanceof WebFt260Transport ? bridgeDevice(t) : { transport: 'mock (demo logger)', uartSettings: null, uartSetupConfirmed: null };
        await readAll(t);
      },
      undefined,
      'xml',
    );
  } else if (demo.value) {
    const mock = xmlSampleMock();
    await mock.open();
    device.value = { transport: 'mock (synthetic files)', uartSettings: null, uartSetupConfirmed: null };
    await readAll(mock);
  } else {
    const bridge = await openBridge();
    if (!bridge) return;
    device.value = bridgeDevice(bridge);
    try {
      await readAll(bridge);
    } finally {
      await bridge.close();
    }
  }
  if (!device.value) return;
  const version = __APP_VERSION__?.version ?? 'dev';
  const taken = new Date();
  const json = dumpJson({ tool: `termiolog ${version} (web)`, taken, device: device.value, replies: replies.value });
  if (await saveFile(`termiolog-dump-${fileStamp()}.json`, json, 'application/json', 'XML logger dump (JSON)'))
    toast('Dump saved.', 'success');
}
</script>

<template>
  <Panel title="XML logger dump">
    <template #help>
      <ul class="ps-3 mb-0">
        <li>For the newer loggers with the FT260 USB bridge (USB 0403:6030). The app's support for them is built from the vendor's documents and not yet checked on one: this file is what checks it.</li>
        <li>Sends only the commands that read: {{ DumpAllowed.join(' ') }}. Nothing on the logger changes.</li>
        <li>The file holds every reply as it came and as text: send it to us.</li>
        <li>In Demo it reads made-up sample files instead.</li>
      </ul>
    </template>
    <p class="small text-body-secondary">
      Reads everything a newer (XML) logger lets us read into a file, changing nothing.
      {{ profile?.line === 'xml' ? (demo ? 'Demo: reads the demo logger.' : 'Reads the connected logger.') : demo ? 'Demo: reads the sample files.' : 'Pick the logger (it shows as an FTDI device) when asked.' }}
    </p>
    <BusyButton variant="outline-primary" :action="dump"><i class="bi bi-filetype-json"></i> Read and save…</BusyButton>
    <div v-if="step" class="font-monospace small text-body-secondary mt-2">{{ step }}</div>
    <template v-if="replies.length">
      <p v-if="uartText" class="small mt-3 mb-1">
        UART: {{ uartText }}
        <span v-if="device?.uartSetupConfirmed" class="text-success">(as set)</span>
        <span v-else class="text-warning">(not as set: 57600 8N1, flow control 4)</span>
      </p>
      <table class="table table-sm small mt-2 mb-0">
        <thead>
          <tr>
            <th scope="col">Command</th>
            <th scope="col">Reply</th>
            <th scope="col" class="text-end">Bytes</th>
            <th scope="col" class="text-end">Time</th>
            <th scope="col">Our parsers</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in replies" :key="r.command">
            <td class="font-monospace">{{ r.command }}</td>
            <td :class="r.ok ? 'text-success' : 'text-danger'">{{ r.ok ? 'OK' : r.error }}</td>
            <td class="text-end">{{ r.ok ? r.raw.length : '' }}</td>
            <td class="text-end">{{ r.ms }} ms</td>
            <td>{{ r.check ?? (r.ok ? '—' : '') }}</td>
          </tr>
        </tbody>
      </table>
    </template>
  </Panel>
</template>
