import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const A30_CODE_GRAPH_ROOT = path.resolve(MODULE_DIR, '..', '..');
const GRAPH_DIR = path.join(A30_CODE_GRAPH_ROOT, 'graphify-out');
const GRAPH_FILE = path.join(GRAPH_DIR, 'graph.json');
const REPORT_FILE = path.join(GRAPH_DIR, 'GRAPH_REPORT.md');
const DEFAULT_GRAPHIFY_BIN = path.join(
  os.homedir(),
  '.local',
  'bin',
  process.platform === 'win32' ? 'graphify.exe' : 'graphify'
);

const MAX_QUERY_LENGTH = 600;
const MAX_TARGET_LENGTH = 300;
const COMMAND_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_BYTES = 256 * 1024;
const MAX_GRAPH_BYTES = 128 * 1024 * 1024;

function resolveGraphifyBin(): string | null {
  const envBin = process.env.GRAPHIFY_BIN?.trim();
  if (envBin) {
    return fs.existsSync(envBin) ? envBin : null;
  }
  if (fs.existsSync(DEFAULT_GRAPHIFY_BIN)) {
    return DEFAULT_GRAPHIFY_BIN;
  }
  const exeName = process.platform === 'win32' ? 'graphify.exe' : 'graphify';
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    const candidate = path.join(trimmed, exeName);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function validateText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== 'string') throw new Error(`${label} deve ser texto.`);
  const normalized = value.trim();
  if (!normalized) throw new Error(`${label} não pode ficar vazio.`);
  if (normalized.length > maxLength) throw new Error(`${label} excede ${maxLength} caracteres.`);
  if (/[\u0000-\u001f\u007f]/.test(normalized)) throw new Error(`${label} contém caracteres de controle inválidos.`);
  if (normalized.startsWith('-')) throw new Error(`${label} contém um prefixo de opção inválido.`);
  return normalized;
}

function runGraphify(args: string[]): Promise<string> {
  const bin = resolveGraphifyBin();
  if (!bin) {
    throw new Error(
      `Graphify CLI não encontrado (nem em GRAPHIFY_BIN, ${DEFAULT_GRAPHIFY_BIN} ou PATH). Instale com: uv tool install graphifyy`
    );
  }
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        cwd: A30_CODE_GRAPH_ROOT,
        windowsHide: true,
        timeout: COMMAND_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || error.message || 'Falha ao executar Graphify.').trim();
          reject(new Error(detail.slice(0, 1800)));
          return;
        }
        resolve(String(stdout || '').trim());
      }
    );
  });
}

export async function getCodeGraphStatus(): Promise<Record<string, unknown>> {
  const graphExists = fs.existsSync(GRAPH_FILE);
  const reportExists = fs.existsSync(REPORT_FILE);
  const cliPath = resolveGraphifyBin();
  const stat = graphExists ? fs.statSync(GRAPH_FILE) : null;
  let nodeCount: number | null = null;
  let edgeCount: number | null = null;
  if (graphExists && stat && stat.size <= MAX_GRAPH_BYTES) {
    try {
      const graph = JSON.parse(fs.readFileSync(GRAPH_FILE, 'utf8')) as Record<string, unknown>;
      const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
      const edges = Array.isArray(graph.links) ? graph.links : Array.isArray(graph.edges) ? graph.edges : [];
      nodeCount = nodes.length;
      edgeCount = edges.length;
    } catch {
      return {
        ok: false,
        ready: false,
        graphExists: true,
        reportExists,
        cliAvailable: Boolean(cliPath),
        error: 'O arquivo do grafo existe, mas não pôde ser interpretado como JSON válido.',
      };
    }
  }
  return {
    ok: true,
    ready: graphExists,
    graphExists,
    reportExists,
    cliAvailable: Boolean(cliPath),
    cliPath,
    root: A30_CODE_GRAPH_ROOT,
    graphPath: GRAPH_FILE,
    reportPath: REPORT_FILE,
    graphBytes: stat?.size ?? 0,
    updatedAt: stat?.mtime.toISOString() ?? null,
    nodeCount,
    edgeCount,
    mode: 'local-code-only',
    readOnlyQueries: true,
  };
}

export async function queryCodeGraph(question: unknown): Promise<{ ok: true; answer: string }> {
  const query = validateText(question, 'Pergunta', MAX_QUERY_LENGTH);
  const status = await getCodeGraphStatus();
  if (!status.ready) throw new Error('Grafo ainda não foi criado. Execute: graphify extract . --code-only');
  const answer = await runGraphify(['query', query, '--graph', GRAPH_FILE, '--budget', '1600', '--depth', '3']);
  return { ok: true, answer: answer || 'O Graphify não encontrou conexões relevantes para essa pergunta.' };
}

