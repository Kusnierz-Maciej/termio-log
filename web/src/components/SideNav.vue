<script setup lang="ts">
// The page list: one link per route, with a "modified" badge on a page with unsaved edits.
import { BBadge, BNav, BNavItem } from 'bootstrap-vue-next';
import { useShell } from '../composables/shell';
import { pageRoutes } from '../router';

const shell = useShell();
</script>

<template>
  <BNav pills class="flex-row flex-md-column gap-1">
    <BNavItem v-for="r in pageRoutes" :key="String(r.name)" :to="{ name: r.name }" active-class="active">
      <i :class="`bi bi-${r.meta!.icon}`"></i> {{ r.meta!.title }}
      <BBadge v-if="shell.isDirty(String(r.name))" variant="warning">modified</BBadge>
    </BNavItem>
  </BNav>
</template>
