// Yamix AI — Bottom sheet Model Picker
// Single global "Max" auto-router pinned above 3 category tabs (Text, Code, Image).
// Real crisp inline vector brand logos (zero external CDN requests, works offline).

import { $, el, svg, haptic, setAnimatedVisibility } from '../utils/dom.js';
import { MAX_ROUTER, MODEL_TABS, MODEL_CATALOG, findModelById } from '../models.js';
import { getQuotaColor, formatQuotaPct } from '../usage-tracker.js';
import { attachSheetSwipeDismiss } from './text-actions.js';

function rawSvg(viewBox, inner, size = 20) {
  const wrap = document.createElement('span');
  wrap.style.display = 'inline-flex';
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;
  wrap.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${size}" height="${size}" fill="none" aria-hidden="true">${inner}</svg>`;
  return wrap.firstChild;
}

function createBrandBadge(brand) {
  const wrap = el('span', { class: `model-brand-icon is-${brand}`, 'aria-hidden': 'true' });

  // Max — clean geometric prism-M router mark
  if (brand === 'max') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M3.5 18.5V6.2c0-.6.7-.9 1.2-.5L12 12.6l7.3-6.9c.5-.4 1.2-.1 1.2.5v12.3h-3v-7.1l-4.5 4.2a1.4 1.4 0 0 1-2 0L6.5 11.4v7.1h-3Z" fill="currentColor"/>',
        20
      )
    );
    return wrap;
  }

  // Google Gemini — authentic 4-color G mark
  if (brand === 'google') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5a4.7 4.7 0 0 1-2 3.1v2.6h3.2c1.9-1.7 3.1-4.3 3.1-7.6Z" fill="#4285F4"/>' +
          '<path d="M12 22c2.8 0 5.1-.9 6.8-2.5l-3.2-2.6c-.9.6-2.1 1-3.6 1-2.8 0-5.1-1.9-6-4.4H2.7v2.7A10 10 0 0 0 12 22Z" fill="#34A853"/>' +
          '<path d="M6 13.5a6 6 0 0 1 0-3V7.8H2.7a10 10 0 0 0 0 8.4L6 13.5Z" fill="#FBBC05"/>' +
          '<path d="M12 6.1c1.5 0 2.9.5 4 1.6l3-3A9.9 9.9 0 0 0 12 2a10 10 0 0 0-9.3 5.8L6 10.5c.9-2.5 3.2-4.4 6-4.4Z" fill="#EA4335"/>',
        19
      )
    );
    return wrap;
  }

  // OpenAI — official 6-lobe knot rosette
  if (brand === 'openai') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M22.28 9.82a5.98 5.98 0 0 0-.52-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9A5.98 5.98 0 0 0 13.26 24a6.06 6.06 0 0 0 5.77-4.21 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.75-7.07Zm-9.02 12.61a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.8.8 0 0 0 .39-.68v-6.74l2.02 1.17a.07.07 0 0 1 .04.05v5.58a4.5 4.5 0 0 1-4.49 4.5Zm-9.66-4.13a4.47 4.47 0 0 1-.54-3.01l.14.09 4.78 2.75a.77.77 0 0 0 .78 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06L9.74 19.95a4.5 4.5 0 0 1-6.14-1.65ZM2.34 7.9a4.49 4.49 0 0 1 2.37-1.97V11.6a.77.77 0 0 0 .38.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0l-4.83-2.79A4.5 4.5 0 0 1 2.34 7.9Zm16.6 3.85-5.84-3.38 2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.49 4.49 0 0 1-.68 8.1v-5.67a.79.79 0 0 0-.4-.68Zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.78a4.5 4.5 0 0 1 6.68 4.66ZM8.31 12.86l-2.02-1.16a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08L8.7 5.46a.8.8 0 0 0-.39.68v6.72Zm1.1-2.36 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5v-3Z" fill="currentColor"/>',
        19
      )
    );
    return wrap;
  }

  // Anthropic Claude — authentic terracotta starburst
  if (brand === 'anthropic') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M12 2.2c.55 0 1 .4 1.08.95l.65 4.82 3.16-3.73a1.08 1.08 0 1 1 1.65 1.4l-3.26 3.84 4.82-.62a1.08 1.08 0 1 1 .27 2.15l-4.9.63 4.35 2.28a1.08 1.08 0 1 1-1 1.92l-4.38-2.3 2.57 4.2a1.08 1.08 0 1 1-1.85 1.13l-2.55-4.18-.28 4.94a1.08 1.08 0 1 1-2.16-.12l.28-4.9-3.04 3.8a1.08 1.08 0 1 1-1.7-1.35l3.08-3.85-4.7 1.3a1.08 1.08 0 1 1-.57-2.09l4.75-1.31-4.1-2.67a1.08 1.08 0 1 1 1.18-1.82l4.15 2.7-2.2-4.4a1.08 1.08 0 1 1 1.94-.96l2.22 4.44.6-4.88A1.08 1.08 0 0 1 12 2.2Z" fill="#D97757"/>',
        19
      )
    );
    return wrap;
  }

  // DeepSeek — authentic blue whale mark
  if (brand === 'deepseek') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M22.2 10.6c-.4-.3-1-.1-1.4.2-.8.7-1.9 1-3 .7-1.2-.3-2-1.2-2.6-2.2-1.1-1.8-2.9-3.1-5.2-3.4-2.5-.3-5.1.6-6.8 2.6C1.4 10.6 1 13.6 2.2 16c1.2 2.4 3.9 3.9 6.6 3.9 3.3 0 6.1-1.7 7.8-4.4.3-.4.6-.9.9-1.3.4-.5.9-.9 1.5-1 .8-.2 1.7.1 2.4.5.4.2.9 0 1-.4.2-.6.3-1.4-.2-2.7ZM8.6 13.2a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z" fill="#4D6BFE"/>',
        20
      )
    );
    return wrap;
  }

  // xAI / Grok — clean diagonal slash X
  if (brand === 'xai') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M18.6 4.2 10.2 14l-1.9-2.2 6.8-7.6h3.5ZM5.4 19.8l6.7-7.7 1.8 2.1-5 5.6H5.4ZM14.6 15.8l3.5 4h-3.4l-2-2.3 1.9-1.7ZM9.4 8.2l-3.5-4h3.4l2 2.3-1.9 1.7Z" fill="currentColor"/>',
        19
      )
    );
    return wrap;
  }

  // Moonshot Kimi — authentic blue-dot K emblem
  if (brand === 'kimi') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M5.5 4.5h3.1v6.9l6.3-6.9h3.9l-6.7 7.1 7.1 7.9h-4.1l-5.3-6-1.2 1.3v4.7H5.5V4.5Z" fill="currentColor"/><circle cx="18.3" cy="6.4" r="2.2" fill="#3B82F6"/>',
        19
      )
    );
    return wrap;
  }

  // Cohere — official dual capsule + dot emblem
  if (brand === 'cohere') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<rect x="3.5" y="4.5" width="17" height="7" rx="3.5" fill="#D18EE2"/><path d="M12 13.2h5.2a3.3 3.3 0 0 1 0 6.6H12v-6.6Z" fill="#FF7759"/><circle cx="6.8" cy="16.5" r="3.3" fill="#39594D"/>',
        19
      )
    );
    return wrap;
  }

  // Qwen — authentic hexagonal swirling star
  if (brand === 'qwen') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M12 2.4 20.3 7.2v9.6L12 21.6l-8.3-4.8V7.2L12 2.4Zm0 3.6L7.1 8.8v6.4L12 18l4.9-2.8V8.8L12 6Zm0 2.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z" fill="#7C5CFF"/>',
        19
      )
    );
    return wrap;
  }

  // NVIDIA — authentic eye spiral
  if (brand === 'nvidia') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M9.6 10.6c1.1-.8 2.8-1 4.4-.2 1.2.6 2 1.6 2.2 2.6-.9 1.1-2.5 2-4.4 2-2.2 0-4.1-1.3-4.9-2.6.6-1 1.6-1.4 2.7-1.8ZM12 6C7.1 6 3.2 9.4 2 12c1.4 2.9 5.3 6 10 6 4.8 0 8.8-3.1 10-6-1.4-2.8-5.1-6-10-6Zm0 10.2c-3 0-5.7-1.8-6.9-4.2 1.1-2.1 3.7-4.1 6.9-4.1 3.1 0 5.8 2 6.9 4.1-1.2 2.4-3.9 4.2-6.9 4.2Z" fill="#76B900"/>',
        21
      )
    );
    return wrap;
  }

  // Black Forest Labs / FLUX — official triangle-mountain mark
  if (brand === 'flux') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M12 3.6 21 19.4H3L12 3.6Zm0 4.8-4.9 8.6h9.8L12 8.4Zm0 3.7 2.2 3.9H9.8l2.2-3.9Z" fill="currentColor"/>',
        19
      )
    );
    return wrap;
  }

  // Zhipu / GLM — bold clean blue-violet Z-spark
  if (brand === 'glm') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M5 6h14l-2.1 3H11l8 9H5l2.1-3H13L5 6Z" fill="#3B82F6"/>',
        19
      )
    );
    return wrap;
  }

  // Tongyi Z-Image — crisp coral geometric Z
  if (brand === 'zimage') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<rect x="3" y="3" width="18" height="18" rx="5" fill="#F97316"/><path d="M7.5 8h9L10.5 16h6" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
        19
      )
    );
    return wrap;
  }

  // Cloudflare — official orange cloud
  if (brand === 'cf') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M16.9 16.8H6.6a3.1 3.1 0 0 1-.4-6.2 4.6 4.6 0 0 1 8.8-1.4 3.5 3.5 0 0 1 1.9 7.6Z" fill="#F6821F"/><path d="M18.6 11.4a2.9 2.9 0 0 1 2.7 3.8 2.4 2.4 0 0 1-2.2 1.6h-1.8" stroke="#FBAD41" stroke-width="1.5" stroke-linecap="round"/>',
        21
      )
    );
    return wrap;
  }

  // Prime Intellect — crisp diamond prism
  if (brand === 'prime') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M12 3 20.5 12 12 21 3.5 12 12 3Zm0 4.2L7.7 12l4.3 4.8 4.3-4.8L12 7.2Z" fill="#E5E7EB"/>',
        18
      )
    );
    return wrap;
  }

  // OVHcloud — twin slanted cloud-blue wings
  if (brand === 'ovh') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<path d="M3.2 18.5 7.4 5.5h3.9l-2.7 8.4L12 5.5h3.8l-5.7 13H3.2Zm10.7 0L18.1 5.5H21l-4.2 13h-2.9Z" fill="#0050D7"/>',
        19
      )
    );
    return wrap;
  }

  // BlockRun — geometric teal block chevron
  if (brand === 'blockrun') {
    wrap.appendChild(
      rawSvg(
        '0 0 24 24',
        '<rect x="3" y="3" width="18" height="18" rx="4.5" fill="#112A2A" stroke="#2DD4BF" stroke-width="1.2"/><path d="M8 8.5h5.2a2.5 2.5 0 0 1 0 5H8v-5Zm0 5h6a2.3 2.3 0 0 1 0 4.5H8v-4.5Z" fill="#2DD4BF"/>',
        19
      )
    );
    return wrap;
  }

  // Kilo AI — crisp amber-gold bolt diamond
  wrap.appendChild(
    rawSvg(
      '0 0 24 24',
      '<rect x="3" y="3" width="18" height="18" rx="4.5" fill="#262420" stroke="rgba(255,255,255,0.22)"/><path d="M8.5 7v10M15.5 7l-6 5 6 5" stroke="#F8FAFC" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      19
    )
  );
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

