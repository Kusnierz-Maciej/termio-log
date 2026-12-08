<script setup lang="ts">
// The frame around the pages: top bar and status strip, navigation, and the shown page, or the
// "connect the logger" panel when the page needs a connection there is not. Pages stay alive
// while hidden (<KeepAlive>), so they keep their state between visits.
import { BAlert, BApp } from 'bootstrap-vue-next';
import { computed, onMounted, onUnmounted } from 'vue';
import { RouterView, useRoute } from 'vue-router';
import NotConnectedPanel from './components/NotConnectedPanel.vue';
import NotifyHost from './components/NotifyHost.vue';
import SideNav from './components/SideNav.vue';
import StatusStrip from './components/StatusStrip.vue';
import TopBar from './components/TopBar.vue';
import { useSession } from './composables/session';
import { useShell } from './composables/shell';
import { useTheme } from './composables/theme';

const shell = useShell();
const { mode, connected } = useSession();
const route = useRoute();
useTheme();

const pageUsable = computed(() => {
  const m = route.meta;
  return connected.value || !!m.worksWithoutLogger || (!!m.worksDisconnected && mode.value !== 'none');
});

const beforeUnload = (e: BeforeUnloadEvent) => {
  if (shell.anyDirty()) e.preventDefault();
};
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload);
  shell.start(location.search);
});
onUnmounted(() => window.removeEventListener('beforeunload', beforeUnload));
</script>

<template>
  <BApp>
    <header class="sticky-top bg-body border-bottom">
      <TopBar />
      <StatusStrip />
    </header>

    <div class="container-fluid flex-grow-1 d-flex flex-column">
      <BAlert :model-value="!shell.webHidSupported" variant="warning" class="mt-3">
        <strong>This browser cannot talk to USB devices.</strong> WebHID works in desktop Chrome, Edge, Opera and Brave, not in
        Safari or Firefox. You can still try <strong>Demo</strong> mode and open saved CSV files.
      </BAlert>

      <div class="row flex-grow-1">
        <div class="col-md-3 col-xl-2 py-3 border-end">
          <SideNav />
        </div>
        <main class="col-md-9 col-xl-10 py-3">
          <NotConnectedPanel v-show="!pageUsable" />
          <div v-show="pageUsable">
            <RouterView v-slot="{ Component }">
              <KeepAlive><component :is="Component" /></KeepAlive>
            </RouterView>
          </div>
        </main>
      </div>
    </div>

    <NotifyHost />
  </BApp>
</template>
