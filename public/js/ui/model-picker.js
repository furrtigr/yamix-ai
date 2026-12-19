// Yamix AI — Bottom sheet Model Picker (3 tabs: Text, Code, Image + Search + Brand Icons)
// Matches the clean leaderboard design with 1:1 finger-tracking drag-to-dismiss.

import { $, el, svg, haptic, setAnimatedVisibility } from '../utils/dom.js';
import { MODEL_TABS, MODEL_CATALOG, findModelById } from '../models.js';
import { attachSheetSwipeDismiss } from './text-actions.js';

function createBrandBadge(brand) {
  const wrap = el('span', { class: `model-brand-icon is-${brand}`, 'aria-hidden': 'true' });

  if (brand === 'max') {
    wrap.textContent = 'M';
    return wrap;
  }
  if (brand === 'anthropic') {
    wrap.appendChild(
      svg('0 0 24 24', [
        { d: 'M12 4v16M5.1 8l13.8 8M18.9 8 5.1 16' },
      ], 18)
    );
    return wrap;
  }
  if (brand === 'glm') {
    wrap.appendChild(el('span', { class: 'brand-glyph', text: 'G' }));
    return wrap;
  }
  if (brand === 'google') {
    const ns = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(ns, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('width', '20');
    icon.setAttribute('height', '20');
    const paths = [
      ['M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5a4.7 4.7 0 0 1-2 3.1v2.6h3.2c1.9-1.7 3.1-4.3 3.1-7.6Z', '#4285F4'],
      ['M12 22c2.8 0 5.1-.9 6.8-2.5l-3.2-2.6c-.9.6-2.1 1-3.6 1-2.8 0-5.1-1.9-6-4.4H2.7v2.7A10 10 0 0 0 12 22Z', '#34A853'],
      ['M6 13.5a6 6 0 0 1 0-3V7.8H2.7a10 10 0 0 0 0 8.4L6 13.5Z', '#FBBC05'],
      ['M12 6.1c1.5 0 2.9.5 4 1.6l3-3A9.9 9.9 0 0 0 12 2a10 10 0 0 0-9.3 5.8L6 10.5c.9-2.5 3.2-4.4 6-4.4Z', '#EA4335'],
    ];
    for (const [d, fill] of paths) {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      p.setAttribute('fill', fill);
      icon.appendChild(p);
    }
    wrap.appendChild(icon);
    return wrap;
  }
  if (brand === 'openai') {
    wrap.appendChild(
      svg('0 0 24 24', [
        { tag: 'circle', cx: 12, cy: 12, r: 8.5 },
        { d: 'M12 3.5v8.5l7.2 4.2' },
        { d: 'M12 12 4.8 16.2' },
        { tag: 'circle', cx: 12, cy: 12, r: 2.2 },
      ], 19)
    );
    return wrap;
  }
  if (brand === 'kimi') {
    wrap.appendChild(el('span', { class: 'brand-glyph', text: 'K' }));
    wrap.appendChild(el('span', { class: 'brand-dot' }));
    return wrap;
  }
  if (brand === 'deepseek') {
    wrap.appendChild(
      svg('0 0 24 24', [
        { d: 'M4 13c2.2-4.5 6.8-6.5 11.4-4.8 2.1.8 3.6 2.1 4.6 3.8-1.8 4.4-6.4 6.5-11 4.8A8 8 0 0 1 4 13Z' },
        { tag: 'circle', cx: 14.5, cy: 11.5, r: 1.1, fill: 'currentColor', stroke: 'none' },
      ], 19)
    );
    return wrap;
  }
  if (brand === 'xai') {
    wrap.appendChild(
      svg('0 0 24 24', [
        { d: 'M5 5l14 14' },
        { d: 'M19 5 9 19' },
      ], 18)
    );
    return wrap;
  }
  if (brand === 'cohere') {
    wrap.appendChild(
      svg('0 0 24 24', [
        { d: 'M5 10.5a4.5 4.5 0 0 1 4.5-4.5h5a4.5 4.5 0 0 1 0 9h-2.5' },
        { tag: 'circle', cx: 8, cy: 16.5, r: 2.6 },
      ], 19)
    );
    return wrap;
  }
  if (brand === 'qwen') {
    wrap.appendChild(el('span', { class: 'brand-glyph', text: 'Q' }));
    return wrap;
  }
  if (brand === 'nvidia') {
    wrap.appendChild(
      svg('0 0 24 24', [
        { d: 'M4 12s3.5-6 8-6 8 6 8 6-3.5 6-8 6-8-6-8-6Z' },
        { tag: 'circle', cx: 12, cy: 12, r: 2.5 },
      ], 19)
    );
    return wrap;
  }
  if (brand === 'flux') {
    wrap.appendChild(
      svg('0 0 24 24', [
        { d: 'M6 19V5h12' },
        { d: 'M6 12h8' },
        { d: 'M14 19l4-4' },
      ], 18)
    );
    return wrap;
  }
  if (brand === 'zimage') {
    wrap.appendChild(el('span', { class: 'brand-glyph', text: 'Z' }));
    return wrap;
  }
  if (brand === 'cf') {
    wrap.appendChild(
      svg('0 0 24 24', [
        { d: 'M6.5 16.5h11a3.5 3.5 0 0 0 .5-7 5 5 0 0 0-9.6-1.3A4 4 0 0 0 6.5 16.5Z' },
      ], 19)
    );
    return wrap;
  }
  if (brand === 'kilo') {
    wrap.appendChild(el('span', { class: 'brand-box-glyph', text: 'Ki' }));
    return wrap;
  }
  wrap.appendChild(el('span', { class: 'brand-box-glyph', text: 'P' }));
  return wrap;
}

function createCapIcon(cap) {
  if (cap === 'vision') {
    return svg('0 0 24 24', [
      { tag: 'circle', cx: 7.5, cy: 14, r: 3 },
      { tag: 'circle', cx: 16.5, cy: 14, r: 3 },
      { d: 'M10.5 14h3M4.5 14l1-5M19.5 14l-1-5' },
    ], 16);
  }
  if (cap === 'web') {
    return svg('0 0 24 24', [
      { tag: 'circle', cx: 12, cy: 12, r: 8.5 },
      { d: 'M3.5 12h17' },
      { d: 'M12 3.5a12.5 12.5 0 0 1 0 17M12 3.5a12.5 12.5 0 0 0 0 17' },
    ], 15);
  }
  return svg('0 0 24 24', [
    { tag: 'rect', x: 3.5, y: 5, width: 17, height: 14, rx: 2.5 },
    { tag: 'circle', cx: 8.5, cy: 10, r: 1.5 },
    { d: 'm20.5 15-4.5-4.5L6.5 19' },
  ], 15);
}

export function createModelPicker({ store, onSelect }) {
  const sheet = $('#modelSheet');
  const backdrop = $('#modelSheetBackdrop');
  const handle = sheet?.querySelector('.sheet-handle');
  const searchInput = $('#modelSearchInput');
  const tabsEl = $('#modelSheetTabs');
  const headingEl = $('#modelSheetHeading');
  const listEl = $('#modelSheetList');
  const triggerBtn = $('#modelTriggerBtn');
  const triggerLabel = $('#modelTriggerLabel');
  const composerTriggerBtn = $('#modelPicker');
  const composerTriggerLabel = $('#modelPickerLabel');

  let open = false;
  let activeTab = 'text';
  let query = '';

  function getSelectedId() {
    return store.getPrefs().selectedModel || 'auto';
  }

  function syncTrigger() {
    const info = findModelById(getSelectedId());
    const text = info.router ? 'Max' : info.name;
    const aria = info.router ? 'Max Router' : info.name;
    if (triggerLabel) triggerLabel.textContent = text;
    if (composerTriggerLabel) composerTriggerLabel.textContent = text;
    triggerBtn?.setAttribute('aria-label', aria);
    composerTriggerBtn?.setAttribute('aria-label', aria);
  }

  function render() {
    if (!listEl) return;
    const isEn = store.getPrefs().lang === 'en';
    const tabMeta = MODEL_TABS.find((t) => t.id === activeTab) || MODEL_TABS[0];
    if (headingEl) headingEl.textContent = isEn ? tabMeta.labelEn : tabMeta.labelRu;
    if (searchInput) searchInput.placeholder = isEn ? 'Search models' : 'Поиск моделей';

    tabsEl?.querySelectorAll('[data-model-tab]').forEach((btn) => {
      const active = btn.dataset.modelTab === activeTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    const selectedId = getSelectedId();
    const q = query.trim().toLowerCase();
    const source = MODEL_CATALOG[activeTab] || [];
    const items = q
      ? source.filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.brand.toLowerCase().includes(q))
      : source;

    listEl.textContent = '';
    if (!items.length) {
      listEl.appendChild(
        el('p', { class: 'model-empty', text: isEn ? 'No matching models' : 'Модели не найдены' })
      );
      return;
    }

    for (const m of items) {
      const isSelected = m.id === selectedId;
      const right = el('span', { class: 'model-row-meta' });
      if (m.router) {
        right.appendChild(el('span', { class: 'model-router-badge', text: 'Router' }));
      } else {
        for (const cap of m.caps || []) {
          const iconWrap = el('span', { class: 'model-cap-icon', title: cap });
          iconWrap.appendChild(createCapIcon(cap));
          right.appendChild(iconWrap);
        }
      }

      listEl.appendChild(
        el(
          'button',
          {
            type: 'button',
            class: `model-row${isSelected ? ' is-selected' : ''}`,
            role: 'option',
            'aria-selected': String(isSelected),
            onclick: () => {
              haptic(6);
              store.updatePrefs({ selectedModel: m.id });
              syncTrigger();
              onSelect?.(m);
              close();
            },
          },
          createBrandBadge(m.brand),
          el('span', { class: 'model-row-name', text: m.name }),
          right
        )
      );
    }
  }

  function setOpen(next, { immediate = false } = {}) {
    if (!sheet || !backdrop) return;
    const wasOpen = open;
    open = Boolean(next);
    if (wasOpen === open) return;
    haptic(6);
    if (!open && immediate) {
      sheet.classList.remove('is-closing');
      sheet.hidden = true;
      backdrop.classList.remove('is-closing');
      backdrop.hidden = true;
      return;
    }
    if (open) {
      const cur = findModelById(getSelectedId());
      activeTab = cur.category || 'text';
      query = '';
      if (searchInput) searchInput.value = '';
      render();
    }
    setAnimatedVisibility(backdrop, open, { duration: 190 });
    setAnimatedVisibility(sheet, open, {
      duration: 230,
      animationName: 'yamix-sheet-exit',
    });
    triggerBtn?.setAttribute('aria-expanded', String(open));
    composerTriggerBtn?.setAttribute('aria-expanded', String(open));
  }

  function close(opts) {
    setOpen(false, opts);
  }

  triggerBtn?.addEventListener('click', () => setOpen(!open));
  composerTriggerBtn?.addEventListener('click', () => setOpen(!open));
  backdrop?.addEventListener('click', () => close());
  searchInput?.addEventListener('input', (e) => {
    query = e.target.value;
    render();
  });
  tabsEl?.querySelectorAll('[data-model-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      haptic(4);
      activeTab = btn.dataset.modelTab;
      render();
    });
  });

  attachSheetSwipeDismiss(
    sheet,
    [handle, sheet?.querySelector('.model-sheet-top')],
    (opts) => close(opts),
    backdrop
  );

  syncTrigger();

  return {
    setOpen,
    open: () => setOpen(true),
    close,
    isOpen: () => open,
    syncTrigger,
    render,
  };
}
