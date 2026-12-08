// Settings kept in the browser (localStorage) as refs: change the ref, the setting is saved.

import { type Ref, ref, watch } from 'vue';

/** An on/off setting, saved as 'on' / 'off'. */
export function storedSwitch(key: string, initial: boolean): Ref<boolean> {
  const saved = localStorage.getItem(key);
  const value = ref(saved === null ? initial : saved === 'on');
  watch(value, (v) => localStorage.setItem(key, v ? 'on' : 'off'));
  return value;
}

/** A choice from a fixed list, saved as text; a saved value not in the list gives the default. */
export function storedChoice<T extends string>(key: string, initial: T, allowed: readonly T[]): Ref<T> {
  const saved = localStorage.getItem(key) as T | null;
  const value = ref(saved !== null && allowed.includes(saved) ? saved : initial) as Ref<T>;
  watch(value, (v) => localStorage.setItem(key, v));
  return value;
}
