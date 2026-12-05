// One reusable Bootstrap modal (#dlg) for questions and messages, and toasts for short notices.

import { Modal, Toast } from 'bootstrap';
import { $ } from './dom';

export interface DialogButton {
  label: string;
  /** Bootstrap button class, e.g. btn-primary, btn-danger, btn-outline-secondary. */
  cls?: string;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Ask a question; resolves the index of the chosen button, or null when dismissed. Body text:
 * blank lines separate paragraphs, single newlines break lines. Dialogs queue, never overlap.
 */
export function ask(title: string, body: string, buttons: DialogButton[]): Promise<number | null> {
  return askWithInput(title, body, null, buttons).then((r) => r.button);
}

export interface InputField {
  label: string;
  value?: string;
  placeholder?: string;
}

/** Like ask(), with a text field under the body; resolves the button and the field's text. */
export function askWithInput(
  title: string,
  body: string,
  input: InputField | null,
  buttons: DialogButton[],
): Promise<{ button: number | null; value: string }> {
  const next = queue.then(() => showDialog(title, body, input, buttons));
  queue = next.catch(() => {});
  return next;
}

function showDialog(
  title: string,
  body: string,
  input: InputField | null,
  buttons: DialogButton[],
): Promise<{ button: number | null; value: string }> {
  const el = $('dlg');
  $('dlg-title').textContent = title;
  const bodyEl = $('dlg-body');
  bodyEl.replaceChildren(
    ...body.split(/\n\s*\n/).map((para, i, all) => {
      const p = document.createElement('p');
      if (i === all.length - 1) p.className = 'mb-0';
      para.split('\n').forEach((line, j) => {
        if (j) p.append(document.createElement('br'));
        p.append(line);
      });
      return p;
    }),
  );
  let field: HTMLInputElement | null = null;
  if (input) {
    const label = document.createElement('label');
    label.className = 'form-label mt-3';
    label.htmlFor = 'dlg-input';
    label.textContent = input.label;
    field = document.createElement('input');
    field.type = 'text';
    field.className = 'form-control';
    field.id = 'dlg-input';
    field.value = input.value ?? '';
    field.placeholder = input.placeholder ?? '';
    field.autocomplete = 'off';
    // Enter picks the first button.
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') (footer.firstElementChild as HTMLButtonElement | null)?.click();
    });
    bodyEl.append(label, field);
  }
  const footer = $('dlg-footer');
  let chosen: number | null = null;
  const modal = Modal.getOrCreateInstance(el);
  footer.replaceChildren(
    ...buttons.map((b, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn ${b.cls ?? (i === 0 ? 'btn-primary' : 'btn-outline-secondary')}`;
      btn.textContent = b.label;
      btn.addEventListener('click', () => {
        chosen = i;
        modal.hide();
      });
      return btn;
    }),
  );
  return new Promise((resolve) => {
    el.addEventListener('hidden.bs.modal', () => resolve({ button: chosen, value: field?.value.trim() ?? '' }), { once: true });
    if (field) el.addEventListener('shown.bs.modal', () => field.focus(), { once: true });
    modal.show();
  });
}

export const info = (title: string, body: string) => ask(title, body, [{ label: 'OK' }]).then(() => {});

export const error = (title: string, body: string) =>
  ask(title, body, [{ label: 'OK', cls: 'btn-secondary' }]).then(() => {});

/** A short notice in the corner. */
export function toast(text: string, tone: 'success' | 'danger' | 'warning' | 'secondary' = 'secondary') {
  const el = document.createElement('div');
  el.className = `toast align-items-center text-bg-${tone} border-0`;
  el.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
  const row = document.createElement('div');
  row.className = 'd-flex';
  const body = document.createElement('div');
  body.className = 'toast-body';
  body.textContent = text;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = `btn-close ${tone === 'warning' ? '' : 'btn-close-white'} me-2 m-auto`;
  close.setAttribute('data-bs-dismiss', 'toast');
  close.setAttribute('aria-label', 'Close');
  row.append(body, close);
  el.append(row);
  $('toasts').append(el);
  el.addEventListener('hidden.bs.toast', () => el.remove());
  new Toast(el, { delay: tone === 'danger' ? 8000 : 4000 }).show();
}
