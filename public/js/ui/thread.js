// Yamix AI — Rich Chat Thread Renderer (XSS-safe Markdown, Thinking trace, Tool pills, TTS, Edit/Copy/Delete)

import { $, el, svg, formatBytes, formatTime, copyToClipboard, haptic, showToast } from '../utils/dom.js';
import { renderMarkdown } from '../utils/markdown.js';
import { savingsPercent } from '../utils/media.js';
import { speakText, stopSpeaking, getSpeakingId } from '../voice.js';

export const DEMO_RESPONSE = {
  thinking:
    'Анализирую запрос с точки зрения скорости на смартфоне и нулевого бюджета.\n' +
    '1. Выбираю архитектуру ES-модулей без сборщика — старт за < 1 RTT.\n' +
    '2. Сверяю лимиты бесплатных провайдеров (Workers AI, Gemini, Groq, OpenRouter :free).\n' +
    '3. Формирую компактный ответ с таблицей и рабочим примером.',
  tools: [
    { name: 'web_search', label: 'Cloudflare Pages Free limits', status: 'ok', detail: 'Статика безлимитна · 100k Functions req/день · D1 5M чтений/день' },
    { name: 'router_plan', label: 'Выбор каскада моделей', status: 'ok', detail: 'Fast → Groq/Workers AI · Deep → Gemini/OpenRouter :free' },
  ],
  text:
    '### Превью интерфейса ответа Yamix\n\n' +
    'Так будут отображаться реальные стриминг-ответы после подключения `/api/chat` — с **чистой типографикой**, таблицами, блоками кода и сворачиваемыми *размышлениями*.\n\n' +
    '| Слой | Бесплатное решение | Зачем |\n' +
    '| --- | --- | --- |\n' +
    '| Хостинг | Cloudflare Pages | Безлимитный трафик, edge | \n' +
    '| Память | IndexedDB + SW | Офлайн-старт за миллисекунды |\n' +
    '| Фото | Клиентский WebP | Экономия до **80%** трафика |\n\n' +
    '> Все ключи и токены на этапе 2 хранятся **только** в зашифрованных секретах Cloudflare.\n\n' +
    '```js\n// Пример контракта SSE-событий для /api/chat\nfor await (const ev of streamChat({ model: "auto", messages })) {\n  if (ev.type === "thought") appendThought(ev.delta);\n  if (ev.type === "tool") renderToolBadge(ev.name, ev.status);\n  if (ev.type === "token") appendMarkdown(ev.delta);\n}\n```\n\n' +
    '- [x] Графитовый мобильный каркас и 3 темы\n' +
    '- [x] Умное поле ввода, сжатие фото и голос\n' +
    '- [ ] Подключение `/api/chat` и живых моделей (этап 2)',
};

function currentLogoSrc() {
  return document.documentElement.dataset.theme === 'light'
    ? '/assets/yamix-logo-dark.webp'
    : '/assets/yamix-logo.webp';
}

