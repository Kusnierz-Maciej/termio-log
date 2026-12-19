<script setup lang="ts">
// Everything at a glance plus the everyday actions. Refreshes every second. How a recording
// starts: the start mode, or on a logger with triggers its start and stop triggers. A latched
// low-battery flag can be cleared here (lowBattery feature).
import { BProgress } from 'bootstrap-vue-next';
import { computed, shallowRef } from 'vue';
import AlarmStatus from '../components/AlarmStatus.vue';
import BatteryStatus from '../components/BatteryStatus.vue';
import BusyButton from '../components/BusyButton.vue';
import ClockStatus from '../components/ClockStatus.vue';
import InfoItem from '../components/InfoItem.vue';
import InfoList from '../components/InfoList.vue';
import Panel from '../components/Panel.vue';
import ReadingDisplay from '../components/ReadingDisplay.vue';
import RecordingButtons from '../components/RecordingButtons.vue';
import RecordingStatus from '../components/RecordingStatus.vue';
import { useLoggerActions } from '../composables/actions';
import { usePage } from '../composables/page';
import { useSession } from '../composables/session';
import { startText, stopText } from '../app/triggers';
import { modeText } from '../format';
import { type CaptureEstimate, isContinuous, type LoggingConfig, overwriteStartsOver, StartMode, type TriggerSetting } from '../hal/models';
import { readLoggingConfig } from '../hal/settings';
import { formatDateTime, formatDuration, formatTimeSpan, naiveNow } from '../hal/time';

interface Snapshot {
  config: LoggingConfig;
  stored: number;
  clock: Date;
  /** Null on a logger that cannot estimate (no captureEstimate feature). */
  estimate: CaptureEstimate | null;
  /** The memory's capacity, from the profile. */
  maxSamples: number;
  /** The start and stop triggers; null without the triggers feature. */
  triggers: TriggerSetting | null;
  /** This computer's (naive) time when the clock was read. */
  now: Date;
}

const { session, live, features, profile } = useSession();
const data = shallowRef<Snapshot | null>(null);

async function load() {
  await session.readLive();
  const snap = await session.run(async (d) => {
    const config = await readLoggingConfig(d);
    const thresholds = await d.readThresholds();
    const stored = await d.readStoredSampleCount();
    const clock = await d.readClock();
    const triggers = d.triggers ? await d.triggers.read() : null;
    return { config, thresholds, stored, clock, estimate: d.captureEstimate ? d.captureEstimate.estimate(config, stored) : null, maxSamples: d.profile.maxSamples, triggers, now: naiveNow() };
  });
  shell.thresholds.value = snap.thresholds;
  data.value = snap;
}

const shell = usePage({ load, refresh: load });
const { thresholds } = shell;
const actions = useLoggerActions();
/** Read again after an action (errors reported, e.g. when the logger was unplugged meanwhile). */
const reload = () => void shell.guard(load());

const drift = computed(() => (data.value ? (data.value.clock.getTime() - data.value.now.getTime()) / 1000 : 0));

const recordingDetail = computed(() => {
  const c = data.value?.config;
  if (!c?.isLogging) return '';
  return `${c.scheduledStart ? ` since ${formatDateTime(c.scheduledStart, false)}` : ''}, every ${formatTimeSpan(c.intervalSeconds)}`;
});

const mode = computed(() => {
  const d = data.value;
  if (!d) return '–';
  const { config: c, now } = d;
  const at = c.scheduledStart;
  return (
    modeText(c.startMode) +
    (c.startMode === StartMode.Scheduled && !c.isLogging && at ? ` at ${formatDateTime(at)}${at < now ? ' (in the past)' : ''}` : '')
  );
});

const starts = computed(() => (data.value?.triggers ? startText(data.value.triggers, data.value.now) : '–'));
const stops = computed(() => (data.value?.triggers ? stopText(data.value.triggers, data.value.now) : '–'));
/** A latched low-battery flag the logger can clear. */
const canClearBattery = computed(() => !!features.value?.lowBattery && live.value?.battery.kind === 'lowFlag' && live.value.battery.low);

