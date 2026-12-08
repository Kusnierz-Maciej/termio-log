// Theme: auto (follows the system), light or dark, chosen with the top-bar button and kept in
// localStorage. Each click moves to the next choice. Charts are re-coloured on every change.

import { computed, shallowRef } from 'vue';
import { applyThemeToAll } from '../ui/charts';

export type ThemeChoice = 'auto' | 'light' | 'dark';

export const Themes: Record<ThemeChoice, { icon: string; label: string }> = {
  auto: { icon: 'circle-half', label: 'Auto (follows the system)' },
  light: { icon: 'sun-fill', label: 'Light' },
  dark: { icon: 'moon-stars-fill', label: 'Dark' },
};
const Order: ThemeChoice[] = ['auto', 'light', 'dark'];
const StorageKey = 'termiolog.theme';

const nextOf = (t: ThemeChoice) => Order[(Order.indexOf(t) + 1) % Order.length];

let state: ReturnType<typeof create> | null = null;

function create() {
  const saved = localStorage.getItem(StorageKey) as ThemeChoice | null;
  const theme = shallowRef<ThemeChoice>(saved && Order.includes(saved) ? saved : 'auto');
  const dark = window.matchMedia('(prefers-color-scheme: dark)');

  const apply = () => {
    const effective = theme.value === 'auto' ? (dark.matches ? 'dark' : 'light') : theme.value;
    document.documentElement.setAttribute('data-bs-theme', effective);
    applyThemeToAll();
  };
  apply();
  dark.addEventListener('change', apply);

  const title = computed(
    () => `Theme: ${Themes[theme.value].label}. Click for ${Themes[nextOf(theme.value)].label.toLowerCase()}.`,
  );
  const cycle = () => {
    theme.value = nextOf(theme.value);
    if (theme.value === 'auto') localStorage.removeItem(StorageKey);
    else localStorage.setItem(StorageKey, theme.value);
    apply();
  };
  return { theme, icon: computed(() => Themes[theme.value].icon), title, cycle };
}

export function useTheme() {
  return (state ??= create());
}
