<script setup lang="ts">
// Shows the queued dialogs of composables/notify.ts one at a time in one BModal, and hands the
// toast orchestrator to notify.ts. Must sit inside <BApp>.
import { BButton, BFormInput, BModal, useToast } from 'bootstrap-vue-next';
import { computed, onUnmounted, shallowRef, useTemplateRef, watch } from 'vue';
import { activeDialog, bindToasts, dialogClosed } from '../composables/notify';

const { create } = useToast();
bindToasts((text, tone, delayMs) => {
  create({
    body: text,
    variant: tone,
    modelValue: delayMs,
    position: 'bottom-end',
    noProgress: true,
    isStatus: tone !== 'danger',
    // A light × on the dark toasts, also in the light theme.
    closeClass: tone === 'warning' ? undefined : 'btn-close-white',
  });
});
onUnmounted(() => bindToasts(null));

const open = shallowRef(false);
const value = shallowRef('');
let chosen: number | null = null;
const field = useTemplateRef<InstanceType<typeof BFormInput>>('field');

watch(activeDialog, (d) => {
  if (!d) return;
  chosen = null;
  value.value = d.input?.value ?? '';
  open.value = true;
});

/** Blank lines separate paragraphs, single newlines break lines. */
const paragraphs = computed(() => (activeDialog.value?.body ?? '').split(/\n\s*\n/).map((p) => p.split('\n')));

function choose(i: number) {
  chosen = i;
  open.value = false;
}
</script>

<template>
  <BModal
    v-model="open"
    :title="activeDialog?.title"
    title-tag="h2"
    title-class="fs-5"
    centered
    no-header-close
    @shown="field?.focus()"
    @hidden="dialogClosed({ button: chosen, value: value.trim() })"
  >
    <template v-if="activeDialog">
      <p v-for="(lines, i) in paragraphs" :key="i" :class="{ 'mb-0': i === paragraphs.length - 1 }">
        <template v-for="(line, j) in lines" :key="j"><br v-if="j" />{{ line }}</template>
      </p>
      <template v-if="activeDialog.input">
        <label class="form-label mt-3" for="dlg-input">{{ activeDialog.input.label }}</label>
        <!-- Enter picks the first button. -->
        <BFormInput
          id="dlg-input"
          ref="field"
          v-model="value"
          :placeholder="activeDialog.input.placeholder"
          autocomplete="off"
          @keydown.enter="choose(0)"
        />
      </template>
    </template>
    <template #footer>
      <BButton
        v-for="(b, i) in activeDialog?.buttons ?? []"
        :key="i"
        :variant="b.variant ?? (i === 0 ? 'primary' : 'outline-secondary')"
        @click="choose(i)"
        >{{ b.label }}</BButton
      >
    </template>
  </BModal>
</template>
