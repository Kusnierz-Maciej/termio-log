<script setup lang="ts">
// Name, clock and identity, plus a settings backup, and erasing the memory on a logger that can
// (erase feature) and flash on alarm on one that has the setting (also on the Live page). The name is
// an edit (Apply); the clock and flash buttons act straight away.
import { BButton, BFormInput, BFormText, BInputGroup } from 'bootstrap-vue-next';
import { computed, onActivated, onDeactivated, onUnmounted, shallowRef } from 'vue';
import { RouterLink } from 'vue-router';
import { formatRevision } from '../app/csv';
import { readSettingsBackup } from '../app/settings-backup';
import BusyButton from '../components/BusyButton.vue';
import ClockStatus from '../components/ClockStatus.vue';
import EraseButton from '../components/EraseButton.vue';
import InfoItem from '../components/InfoItem.vue';
import InfoList from '../components/InfoList.vue';
import Panel from '../components/Panel.vue';
import { useLoggerActions } from '../composables/actions';
import { toast } from '../composables/notify';
import { usePage } from '../composables/page';
import { useSession } from '../composables/session';
import { saveFile } from '../files';
import { fileStamp } from '../format';
import { NameBytes, nameByteCount } from '../hal/codec';
import { AlarmMode, type DeviceInfo } from '../hal/models';
import { formatDate, formatDateTime, naiveNow, parseNaive, toInputValue } from '../hal/time';

const { session, profile, features } = useSession();
/** The name's limit in bytes, from the logger's profile. */
const maxBytes = computed(() => profile.value?.nameMaxBytes ?? NameBytes);
const actions = useLoggerActions();

/** The name as read from the logger; null before the first read. */
const loadedName = shallowRef<string | null>(null);
const name = shallowRef('');
const info = shallowRef<DeviceInfo | null>(null);
/** Logger clock minus this computer's, in ms; the shown clocks tick without asking the logger. */
const drift = shallowRef<number | null>(null);
const now = shallowRef(naiveNow());
const setTo = shallowRef('');

/** Whether the logger flashes (LED or screen) on an alarm; null without the setting. */
const flash = shallowRef<boolean | null>(null);
/** No channel raises an alarm: it would never flash. */
const alarmsOff = shallowRef(false);

const dirty = computed(() => loadedName.value !== null && name.value !== loadedName.value);
const nameBytes = computed(() => nameByteCount(name.value));
const tooLong = computed(() => nameBytes.value > maxBytes.value);

async function load() {
  const r = await session.run(async (d) => ({
    name: await d.readName(),
    clock: await d.readClock(),
    info: d.info,
    flash: (await d.alarmFlash?.read()) ?? null,
    modes: (await d.alarmMode?.read()) ?? null,
  }));
  now.value = naiveNow();
  drift.value = r.clock.getTime() - now.value.getTime();
  loadedName.value = r.name;
  name.value = r.name;
  info.value = r.info;
  flash.value = r.flash;
  alarmsOff.value = r.modes?.temperature === AlarmMode.Off && (r.modes.humidity ?? AlarmMode.Off) === AlarmMode.Off;
  if (!setTo.value) setTo.value = toInputValue(now.value);
}

function revert() {
  if (loadedName.value !== null) name.value = loadedName.value;
}

usePage({ load, dirty, revert });

// The clocks tick every second while the page is shown.
let timer: ReturnType<typeof setInterval> | undefined;
const stopTicking = () => clearInterval(timer);
onActivated(() => {
  stopTicking();
  timer = setInterval(() => (now.value = naiveNow()), 1000);
});
onDeactivated(stopTicking);
onUnmounted(stopTicking);

async function apply() {
  if (!dirty.value) return;
  const value = name.value;
  if (nameByteCount(value) > maxBytes.value)
    throw new RangeError(`The name is too long: the logger keeps ${maxBytes.value} bytes (letters like ą or ł take two).`);
  await session.run((d) => d.setName(value));
  session.refreshInfo(); // the top bar shows the name
  await load();
  toast('Name saved.', 'success');
}

async function syncClock() {
  await actions.syncClock();
  await load();
}

async function setClock() {
  const value = parseNaive(setTo.value);
  if (!value) throw new RangeError('Choose the date and time to set.');
  await session.run((d) => d.setClock(value));
  await load();
  toast(`Clock set to ${formatDateTime(value)}.`, 'success');
}

async function toggleFlash() {
  const on = !flash.value;
  await session.run(async (d) => {
    await d.alarmFlash?.set(on);
    flash.value = (await d.alarmFlash?.read()) ?? null;
  });
  toast(`Flash on alarm turned ${on ? 'on' : 'off'}.`, 'success');
}

