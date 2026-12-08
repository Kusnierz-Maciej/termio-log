<script setup lang="ts">
// A card with a title in its header, optional help (ⓘ, the #help slot) after the title and
// controls on the right of the header (#actions). The body is the default slot; noBody for
// content that brings its own (a table, a list group).
import { BCard } from 'bootstrap-vue-next';
import HelpPopover from './HelpPopover.vue';

const { title, helpLabel = undefined, helpTitle = undefined, noBody = false } = defineProps<{
  title: string;
  /** Screen-reader label of the help button; defaults to "About <title>". */
  helpLabel?: string;
  helpTitle?: string;
  noBody?: boolean;
}>();
</script>

<template>
  <BCard :no-body="noBody" header-class="d-flex flex-wrap gap-2 align-items-center">
    <template #header>
      <span class="me-auto"
        >{{ title
        }}<HelpPopover v-if="$slots.help" :label="helpLabel ?? `About ${title.toLowerCase()}`" :title="helpTitle"><slot name="help" /></HelpPopover
      ></span>
      <slot name="actions" />
    </template>
    <slot />
  </BCard>
</template>
