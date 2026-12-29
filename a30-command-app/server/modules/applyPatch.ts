/**
 * A30 Unified Diff Apply-Patch Engine
 * Aplica patches em formato unified diff com validacao dry-run, contagem de linhas
 * alteradas e integracao direta com backups para rollback seguro.
 */

export interface PatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface PatchResult {
  ok: boolean;
  dryRun: boolean;
  content: string;
  addedLines: number;
  removedLines: number;
  hunksApplied: number;
  error?: string;
}

const HUNK_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

export function parseUnifiedDiff(diffText: string): PatchHunk[] {
  const rawLines = String(diffText || '').replace(/\r\n/g, '\n').split('\n');
  const hunks: PatchHunk[] = [];
  let current: PatchHunk | null = null;

  for (const line of rawLines) {
    if (line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('diff ') || line.startsWith('index ')) {
      continue;
    }
    const m = HUNK_RE.exec(line);
    if (m) {
      if (current) hunks.push(current);
      current = {
        oldStart: parseInt(m[1], 10),
        oldLines: m[2] !== undefined ? parseInt(m[2], 10) : 1,
        newStart: parseInt(m[3], 10),
        newLines: m[4] !== undefined ? parseInt(m[4], 10) : 1,
        lines: [],
      };
      continue;
    }
    if (current && (line.startsWith(' ') || line.startsWith('+') || line.startsWith('-') || line === '')) {
      current.lines.push(line === '' ? ' ' : line);
    }
  }
  if (current) hunks.push(current);
  return hunks;
}

export function applyUnifiedDiff(
  originalContent: string,
  diffText: string,
  opts?: { dryRun?: boolean }
): PatchResult {
  const dryRun = Boolean(opts?.dryRun);
  const hunks = parseUnifiedDiff(diffText);
  if (hunks.length === 0) {
    return {
      ok: false,
      dryRun,
      content: originalContent,
      addedLines: 0,
      removedLines: 0,
      hunksApplied: 0,
      error: 'Nenhum hunk unified diff valido (@@ -a,b +c,d @@) encontrado.',
    };
  }

  const normalized = String(originalContent || '').replace(/\r\n/g, '\n');
  const sourceLines = normalized.split('\n');
  let offset = 0;
  let addedLines = 0;
  let removedLines = 0;

  for (let hIdx = 0; hIdx < hunks.length; hIdx++) {
    const hunk = hunks[hIdx];
    const targetIdx = Math.max(0, hunk.oldStart - 1 + offset);
    const expectedOld: string[] = [];
    const replacement: string[] = [];

    for (const l of hunk.lines) {
      const marker = l[0];
      const text = l.slice(1);
      if (marker === ' ') {
        expectedOld.push(text);
        replacement.push(text);
      } else if (marker === '-') {
        expectedOld.push(text);
        removedLines += 1;
      } else if (marker === '+') {
        replacement.push(text);
        addedLines += 1;
      }
    }

    // Match exato no indice previsto ou pequena tolerancia de busca (+/- 15 linhas)
    let matchIdx = -1;
    const matchesAt = (idx: number): boolean => {
      if (idx < 0 || idx + expectedOld.length > sourceLines.length) return false;
      for (let i = 0; i < expectedOld.length; i++) {
        if (sourceLines[idx + i] !== expectedOld[i]) return false;
      }
      return true;
    };

    if (matchesAt(targetIdx)) {
      matchIdx = targetIdx;
    } else {
      for (let delta = 1; delta <= 15; delta++) {
        if (matchesAt(targetIdx - delta)) {
          matchIdx = targetIdx - delta;
          break;
        }
        if (matchesAt(targetIdx + delta)) {
          matchIdx = targetIdx + delta;
          break;
        }
      }
    }

    if (matchIdx === -1) {
      return {
        ok: false,
        dryRun,
        content: originalContent,
        addedLines: 0,
        removedLines: 0,
        hunksApplied: hIdx,
        error: `Falha ao aplicar hunk #${hIdx + 1} (contexto divergente perto da linha ${hunk.oldStart}).`,
      };
    }

    sourceLines.splice(matchIdx, expectedOld.length, ...replacement);
    offset += replacement.length - expectedOld.length;
  }

  return {
    ok: true,
    dryRun,
    content: dryRun ? originalContent : sourceLines.join('\n'),
    addedLines,
    removedLines,
    hunksApplied: hunks.length,
  };
}
