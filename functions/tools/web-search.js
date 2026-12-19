// Yamix Tools API — 5. Web Search Tool (v1.89 parallel multi-source keyless fallback)
// Sources (run in parallel with per-source timeouts so a single tarpitted host never eats the whole budget):
//   1. DuckDuckGo Instant Answer JSON API
//   2. DuckDuckGo HTML Lite results (real web links, unwraps uddg redirect)
//   3. Wikipedia Query API (ru for Cyrillic queries, en otherwise)

function withSourceTimeout(run, timeoutMs, parentSignal) {
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort(parentSignal?.reason || 'aborted');
  if (parentSignal) {
    if (parentSignal.aborted) ctrl.abort(parentSignal.reason || 'aborted');
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort('source-timeout'), timeoutMs);
  return Promise.resolve()
    .then(() => run(ctrl.signal))
    .catch(() => [])
    .finally(() => {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    });
}

function decodeEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripTags(str) {
  return decodeEntities(String(str || '').replace(/<[^>]+>/g, ' '));
}

function cleanText(s, maxLen = 280) {
  return stripTags(s).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function safeHttpsUrl(url) {
  try {
    const raw = String(url || '').trim();
    const u = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return '';
  } catch {
    return '';
  }
}

function unwrapDdgUrl(rawHref) {
  const href = decodeEntities(String(rawHref || '').trim());
  try {
    const full = href.startsWith('//') ? `https:${href}` : href.startsWith('/') ? `https://duckduckgo.com${href}` : href;
    const u = new URL(full);
    const uddg = u.searchParams.get('uddg');
    if (uddg) return safeHttpsUrl(uddg);
    return safeHttpsUrl(full);
  } catch {
    return '';
  }
}

export function parseDdgHtmlResults(html, maxResults = 5) {
  const src = String(html || '');
  const results = [];
  const seen = new Set();
  const anchorRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(src)) !== null && results.length < maxResults) {
    const url = unwrapDdgUrl(match[1]);
    if (!url || seen.has(url) || url.includes('duckduckgo.com/y.js')) continue;
    const title = cleanText(match[2], 120);
    if (!title) continue;

    const tail = src.slice(match.index, match.index + 900);
    const snipMatch = tail.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/i);
    const snippet = snipMatch ? cleanText(snipMatch[1], 240) : '';
    seen.add(url);
    results.push({ title, snippet, url, source: 'DuckDuckGo' });
  }
  return results;
}

