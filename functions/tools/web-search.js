// Yamix Tools API — 5. Web Search Tool (Stage 2)
// Uses keyless DuckDuckGo Instant Answer JSON API inside the sandbox with strict timeout & sanitization.
// Returns titles, concise snippets, and source links. Gracefully reports unavailable when offline.

function cleanText(s, maxLen = 280) {
  return String(s || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function safeHttpsUrl(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return '';
  } catch {
    return '';
  }
}

export const webSearchTool = {
  name: 'web_search',
  description:
    'Search the web for factual info, titles, short summaries, and source links (uses keyless instant answer endpoint).',
  version: '1.0.0',
  permissions: ['network'],
  timeoutMs: 3500,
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

    const endpoint = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_redirect=1&no_html=1&skip_disambig=1`;
    const res = await fetch(endpoint, {
      method: 'GET',
      signal: ctx?.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'YamixAI-Tools/1.81' },
    });
    if (!res.ok) {
      throw new Error(`Search service returned HTTP ${res.status}`);
    }

    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object') {
      throw new Error('Invalid search response');
    }

    const results = [];
    if (data.AbstractText && data.AbstractURL) {
      const url = safeHttpsUrl(data.AbstractURL);
      if (url) {
        results.push({
          title: cleanText(data.Heading || query, 120),
          snippet: cleanText(data.AbstractText, 320),
          url,
          source: cleanText(data.AbstractSource || 'Instant Answer', 60),
        });
      }
    }

    const topics = Array.isArray(data.RelatedTopics) ? data.RelatedTopics : [];
    for (const item of topics) {
      if (results.length >= maxResults) break;
      if (Array.isArray(item?.Topics)) {
        for (const sub of item.Topics) {
          if (results.length >= maxResults) break;
          const url = safeHttpsUrl(sub?.FirstURL);
          if (!url || !sub?.Text) continue;
          const text = cleanText(sub.Text, 240);
          results.push({
            title: cleanText(text.split(' - ')[0], 100),
            snippet: text,
            url,
            source: 'DuckDuckGo',
          });
        }
        continue;
      }
      const url = safeHttpsUrl(item?.FirstURL);
      if (!url || !item?.Text) continue;
      const text = cleanText(item.Text, 240);
      results.push({
        title: cleanText(text.split(' - ')[0], 100),
        snippet: text,
        url,
        source: 'DuckDuckGo',
      });
    }

    return {
      query,
      count: results.length,
      results,
      summary: results.length
        ? `${results.length} web result${results.length === 1 ? '' : 's'} for "${query.slice(0, 40)}"`
        : `no instant results for "${query.slice(0, 40)}"`,
    };
  },
};
