<script setup lang="ts">
// The top bar: name and version, connection state, connect / disconnect / demo, theme, GitHub.
import { BButton } from 'bootstrap-vue-next';
import { computed } from 'vue';
import { useSession } from '../composables/session';
import { useShell } from '../composables/shell';
import { useTheme } from '../composables/theme';
import { type Tone, toneClass } from '../format';
import DemoButton from './DemoButton.vue';

const shell = useShell();
const { mode, info, connected } = useSession();
const { icon: themeIcon, title: themeTitle, cycle: cycleTheme } = useTheme();

/** The version, linking to its release page (for a build past a release, that release's). */
const version = __APP_VERSION__
  ? {
      text: __APP_VERSION__.version,
      href: `https://github.com/Kusnierz-Maciej/termio-log/releases/tag/${__APP_VERSION__.version.split('+')[0]}`,
      title: __APP_VERSION__.ahead
        ? `${__APP_VERSION__.ahead} commit${__APP_VERSION__.ahead === 1 ? '' : 's'} after the ${__APP_VERSION__.version.split('+')[0]} release (commit ${__APP_VERSION__.commit})`
        : `Release build (commit ${__APP_VERSION__.commit})`,
    }
  : null;

const conn = computed<{ text: string; tone: Tone }>(() => {
  const name = info.value?.name || 'Logger';
  const where = mode.value === 'demo' ? `Demo: ${name}` : name;
  if (connected.value) return { text: `${where} · connected`, tone: 'success' };
  if (mode.value !== 'none') return { text: `${where} · not connected`, tone: 'danger' };
  return { text: 'Not connected', tone: null };
});
</script>

<template>
  <nav class="navbar bg-body-tertiary">
    <div class="container-fluid">
      <span class="navbar-brand"
        >TermioLog
        <a v-if="version" class="fs-6 text-body-secondary text-decoration-none ms-1" :href="version.href" :title="version.title" target="_blank" rel="noopener">{{
          version.text
        }}</a></span
      >
      <span class="navbar-text me-auto text-truncate" :class="toneClass(conn.tone)">{{ conn.text }}</span>
      <div class="d-flex gap-2">
        <BButton v-if="mode === 'none'" variant="primary" size="sm" :disabled="!shell.webHidSupported" @click="shell.connect()"
          ><i class="bi bi-usb-symbol"></i> Connect</BButton
        >
        <BButton v-else variant="outline-secondary" size="sm" @click="shell.disconnect()">Disconnect</BButton>
        <DemoButton v-if="mode === 'none'" size="sm" />
        <!-- Theme: auto → light → dark. -->
        <BButton variant="outline-secondary" size="sm" :title="themeTitle" :aria-label="themeTitle" @click="cycleTheme()"
          ><i :class="`bi bi-${themeIcon}`"></i
        ></BButton>
        <a
          class="btn btn-link btn-sm text-body-secondary text-decoration-none"
          href="https://github.com/Kusnierz-Maciej/termio-log"
          target="_blank"
          rel="noopener"
          title="Source code and command-line tool on GitHub"
          ><i class="bi bi-github"></i> GitHub</a
        >
      </div>
    </div>
  </nav>
</template>
