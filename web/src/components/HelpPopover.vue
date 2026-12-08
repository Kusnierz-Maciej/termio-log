<script setup lang="ts">
// An ⓘ button that shows help in a popover; closed by clicking elsewhere. The help is the slot.
import { BPopover, type PopoverPlacement } from 'bootstrap-vue-next';

const { label, title = undefined, placement = 'bottom' } = defineProps<{
  /** What the help is about, for screen readers ("About the protocol log"). */
  label: string;
  title?: string;
  placement?: PopoverPlacement;
}>();
</script>

<template>
  <BPopover :title="title" :placement="placement" focus>
    <template #target>
      <button type="button" class="btn btn-link btn-sm p-0 ms-1 align-baseline text-body-secondary" :aria-label="label">
        <i class="bi bi-info-circle"></i>
      </button>
    </template>
    <slot />
  </BPopover>
</template>
