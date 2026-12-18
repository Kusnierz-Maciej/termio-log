<script setup lang="ts">
// Erase all recordings on the logger (erase feature): a button and a confirmation, refused while
// recording. Show it only when features.erase. With `downloadFirst` (the Data page) and samples
// stored, the confirmation offers to download them first (then nothing is erased). Emits done
// after erasing.
import { RefusedError } from '../hal/logger-device';
import { ask, toast } from '../composables/notify';
import { useSession } from '../composables/session';
import { useShell } from '../composables/shell';
import { storedText } from '../format';
import BusyButton from './BusyButton.vue';

const { size, downloadFirst } = defineProps<{ size?: 'sm' | 'md' | 'lg'; downloadFirst?: () => Promise<unknown> }>();
const emit = defineEmits<{ done: [] }>();
const { session, live, profile } = useSession();
const shell = useShell();

async function erase() {
  const { recording, stored } = await session.run(async (d) => ({ recording: (await d.readLive()).isLogging, stored: await d.readStoredSampleCount() }));
  if (recording) throw new RefusedError('Stop recording first: the logger cannot erase while recording.');
  const offer = !!downloadFirst && stored > 0;
  const body =
    stored > 0
      ? `This erases every recording stored on the logger (${storedText(stored, profile.value)}). It cannot be undone.` +
        (offer ? '\n\nDownload them first and save them as CSV to keep them.' : '\n\nDownload them on the Data page first to keep them.')
      : 'The logger reports no samples stored. Erase its memory anyway?';
  const buttons = [
    ...(offer ? [{ label: 'Download first' }] : []),
    { label: 'Erase', variant: 'outline-danger' as const },
    { label: 'Cancel', variant: 'outline-secondary' as const },
  ];
  const answer = await ask('Erase the logger’s memory?', body, buttons);
  if (answer === null || buttons[answer].label === 'Cancel') return;
  if (buttons[answer].label === 'Download first') {
    await downloadFirst!();
    return;
  }
  await session.run((d) => {
    if (!d.erase) throw new Error('This logger cannot erase its memory.');
    return d.erase.run();
  });
  await shell.refreshStatus();
  toast('The logger’s memory is erased.', 'success');
  emit('done');
}
</script>

<template>
  <!-- The wrapper shows why while the button is disabled (a disabled button gets no hover). -->
  <span class="d-inline-block" :title="live?.isLogging ? 'Stop recording first: the logger cannot erase while recording.' : ''">
    <BusyButton :size="size" variant="outline-danger" :disabled="!!live?.isLogging" :action="erase"><i class="bi bi-trash"></i> Erase memory…</BusyButton>
  </span>
</template>
