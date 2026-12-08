// A page's link to the shell: call usePage() in the page's <script setup>. Pages are kept alive
// between visits (<KeepAlive> in App.vue), as the old pages kept their state while hidden.

import { onActivated, onDeactivated, onUnmounted } from 'vue';
import { useRoute } from 'vue-router';
import { type PageHooks, useShell } from './shell';

export function usePage(hooks: PageHooks = {}) {
  const shell = useShell();
  const name = String(useRoute().name);
  shell.register(name, hooks);
  // Also called on first mount under <KeepAlive>.
  onActivated(() => shell.activate(name));
  onDeactivated(() => shell.deactivate(name));
  onUnmounted(() => shell.unregister(name));
  return shell;
}
