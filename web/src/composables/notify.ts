// Questions, messages and toasts, callable from anywhere (composables, error handlers), not only
// from components. Dialogs queue here and <DialogHost> shows them one at a time; toasts go to
// BootstrapVueNext's toast orchestrator, which App.vue hands over with bindToasts().

import { shallowRef } from 'vue';
import type { ButtonVariant } from 'bootstrap-vue-next';

export interface DialogButton {
  label: string;
  /** Bootstrap button variant; the first button defaults to primary, the others to outline-secondary. */
  variant?: ButtonVariant;
}

export interface InputField {
  label: string;
  value?: string;
  placeholder?: string;
}

export interface DialogResult {
  /** Index of the chosen button, or null when dismissed. */
  button: number | null;
  /** The input field's text, trimmed ('' without a field). */
  value: string;
}

export interface PendingDialog {
  title: string;
  body: string;
  input: InputField | null;
  buttons: DialogButton[];
  resolve(result: DialogResult): void;
}

const waiting: PendingDialog[] = [];

/** The dialog <DialogHost> shows; the next one comes up once it is closed. */
export const activeDialog = shallowRef<PendingDialog | null>(null);

/** <DialogHost>: the shown dialog is closed (after its hide animation). */
export function dialogClosed(result: DialogResult) {
  const d = activeDialog.value;
  activeDialog.value = null;
  d?.resolve(result);
  const next = waiting.shift();
  if (next) activeDialog.value = next;
}

/** Like ask(), with a text field under the body; resolves the button and the field's text. */
export function askWithInput(
  title: string,
  body: string,
  input: InputField | null,
  buttons: DialogButton[],
): Promise<DialogResult> {
  return new Promise((resolve) => {
    const d: PendingDialog = { title, body, input, buttons, resolve };
    if (activeDialog.value) waiting.push(d);
    else activeDialog.value = d;
  });
}

/**
 * Ask a question; resolves the index of the chosen button, or null when dismissed. Body text:
 * blank lines separate paragraphs, single newlines break lines. Dialogs queue, never overlap.
 */
export function ask(title: string, body: string, buttons: DialogButton[]): Promise<number | null> {
  return askWithInput(title, body, null, buttons).then((r) => r.button);
}

export const info = (title: string, body: string) => ask(title, body, [{ label: 'OK' }]).then(() => {});

export const error = (title: string, body: string) =>
  ask(title, body, [{ label: 'OK', variant: 'secondary' }]).then(() => {});

export type ToastTone = 'success' | 'danger' | 'warning' | 'secondary';

/** Shows one toast; set by App.vue from BootstrapVueNext's useToast(). */
type ToastSink = (text: string, tone: ToastTone, delayMs: number) => void;
let sink: ToastSink | null = null;

export function bindToasts(s: ToastSink | null) {
  sink = s;
}

/** A short notice in the corner; errors stay longer. */
export function toast(text: string, tone: ToastTone = 'secondary') {
  if (sink) sink(text, tone, tone === 'danger' ? 8000 : 4000);
  else console.warn(`[toast ${tone}] ${text}`);
}