export function createModelPicker({ store, usageTracker = null, onSelect }) {
  const sheet = $('#modelSheet');
  const backdrop = $('#modelSheetBackdrop');
  const handle = sheet?.querySelector('.sheet-handle');
  const searchInput = $('#modelSearchInput');
  const tabsEl = $('#modelSheetTabs');
  const maxSlot = $('#modelMaxPinned');
  const headingEl = $('#modelSheetHeading');
  const listEl = $('#modelSheetList');
  const composerTriggerBtn = $('#modelPicker');
  const composerTriggerIcon = $('#modelPickerIcon');
  const composerTriggerLabel = $('#modelPickerLabel');

  let open = false;
  let activeTab = 'text';
  let query = '';
  const expandedGroups = new Set();

  function getSelectedId() {
    const raw = store.getPrefs().selectedModel || 'auto';
    return raw === 'auto-code' || raw === 'auto-image' ? 'auto' : raw;
  }

  function syncTrigger() {
    const info = findModelById(getSelectedId());
    const text = info.router ? 'Max' : info.name;
    const aria = info.router
      ? 'Max Router'
      : info.isBackup && info.providerLabel
        ? `${info.name} (${info.providerLabel})`
        : info.name;
    if (composerTriggerIcon) {
      const prevBrand = composerTriggerIcon.dataset.brand;
      composerTriggerIcon.textContent = '';
      composerTriggerIcon.appendChild(createBrandBadge(info.brand));
      composerTriggerIcon.dataset.brand = info.brand || '';
      if (prevBrand && prevBrand !== info.brand) {
        composerTriggerIcon.classList.remove('is-pop');
        void composerTriggerIcon.offsetWidth;
        composerTriggerIcon.classList.add('is-pop');
      }
    }
    if (composerTriggerLabel) composerTriggerLabel.textContent = text;
    composerTriggerBtn?.setAttribute('aria-label', aria);
  }

  function selectModel(m) {
    haptic(6);
    store.updatePrefs({ selectedModel: m.id });
    syncTrigger();
    onSelect?.(m);
    close();
  }

  function render() {
    if (!listEl) return;
    const isEn = store.getPrefs().lang === 'en';
    const selectedId = getSelectedId();

    // Render global pinned Max Router row (shared across ALL 3 categories)
    if (maxSlot) {
      maxSlot.textContent = '';
      const isMaxSelected = selectedId === 'auto';
      const maxPct = usageTracker ? usageTracker.getSnapshot().totalRemainingPct : 100;
      const maxPctEl = el('span', { class: 'model-quota-pill', text: `${formatQuotaPct(maxPct, 'detail')}%` });
      maxPctEl.style.color = getQuotaColor(maxPct);
      maxSlot.appendChild(
        el(
          'button',
          {
            type: 'button',
            class: `model-row model-row-max${isMaxSelected ? ' is-selected' : ''}`,
            role: 'option',
            'aria-selected': String(isMaxSelected),
            onclick: () => selectModel(MAX_ROUTER),
          },
          createBrandBadge('max'),
          el(
            'span',
            { class: 'model-max-text' },
            el('span', { class: 'model-row-name', text: 'Max' }),
            el('span', {
              class: 'model-max-sub',
              text: isEn ? 'Auto: text, code, web & images' : 'Авто: текст, код, веб и фото',
            })
          ),
          maxPctEl,
          el('span', { class: 'model-router-badge', text: 'Router' })
        )
      );
    }

    const tabMeta = MODEL_TABS.find((t) => t.id === activeTab) || MODEL_TABS[0];
    if (headingEl) headingEl.textContent = isEn ? tabMeta.labelEn : tabMeta.labelRu;
    if (searchInput) searchInput.placeholder = isEn ? 'Search models' : 'Поиск моделей';

    tabsEl?.querySelectorAll('[data-model-tab]').forEach((btn) => {
      const active = btn.dataset.modelTab === activeTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    const q = query.trim().toLowerCase();
    const source = MODEL_CATALOG[activeTab] || [];
    const matchesModel = (m) =>
      m.name.toLowerCase().includes(q) ||
      m.id.toLowerCase().includes(q) ||
      m.brand.toLowerCase().includes(q) ||
      (m.providerLabel && m.providerLabel.toLowerCase().includes(q));
    const items = q
      ? source.filter(
          (m) =>
            matchesModel(m) ||
            (m.backups || []).some((b) => matchesModel(b) || 'резервная модель backup'.includes(q))
        )
      : source;

    listEl.textContent = '';
    if (!items.length) {
      listEl.appendChild(
        el('p', { class: 'model-empty', text: isEn ? 'No matching models' : 'Модели не найдены' })
      );
      return;
    }

    const buildRightMeta = (m) => {
      const right = el('span', { class: 'model-row-meta' });
      for (const cap of m.caps || []) {
        const iconWrap = el('span', { class: 'model-cap-icon', title: cap });
        iconWrap.appendChild(createCapIcon(cap));
        right.appendChild(iconWrap);
      }
      if (usageTracker) {
        const pct = usageTracker.getModelRemainingPct(m.id);
        const pctEl = el('span', { class: 'model-quota-pill', text: `${formatQuotaPct(pct, 'compact')}%` });
        pctEl.style.color = getQuotaColor(pct);
        right.appendChild(pctEl);
      }
      return right;
    };

    for (const m of items) {
      const isSelected = m.id === selectedId;
      const backups = m.backups || [];

      if (!backups.length) {
        listEl.appendChild(
          el(
            'button',
            {
              type: 'button',
              class: `model-row${isSelected ? ' is-selected' : ''}`,
              role: 'option',
              'aria-selected': String(isSelected),
              onclick: () => selectModel(m),
            },
            createBrandBadge(m.brand),
            el('span', { class: 'model-row-name', text: m.name }),
            buildRightMeta(m)
          )
        );
        continue;
      }

      const groupKey = `${activeTab}:${m.id}`;
      const hasSelectedBackup = backups.some((b) => b.id === selectedId);
      const searchMatchesBackup =
        Boolean(q) &&
        backups.some((b) => matchesModel(b) || 'резервная модель backup'.includes(q));
      const isExpanded = expandedGroups.has(groupKey) || hasSelectedBackup || searchMatchesBackup;

      const toggleBtn = el(
        'button',
        {
          type: 'button',
          class: `model-backup-toggle${isExpanded ? ' is-open' : ''}`,
          'aria-expanded': String(isExpanded),
          'aria-label': isEn
            ? `${isExpanded ? 'Hide' : 'Show'} backup model for ${m.name}`
            : `${isExpanded ? 'Скрыть' : 'Показать'} резервную модель для ${m.name}`,
          title: isEn ? 'Backup model' : 'Резервная модель',
          onclick: (e) => {
            e.stopPropagation();
            haptic(4);
            if (expandedGroups.has(groupKey)) expandedGroups.delete(groupKey);
            else expandedGroups.add(groupKey);
            render();
          },
        },
        el('span', { class: 'model-backup-count', text: `+${backups.length}` }),
        svg('0 0 24 24', [{ d: 'm6 9 6 6 6-6' }], 14)
      );

      const groupEl = el('div', { class: `model-group${isExpanded ? ' is-open' : ''}` });
      groupEl.appendChild(
        el(
          'div',
          { class: 'model-group-head' },
          el(
            'button',
            {
              type: 'button',
              class: `model-row${isSelected ? ' is-selected' : ''}`,
              role: 'option',
              'aria-selected': String(isSelected),
              onclick: () => selectModel(m),
            },
            createBrandBadge(m.brand),
            el('span', { class: 'model-row-name', text: m.name }),
            buildRightMeta(m)
          ),
          toggleBtn
        )
      );

      if (isExpanded) {
        const subList = el('div', { class: 'model-backups-list' });
        for (const b of backups) {
          const isBackupSelected = b.id === selectedId;
          const subLabel = isEn
            ? `Backup model${b.providerLabel ? ` · ${b.providerLabel}` : ''}`
            : `Резервная модель${b.providerLabel ? ` · ${b.providerLabel}` : ''}`;
          subList.appendChild(
            el(
              'button',
              {
                type: 'button',
                class: `model-row model-row-backup${isBackupSelected ? ' is-selected' : ''}`,
                role: 'option',
                'aria-selected': String(isBackupSelected),
                onclick: () => selectModel(b),
              },
              createBrandBadge(b.brand),
              el(
                'span',
                { class: 'model-row-text' },
                el('span', { class: 'model-row-name', text: b.name }),
                el('span', { class: 'model-backup-sub', text: subLabel })
              ),
              buildRightMeta(b)
            )
          );
        }
        groupEl.appendChild(subList);
      }

      listEl.appendChild(groupEl);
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
      composerTriggerBtn?.setAttribute('aria-expanded', 'false');
      return;
    }
    if (open) {
      const cur = findModelById(getSelectedId());
      activeTab = cur.category === 'all' ? 'text' : cur.category;
      query = '';
      if (searchInput) searchInput.value = '';
      render();
    }
    setAnimatedVisibility(backdrop, open, { duration: 190 });
    setAnimatedVisibility(sheet, open, {
      duration: 230,
      animationName: 'yamix-sheet-exit',
    });
    composerTriggerBtn?.setAttribute('aria-expanded', String(open));
  }

  function close(opts) {
    setOpen(false, opts);
  }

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

  usageTracker?.subscribe?.(() => {
    if (open) render();
  });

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