export async function findCodeGraphImpact(target: unknown): Promise<{ ok: true; target: string; impact: string }> {
  const value = validateText(target, 'Símbolo ou arquivo', MAX_TARGET_LENGTH);
  const status = await getCodeGraphStatus();
  if (!status.ready) throw new Error('Grafo ainda não foi criado. Execute: graphify extract . --code-only');
  const impact = await runGraphify(['affected', value, '--graph', GRAPH_FILE, '--depth', '3']);
  return { ok: true, target: value, impact: impact || 'Nenhum impacto dependente encontrado.' };
}

export async function findCodeGraphCycles(): Promise<{ ok: true; cycles: string }> {
  const status = await getCodeGraphStatus();
  if (!status.ready) throw new Error('Grafo ainda não foi criado. Execute: graphify extract . --code-only');
  const cycles = await runGraphify(['cycles', '--graph', GRAPH_FILE, '--top', '20']);
  return { ok: true, cycles: cycles || 'Nenhum ciclo de dependência foi reportado.' };
}


export interface CodeGraphPreviewNode {
  id: string;
  label: string;
  file: string;
  location: string;
  community: number | string | null;
  callable: boolean;
}

export interface CodeGraphPreviewEdge {
  source: string;
  target: string;
  relation: string;
  confidence: string;
}

export async function getCodeGraphPreview(limit = 140): Promise<{
  ok: boolean;
  nodes: CodeGraphPreviewNode[];
  edges: CodeGraphPreviewEdge[];
  totalNodes: number;
  totalEdges: number;
  truncated: boolean;
}> {
  const status = await getCodeGraphStatus();
  if (!status.ready || Number(status.graphBytes || 0) > MAX_GRAPH_BYTES) {
    return { ok: false, nodes: [], edges: [], totalNodes: 0, totalEdges: 0, truncated: false };
  }
  const parsed = JSON.parse(fs.readFileSync(GRAPH_FILE, 'utf8')) as {
    nodes?: Array<Record<string, unknown>>;
    links?: Array<Record<string, unknown>>;
    edges?: Array<Record<string, unknown>>;
  };
  const allNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
  const allEdges = Array.isArray(parsed.links) ? parsed.links : Array.isArray(parsed.edges) ? parsed.edges : [];
  const allowed = allNodes.filter((node) => {
    const file = String(node.source_file || '');
    return (/^(src|server|serverSecurity|a30_host)\//i.test(file) || /^server[^/]*\.ts$/i.test(file)) &&
      !/node_modules|public\/mediapipe|dist\//i.test(file);
  });
  const safeLimit = Math.min(Math.max(Math.floor(Number(limit) || 140), 30), 180);
  const allowedIds = new Set(allowed.map((node) => String(node.id || '')).filter(Boolean));
  const degree = new Map<string, number>();
  for (const edge of allEdges) {
    const source = String(edge.source || '');
    const target = String(edge.target || '');
    if (!allowedIds.has(source) || !allowedIds.has(target)) continue;
    degree.set(source, (degree.get(source) || 0) + 1);
    degree.set(target, (degree.get(target) || 0) + 1);
  }
  const selected = allowed
    .slice()
    .sort((a, b) => (degree.get(String(b.id || '')) || 0) - (degree.get(String(a.id || '')) || 0))
    .slice(0, safeLimit);
  const ids = new Set(selected.map((node) => String(node.id || '')).filter(Boolean));
  const nodes: CodeGraphPreviewNode[] = selected.map((node) => ({
    id: String(node.id || ''),
    label: String(node.label || node.id || 'Símbolo').slice(0, 100),
    file: String(node.source_file || '').slice(0, 240),
    location: String(node.source_location || '').slice(0, 40),
    community: typeof node.community === 'number' || typeof node.community === 'string' ? node.community : null,
    callable: Boolean(node._callable),
  })).filter((node) => node.id);
  const edges: CodeGraphPreviewEdge[] = allEdges
    .filter((edge) => ids.has(String(edge.source || '')) && ids.has(String(edge.target || '')))
    .slice(0, 320)
    .map((edge) => ({
      source: String(edge.source),
      target: String(edge.target),
      relation: String(edge.relation || 'related').slice(0, 60),
      confidence: String(edge.confidence || 'UNKNOWN').slice(0, 30),
    }));
  return {
    ok: true,
    nodes,
    edges,
    totalNodes: allowed.length,
    totalEdges: allEdges.length,
    truncated: nodes.length < allowed.length || edges.length < allEdges.length,
  };
}

// ============================================================================
// CodeIntel-lite: índice lexical/estrutural de símbolos e imports em memória
// Zero NebulaGraph/Zoekt/ChromaDB — varre somente arquivos-fonte do projeto.
// ============================================================================

export interface LiteCodeSymbol {
  name: string;
  kind: 'function' | 'class' | 'interface' | 'type' | 'const' | 'method' | 'def';
  file: string;
  line: number;
  exported: boolean;
}

export interface LiteCodeImportEdge {
  file: string;
  target: string;
  line: number;
}

interface LiteCodeIndexSnapshot {
  builtAt: number;
  filesIndexed: number;
  symbols: LiteCodeSymbol[];
  imports: LiteCodeImportEdge[];
}

const INDEX_CACHE_TTL_MS = 30_000;
const MAX_INDEX_FILES = 380;
const MAX_INDEX_FILE_BYTES = 450 * 1024;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'graphify-out', '.aistudio', '__pycache__']);
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.py']);

