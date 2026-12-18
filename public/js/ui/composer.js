// Yamix AI — Minimalist local-first composer (voice input and attachments)

import { $, el, svg, uid, formatBytes, estimateTokens, haptic, setAnimatedVisibility, showToast } from '../utils/dom.js';
import { processImageFile, readTextSnippet, savingsPercent } from '../utils/media.js';
import { formatDuration } from '../voice.js';

export function createComposer({
  store,
  lightbox,
  onSend,
  onStartVoice,
  onStop,
}) {
  const composer = $('#composer');
  const input = $('#promptInput');
  const attachmentsEl = $('#attachments');
  const statusStrip = $('#composerStatusStrip');
  const composerHint = $('#composerHint');
  const dropOverlay = $('#composerDropOverlay');

  const addBtn = $('#addBtn');
  const primaryBtn = $('#primaryBtn');
  const micBtn = $('#micBtn');
  const modelPicker = $('#modelPicker');
  const modelTooltip = $('#modelComingSoon');
  const popoverBackdrop = $('#popoverBackdrop');
  const attachMenu = $('#attachMenu');

  const cameraInput = $('#cameraInput');
  const photoInput = $('#photoInput');
  const fileInput = $('#fileInput');

  let openPopover = null; // 'attach' | null
  let recording = false;
  let attachments = [];
  let attachmentsRenderToken = 0;
  let mobileKeyboardDismissed = false;
  let expansionTimer = 0;
  let generating = false;
  let modelTooltipTimer = 0;

  // --- Drafts: composer text is persisted per chat and survives reloads -----
  let draftChatId = null; // null -> '__global__' (chat not created yet)
  let draftTimer = 0;
  let draftReady = false; // no autosave until the first explicit context load

  function flushDraft() {
    window.clearTimeout(draftTimer);
    draftTimer = 0;
    if (!draftReady) return;
    store.saveDraft(draftChatId, input.value);
  }

  function scheduleDraftSave() {
    if (!draftReady) return;
    window.clearTimeout(draftTimer);
    draftTimer = window.setTimeout(flushDraft, 400);
  }

  function setDraftContext(chatId) {
    if (draftReady) flushDraft(); // persist what was typed under the previous context
    draftReady = true;
    draftChatId = chatId || null;
    const saved = store.loadDraft(draftChatId);
    if (input.value !== saved) {
      input.value = saved;
      resizeTextarea();
    }
  }

  function hideStatusStrip() {
    if (statusStrip.hidden) {
      statusStrip.textContent = '';
      return;
    }
    setAnimatedVisibility(statusStrip, false, {
      duration: 190,
      animationName: 'yamix-status-strip-exit',
      onClosed: () => { statusStrip.textContent = ''; },
    });
  }

  function renderStatusStrip() {
    if (recording) {
      hideStatusStrip();
      return;
    }
    const chips = [];

    const tok = estimateTokens(input.value);
    if (tok >= 25 || attachments.length > 0) {
      let mediaTok = 0;
      for (const a of attachments) {
        if (a.kind === 'image') mediaTok += 260;
        else if (a.textSnippet) mediaTok += Math.min(2500, estimateTokens(a.textSnippet));
        else mediaTok += 80;
      }
      chips.push(el('span', { class: 'meta-pill meta-pill-muted', text: `Оценка ввода · ~${tok + mediaTok} ток.` }));
    }

    if (!chips.length) {
      hideStatusStrip();
      return;
    }
    setAnimatedVisibility(statusStrip, true);
    statusStrip.textContent = '';
    chips.forEach((c) => statusStrip.appendChild(c));
  }

  function syncState() {
    const hasText = input.value.trim().length > 0;
    const hasAttachments = attachments.length > 0;
    composer.dataset.hasDraft = String(hasText || hasAttachments);

    // On phones, expansion follows the actual virtual keyboard rather than
    // focus alone: Android can dismiss the keyboard while leaving the textarea
    // focused. Keep that dismissed state latched until the field is focused again.
    const mobile = window.matchMedia('(max-width: 767px)').matches;
    const focused = document.activeElement === input;
    const expanded = hasAttachments || recording || (mobile
      ? (focused || hasText) && !mobileKeyboardDismissed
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

    // Persist typing as a draft (debounced) for every state change that
    // touches the input — including programmatic setValue from voice/edit.
    scheduleDraftSave();

    if (generating) {
      primaryBtn.dataset.mode = 'stop';
      primaryBtn.setAttribute('aria-label', 'Остановить генерацию');
      primaryBtn.title = 'Остановить генерацию';
      primaryBtn.hidden = false;
      micBtn.hidden = true;
    } else if (hasText || hasAttachments) {
      primaryBtn.dataset.mode = 'send';
      primaryBtn.setAttribute('aria-label', 'Отправить сообщение');
      primaryBtn.title = 'Отправить';
      primaryBtn.hidden = false;
      micBtn.hidden = false;
    } else {
      primaryBtn.dataset.mode = 'voice';
      primaryBtn.setAttribute('aria-label', 'Отправить сообщение');
      primaryBtn.title = 'Отправить';
      primaryBtn.hidden = true;
      micBtn.hidden = false;
    }

    renderStatusStrip();
  }

  function hideModelTooltip() {
    window.clearTimeout(modelTooltipTimer);
    if (!modelTooltip || modelTooltip.hidden) return;
    modelPicker?.setAttribute('aria-expanded', 'false');
    setAnimatedVisibility(modelTooltip, false, {
      duration: 110,
      animationName: 'yamix-popover-exit',
    });
  }

  function showModelTooltip() {
    if (!modelTooltip) return;
    window.clearTimeout(modelTooltipTimer);
    modelPicker?.setAttribute('aria-expanded', 'true');
    setAnimatedVisibility(modelTooltip, true);
    modelTooltipTimer = window.setTimeout(hideModelTooltip, 2000);
  }

  function resizeTextarea() {
    input.style.height = 'auto';
    const next = Math.min(input.scrollHeight, 180);
    input.style.height = `${Math.max(30, next)}px`;
    input.scrollTop = input.scrollHeight;
    syncState();
  }

  function setDropOverlay(visible) {
    setAnimatedVisibility(dropOverlay, visible, {
      duration: 180,
      animationName: 'yamix-drop-exit',
    });
  }

  function closePopovers() {
    if (!openPopover) return;
    openPopover = null;
    setAnimatedVisibility(attachMenu, false, {
      duration: 150,
      animationName: 'yamix-popover-exit',
    });
    setAnimatedVisibility(popoverBackdrop, false, {
      duration: 180,
      animationName: 'yamix-backdrop-exit',
      inertWhileClosing: false,
    });
    addBtn.setAttribute('aria-expanded', 'false');
    syncState();
  }

  function togglePopover(name) {
    if (openPopover === name) {
      closePopovers();
      return;
    }
    openPopover = null;
    setAnimatedVisibility(attachMenu, false, {
      duration: 150,
      animationName: 'yamix-popover-exit',
    });
    setAnimatedVisibility(popoverBackdrop, false, {
      duration: 180,
      animationName: 'yamix-backdrop-exit',
      inertWhileClosing: false,
    });
    addBtn.setAttribute('aria-expanded', 'false');

    haptic(6);
    openPopover = name;
    setAnimatedVisibility(popoverBackdrop, true);
    if (name === 'attach') {
      setAnimatedVisibility(attachMenu, true);
      addBtn.setAttribute('aria-expanded', 'true');
    }
    syncState();
  }

  function renderAttachments() {
    const token = ++attachmentsRenderToken;
    if (!attachments.length) {
      if (attachmentsEl.hidden) {
        attachmentsEl.textContent = '';
        return;
      }
      setAnimatedVisibility(attachmentsEl, false, {
        duration: 220,
        animationName: 'yamix-attachments-exit',
        onClosed: () => {
          if (token === attachmentsRenderToken && !attachments.length) attachmentsEl.textContent = '';
        },
      });
      return;
    }
    setAnimatedVisibility(attachmentsEl, true);
    attachmentsEl.textContent = '';

    for (const item of attachments) {
      const chip = el('div', {
        class: `chip chip-${item.kind === 'image' ? 'img' : item.kind === 'audio' ? 'audio' : 'file'}`,
      });

      if (item.kind === 'image') {
        const img = el('img', { src: item.url, alt: '', title: 'Открыть изображение' });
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
        chip.append(
          img,
          el(
            'div',
            { class: 'chip-meta' },
            el('span', { class: 'chip-name', text: item.name }),
            el('span', { class: 'chip-size', text: formatBytes(item.size) })
          )
        );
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
    if (generating) return;
    const text = input.value.trim();
    if (!text && !attachments.length) return;
    const pending = [...attachments];
    input.value = '';
    clearAttachments(true);
    store.clearDraft(draftChatId);
    resizeTextarea();
    onSend?.({ text, attachments: pending });
  }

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

  // Keep microphone independent from the send/stop action.
  micBtn.addEventListener('click', () => {
    closePopovers();
    onStartVoice?.();
  });
  primaryBtn.addEventListener('click', () => {
    closePopovers();
    if (primaryBtn.dataset.mode === 'stop') onStop?.();
    else if (primaryBtn.dataset.mode === 'send') triggerSend();
  });

  modelPicker?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    showModelTooltip();
  });
  document.addEventListener('pointerdown', (event) => {
    if (modelTooltip?.hidden) return;
    if (modelTooltip?.contains(event.target) || modelPicker?.contains(event.target)) return;
    hideModelTooltip();
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideModelTooltip();
  });

  // Drag & Drop support
  let dragDepth = 0;
  composer.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    setDropOverlay(true);
    composer.classList.add('is-dragover');
  });
  composer.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });
  composer.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) {
      setDropOverlay(false);
      composer.classList.remove('is-dragover');
    }
  });
  composer.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    setDropOverlay(false);
    composer.classList.remove('is-dragover');
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
  });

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
      if (!composerHint) return;
      const value = text || '';
      if (value) {
        composerHint.textContent = value;
        setAnimatedVisibility(composerHint, true);
      } else {
        setAnimatedVisibility(composerHint, false, {
          duration: 180,
          animationName: 'yamix-hint-exit',
          onClosed: () => { composerHint.textContent = ''; },
        });
      }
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
    hasOpenPopover: () => Boolean(openPopover),
    setDraftContext,
    flushDraft,
    setGenerating: (on) => { generating = Boolean(on); syncState(); },
    isGenerating: () => generating,
    syncFromStore: () => {
          syncState();
    },
    syncState,
  };
}
