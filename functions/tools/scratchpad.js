// Yamix Tools API — 6. Scratchpad Tool (External File-System Memory)
// Persists structured working notes across tool steps AND across new user messages,
// avoiding reasoning-trace loss between turns.
// Strict path sanitization prevents traversal (../), absolute paths, or oversized files.

const MAX_FILES = 30;
const MAX_FILE_CHARS = 4000;
const PATH_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63}$/;

// Default isolate-scoped virtual FS (zero external DB cost; client IndexedDB can sync snapshots)
const virtualFs = new Map();

function sanitizePath(raw) {
  const p = String(raw || '').trim().replace(/^\/+/, '');
  if (!p || p.includes('..') || p.includes('\\') || !PATH_RE.test(p)) {
    throw new Error(`Invalid scratchpad path: "${String(raw || '')}"`);
  }
  return p;
}

export function getScratchpadIndex(fsMap = virtualFs) {
  const files = [];
  for (const [path, entry] of fsMap.entries()) {
    files.push({ path, chars: entry.content.length, updatedAt: entry.updatedAt });
  }
  return files.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function resetScratchpad(fsMap = virtualFs) {
  fsMap.clear();
}

export function createScratchpadTool(fsMap = virtualFs) {
  return {
    name: 'scratchpad',
    description:
      'External persistent working memory (virtual filesystem). Write, read, list, search, or delete notes across steps and user turns.',
    version: '1.0.0',
    permissions: ['pure'],
    timeoutMs: 1000,
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['write', 'read', 'list', 'search', 'delete'],
          description: 'Filesystem action to perform.',
        },
        path: {
          type: 'string',
          maxLength: 64,
          description: 'Relative note path (e.g. "plan.md", "research/facts.json").',
        },
        content: {
          type: 'string',
          maxLength: MAX_FILE_CHARS,
          description: 'Content to save for "write" action.',
        },
        append: {
          type: 'boolean',
          description: 'Append to existing note instead of overwriting (for "write").',
        },
        query: {
          type: 'string',
          maxLength: 120,
          description: 'Search substring/term for "search" action.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    execute(args, ctx) {
      const action = args.action;
      const now = ctx?.now ? ctx.now() : Date.now();

      if (action === 'list') {
        const files = getScratchpadIndex(fsMap);
        return {
          action: 'list',
          count: files.length,
          files,
          summary: `${files.length} note${files.length === 1 ? '' : 's'} in scratchpad`,
        };
      }

      if (action === 'search') {
        const q = String(args.query || '').trim().toLowerCase();
        if (!q) throw new Error('Missing "query" for search');
        const matches = [];
        for (const [path, entry] of fsMap.entries()) {
          const lines = entry.content.split('\n');
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(q)) {
              matches.push({ path, line: i + 1, snippet: lines[i].slice(0, 160) });
              if (matches.length >= 20) break;
            }
          }
          if (matches.length >= 20) break;
        }
        return {
          action: 'search',
          query: args.query,
          count: matches.length,
          matches,
          summary: `${matches.length} match${matches.length === 1 ? '' : 'es'} for "${q.slice(0, 32)}"`,
        };
      }

      const path = sanitizePath(args.path);

      if (action === 'read') {
        const entry = fsMap.get(path);
        if (!entry) return { action: 'read', path, found: false, content: '', summary: `note "${path}" not found` };
        return {
          action: 'read',
          path,
          found: true,
          content: entry.content,
          updatedAt: entry.updatedAt,
          summary: `read "${path}" (${entry.content.length} chars)`,
        };
      }

      if (action === 'delete') {
        const deleted = fsMap.delete(path);
        return { action: 'delete', path, deleted, summary: deleted ? `deleted "${path}"` : `"${path}" not found` };
      }

      if (action === 'write') {
        const content = String(args.content ?? '');
        if (!fsMap.has(path) && fsMap.size >= MAX_FILES) {
          throw new Error(`Scratchpad full (max ${MAX_FILES} files)`);
        }
        const prev = args.append && fsMap.has(path) ? fsMap.get(path).content : '';
        const merged = prev ? `${prev}\n${content}` : content;
        if (merged.length > MAX_FILE_CHARS) {
          throw new Error(`Note exceeds max size (${MAX_FILE_CHARS} chars)`);
        }
        fsMap.set(path, { content: merged, updatedAt: now });
        return {
          action: 'write',
          path,
          chars: merged.length,
          updatedAt: now,
          summary: `saved "${path}" (${merged.length} chars)`,
        };
      }

      throw new Error(`Unsupported scratchpad action: "${String(action)}"`);
    },
  };
}

export const scratchpadTool = createScratchpadTool(virtualFs);
