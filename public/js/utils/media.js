// Yamix AI — Client-side media compression & file inspection (saves bandwidth, tokens & RAM)

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
  'html', 'htm', 'css', 'scss', 'py', 'go', 'rs', 'sh', 'yaml', 'yml',
  'toml', 'xml', 'csv', 'sql', 'env', 'ini', 'conf', 'log', 'svg', 'c', 'cpp', 'h', 'java', 'kt', 'swift',
]);

const MAX_DIM = 1600;
const WEBP_QUALITY = 0.82;
const MAX_TEXT_PREVIEW = 24000;

export function getExtension(filename = '') {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx + 1).toLowerCase() : '';
}

export function isTextFile(file) {
  if (!file) return false;
  if (file.type?.startsWith('text/')) return true;
  if (file.type === 'application/json' || file.type === 'application/xml' || file.type === 'application/javascript') {
    return true;
  }
  return TEXT_EXTENSIONS.has(getExtension(file.name));
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * Downscales & encodes an image to WebP (with JPEG fallback) on the client.
 * Returns the original blob if compression wouldn't save space.
 */
export async function processImageFile(file, compress = true) {
  const originalSize = file.size || 0;
  let width = 0;
  let height = 0;

  try {
    const img = await loadImage(file);
    width = img.naturalWidth || img.width;
    height = img.naturalHeight || img.height;

    const shouldSkip = !compress || file.type === 'image/svg+xml' || file.type === 'image/gif';
    if (shouldSkip || (originalSize < 85 * 1024 && Math.max(width, height) <= MAX_DIM)) {
      return {
        blob: file,
        mimeType: file.type || 'image/jpeg',
        name: file.name || 'image.jpg',
        originalSize,
        size: originalSize,
        width,
        height,
        compressed: false,
      };
    }

    const scale = Math.min(1, MAX_DIM / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let outBlob = await canvasToBlob(canvas, 'image/webp', WEBP_QUALITY);
    let outExt = 'webp';
    if (!outBlob || outBlob.type !== 'image/webp') {
      outBlob = await canvasToBlob(canvas, 'image/jpeg', 0.84);
      outExt = 'jpg';
    }

    if (outBlob && outBlob.size < originalSize * 0.94) {
      const base = (file.name || 'photo').replace(/\.[^.]+$/, '');
      return {
        blob: outBlob,
        mimeType: outBlob.type,
        name: `${base}.${outExt}`,
        originalSize,
        size: outBlob.size,
        width: targetW,
        height: targetH,
        compressed: true,
      };
    }

    return {
      blob: file,
      mimeType: file.type || 'image/jpeg',
      name: file.name || 'photo.jpg',
      originalSize,
      size: originalSize,
      width,
      height,
      compressed: false,
    };
  } catch {
    return {
      blob: file,
      mimeType: file.type || 'application/octet-stream',
      name: file.name || 'image',
      originalSize,
      size: originalSize,
      width,
      height,
      compressed: false,
    };
  }
}

export async function readTextSnippet(file) {
  if (!isTextFile(file)) return null;
  try {
    const slice = file.slice(0, MAX_TEXT_PREVIEW);
    const text = await slice.text();
    const truncated = file.size > MAX_TEXT_PREVIEW;
    return { text, truncated };
  } catch {
    return null;
  }
}

export function savingsPercent(originalSize, finalSize) {
  if (!originalSize || finalSize >= originalSize) return 0;
  return Math.round(((originalSize - finalSize) / originalSize) * 100);
}
