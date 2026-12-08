<script setup lang="ts">
// Text after (or before) a Bootstrap icon. The icon sits in a box of fixed width, so text after
// icons of different shapes (a wide battery, a round check) lines up from row to row. `tone`
// colours the text and, unless `iconTone` is given, the icon.
import { computed } from 'vue';
import { type Tone, toneClass } from '../format';

const {
  icon,
  text,
  tone = null,
  iconTone = undefined,
  iconAfter = false,
  iconTitle = undefined,
} = defineProps<{
  /** Bootstrap Icons name without the bi- prefix. */
  icon: string;
  text: string;
  tone?: Tone;
  iconTone?: Tone;
  iconAfter?: boolean;
  /** A tooltip on the icon (it is then read out, not hidden from screen readers). */
  iconTitle?: string;
}>();

const iconClass = computed(() => ['bi', `bi-${icon}`, 'd-inline-block', 'text-center', toneClass(iconTone === undefined ? tone : iconTone)]);
</script>

<template>
  <span :class="toneClass(tone)"
    ><template v-if="iconAfter">{{ text }} </template
    ><i :class="iconClass" style="width: 1.25em" :title="iconTitle" :aria-label="iconTitle" :aria-hidden="iconTitle ? undefined : 'true'"></i
    ><template v-if="!iconAfter"> {{ text }}</template></span
  >
</template>
