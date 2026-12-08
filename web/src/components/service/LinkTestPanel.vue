<script setup lang="ts">
// The link test: read-only requests of two reply sizes, without retries, and a verdict with
// what to do about it.
import { BAlert, BFormInput, BInputGroup } from 'bootstrap-vue-next';
import { computed, shallowRef } from 'vue';
import { LinkVerdictText, linkTestRows } from '../../app/service-text';
import { useSession } from '../../composables/session';
import { type LinkTestStep, linkVerdict } from '../../hal/link-test';
import BusyButton from '../BusyButton.vue';
import Panel from '../Panel.vue';

const { session } = useSession();
const rounds = shallowRef<string | number>(10);
const progress = shallowRef('');
const steps = shallowRef<LinkTestStep[] | null>(null);
const verdict = computed(() => (steps.value ? linkVerdict(steps.value) : null));

async function run() {
  const n = Math.max(1, Math.min(100, Number(rounds.value) || 10));
  steps.value = null;
  // The test closes the session's connection; open it again after, as the diagnostics dump does,
  // or the page would show "not connected" until the next call.
  const reconnect = session.isConnected;
  try {
    steps.value = await session.runLinkTest(n, (done, total) => (progress.value = `${done} / ${total}`));
  } finally {
    progress.value = '';
    if (reconnect) await session.run(() => Promise.resolve()).catch(() => {});
  }
}
</script>

<template>
  <Panel title="Link test" class="h-100">
    <template #help>Checks the USB link with read-only requests of two reply sizes, without retries, and suggests a fix.</template>
    <div class="d-flex flex-wrap gap-2 align-items-center">
      <BInputGroup prepend="Rounds" class="w-auto">
        <BFormInput v-model="rounds" type="number" min="1" max="100" style="width: 5rem" aria-label="Rounds" />
      </BInputGroup>
      <BusyButton variant="outline-primary" :action="run">Run link test</BusyButton>
      <span class="small text-body-secondary">{{ progress }}</span>
    </div>
    <div v-if="steps && verdict" class="mt-3">
      <BAlert :model-value="true" :variant="verdict === 'ok' ? 'success' : 'danger'" class="mb-2">
        <strong>{{ LinkVerdictText[verdict].text }}</strong> {{ LinkVerdictText[verdict].advice }}
      </BAlert>
      <table class="table table-sm mb-0">
        <thead>
          <tr><th>Reply</th><th>OK</th><th>Details</th></tr>
        </thead>
        <tbody>
          <tr v-for="r in linkTestRows(steps)" :key="r.reply">
            <td>{{ r.reply }}</td>
            <td>{{ r.ok }}</td>
            <td>{{ r.details }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </Panel>
</template>
