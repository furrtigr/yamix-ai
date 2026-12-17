// Yamix AI — Minimalist Smart Composer (Zero model selector, unified ChatGPT+ voice orb, tool chips, compression)

import { $, el, svg, uid, formatBytes, estimateTokens, haptic, showToast } from '../utils/dom.js';
import { processImageFile, readTextSnippet, savingsPercent } from '../utils/media.js';
import { formatDuration } from '../voice.js';

export function createComposer({
  store,
  lightbox,
  onSend,
  onStop,
  onStartVoice,
  onOpenDemo,
}) {
  const composer = $('#composer');
  const input = $('#promptInput');
  const attachmentsEl = $('#attachments');
  const statusStrip = $('#composerStatusStrip');
  const composerHint = $('#composerHint');
  const dropOverlay = $('#composerDropOverlay');

  const addBtn = $('#addBtn');
  const primaryBtn = $('#primaryBtn');
  const modelPickerBtn = $('#modelPickerBtn');
  const modelPickerWrap = $('#modelPickerWrap');
  const modelPickerMenu = $('#modelPickerMenu');
  const modelPickerLabel = $('#modelPickerLabel');

  const popoverBackdrop = $('#popoverBackdrop');
  const attachMenu = $('#attachMenu');
  const moreMenu = $('#moreMenu');

  const cameraInput = $('#cameraInput');
  const photoInput = $('#photoInput');
  const fileInput = $('#fileInput');

  let openPopover = null; // 'attach' | 'more' | null
  let streaming = false;
  let recording = false;
  let attachments = [];
  let modelPickerOpen = false;
  let mobileKeyboardDismissed = false;
  let expansionTimer = 0;

  function syncToolToggles() {
    const { tools } = store.getPrefs();
    for (const btn of moreMenu.querySelectorAll('[data-tool]')) {
      const key = btn.dataset.tool;
      btn.setAttribute('aria-checked', String(Boolean(tools[key])));
    }
  }

  function renderStatusStrip() {
    statusStrip.textContent = '';
    if (recording) {
      statusStrip.hidden = true;
      return;
    }
    const prefs = store.getPrefs();
    const chips = [];

    if (prefs.tools.search) {
      chips.push(
        el(
          'button',
          {
            type: 'button',
            class: 'meta-pill is-accent',
            onclick: () => {
              haptic(5);
              store.updatePrefs({ tools: { search: false } });
            },
          },
          svg('0 0 24 24', [{ tag: 'circle', cx: 11, cy: 11, r: 6.5 }, { d: 'm20 20-4.2-4.2' }], 12),
          el('span', { text: 'Поиск' }),
          el('span', { class: 'meta-pill-x', 'aria-hidden': 'true', text: '×' })
        )
      );
    }

    if (prefs.tools.think) {
      chips.push(
        el(
          'button',
          {
            type: 'button',
            class: 'meta-pill is-accent',
            onclick: () => {
              haptic(5);
              store.updatePrefs({ tools: { think: false } });
            },
          },
          svg('0 0 24 24', [{ d: 'M12 3a6.5 6.5 0 0 0-3.8 11.8c.5.4.8 1 .8 1.7V17h6v-.5c0-.7.3-1.3.8-1.7A6.5 6.5 0 0 0 12 3Z' }], 12),
          el('span', { text: 'Анализ' }),
          el('span', { class: 'meta-pill-x', 'aria-hidden': 'true', text: '×' })
        )
      );
    }

    const tok = estimateTokens(input.value);
    if (tok >= 25 || attachments.length > 0) {
      let mediaTok = 0;
      for (const a of attachments) {
        if (a.kind === 'image') mediaTok += 260;
        else if (a.textSnippet) mediaTok += Math.min(2500, estimateTokens(a.textSnippet));
        else mediaTok += 80;
      }
      chips.push(el('span', { class: 'meta-pill meta-pill-muted', text: `~${tok + mediaTok} ток.` }));
    }

    if (!chips.length) {
      statusStrip.hidden = true;
      return;
    }
    statusStrip.hidden = false;
    chips.forEach((c) => statusStrip.appendChild(c));
  }

  function setModelPickerOpen(open, sync = true) {
    modelPickerOpen = Boolean(open);
    modelPickerMenu.hidden = !modelPickerOpen;
    modelPickerBtn.setAttribute('aria-expanded', String(modelPickerOpen));
    if (sync) syncState();
  }

  function syncState() {
    const hasText = input.value.trim().length > 0;
    const hasAttachments = attachments.length > 0;

    // On phones, expansion follows the actual virtual keyboard rather than
    // focus alone: Android can dismiss the keyboard while leaving the textarea
    // focused. Keep that dismissed state latched until the field is focused again.
    const mobile = window.matchMedia('(max-width: 767px)').matches;
    const focused = document.activeElement === input;
    const keyboardOpen = document.documentElement.dataset.keyboardOpen === 'true';
    const expanded = modelPickerOpen || hasAttachments || recording || (mobile
      ? (focused ? keyboardOpen : hasText && !mobileKeyboardDismissed)
      : focused || hasText);
    const wasExpanded = composer.dataset.expanded === 'true';
    composer.dataset.expanded = expanded ? 'true' : 'false';
    if (composer.dataset.motionReady === 'true' && wasExpanded !== expanded) {
      composer.classList.remove('is-expanding', 'is-collapsing');
      void composer.offsetWidth;
      composer.classList.add(expanded ? 'is-expanding' : 'is-collapsing');
      window.clearTimeout(expansionTimer);
      expansionTimer = window.setTimeout(() => {
        composer.classList.remove('is-expanding', 'is-collapsing');
      }, 380);
    }
    composer.dataset.motionReady = 'true';

    if (streaming) {
      primaryBtn.dataset.mode = 'stop';
      primaryBtn.setAttribute('aria-label', 'Остановить генерацию');
    } else if (hasText || hasAttachments) {
      primaryBtn.dataset.mode = 'send';
      primaryBtn.setAttribute('aria-label', 'Отправить сообщение');
    } else {
      primaryBtn.dataset.mode = 'voice';
      primaryBtn.setAttribute('aria-label', 'Голосовой ввод');
    }

    renderStatusStrip();
  }

  function resizeTextarea() {
    input.style.height = 'auto';
    const next = Math.min(input.scrollHeight, 156);
    input.style.height = `${Math.max(30, next)}px`;
    input.scrollTop = input.scrollHeight;
    syncState();
  }

  function closePopovers() {
    if (!openPopover && !modelPickerOpen) return;
    openPopover = null;
    modelPickerOpen = false;
    attachMenu.hidden = true;
    moreMenu.hidden = true;
    modelPickerMenu.hidden = true;
    modelPickerBtn.setAttribute('aria-expanded', 'false');
    popoverBackdrop.hidden = true;
    addBtn.setAttribute('aria-expanded', 'false');
    syncState();
  }

  function togglePopover(name) {
    if (openPopover === name) {
      closePopovers();
      return;
    }
    openPopover = null;
    modelPickerOpen = false;
    modelPickerMenu.hidden = true;
    modelPickerBtn.setAttribute('aria-expanded', 'false');
    attachMenu.hidden = true;
    moreMenu.hidden = true;
    addBtn.setAttribute('aria-expanded', 'false');

    haptic(6);
    openPopover = name;
    popoverBackdrop.hidden = false;
    if (name === 'attach') {
      attachMenu.hidden = false;
      addBtn.setAttribute('aria-expanded', 'true');
    } else if (name === 'more') {
      syncToolToggles();
      moreMenu.hidden = false;
      addBtn.setAttribute('aria-expanded', 'true');
    }
    syncState();
  }

  function renderAttachments() {
    attachmentsEl.textContent = '';
    if (!attachments.length) {
      attachmentsEl.hidden = true;
      return;
    }
    attachmentsEl.hidden = false;

    for (const item of attachments) {
      const chip = el('div', {
        class: `chip chip-${item.kind === 'image' ? 'img' : item.kind === 'audio' ? 'audio' : 'file'}`,
      });

      if (item.kind === 'image') {
        const img = el('img', { src: item.url, alt: item.name });
        img.addEventListener('click', () => {
          lightbox.openImage({
            url: item.url,
            name: item.name,
            size: item.size,
            originalSize: item.originalSize,
            width: item.width,
            height: item.height,
          });
        });
        chip.appendChild(img);
        const pct = savingsPercent(item.originalSize, item.size);
        if (pct >= 10) chip.appendChild(el('span', { class: 'chip-badge', text: `−${pct}%` }));
      } else if (item.kind === 'audio') {
        chip.appendChild(el('audio', { controls: true, preload: 'metadata', src: item.url }));
      } else {
        const meta = el(
          'div',
          {
            class: 'chip-meta',
            onclick: () => {
              if (item.textSnippet !== null && item.textSnippet !== undefined) {
                lightbox.openText({
                  name: item.name,
                  size: item.size,
                  text: item.textSnippet,
                  truncated: item.truncated,
                });
              }
            },
          },
          el('span', { class: 'chip-name', text: item.name }),
          el('span', { class: 'chip-size', text: formatBytes(item.size) })
        );
        if (item.textSnippet !== null && item.textSnippet !== undefined) chip.classList.add('is-clickable');
        chip.appendChild(
          svg('0 0 24 24', [
            { d: 'M14 3.5H7.5A2.5 2.5 0 0 0 5 6v12a2.5 2.5 0 0 0 2.5 2.5h9A2.5 2.5 0 0 0 19 18V8.5z' },
            { d: 'M14 3.5V8.5H19' },
          ], 16),
          meta
        );
      }

      chip.appendChild(
        el('button', {
          type: 'button',
          class: 'chip-remove',
          'aria-label': `Удалить ${item.name}`,
          text: '×',
          onclick: (e) => {
            e.stopPropagation();
            removeAttachment(item.id);
          },
        })
      );
      attachmentsEl.appendChild(chip);
    }
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const compress = store.getPrefs().compressImages;
    let savedTotal = 0;

    for (const file of files) {
      if (attachments.length >= 8) {
        showToast('Максимум 8 вложений на сообщение');
        break;
      }
      if (file.type?.startsWith('image/')) {
        const processed = await processImageFile(file, compress);
        const url = URL.createObjectURL(processed.blob);
        savedTotal += Math.max(0, processed.originalSize - processed.size);
        attachments.push({
          id: uid('att'),
          kind: 'image',
          blob: processed.blob,
          url,
          name: processed.name,
          mimeType: processed.mimeType,
          size: processed.size,
          originalSize: processed.originalSize,
          width: processed.width,
          height: processed.height,
          compressed: processed.compressed,
          textSnippet: null,
          truncated: false,
        });
      } else {
        const snippet = await readTextSnippet(file);
        attachments.push({
          id: uid('att'),
          kind: 'file',
          blob: file,
          url: null,
          name: file.name || 'Файл',
          mimeType: file.type || 'application/octet-stream',
          size: file.size || 0,
          originalSize: file.size || 0,
          width: 0,
          height: 0,
          compressed: false,
          textSnippet: snippet ? snippet.text : null,
          truncated: Boolean(snippet?.truncated),
        });
      }
    }

    renderAttachments();
    syncState();
    haptic(8);
    if (savedTotal >= 12 * 1024) {
      showToast(`Сжато: сэкономлено ${formatBytes(savedTotal)}`);
    }
  }

  function addAudioClip(blob, mimeType, durationSec, autoSend = false) {
    const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
    const url = URL.createObjectURL(blob);
    attachments.push({
      id: uid('aud'),
      kind: 'audio',
      blob,
      url,
      name: `Голос (${formatDuration(durationSec)}).${ext}`,
      mimeType,
      size: blob.size,
      originalSize: blob.size,
      width: 0,
      height: 0,
      compressed: false,
      textSnippet: null,
      truncated: false,
    });
    renderAttachments();
    syncState();
    if (autoSend) {
      triggerSend();
    } else {
      showToast('Аудиозапись прикреплена');
    }
  }

  function removeAttachment(id) {
    const idx = attachments.findIndex((a) => a.id === id);
    if (idx === -1) return;
    const [removed] = attachments.splice(idx, 1);
    if (removed.url) URL.revokeObjectURL(removed.url);
    renderAttachments();
    syncState();
  }

  function clearAttachments(revoke = true) {
    if (revoke) {
      for (const a of attachments) {
        if (a.url) URL.revokeObjectURL(a.url);
      }
    }
    attachments = [];
    renderAttachments();
    syncState();
  }

  function triggerSend() {
    if (streaming) {
      onStop?.();
      return;
    }
    const text = input.value.trim();
    if (!text && !attachments.length) return;
    const pending = [...attachments];
    input.value = '';
    clearAttachments(true);
    resizeTextarea();
    onSend?.({ text, attachments: pending });
  }

  // Model selector is an interface-only prototype; changing its label does not
  // route requests until a real model backend is added.
  modelPickerBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    haptic(5);
    setModelPickerOpen(!modelPickerOpen);
  });
  modelPickerMenu.addEventListener('click', (event) => {
    const option = event.target.closest('[data-model-choice]');
    if (!option) return;
    modelPickerLabel.textContent = option.dataset.modelChoice;
    for (const item of modelPickerMenu.querySelectorAll('[data-model-choice]')) {
      const selected = item === option;
      item.classList.toggle('is-selected', selected);
      item.setAttribute('aria-checked', String(selected));
    }
    setModelPickerOpen(false);
    haptic(5);
  });
  document.addEventListener('click', (event) => {
    if (modelPickerOpen && !event.target.closest('#modelPickerWrap')) setModelPickerOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && modelPickerOpen) {
      setModelPickerOpen(false);
      modelPickerBtn.focus();
    }
  });

  // Events
  addBtn.addEventListener('click', () => togglePopover('attach'));
  popoverBackdrop.addEventListener('click', closePopovers);

  attachMenu.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const act = btn.dataset.action;
    if (act === 'camera') {
      closePopovers();
      cameraInput.value = '';
      cameraInput.click();
    } else if (act === 'photo') {
      closePopovers();
      photoInput.value = '';
      photoInput.click();
    } else if (act === 'file') {
      closePopovers();
      fileInput.value = '';
      fileInput.click();
    } else if (act === 'more') {
      togglePopover('more');
    }
  });

  moreMenu.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="back-attach"]')) {
      togglePopover('attach');
      return;
    }
    const toggle = e.target.closest('[data-tool]');
    if (toggle) {
      const key = toggle.dataset.tool;
      const cur = store.getPrefs().tools[key];
      store.updatePrefs({ tools: { [key]: !cur } });
      syncToolToggles();
      haptic(6);
      showToast(
        key === 'search'
          ? !cur ? 'Веб-поиск включён (этап 2)' : 'Веб-поиск выключен'
          : !cur ? 'Глубокий анализ включён' : 'Глубокий анализ выключен'
      );
      return;
    }
    const act = e.target.closest('[data-action]')?.dataset.action;
    if (act === 'demo-reply') {
      closePopovers();
      onOpenDemo?.();
    }
  });

  cameraInput.addEventListener('change', (e) => addFiles(e.target.files));
  photoInput.addEventListener('change', (e) => addFiles(e.target.files));
  fileInput.addEventListener('change', (e) => addFiles(e.target.files));

  input.addEventListener('paste', (e) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (files.length) addFiles(files);
  });

  input.addEventListener('focus', () => {
    mobileKeyboardDismissed = false;
    closePopovers();
    syncState();
  });
  window.addEventListener('yamix:keyboard-state', (event) => {
    if (!window.matchMedia('(max-width: 767px)').matches) return;
    mobileKeyboardDismissed = !event.detail?.open;
    syncState();
  });
  input.addEventListener('blur', () => {
    setTimeout(() => {
      resizeTextarea();
    }, 80);
  });
  input.addEventListener('input', resizeTextarea);
  // Enter always inserts a newline (never sends). Ctrl/Cmd+Enter sends —
  // a desktop convenience only; phones use the send button.
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      triggerSend();
    }
  });

  // Unified primary orb:
  //   Tap (empty)     -> plain voice dictation inside composer
  //   Tap (filled)    -> send message
  //   Tap (streaming) -> stop stream
  primaryBtn.addEventListener('click', () => {
    closePopovers();
    if (primaryBtn.dataset.mode === 'stop') {
      onStop?.();
    } else if (primaryBtn.dataset.mode === 'send') {
      triggerSend();
    } else {
      onStartVoice?.();
    }
  });

  // Drag & Drop support
  let dragDepth = 0;
  composer.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    if (dropOverlay) dropOverlay.hidden = false;
    composer.classList.add('is-dragover');
  });
  composer.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });
  composer.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) {
      if (dropOverlay) dropOverlay.hidden = true;
      composer.classList.remove('is-dragover');
    }
  });
  composer.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    if (dropOverlay) dropOverlay.hidden = true;
    composer.classList.remove('is-dragover');
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
  });

  syncToolToggles();
  syncState();

  return {
    getValue: () => input.value,
    setValue: (val, focus = false) => {
      input.value = val;
      resizeTextarea();
      if (focus) input.focus();
    },
    sendNow: () => triggerSend(),
    focus: () => input.focus(),
    setHint: (text) => {
      composerHint.hidden = !text;
      composerHint.textContent = text || '';
    },
    setStreaming: (on) => {
      streaming = Boolean(on);
      syncState();
    },
    setRecording: (on) => {
      recording = Boolean(on);
      composer.dataset.recording = String(recording);
      resizeTextarea();
    },
    isRecording: () => recording,
    addAudioClip,
    addFiles,
    clearAttachments,
    closePopovers,
    hasOpenPopover: () => Boolean(openPopover || modelPickerOpen),
    syncFromStore: () => {
      syncToolToggles();
      syncState();
    },
    syncState,
  };
}
