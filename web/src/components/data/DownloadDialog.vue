<script setup lang="ts">
// Download from the logger, in a dialog with its progress, so the samples card stays at the top.
// Full: reads the stored count and starts straight away (downloading only reads, and Cancel stops
// it). Partial: shows the stored samples' times first and lets the user choose From and To; the
// download then starts there (only on a logger with partialDownload). run() resolves with the samples, or null when cancelled or empty.
import { BButton, BFormGroup, BFormInput, BModal, BProgress } from 'bootstrap-vue-next';
import { computed, shallowRef } from 'vue';
import { partialRange } from '../../app/data-view';
import type { LoadedSamples } from '../../composables/shell';
import { useSession } from '../../composables/session';
import { toast } from '../../composables/notify';
import { plural, storedText, temperatureDecimals } from '../../format';
import { type DownloadPlan, type Sample, type SampleRange, sampleTime } from '../../hal/models';
import { formatDateTime, formatDuration, parseNaive, toInputValue } from '../../hal/time';
import InfoItem from '../InfoItem.vue';
import InfoList from '../InfoList.vue';

const { session } = useSession();
const open = shallowRef(false);
const status = shallowRef('–');
const closeLabel = shallowRef<'Cancel' | 'Close'>('Cancel');
const progress = shallowRef<{ percent: number; text: string } | null>(null);
let abort: AbortController | null = null;
/** Resolves the step waiting for the user (the range, or Close): null for Cancel / Close. */
let answer: ((r: SampleRange | null) => void) | null = null;

const plan = shallowRef<DownloadPlan | null>(null);
const from = shallowRef('');
const to = shallowRef('');
const planEnd = computed(() => (plan.value ? sampleTime(plan.value, plan.value.total) : null));
const picked = computed(() => (plan.value ? partialRange(plan.value, parseNaive(from.value), parseNaive(to.value)) : null));

const waitForUser = () => new Promise<SampleRange | null>((r) => (answer = r));

function cancel() {
  if (abort) abort.abort();
  else answer?.(null);
}

async function run(partial: boolean): Promise<LoadedSamples | null> {
  status.value = 'Reading the logger…';
  closeLabel.value = 'Cancel';
  progress.value = null;
  plan.value = null;
  open.value = true;
  try {
    let range: SampleRange | undefined;
    if (partial) {
      const r = await pickRange();
      if (!r) return null;
      range = r;
    } else {
      const stored = await session.run((d) => d.readStoredSampleCount());
      // Only the count: the interval and start are the logger's current settings, which need not
      // be those of the recording. The summary gives the spacing of the loaded samples instead.
      if (stored === 0) return await nothingStored();
      status.value = `Downloading ${storedText(stored, session.profile)}`;
    }
    return await download(range);
  } finally {
    answer = null;
    open.value = false;
  }
}

async function nothingStored(): Promise<null> {
  status.value = 'No samples stored on the logger.';
  closeLabel.value = 'Close';
  await waitForUser();
  return null;
}

/** Partial: the stored count and the times they get from the logger's current settings. */
async function pickRange(): Promise<SampleRange | null> {
  const p = await session.run((d) => {
    if (!d.partialDownload) throw new Error('This logger cannot download part of its memory.');
    return d.partialDownload.readPlan();
  });
  if (p.total < 1) return nothingStored();
  plan.value = p;
  from.value = toInputValue(p.start);
  to.value = toInputValue(sampleTime(p, p.total));
  status.value = 'Choose the time range to download.';
  try {
    return await waitForUser();
  } finally {
    plan.value = null;
  }
}

