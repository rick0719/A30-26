export interface SkillCommandTarget {
  language: string;
  scriptPath: string;
  commandTemplate?: string;
}

export function normalizeShellHomeQuotes(cmd: string): string {
  return cmd.replace(/"~\//g, '"$HOME/');
}

export function defaultCommandTemplate(lang: string, scriptPath: string): string {
  const expanded = scriptPath.startsWith('~/') ? `$HOME/${scriptPath.slice(2)}` : scriptPath;
  switch (lang) {
    case 'bash':
      return `bash "${expanded}" {{args}}`;
    case 'typescript':
      return `npx tsx "${expanded}" {{args}}`;
    case 'javascript':
      return `node "${expanded}" {{args}}`;
    case 'go':
      return `go run "${expanded}" {{args}}`;
    case 'sql':
      return `sqlite3 "$HOME/agente_a30/dados.sqlite3" < "${expanded}"`;
    default:
      return `python3 "${expanded}" {{args}}`;
  }
}

/**
 * Splits a raw CLI argument string into individual tokens following POSIX-like
 * quoting rules ('...' literal, "..." preserving spaces, backslash escapes)
 * without executing any shell metacharacters.
 */
export function tokenizeCliArgs(raw: string): string[] {
  const input = raw.trim();
  if (!input) return [];

  const tokens: string[] = [];
  let current = '';
  let inToken = false;
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      inToken = true;
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === '\\' && i + 1 < input.length && (input[i + 1] === '"' || input[i + 1] === '\\')) {
        current += input[i + 1];
        i++;
      } else {
        current += ch;
      }
      inToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }

    if (ch === '\\' && i + 1 < input.length) {
      current += input[i + 1];
      i++;
      inToken = true;
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (inToken) {
    tokens.push(current);
  }

  return tokens;
}

export function quoteShellArg(raw: string): string {
  if (raw === '') return "''";
  return `'${raw.replace(/'/g, `'\\''`)}'`;
}

/**
 * Safely quotes an individual CLI token for POSIX shells while preserving
 * safe $HOME / ~/ path expansion without allowing command substitution or separators.
 */
export function quoteCliToken(token: string): string {
  if (token === '~' || token === '$HOME') {
    return '"$HOME"';
  }
  if (token.startsWith('~/')) {
    const rest = token.slice(2);
    return rest ? `"$HOME"/${quoteShellArg(rest)}` : '"$HOME"/';
  }
  if (token.startsWith('$HOME/')) {
    const rest = token.slice(6);
    return rest ? `"$HOME"/${quoteShellArg(rest)}` : '"$HOME"/';
  }
  return quoteShellArg(token);
}

export function buildSkillShellCommand(skill: SkillCommandTarget, argsText?: string): string {
  const tokens = argsText ? tokenizeCliArgs(argsText) : [];
  const safeArgs = tokens.map(quoteCliToken).join(' ');
  let cmd = skill.commandTemplate || defaultCommandTemplate(skill.language, skill.scriptPath);
  if (cmd.includes('{{args}}') || cmd.includes('{{target}}')) {
    cmd = cmd.replace(/\{\{args\}\}/g, safeArgs).replace(/\{\{target\}\}/g, safeArgs).trim();
  } else if (safeArgs) {
    cmd = `${cmd} ${safeArgs}`;
  }
  return normalizeShellHomeQuotes(cmd);
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&nbsp;/g, ' ');
}

export function extractReadableArticleWithCode(
  html: string,
  finalUrl: string
): { title: string; content: string; codeBlocksCount: number } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : finalUrl;

  let working = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ');

  const codeBlocks: string[] = [];
  working = working.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
    const cleanCode = decodeHtmlEntities(String(inner).replace(/<[^>]+>/g, ''))
      .replace(/\r\n/g, '\n')
      .trim();
    if (!cleanCode) return '\n';
    const token = `__A30_CODE_BLOCK_${codeBlocks.length}__`;
    codeBlocks.push(`\n\`\`\`\n${cleanCode.slice(0, 2200)}\n\`\`\`\n`);
    return token;
  });

  working = working.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
    const cleanInline = decodeHtmlEntities(String(inner).replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    return cleanInline ? ` \`${cleanInline.slice(0, 240)}\` ` : '';
  });

  working = working
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  let text = decodeHtmlEntities(working);
  for (let i = 0; i < codeBlocks.length; i++) {
    text = text.replace(`__A30_CODE_BLOCK_${i}__`, codeBlocks[i]);
  }

  const normalized = text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .slice(0, 10000);

  return {
    title,
    content: normalized,
    codeBlocksCount: codeBlocks.length,
  };
}

/**
 * Removes unsafe ASCII control characters (keeping \t, \n, \r) and strips
 * unpaired/lone UTF-16 surrogates (\uD800-\uDFFF) that cause strict JSON
 * parsers (e.g. serde_json / NVIDIA NIM) to fail with "unexpected end of hex escape".
 */
export function sanitizeUtf16ForJson(input: string): string {
  const s = typeof input === 'string' ? input : String(input ?? '');
  if (!s) return '';
  // Fast path: no unsafe control chars and no UTF-16 surrogates
  // eslint-disable-next-line no-control-regex
  if (!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uD800-\uDFFF]/.test(s)) {
    return s;
  }

  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    // Strip unsafe ASCII control characters (preserve \t=9, \n=10, \r=13)
    if (
      (code >= 0x0000 && code <= 0x0008) ||
      code === 0x000b ||
      code === 0x000c ||
      (code >= 0x000e && code <= 0x001f) ||
      code === 0x007f
    ) {
      continue;
    }
    // High surrogate
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < s.length) {
        const next = s.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          out += s[i] + s[i + 1];
          i++;
          continue;
        }
      }
      // Unpaired high surrogate: skip to avoid invalid \uD8xx JSON escape
      continue;
    }
    // Unpaired low surrogate
    if (code >= 0xdc00 && code <= 0xdfff) {
      continue;
    }
    out += s[i];
  }
  return out;
}

/**
 * Slices a string without splitting UTF-16 surrogate pairs (emojis / 4-byte chars)
 * and guarantees the returned substring is JSON-safe.
 */
export function safeSlice(input: string, start = 0, end?: number): string {
  const s = typeof input === 'string' ? input : String(input ?? '');
  const len = s.length;
  if (len === 0) return '';

  let from = start < 0 ? Math.max(0, len + start) : Math.min(len, start);
  let to = end === undefined ? len : end < 0 ? Math.max(0, len + end) : Math.min(len, end);
  if (to <= from) return '';

  if (from > 0) {
    const firstCode = s.charCodeAt(from);
    if (firstCode >= 0xdc00 && firstCode <= 0xdfff) {
      from += 1;
    }
  }
  if (to < len && to > from) {
    const lastCode = s.charCodeAt(to - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      to -= 1;
    }
  }
  if (to <= from) return '';

  return sanitizeUtf16ForJson(s.slice(from, to));
}

/**
 * Recursively sanitizes all strings (and object keys) inside a JSON-serializable value
 * so no lone UTF-16 surrogates or unsafe control characters reach JSON.stringify().
 */
export function sanitizeJsonValueDeep<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value === 'string') {
    return sanitizeUtf16ForJson(value) as unknown as T;
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value as object)) {
    return value;
  }
  seen.add(value as object);

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValueDeep(item, seen)) as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    out[sanitizeUtf16ForJson(k)] = sanitizeJsonValueDeep(v, seen);
  }
  return out as T;
}

