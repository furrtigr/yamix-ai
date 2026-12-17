// Yamix AI — Shared confirm / prompt dialog (one DOM node, reused everywhere)

import { haptic } from './dom.js';

let box, titleEl, textEl, input, okBtn, cancelBtn;
let pending = null;
let inited = false;

function init() {
  if (inited) return;
  inited = true;
  box = document.getElementById('appDialog');
  titleEl = document.getElementById('appDialogTitle');
  textEl = document.getElementById('appDialogText');
  input = document.getElementById('appDialogInput');
  okBtn = document.getElementById('appDialogOkBtn');
  cancelBtn = document.getElementById('appDialogCancelBtn');
  if (!box) return;

  cancelBtn.addEventListener('click', () => { haptic(4); close(); });
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  okBtn.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) close();
  });
}

function isOpen() {
  return Boolean(box) && !box.hidden;
}

function close() {
  pending = null;
  if (box) box.hidden = true;
}

async function submit() {
  if (!pending) return;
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

function show({ title, text, okLabel, danger, prompt, value = '', placeholder = '' }) {
  init();
  if (!box) return false;
  titleEl.textContent = title;
  textEl.textContent = text || '';
  textEl.hidden = !text;
  okBtn.textContent = okLabel;
  okBtn.classList.toggle('is-danger', Boolean(danger));
  okBtn.classList.toggle('is-primary', !danger);
  input.hidden = !prompt;
  if (prompt) {
    input.value = value;
    input.placeholder = placeholder;
  }
  box.hidden = false;
  requestAnimationFrame(() => (prompt ? input.focus() : cancelBtn.focus()));
  return true;
}

// Destructive confirmation (e.g. permanent delete)
export function askConfirm({ title, text, okLabel = 'Удалить', onConfirm }) {
  if (show({ title, text, okLabel, danger: true })) pending = { kind: 'confirm', onConfirm };
}

// Text input (e.g. rename)
export function askPrompt({ title, text, value = '', placeholder = '', okLabel = 'Сохранить', onSubmit }) {
  if (show({ title, text, okLabel, danger: false, prompt: true, value, placeholder })) {
    pending = { kind: 'prompt', onSubmit };
  }
}