async function backup() {
  const data = await session.run(readSettingsBackup);
  if (await saveFile(`termiolog-${data.info.serialNumber}-settings-${fileStamp()}.json`, JSON.stringify(data, null, 2), 'application/json', 'JSON file'))
    toast('Settings backup saved.', 'success');
}

const activated = computed(() => {
  const i = info.value;
  if (!i) return '–';
  return i.isActivated ? (i.activationDate ? formatDate(i.activationDate) : 'yes') : 'no';
});
</script>

<template>
  <div class="row g-3">
    <div class="col-lg-6">
      <Panel title="Name" class="h-100">
        <BFormInput v-model="name" :state="tooLong ? false : null" autocomplete="off" aria-label="Logger name" />
        <BFormText :text-variant="tooLong ? 'danger' : undefined">{{ nameBytes }} of {{ maxBytes }} bytes (letters like ą or ł take two)</BFormText>
        <div class="d-flex gap-2 mt-3">
          <BusyButton variant="primary" :disabled="!dirty" :action="apply">Apply</BusyButton>
          <BButton variant="outline-secondary" :disabled="!dirty" @click="revert">Revert</BButton>
        </div>
      </Panel>
    </div>
    <div class="col-lg-6">
      <Panel title="Clock" class="h-100">
        <InfoList>
          <InfoItem label="Logger">
            <!-- Icon after the time, so the logger and computer times line up. -->
            <ClockStatus
              v-if="drift !== null"
              class="font-monospace"
              :text="formatDateTime(new Date(now.getTime() + drift))"
              :drift-seconds="drift / 1000"
              icon-after
            /><template v-else>–</template>
          </InfoItem>
          <InfoItem label="This computer" mono>{{ formatDateTime(now) }}</InfoItem>
        </InfoList>
        <BusyButton variant="outline-primary" class="my-3" :action="syncClock"><i class="bi bi-clock"></i> Sync to this computer</BusyButton>
        <BInputGroup>
          <BFormInput v-model="setTo" type="datetime-local" step="1" aria-label="Date and time to set" />
          <template #append><BusyButton variant="outline-secondary" :action="setClock">Set clock</BusyButton></template>
        </BInputGroup>
      </Panel>
    </div>
    <div class="col-12">
      <Panel title="Identity">
        <InfoList>
          <InfoItem mono label="Serial">{{ info?.serialNumber ?? '–' }}</InfoItem>
          <!-- As the vendor app shows them: model 0x0310 as "0310", reg 22 = 286 (0x011E) as "1:30". -->
          <InfoItem mono label="Model">{{ info ? (info.modelName ?? info.deviceType.toString(16).toUpperCase().padStart(4, '0')) : '–' }}</InfoItem>
          <InfoItem mono :label="info?.firmwareText ? 'Firmware' : 'Hardware revision'">{{ info ? (info.firmwareText ?? formatRevision(info.firmwareVersion)) : '–' }}</InfoItem>
          <InfoItem mono label="Produced">{{ info?.productionDate ? formatDate(info.productionDate) : '–' }}</InfoItem>
          <InfoItem mono label="Activated">{{ activated }}</InfoItem>
          <InfoItem mono label="Sensors">{{ info ? (info.hasHumidity ? 'temperature and humidity' : 'temperature only') : '–' }}</InfoItem>
        </InfoList>
      </Panel>
    </div>
    <div v-if="flash !== null" class="col-12">
      <Panel title="Flash on alarm">
        <p class="mb-2">
          {{ flash ? 'On' : 'Off' }}. On an alarm the logger {{ flash ? 'flashes' : 'can flash' }} its LED or its whole screen, depending on the model.
          <template v-if="flash && alarmsOff">The alarms are off, so it will not flash: turn them on under <RouterLink :to="{ name: 'live' }">Live</RouterLink>.</template>
        </p>
        <BusyButton variant="outline-primary" :action="toggleFlash"><i class="bi bi-lightbulb"></i> {{ flash ? 'Turn off' : 'Turn on' }}</BusyButton>
      </Panel>
    </div>
    <div class="col-12">
      <Panel title="Settings backup">
        <p class="mb-2">Saves every setting{{ profile?.line === 'modbus' ? ' and the raw configuration registers' : '' }} to a JSON file, so you have a record before changing anything.</p>
        <BusyButton variant="outline-secondary" :action="backup"><i class="bi bi-filetype-json"></i> Save settings backup</BusyButton>
      </Panel>
    </div>
    <div v-if="features?.erase" class="col-12">
      <Panel title="Memory">
        <p class="mb-2">Erases every recording stored on the logger. Not while recording.</p>
        <EraseButton />
      </Panel>
    </div>
  </div>
</template>
