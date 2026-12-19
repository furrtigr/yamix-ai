// Yamix AI — Zero-dependency, strictly XSS-safe Markdown → DOM renderer
// Builds native DOM nodes only (NEVER uses innerHTML on markdown text).

import { el, svg, copyToClipboard, sanitizeUrl, haptic, showToast } from './dom.js';
import { getStrings } from './i18n.js';

function appendInline(parent, text) {
  // Tokenize inline code, bold, italic, strike, links in one clean pass
  const re = /(`[^`]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[[^\]\n]+\]\([^)\s]+\))/g;
  let last = 0;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      parent.appendChild(document.createTextNode(text.slice(last, match.index)));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      parent.appendChild(el('code', { class: 'md-code-inline', text: token.slice(1, -1) }));
    } else if (token.startsWith('**') && token.endsWith('**')) {
      const strong = el('strong');
      appendInline(strong, token.slice(2, -2));
      parent.appendChild(strong);
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      const del = el('del');
      appendInline(del, token.slice(2, -2));
      parent.appendChild(del);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      const em = el('em');
      appendInline(em, token.slice(1, -1));
      parent.appendChild(em);
    } else if (token.startsWith('[')) {
      const sep = token.indexOf('](');
      const label = token.slice(1, sep);
      const rawUrl = token.slice(sep + 2, -1);
      const href = sanitizeUrl(rawUrl);
      if (href) {
        parent.appendChild(
          el('a', {
            class: 'md-link',
            href,
            target: '_blank',
            rel: 'noopener noreferrer',
            text: label,
          })
        );
      } else {
        parent.appendChild(document.createTextNode(label));
      }
    }
    last = re.lastIndex;
  }
  if (last < text.length) {
    parent.appendChild(document.createTextNode(text.slice(last)));
  }
}