let liteIndexCache: LiteCodeIndexSnapshot | null = null;

function walkSourceFiles(rootDir: string): string[] {
  const results: string[] = [];
  const allowedTop = ['src', 'server', 'serverSecurity', 'a30_host', 'scripts'];

  const visit = (absDir: string) => {
    if (results.length >= MAX_INDEX_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (results.length >= MAX_INDEX_FILES) return;
      if (SKIP_DIRS.has(ent.name)) continue;
      const full = path.join(absDir, ent.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        if (rel === 'public/mediapipe' || rel.startsWith('public/')) continue;
        visit(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!CODE_EXTS.has(ext)) continue;
        try {
          const st = fs.statSync(full);
          if (st.size <= MAX_INDEX_FILE_BYTES) {
            results.push(full);
          }
        } catch {
          // skip unreadable file
        }
      }
    }
  };

  // Include root server*.ts files
  try {
    for (const ent of fs.readdirSync(rootDir, { withFileTypes: true })) {
      if (ent.isFile() && /^server[^/]*\.ts$/i.test(ent.name)) {
        const full = path.join(rootDir, ent.name);
        try {
          if (fs.statSync(full).size <= MAX_INDEX_FILE_BYTES) results.push(full);
        } catch {
          // skip
        }
      }
    }
  } catch {
    // skip
  }

  for (const dir of allowedTop) {
    const abs = path.join(rootDir, dir);
    if (fs.existsSync(abs)) visit(abs);
  }
  return results;
}

