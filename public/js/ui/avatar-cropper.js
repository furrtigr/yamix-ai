// Yamix AI — Interactive Local Avatar Cropper (zero deps, pointer + pinch zoom)
// Renders a circular preview and exports a crisp square WebP/JPEG data URL.

import { $, haptic, showToast } from '../utils/dom.js';
import { getStrings } from '../utils/i18n.js';

const OUTPUT_SIZE = 256;
const MAX_CHARS = 120_000;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3.5;

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function loadBitmap(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file).then((bmp) => ({
      img: bmp,
      w: bmp.width,
      h: bmp.height,
      cleanup: () => { try { bmp.close(); } catch { /* noop */ } },
    }));
  }
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({
      img,
      w: img.naturalWidth || img.width,
      h: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(url),
    });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Не удалось загрузить фото'));
    };
    img.src = url;
  });
}

export function createAvatarCropper({ getLang, onSave }) {
  const modal = $('#avatarCropModal');
  const stage = $('#avatarCropStage');
  const preview = $('#avatarCropPreview');
  const zoomInput = $('#avatarCropZoom');
  const cancelBtn = $('#avatarCropCancelBtn');
  const closeBtn = $('#avatarCropCloseBtn');
  const saveBtn = $('#avatarCropSaveBtn');
  const titleEl = $('#avatarCropTitle');
  const hintEl = $('#avatarCropHint');
  const zoomLabelEl = $('#avatarCropZoomLabel');

  let open = false;
  let source = null; // { img, w, h, cleanup }
  let previewUrl = '';
  let cropSize = 236;
  let baseScale = 1;
  let zoom = 1;
  let offsetX = 0;
  let offsetY = 0;
  const pointers = new Map();
  let lastPinchDist = 0;

  function applyStrings() {
    const s = getStrings(getLang?.());
    if (titleEl) titleEl.textContent = s.cropTitle;
    if (hintEl) hintEl.textContent = s.cropHint;
    if (zoomLabelEl) zoomLabelEl.textContent = s.cropZoom;
    if (cancelBtn) cancelBtn.textContent = s.cancelBtn;
    if (saveBtn) saveBtn.textContent = s.saveBtn;
  }

  function clampOffsets() {
    if (!source) return;
    const drawW = source.w * baseScale * zoom;
    const drawH = source.h * baseScale * zoom;
    const maxX = Math.max(0, (drawW - cropSize) / 2);
    const maxY = Math.max(0, (drawH - cropSize) / 2);
    offsetX = clamp(offsetX, -maxX, maxX);
    offsetY = clamp(offsetY, -maxY, maxY);
  }

  function paint() {
    if (!source || !preview) return;
    clampOffsets();
    const scale = baseScale * zoom;
    const drawW = source.w * scale;
    const drawH = source.h * scale;
    preview.style.width = `${drawW}px`;
    preview.style.height = `${drawH}px`;
    preview.style.transform = `translate3d(calc(-50% + ${offsetX}px), calc(-50% + ${offsetY}px), 0)`;
    if (zoomInput && document.activeElement !== zoomInput) {
      zoomInput.value = String(zoom.toFixed(2));
    }
  }

  function close() {
    if (!open) return;
    open = false;
    pointers.clear();
    lastPinchDist = 0;
    if (modal) modal.hidden = true;
    if (preview) preview.removeAttribute('src');
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = '';
    }
    if (source) {
      source.cleanup();
      source = null;
    }
  }

  async function openFile(file) {
    close();
    const loaded = await loadBitmap(file);
    if (!loaded.w || !loaded.h) {
      loaded.cleanup();
      throw new Error('Некорректный размер изображения');
    }
    source = loaded;
    previewUrl = URL.createObjectURL(file);
    applyStrings();
    if (modal) modal.hidden = false;
    open = true;

    const frame = stage?.querySelector('.avatar-crop-frame');
    cropSize = Math.max(160, Math.round(frame?.clientWidth || 236));
    baseScale = Math.max(cropSize / source.w, cropSize / source.h);
    zoom = 1;
    offsetX = 0;
    offsetY = 0;
    if (zoomInput) zoomInput.value = '1';
    if (preview) preview.src = previewUrl;
    requestAnimationFrame(() => paint());
  }

  function exportCroppedDataUrl() {
    if (!source) throw new Error('Изображение не выбрано');
    const canvas = document.createElement('canvas');
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');

    const totalScale = baseScale * zoom;
    const drawW = source.w * totalScale;
    const drawH = source.h * totalScale;
    // Top-left of the image relative to the crop box top-left (in preview px)
    const imgLeft = cropSize / 2 - drawW / 2 + offsetX;
    const imgTop = cropSize / 2 - drawH / 2 + offsetY;
    const ratio = OUTPUT_SIZE / cropSize;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source.img, imgLeft * ratio, imgTop * ratio, drawW * ratio, drawH * ratio);

    let dataUrl = canvas.toDataURL('image/webp', 0.86);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    }
    if (dataUrl.length > MAX_CHARS) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    }
    if (dataUrl.length > MAX_CHARS) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.56);
    }
    if (dataUrl.length > MAX_CHARS) {
      throw new Error('Фото слишком большое для локального профиля');
    }
    return dataUrl;
  }

  function getPinchDistance() {
    const pts = [...pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  }

  stage?.addEventListener('pointerdown', (e) => {
    if (!open || !source) return;
    stage.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      lastPinchDist = getPinchDistance();
    }
  });

  stage?.addEventListener('pointermove', (e) => {
    if (!open || !source || !pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);

    if (pointers.size === 1) {
      offsetX += cur.x - prev.x;
      offsetY += cur.y - prev.y;
      paint();
    } else if (pointers.size === 2) {
      const dist = getPinchDistance();
      if (lastPinchDist > 8 && dist > 8) {
        const nextZoom = clamp(zoom * (dist / lastPinchDist), MIN_ZOOM, MAX_ZOOM);
        const factor = nextZoom / zoom;
        offsetX *= factor;
        offsetY *= factor;
        zoom = nextZoom;
        if (zoomInput) zoomInput.value = String(zoom.toFixed(2));
        paint();
      }
      lastPinchDist = dist;
    }
  });

  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) lastPinchDist = 0;
  };
  stage?.addEventListener('pointerup', endPointer);
  stage?.addEventListener('pointercancel', endPointer);
  stage?.addEventListener('pointerleave', endPointer);

  zoomInput?.addEventListener('input', () => {
    if (!open || !source) return;
    const nextZoom = clamp(Number(zoomInput.value) || 1, MIN_ZOOM, MAX_ZOOM);
    const factor = nextZoom / zoom;
    offsetX *= factor;
    offsetY *= factor;
    zoom = nextZoom;
    paint();
  });

  cancelBtn?.addEventListener('click', () => {
    haptic(4);
    close();
  });
  closeBtn?.addEventListener('click', () => {
    haptic(4);
    close();
  });
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  saveBtn?.addEventListener('click', () => {
    if (!open || !source) return;
    try {
      const dataUrl = exportCroppedDataUrl();
      haptic(8);
      close();
      onSave?.(dataUrl);
    } catch (err) {
      showToast(err?.message || 'Не удалось сохранить фото');
    }
  });

  return {
    openFile,
    close,
    isOpen: () => open,
  };
}