function buildCodeBlock(lang, code) {
  const s = getStrings(document.documentElement.lang);
  const cleanLang = (lang || 'text').trim().toLowerCase().replace(/[^a-z0-9_+#.-]/g, '').slice(0, 20) || 'text';
  const copyLabel = el('span', { text: s.codeCopy });
  const copyIcon = svg('0 0 24 24', [
    { tag: 'rect', x: 9, y: 9, width: 11, height: 11, rx: 2 },
    { d: 'M5 15V6a2 2 0 0 1 2-2h9' },
  ], 14);
  const checkIcon = svg('0 0 24 24', [
    { d: 'M20 6 9 17l-5-5' },
  ], 14);
  let activeIcon = copyIcon;
  const copyBtn = el(
    'button',
    {
      type: 'button',
      class: 'code-copy-btn',
      'aria-label': s.codeCopy,
      onclick: async () => {
        haptic(6);
        const ok = await copyToClipboard(code);
        if (ok) {
          copyLabel.textContent = s.codeCopied;
          copyBtn.classList.add('is-copied');
          if (activeIcon !== checkIcon) {
            copyBtn.replaceChild(checkIcon, activeIcon);
            activeIcon = checkIcon;
          }
          setTimeout(() => {
            copyLabel.textContent = s.codeCopy;
            copyBtn.classList.remove('is-copied');
            if (activeIcon !== copyIcon) {
              copyBtn.replaceChild(copyIcon, activeIcon);
              activeIcon = copyIcon;
            }
          }, 1500);
        } else {
          showToast(s.codeCopyFailed);
        }
      },
    },
    copyIcon,
    copyLabel
  );

  const isJsRunnable = cleanLang === 'js' || cleanLang === 'javascript' || cleanLang === 'mjs';
  const isPreviewable = cleanLang === 'html' || cleanLang === 'htm' || cleanLang === 'svg' || isJsRunnable;
  const isEn = document.documentElement.lang === 'en';
  const previewLabel = isJsRunnable ? (isEn ? 'Run' : 'Запустить') : (isEn ? 'Preview' : 'Превью');
  const previewBtn = isPreviewable
    ? el(
        'button',
        {
          type: 'button',
          class: 'code-copy-btn code-preview-btn',
          'aria-label': previewLabel,
          onclick: () => {
            haptic(6);
            window.dispatchEvent(new CustomEvent('yamix:preview-code', { detail: { lang: cleanLang, code } }));
          },
        },
        isJsRunnable
          ? svg('0 0 24 24', [{ d: 'M7 5v14l11-7Z' }], 14)
          : svg('0 0 24 24', [{ d: 'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z' }, { tag: 'circle', cx: 12, cy: 12, r: 2.5 }], 14),
        el('span', { text: previewLabel })
      )
    : null;

  const lineCount = code ? code.split('\n').length : 0;
  const wrap = el(
    'div',
    { class: 'md-code-block' },
    el(
      'div',
      { class: 'md-code-head' },
      el('span', { class: 'md-code-lang', text: `${cleanLang}${lineCount > 1 ? ` · ${lineCount} ${s.codeLinesUnit}` : ''}` }),
      el('div', { class: 'md-code-actions' }, previewBtn, copyBtn)
    ),
    el('pre', { class: 'md-pre' }, el('code', { text: code }))
  );
  return wrap;
}

function isTableRow(line) {
  const t = line.trim();
  return t.includes('|') && t.replace(/\\\|/g, '').split('|').length >= 3;
}

function isTableSeparator(line) {
  const t = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = t.split('|').map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableCells(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

/**
 * Renders markdown text into a DocumentFragment safely.
 */
export function renderMarkdown(source = '') {
  const frag = document.createDocumentFragment();
  const lines = String(source).replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block (handles unclosed fence gracefully during streaming)
    const fence = line.match(/^```([^\n]*)$/);
    if (fence) {
      const lang = fence[1];
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing ```
      frag.appendChild(buildCodeBlock(lang, buf.join('\n')));
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      frag.appendChild(el('hr', { class: 'md-hr' }));
      i++;
      continue;
    }

    // Heading
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const lvl = heading[1].length;
      const h = el(`h${lvl}`, { class: `md-h md-h${lvl}` });
      appendInline(h, heading[2]);
      frag.appendChild(h);
      i++;
      continue;
    }

    // Table
    if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headerCells = splitTableCells(line);
      const thead = el('thead', {}, el('tr', {}, headerCells.map((c) => {
        const th = el('th');
        appendInline(th, c);
        return th;
      })));
      i += 2;
      const tbody = el('tbody');
      while (i < lines.length && isTableRow(lines[i]) && lines[i].trim()) {
        const rowCells = splitTableCells(lines[i]);
        const tr = el('tr');
        for (let c = 0; c < headerCells.length; c++) {
          const td = el('td');
          appendInline(td, rowCells[c] || '');
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
        i++;
      }
      frag.appendChild(el('div', { class: 'md-table-wrap' }, el('table', { class: 'md-table' }, thead, tbody)));
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const qLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const bq = el('blockquote', { class: 'md-quote' });
      bq.appendChild(renderMarkdown(qLines.join('\n')));
      frag.appendChild(bq);
      continue;
    }

    // Unordered / Task list
    if (/^\s*[-*•]\s+/.test(line)) {
      const ul = el('ul', { class: 'md-list' });
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*[-*•]\s+/, '');
        const task = content.match(/^\[( |x|X)\]\s+(.*)$/);
        const li = el('li');
        if (task) {
          li.className = 'md-task';
          const checked = task[1].toLowerCase() === 'x';
          li.append(
            el('span', { class: `md-check${checked ? ' is-checked' : ''}`, 'aria-hidden': 'true', text: checked ? '✓' : '' }),
            (() => {
              const span = el('span');
              appendInline(span, task[2]);
              return span;
            })()
          );
        } else {
          appendInline(li, content);
        }
        ul.appendChild(li);
        i++;
      }
      frag.appendChild(ul);
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const ol = el('ol', { class: 'md-list md-ol' });
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*\d+[.)]\s+/, '');
        const li = el('li');
        appendInline(li, content);
        ol.appendChild(li);
        i++;
      }
      frag.appendChild(ol);
      continue;
    }

    // Paragraph (join consecutive plain lines until blank or block starter)
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^\s*([-*_])\1{2,}\s*$/.test(lines[i]) &&
      !(isTableRow(lines[i]) && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      pLines.push(lines[i]);
      i++;
    }
    const p = el('p', { class: 'md-p' });
    pLines.forEach((pl, idx) => {
      if (idx > 0) p.appendChild(document.createElement('br'));
      appendInline(p, pl);
    });
    frag.appendChild(p);
  }

  return frag;
}