async function searchDdgInstant(query, maxResults, signal) {
  const endpoint = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_redirect=1&no_html=1&skip_disambig=1`;
  const res = await fetch(endpoint, {
    method: 'GET',
    signal,
    headers: { Accept: 'application/json', 'User-Agent': 'YamixAI-Tools/1.87' },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  if (!data || typeof data !== 'object') return [];

  const results = [];
  const seen = new Set();
  const add = (item) => {
    if (results.length >= maxResults || !item.url || seen.has(item.url)) return;
    seen.add(item.url);
    results.push(item);
  };

  if (data.AbstractText && data.AbstractURL) {
    const url = safeHttpsUrl(data.AbstractURL);
    if (url) {
      add({
        title: cleanText(data.Heading || query, 120),
        snippet: cleanText(data.AbstractText, 280),
        url,
        source: cleanText(data.AbstractSource || 'Instant Answer', 60),
      });
    }
  }

  const topics = Array.isArray(data.RelatedTopics) ? data.RelatedTopics : [];
  for (const item of topics) {
    if (results.length >= maxResults) break;
    const list = Array.isArray(item?.Topics) ? item.Topics : [item];
    for (const sub of list) {
      if (results.length >= maxResults) break;
      const url = safeHttpsUrl(sub?.FirstURL);
      if (!url || !sub?.Text) continue;
      const text = cleanText(sub.Text, 240);
      add({
        title: cleanText(text.split(' - ')[0], 100),
        snippet: text,
        url,
        source: 'DuckDuckGo',
      });
    }
  }
  return results;
}

async function searchDdgHtml(query, maxResults, signal) {
  const endpoint = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const res = await fetch(endpoint, {
    method: 'GET',
    signal,
    headers: {
      Accept: 'text/html',
      'User-Agent': 'Mozilla/5.0 (compatible; YamixAI/1.87; +https://yamix-ai.pages.dev)',
    },
  });
  if (!res.ok) return [];
  const html = await res.text();
  return parseDdgHtmlResults(html, maxResults);
}

async function searchWikipedia(query, maxResults, signal) {
  const isCyrillic = /[\u0400-\u04FF]/.test(query);
  const lang = isCyrillic ? 'ru' : 'en';
  const endpoint =
    `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}` +
    `&srlimit=${maxResults}&utf8=1&format=json&origin=*`;
  const res = await fetch(endpoint, {
    method: 'GET',
    signal,
    headers: { Accept: 'application/json', 'User-Agent': 'YamixAI-Tools/1.87 (https://yamix-ai.pages.dev)' },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  const list = Array.isArray(data?.query?.search) ? data.query.search : [];
  return list
    .map((item) => {
      const title = cleanText(item?.title, 120);
      if (!title) return null;
      const url = safeHttpsUrl(`https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`);
      if (!url) return null;
      return {
        title,
        snippet: cleanText(item?.snippet || '', 240),
        url,
        source: `Wikipedia (${lang.toUpperCase()})`,
      };
    })
    .filter(Boolean)
    .slice(0, maxResults);
}

export const webSearchTool = {
  name: 'web_search',
  description:
    'Search the web for factual info, titles, short summaries, and real source links (multi-source keyless fallback).',
  version: '1.1.0',
  permissions: ['network'],
  timeoutMs: 4500,
  cacheTtlMs: 90_000,
  parameters: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        minLength: 2,
        maxLength: 240,
        description: 'Search query string.',
      },
      maxResults: {
        type: 'integer',
        minimum: 1,
        maximum: 8,
        description: 'Maximum number of results to return (default 5).',
      },
    },
    required: ['query'],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const query = cleanText(args.query, 240);
    const maxResults = Number.isInteger(args.maxResults) ? Math.max(1, Math.min(8, args.maxResults)) : 5;
    if (!query) throw new Error('Empty search query');

    const signal = ctx?.signal;
    const collected = [];
    const seen = new Set();
    const sourcesUsed = [];

    const merge = (items, label) => {
      if (!Array.isArray(items) || !items.length) return;
      let added = 0;
      for (const item of items) {
        if (collected.length >= maxResults) break;
        if (!item?.url || seen.has(item.url)) continue;
        seen.add(item.url);
        collected.push(item);
        added++;
      }
      if (added > 0 && !sourcesUsed.includes(label)) sourcesUsed.push(label);
    };

    const [instantRes, htmlRes, wikiRes] = await Promise.allSettled([
      withSourceTimeout((s) => searchDdgInstant(query, maxResults, s), 1800, signal),
      withSourceTimeout((s) => searchDdgHtml(query, maxResults, s), 1800, signal),
      withSourceTimeout((s) => searchWikipedia(query, maxResults, s), 2200, signal),
    ]);

    if (instantRes.status === 'fulfilled') merge(instantRes.value, 'ddg-instant');
    if (collected.length < maxResults && htmlRes.status === 'fulfilled') {
      merge(htmlRes.value, 'ddg-html');
    }
    if (collected.length < maxResults && wikiRes.status === 'fulfilled') {
      merge(wikiRes.value, 'wikipedia');
    }

    return {
      query,
      count: collected.length,
      sourcesUsed,
      results: collected,
      summary: collected.length
        ? `${collected.length} web result${collected.length === 1 ? '' : 's'} for "${query.slice(0, 40)}"`
        : `no results for "${query.slice(0, 40)}"`,
    };
  },
};