export function createThread({ store, lightbox, onEditUser, onRequestDemo, onOpenSettings, onDeleteMessage }) {
  const scrollWrap = $('#chatView');
  const hero = $('#hero');
  const thread = $('#thread');
  const scrollBtn = $('#scrollBottomBtn');

  let activeSpeakBtn = null;

  function syncScrollBtn() {
    if (!scrollBtn || thread.hidden) {
      if (scrollBtn) scrollBtn.hidden = true;
      return;
    }
    const dist = scrollWrap.scrollHeight - scrollWrap.scrollTop - scrollWrap.clientHeight;
    scrollBtn.hidden = dist < 160;
  }

  function scrollToBottom(smooth = true) {
    if (!store.getPrefs().autoScroll && smooth) {
      syncScrollBtn();
      return;
    }
    scrollWrap.scrollTo({
      top: scrollWrap.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
  }

  function forceScrollBottom() {
    scrollWrap.scrollTo({ top: scrollWrap.scrollHeight, behavior: 'smooth' });
  }

  scrollWrap?.addEventListener('scroll', syncScrollBtn, { passive: true });
  scrollBtn?.addEventListener('click', () => {
    haptic(6);
    forceScrollBottom();
  });

  function updateLogos() {
    const src = currentLogoSrc();
    for (const img of thread.querySelectorAll('.msg-head-logo')) {
      img.src = src;
    }
  }

  async function buildAttachmentView(att) {
    if (att.kind === 'image') {
      const url = att.blobId ? await store.getBlobUrl(att.blobId) : att.url;
      if (!url) {
        return el('span', { class: 'msg-file-tag', text: `🖼 ${att.name} · ${formatBytes(att.size)}` });
      }
      const img = el('img', {
        src: url,
        alt: att.name,
        loading: 'lazy',
        onclick: () => lightbox.openImage({
          url,
          name: att.name,
          size: att.size,
          originalSize: att.originalSize,
          width: att.width,
          height: att.height,
        }),
      });
      const pct = savingsPercent(att.originalSize, att.size);
      const wrap = el('div', { class: 'msg-media-item' }, img);
      if (pct >= 10) wrap.appendChild(el('span', { class: 'msg-media-badge', text: `−${pct}%` }));
      return wrap;
    }

    if (att.kind === 'audio') {
      const url = att.blobId ? await store.getBlobUrl(att.blobId) : att.url;
      if (url) {
        return el(
          'div',
          { class: 'msg-audio-wrap' },
          el('audio', { controls: true, preload: 'metadata', src: url })
        );
      }
    }

    const tag = el(
      'button',
      {
        type: 'button',
        class: `msg-file-tag${att.textSnippet !== null && att.textSnippet !== undefined ? ' is-clickable' : ''}`,
        onclick: () => {
          if (att.textSnippet !== null && att.textSnippet !== undefined) {
            lightbox.openText({
              name: att.name,
              size: att.size,
              text: att.textSnippet,
              truncated: att.truncated,
            });
          }
        },
      },
      svg('0 0 24 24', [
        { d: 'M14 3.5H7.5A2.5 2.5 0 0 0 5 6v12a2.5 2.5 0 0 0 2.5 2.5h9A2.5 2.5 0 0 0 19 18V8.5z' },
        { d: 'M14 3.5V8.5H19' },
      ], 14),
      el('span', { text: `${att.name} · ${formatBytes(att.size)}` })
    );
    return tag;
  }

  async function renderUserMessage(msg) {
    const bubble = el('div', { class: 'msg-user-bubble' });
    if (msg.attachments?.length) {
      const media = el('div', { class: 'msg-media' });
      for (const att of msg.attachments) {
        media.appendChild(await buildAttachmentView(att));
      }
      bubble.appendChild(media);
    }
    if (msg.text) {
      bubble.appendChild(el('div', { class: 'msg-user-text', text: msg.text }));
    }

    const actions = el(
      'div',
      { class: 'msg-actions msg-actions-user' },
      el('span', { class: 'msg-time', text: formatTime(msg.ts) }),
      msg.text
        ? el(
            'button',
            {
              type: 'button',
              class: 'msg-action-btn',
              'aria-label': 'Скопировать',
              title: 'Копировать',
              onclick: async () => {
                haptic(5);
                const ok = await copyToClipboard(msg.text);
                if (ok) showToast('Скопировано');
              },
            },
            svg('0 0 24 24', [{ tag: 'rect', x: 9, y: 9, width: 11, height: 11, rx: 2 }, { d: 'M5 15V6a2 2 0 0 1 2-2h9' }], 14)
          )
        : null,
      msg.text
        ? el(
            'button',
            {
              type: 'button',
              class: 'msg-action-btn',
              'aria-label': 'Изменить и вернуть в поле ввода',
              title: 'Изменить',
              onclick: () => {
                haptic(5);
                onEditUser?.(msg.text);
              },
            },
            svg('0 0 24 24', [{ d: 'M12 20h9' }, { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' }], 14)
          )
        : null,
      el(
        'button',
        {
          type: 'button',
          class: 'msg-action-btn',
          'aria-label': 'Удалить сообщение',
          title: 'Удалить',
          onclick: () => {
            haptic(6);
            onDeleteMessage?.(msg.id);
          },
        },
        svg('0 0 24 24', [{ d: 'M4 7h16' }, { d: 'M10 11v6M14 11v6' }, { d: 'M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12' }], 14)
      )
    );

    return el('article', { class: 'msg msg-user-wrap', dataset: { id: msg.id } }, bubble, actions);
  }

  function renderThinkingBlock(thinkingText, defaultOpen = false) {
    if (!thinkingText) return null;
    const stepCount = thinkingText.split('\n').filter((l) => l.trim()).length;
    const details = el(
      'details',
      { class: 'trace-box', open: defaultOpen || false },
      el(
        'summary',
        { class: 'trace-summary' },
        svg('0 0 24 24', [{ d: 'M12 3a6.5 6.5 0 0 0-3.8 11.8c.5.4.8 1 .8 1.7V17h6v-.5c0-.7.3-1.3.8-1.7A6.5 6.5 0 0 0 12 3Z' }], 14),
        el('span', { text: `Размышления · ${stepCount} ${stepCount === 1 ? 'шаг' : stepCount < 5 ? 'шага' : 'шагов'}` }),
        el('span', { class: 'trace-chevron', 'aria-hidden': 'true', text: '▾' })
      ),
      el('div', { class: 'trace-body', text: thinkingText })
    );
    return details;
  }

  function renderToolsRow(tools = []) {
    if (!tools.length) return null;
    const list = el('div', { class: 'tools-row' });
    for (const t of tools) {
      const box = el(
        'details',
        { class: 'tool-pill' },
        el(
          'summary',
          { class: 'tool-summary' },
          el('span', { class: `tool-dot is-${t.status || 'ok'}`, 'aria-hidden': 'true' }),
          el('span', { class: 'tool-name', text: t.name }),
          el('span', { class: 'tool-label', text: t.label })
        ),
        t.detail ? el('div', { class: 'tool-detail', text: t.detail }) : null
      );
      list.appendChild(box);
    }
    return list;
  }

  function renderAssistantPreview(msg) {
    // Honest Stage-1 UI placeholder (no fake AI pretense)
    const meta = msg.meta || {};
    const pills = [];
    if (meta.agent && meta.agent !== 'Общий') pills.push(`Режим: ${meta.agent}`);
    if (meta.tools?.length) pills.push(meta.tools.join(' + '));
    if (meta.estTokens) pills.push(`~${meta.estTokens} ток.`);
    if (meta.savedBytes >= 1024) pills.push(`сжато −${formatBytes(meta.savedBytes)}`);

    const card = el(
      'div',
      { class: 'preview-card' },
      el('p', {
        class: 'preview-card-text',
        text: 'Режим интерфейса: сообщение сохранено локально в IndexedDB. Шлюз /api/chat подключим на следующем этапе.',
      }),
      pills.length
        ? el(
            'div',
            { class: 'preview-pills' },
            pills.map((p) => el('span', { class: 'preview-pill', text: p }))
          )
        : null,
      el(
        'div',
        { class: 'preview-actions' },
        el('button', {
          type: 'button',
          class: 'preview-btn is-primary',
          text: 'Демо-ответ UI',
          onclick: () => {
            haptic(6);
            onRequestDemo?.();
          },
        }),
        el('button', {
          type: 'button',
          class: 'preview-btn',
          text: 'Настройки',
          onclick: () => {
            haptic(6);
            onOpenSettings?.();
          },
        })
      )
    );

    return el(
      'article',
      { class: 'msg msg-assistant', dataset: { id: msg.id } },
      el(
        'div',
        { class: 'msg-assistant-head' },
        el('img', { class: 'msg-head-logo', src: currentLogoSrc(), alt: '', width: 24, height: 11 }),
        el('span', { class: 'msg-head-name', text: 'Yamix' }),
        el('span', { class: 'msg-head-badge', text: 'UI preview' })
      ),
      card
    );
  }

  function renderAssistantRich(msg, isStreaming = false) {
    const speakBtn = el(
      'button',
      {
        type: 'button',
        class: `msg-action-btn${getSpeakingId() === msg.id ? ' is-active' : ''}`,
        'aria-label': 'Озвучить ответ',
        title: 'Озвучить',
        onclick: () => {
          haptic(5);
          if (activeSpeakBtn && activeSpeakBtn !== speakBtn) {
            activeSpeakBtn.classList.remove('is-active');
          }
          const started = speakText(msg.id, msg.text || '', () => {
            speakBtn.classList.remove('is-active');
            if (activeSpeakBtn === speakBtn) activeSpeakBtn = null;
          });
          speakBtn.classList.toggle('is-active', started);
          activeSpeakBtn = started ? speakBtn : null;
        },
      },
      svg('0 0 24 24', [
        { d: 'M11 5 6 9H3v6h3l5 4z' },
        { d: 'M15.5 8.5a5 5 0 0 1 0 7' },
        { d: 'M18.5 5.5a9 9 0 0 1 0 13' },
      ], 14)
    );

    const body = el('div', { class: `msg-md${isStreaming ? ' is-streaming' : ''}` });
    body.appendChild(renderMarkdown(msg.text || ''));

    const metaParts = [];
    if (msg.isDemo) metaParts.push('Демо UI');
    if (msg.durationMs) metaParts.push(`${(msg.durationMs / 1000).toFixed(1)} с`);
    if (msg.tokens) metaParts.push(`~${msg.tokens} ток.`);

    const article = el(
      'article',
      { class: 'msg msg-assistant', dataset: { id: msg.id } },
      el(
        'div',
        { class: 'msg-assistant-head' },
        el('img', { class: 'msg-head-logo', src: currentLogoSrc(), alt: '', width: 24, height: 11 }),
        el('span', { class: 'msg-head-name', text: msg.modelLabel || 'Yamix' }),
        metaParts.length ? el('span', { class: 'msg-head-meta', text: metaParts.join(' · ') }) : null
      ),
      renderThinkingBlock(msg.thinking),
      renderToolsRow(msg.tools),
      body,
      !isStreaming
        ? el(
            'div',
            { class: 'msg-actions' },
            el(
              'button',
              {
                type: 'button',
                class: 'msg-action-btn',
                'aria-label': 'Копировать Markdown',
                title: 'Копировать',
                onclick: async () => {
                  haptic(5);
                  const ok = await copyToClipboard(msg.text || '');
                  if (ok) showToast('Markdown скопирован');
                },
              },
              svg('0 0 24 24', [{ tag: 'rect', x: 9, y: 9, width: 11, height: 11, rx: 2 }, { d: 'M5 15V6a2 2 0 0 1 2-2h9' }], 14)
            ),
            speakBtn,
            el(
              'button',
              {
                type: 'button',
                class: 'msg-action-btn',
                'aria-label': 'Удалить',
                title: 'Удалить',
                onclick: () => {
                  haptic(6);
                  stopSpeaking();
                  onDeleteMessage?.(msg.id);
                },
              },
              svg('0 0 24 24', [{ d: 'M4 7h16' }, { d: 'M10 11v6M14 11v6' }, { d: 'M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12' }], 14)
            ),
            el('span', { class: 'msg-time', text: formatTime(msg.ts) })
          )
        : null
    );

    return article;
  }

  let renderToken = 0;

  async function renderChat(chat) {
    const token = ++renderToken;
    stopSpeaking();
    activeSpeakBtn = null;

    if (!chat || !chat.messages?.length) {
      thread.textContent = '';
      thread.hidden = true;
      hero.hidden = false;
      syncScrollBtn();
      return;
    }

    hero.hidden = true;
    thread.hidden = false;

    const nodes = [];
    for (const msg of chat.messages) {
      if (token !== renderToken) return;
      if (msg.role === 'user') {
        nodes.push(await renderUserMessage(msg));
      } else if (msg.kind === 'preview') {
        nodes.push(renderAssistantPreview(msg));
      } else {
        nodes.push(renderAssistantRich(msg, false));
      }
    }

    if (token !== renderToken) return;
    thread.textContent = '';
    for (const n of nodes) thread.appendChild(n);
    scrollToBottom(false);
    syncScrollBtn();
  }

  async function appendStreamingMessage(msg) {
    hero.hidden = true;
    thread.hidden = false;
    const node = renderAssistantRich(msg, true);
    thread.appendChild(node);
    scrollToBottom(true);
    return {
      update(nextText) {
        const mdBox = node.querySelector('.msg-md');
        if (mdBox) {
          mdBox.textContent = '';
          mdBox.appendChild(renderMarkdown(nextText));
        }
        scrollToBottom(false);
        syncScrollBtn();
      },
      finish(finalMsg) {
        const fresh = renderAssistantRich(finalMsg, false);
        node.replaceWith(fresh);
        syncScrollBtn();
      },
    };
  }

  return {
    renderChat,
    appendStreamingMessage,
    scrollToBottom,
    updateLogos,
  };
}