function extractSymbolsAndImports(filePath: string, rootDir: string): {
  symbols: LiteCodeSymbol[];
  imports: LiteCodeImportEdge[];
} {
  const rel = path.relative(rootDir, filePath).replace(/\\/g, '/');
  const isPython = rel.endsWith('.py');
  let content = '';
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return { symbols: [], imports: [] };
  }
  const lines = content.split(/\r?\n/);
  const symbols: LiteCodeSymbol[] = [];
  const imports: LiteCodeImportEdge[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;

    if (isPython) {
      const defM = line.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (defM) {
        symbols.push({ name: defM[1], kind: 'def', file: rel, line: lineNo, exported: !defM[1].startsWith('_') });
        continue;
      }
      const clsM = line.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (clsM) {
        symbols.push({ name: clsM[1], kind: 'class', file: rel, line: lineNo, exported: !clsM[1].startsWith('_') });
        continue;
      }
      const pyImp = line.match(/^(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+))/);
      if (pyImp) {
        imports.push({ file: rel, target: pyImp[1] || pyImp[2], line: lineNo });
      }
      continue;
    }

    const impM = line.match(/^\s*import\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/);
    if (impM) {
      imports.push({ file: rel, target: impM[1], line: lineNo });
      continue;
    }

    const fnM = line.match(/^\s*(export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*[<(]/);
    if (fnM) {
      symbols.push({ name: fnM[2], kind: 'function', file: rel, line: lineNo, exported: Boolean(fnM[1]) });
      continue;
    }
    const clsM = line.match(/^\s*(export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
    if (clsM) {
      symbols.push({ name: clsM[2], kind: 'class', file: rel, line: lineNo, exported: Boolean(clsM[1]) });
      continue;
    }
    const ifaceM = line.match(/^\s*(export\s+)?interface\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
    if (ifaceM) {
      symbols.push({ name: ifaceM[2], kind: 'interface', file: rel, line: lineNo, exported: Boolean(ifaceM[1]) });
      continue;
    }
    const typeM = line.match(/^\s*(export\s+)?type\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/);
    if (typeM) {
      symbols.push({ name: typeM[2], kind: 'type', file: rel, line: lineNo, exported: Boolean(typeM[1]) });
      continue;
    }
    const constM = line.match(/^\s*(export\s+)const\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
    if (constM) {
      symbols.push({ name: constM[2], kind: 'const', file: rel, line: lineNo, exported: true });
    }
  }

  return { symbols, imports };
}

export function buildLiteCodeIndex(forceRefresh = false): LiteCodeIndexSnapshot {
  if (!forceRefresh && liteIndexCache && Date.now() - liteIndexCache.builtAt < INDEX_CACHE_TTL_MS) {
    return liteIndexCache;
  }
  const files = walkSourceFiles(A30_CODE_GRAPH_ROOT);
  const symbols: LiteCodeSymbol[] = [];
  const imports: LiteCodeImportEdge[] = [];
  for (const fp of files) {
    const extracted = extractSymbolsAndImports(fp, A30_CODE_GRAPH_ROOT);
    symbols.push(...extracted.symbols);
    imports.push(...extracted.imports);
  }
  liteIndexCache = {
    builtAt: Date.now(),
    filesIndexed: files.length,
    symbols,
    imports,
  };
  return liteIndexCache;
}

export function getCodeIntelSummary(forceRefresh = false) {
  const idx = buildLiteCodeIndex(forceRefresh);
  const counts = new Map<string, number>();
  for (const imp of idx.imports) {
    counts.set(imp.target, (counts.get(imp.target) || 0) + 1);
  }
  const topImports = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([target, count]) => ({ target, count }));
  return {
    ok: true,
    engine: 'codeintel-lite',
    builtAt: new Date(idx.builtAt).toISOString(),
    filesIndexed: idx.filesIndexed,
    totalSymbols: idx.symbols.length,
    totalImports: idx.imports.length,
    topImports,
  };
}

export function searchCodeSymbols(query: unknown, limit = 20): {
  ok: true;
  query: string;
  totalMatches: number;
  matches: Array<LiteCodeSymbol & { score: number }>;
} {
  const q = validateText(query, 'Busca de símbolo', 160);
  const needle = q.toLowerCase();
  const safeLimit = Math.min(Math.max(1, Math.floor(Number(limit) || 20)), 60);
  const idx = buildLiteCodeIndex();

  const scored: Array<LiteCodeSymbol & { score: number }> = [];
  for (const sym of idx.symbols) {
    const low = sym.name.toLowerCase();
    let score = 0;
    if (low === needle) score = 100;
    else if (low.startsWith(needle)) score = 70;
    else if (low.includes(needle)) score = 45;
    else if (sym.file.toLowerCase().includes(needle)) score = 20;
    if (score > 0) {
      if (sym.exported) score += 10;
      scored.push({ ...sym, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.file.localeCompare(b.file));
  return {
    ok: true,
    query: q,
    totalMatches: scored.length,
    matches: scored.slice(0, safeLimit),
  };
}

export function findSymbolReferences(symbolInput: unknown, limit = 25): {
  ok: true;
  symbol: string;
  definitions: LiteCodeSymbol[];
  references: Array<{ file: string; line: number; preview: string }>;
  truncated: boolean;
} {
  const symbol = validateText(symbolInput, 'Símbolo', 120);
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(symbol)) {
    throw new Error('Informe um identificador de símbolo válido (letras, números, _ ou $).');
  }
  const safeLimit = Math.min(Math.max(1, Math.floor(Number(limit) || 25)), 60);
  const idx = buildLiteCodeIndex();
  const definitions = idx.symbols.filter((s) => s.name === symbol);
  const wordRe = new RegExp(`\\b${symbol.replace(/\$/g, '\\$')}\\b`);
  const files = walkSourceFiles(A30_CODE_GRAPH_ROOT);
  const references: Array<{ file: string; line: number; preview: string }> = [];
  let truncated = false;

  for (const fp of files) {
    if (references.length >= safeLimit) {
      truncated = true;
      break;
    }
    let content = '';
    try {
      content = fs.readFileSync(fp, 'utf8');
    } catch {
      continue;
    }
    if (!content.includes(symbol)) continue;
    const rel = path.relative(A30_CODE_GRAPH_ROOT, fp).replace(/\\/g, '/');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (references.length >= safeLimit) {
        truncated = true;
        break;
      }
      if (wordRe.test(lines[i])) {
        references.push({
          file: rel,
          line: i + 1,
          preview: lines[i].trim().slice(0, 140),
        });
      }
    }
  }

  return { ok: true, symbol, definitions, references, truncated };
}