async function download(range?: SampleRange): Promise<LoadedSamples | null> {
  if (range) status.value = `Downloading ${plural(range.last - range.first + 1, 'sample')}`;
  abort = new AbortController();
  const signal = abort.signal;
  progress.value = { percent: 0, text: 'starting…' };
  // Time left: from the rate since the first batch (the first one also carries the setup).
  let firstAt = 0;
  let firstRead = 0;
  try {
    return await session.run(async (d) => {
      const samples: Sample[] = [];
      const onProgress = (p: { read: number; total: number }) => {
        const now = performance.now();
        let left = '';
        if (!firstAt) [firstAt, firstRead] = [now, p.read];
        else if (p.read > firstRead) {
          const seconds = (((now - firstAt) / (p.read - firstRead)) * (p.total - p.read)) / 1000;
          left = p.read < p.total ? ` · about ${formatDuration(Math.max(1, Math.round(seconds)))} left` : '';
        }
        progress.value = {
          percent: p.total ? (100 * p.read) / p.total : 100,
          text: `${p.read.toLocaleString('en')} / ${p.total.toLocaleString('en')}${left}`,
        };
      };
      const stream = range ? d.partialDownload!.download(range, onProgress, signal) : d.download(onProgress, signal);
      for await (const s of stream) samples.push(s);
      const intervalSeconds = await d.readInterval();
      // Several recordings (a logger that keeps several): their own intervals, for a file each.
      const recordings = samples.some((s) => s.recording !== samples[0].recording) ? await d.listRecordings() : undefined;
      const info = d.info;
      return {
        samples,
        // Start = first sample's timestamp, as in the CLI.
        meta: {
          loggerName: info.name,
          serialNumber: info.serialNumber,
          firmwareVersion: info.firmwareVersion,
          ...(info.firmwareText ? { firmwareText: info.firmwareText } : {}),
          start: samples[0]?.timestamp ?? null,
          intervalSeconds,
          hasHumidity: info.hasHumidity,
          temperatureDecimals: temperatureDecimals(d.profile),
        },
        // Not the thresholds: the logger only has the current ones, not those of the recording.
        thresholds: null,
        source: 'download' as const,
        notes: new Map<string, string>(),
        ...(recordings ? { recordings } : {}),
      };
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      toast('Download cancelled.');
      return null;
    }
    throw e;
  } finally {
    abort = null;
  }
}

defineExpose({ run });
</script>

<template>
  <BModal v-model="open" title="Download from the logger" title-tag="h2" title-class="fs-5" centered no-header-close no-close-on-backdrop no-close-on-esc>
    <p class="mb-0">{{ status }}</p>
    <!-- Partial download: the range to download, by time. -->
    <div v-if="plan" class="mt-3">
      <InfoList narrow class="small mb-2">
        <InfoItem label="Stored samples" mono>{{ plan.total.toLocaleString('en') }}</InfoItem>
        <InfoItem label="First sample" mono>{{ formatDateTime(plan.start) }}</InfoItem>
        <InfoItem label="Interval" mono>{{ formatDuration(plan.intervalSeconds) }}</InfoItem>
        <InfoItem label="Last sample" mono>{{ planEnd && formatDateTime(planEnd) }}</InfoItem>
      </InfoList>
      <p class="small text-body-secondary">
        Times come from the logger's current start and interval.<br />
        If those changed after the recording, the times are off, as in a full download.
      </p>
      <!-- Like a range selector: From can't go past To, nor To before From (the pickers grey out the rest). -->
      <div class="row g-2">
        <BFormGroup class="col-sm-6" label="From" label-for="dt-range-from" label-class="small mb-1">
          <BFormInput id="dt-range-from" v-model="from" type="datetime-local" step="1" size="sm" :min="toInputValue(plan.start)" :max="to || undefined" />
        </BFormGroup>
        <BFormGroup class="col-sm-6" label="To" label-for="dt-range-to" label-class="small mb-1">
          <BFormInput id="dt-range-to" v-model="to" type="datetime-local" step="1" size="sm" :min="from || undefined" :max="planEnd ? toInputValue(planEnd) : undefined" />
        </BFormGroup>
      </div>
      <div class="small mt-2" :class="{ 'text-danger': picked?.error }">{{ picked?.text }}</div>
    </div>
    <div v-if="progress" class="mt-3">
      <BProgress :value="progress.percent" :max="100" aria-label="Download progress" />
      <div class="font-monospace small text-body-secondary mt-1">{{ progress.text }}</div>
    </div>
    <template #footer>
      <BButton v-if="plan" variant="primary" :disabled="!picked?.range" @click="answer?.(picked!.range)"><i class="bi bi-download"></i> Download</BButton>
      <BButton variant="outline-secondary" @click="cancel">{{ closeLabel }}</BButton>
    </template>
  </BModal>
</template>
