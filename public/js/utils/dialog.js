// Yamix AI — Shared confirm / prompt dialog (one DOM node, reused everywhere)

import { haptic, setAnimatedVisibility } from './dom.js';
import { getStrings } from './i18n.js';

let box, titleEl, textEl, field, label, input, error, okBtn, cancelBtn, closeBtn;
let pending = null;
let inited = false;
let open = false;
let returnFocus = null;

function init() {
  if (inited) return;
  inited = true;
  box = document.getElementById('appDialog');
  if (!box) return;
  titleEl = document.getElementById('appDialogTitle');
  textEl = document.getElementById('appDialogText');
  field = document.getElementById('appDialogField');
  label = document.getElementById('appDialogLabel');
  input = document.getElementById('appDialogInput');
  error = document.getElementById('appDialogError');
  okBtn = document.getElementById('appDialogOkBtn');
  cancelBtn = document.getElementById('appDialogCancelBtn');
  closeBtn = document.getElementById('appDialogCloseBtn');

  cancelBtn.addEventListener('click', () => { haptic(4); close(); });
  closeBtn.addEventListener('click', () => { haptic(4); close(); });
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  okBtn.addEventListener('click', submit);
  input.addEventListener('input', syncPrompt);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) close();
  });
}

function isOpen() {
  return Boolean(box) && open;
}

function close() {
  if (!box || !open) return;
  open = false;
  pending = null;
  const target = returnFocus;
  setAnimatedVisibility(box, false, {
    duration: 260,
    animationName: 'yamix-dialog-exit',
    onClosed: () => {
      if (returnFocus === target) returnFocus = null;
      if (target?.isConnected && !target.closest('[hidden]')) target.focus({ preventScroll: true });
    },
  });
}

// Prompt mode: empty name shows the hint and disables the primary button.
function syncPrompt() {
  const empty = !input.value.trim();
  error.hidden = !empty;
  okBtn.disabled = empty;
  input.classList.toggle('is-invalid', empty);
}

async function submit() {
  if (!pending || okBtn.disabled) return;
  const current = pending;
  if (current.kind === 'prompt') {
    const value = input.value.trim();
    if (!value) { input.focus(); return; }
    close();
    await current.onSubmit(value);
    return;
  }
  close();
  await current.onConfirm();
}

function show({ title, text, okLabel, danger, prompt, value = '', labelText = '' }) {
  init();
  if (!box) return false;
  titleEl.textContent = title;
  textEl.textContent = text || '';
  textEl.hidden = !text;
  okBtn.textContent = okLabel;
  okBtn.className = `confirm-btn ${danger ? 'is-danger' : 'is-primary'}`;
  okBtn.disabled = false;
  field.hidden = !prompt;
  if (!open && !returnFocus) returnFocus = document.activeElement;
  if (prompt) {
    label.textContent = labelText;
    input.value = value;
    syncPrompt();
  }
  open = true;
  setAnimatedVisibility(box, true);
  requestAnimationFrame(() => {
    if (open) (prompt ? input.focus() : cancelBtn.focus());
  });
  return true;
}

// Destructive confirmation (e.g. permanent delete)
export function askConfirm({ title, text, okLabel, onConfirm }) {
  const s = getStrings(document.documentElement.lang);
  if (show({ title, text, okLabel: okLabel || s.dialogDefaultDelete, danger: true })) {
    pending = { kind: 'confirm', onConfirm };
  }
}

// Text input (e.g. rename)
export function askPrompt({ title, text, value = '', labelText, okLabel, onSubmit }) {
  const s = getStrings(document.documentElement.lang);
  if (show({ title, text, okLabel: okLabel || s.dialogDefaultOk, danger: false, prompt: true, value, labelText: labelText || s.dialogDefaultLabel })) {
    pending = { kind: 'prompt', onSubmit };
  }
}