const fillPercent = computed(() => {
  const d = data.value;
  return d && d.maxSamples > 0 ? (100 * d.stored) / d.maxSamples : 0;
});

const ends = computed(() => {
  const d = data.value;
  if (!d?.estimate) return '–';
  const e = d.estimate;
  if (isContinuous(e)) {
    if (!profile.value || !overwriteStartsOver(profile.value)) return 'overwrites the oldest samples';
    // The deadline for a download: the logger's clock plus the time the free memory lasts.
    const around = d.config.isLogging ? new Date(d.clock.getTime() + e.remainingSamples * e.intervalSeconds * 1000) : null;
    return `erases everything and starts again${around ? ` around ${formatDateTime(around, false)}` : ''}`;
  }
  if (d.config.isLogging && e.estimatedEnd) return `stops around ${formatDateTime(e.estimatedEnd, false)}`;
  return `stops after ${formatDuration(e.fullDurationSeconds)} of recording`;
});
</script>

<template>
  <div class="row g-3">
    <div class="col-lg-6">
      <Panel title="Now" class="h-100">
        <ReadingDisplay :reading="live" :thresholds="thresholds" />
        <InfoList class="mt-3">
          <InfoItem label="Alarms"><AlarmStatus v-if="live" class="font-monospace" :alarms="live.alarms" /><template v-else>–</template></InfoItem>
          <InfoItem label="Battery">
            <BatteryStatus v-if="live" class="font-monospace" :battery="live.battery" /><template v-else>–</template>
            <BusyButton
              v-if="canClearBattery"
              size="sm"
              variant="outline-secondary"
              class="ms-2 py-0"
              title="Clear the logger's low-battery flag, e.g. after a new battery"
              :action="actions.clearLowBattery"
              @done="reload"
              >Clear</BusyButton
            >
          </InfoItem>
          <InfoItem label="Clock">
            <ClockStatus v-if="data" class="font-monospace" :text="formatDateTime(data.clock)" :drift-seconds="drift" /><template v-else>–</template>
          </InfoItem>
        </InfoList>
      </Panel>
    </div>
    <div class="col-lg-6">
      <Panel title="Recording" class="h-100">
        <InfoList>
          <InfoItem label="Recording">
            <RecordingStatus v-if="data" :recording="data.config.isLogging" :detail="recordingDetail" /><template v-else>–</template>
          </InfoItem>
          <InfoItem v-if="!features || features.startMode" label="Start mode">{{ mode }}</InfoItem>
          <template v-if="features?.triggers">
            <InfoItem label="Starts by">{{ starts }}</InfoItem>
            <InfoItem label="Stops by">{{ stops }}</InfoItem>
          </template>
          <InfoItem label="Stored">
            <template v-if="data"
              >{{ data.stored > 0 && (profile?.samplesPerRecord ?? 1) > 1 ? 'up to ' : '' }}{{ data.stored.toLocaleString('en') }} of {{ data.maxSamples.toLocaleString('en') }} samples ({{ fillPercent.toFixed(1) }} %)</template
            >
            <template v-else>–</template>
          </InfoItem>
          <InfoItem label="Memory"><BProgress :value="fillPercent" :max="100" class="mt-1" /></InfoItem>
          <InfoItem label="Memory full">{{ ends }}</InfoItem>
        </InfoList>
      </Panel>
    </div>
  </div>
  <div class="d-flex flex-wrap gap-2 mt-3">
    <RecordingButtons :config="data?.config ?? null" @done="reload" />
    <BusyButton variant="outline-secondary" :action="actions.syncClock" @done="reload"><i class="bi bi-clock"></i> Sync clock</BusyButton>
    <BusyButton variant="outline-secondary" :action="actions.resetAlarms" @done="reload"><i class="bi bi-bell-slash"></i> Reset alarms</BusyButton>
  </div>
</template>
