/**
 * A30 Hybrid Search (Semantic Chunker + BM25 + Local Vector Cosine + RRF)
 * Evoluido com padroes LifeOS: persistencia atomica local, substituicao limpa por fonte
 * (Gmail, Calendar, WhatsApp, Drive, Obsidian, notas) e busca cruzada por pessoa/assunto
 * sem depender de ChromaDB ou bancos externos pesados.
 */
import path from 'path';
import { readJsonFileSafe, writeJsonFileAtomic } from './atomicStore.ts';

export type KnowledgeSourceType =
  | 'gmail'
  | 'calendar'
  | 'whatsapp'
  | 'drive'
  | 'notes'
  | 'obsidian'
  | 'file'
  | 'memory'
  | 'manual';

export interface KnowledgeChunk {
  id: string;
  source: string;
  sourceType?: KnowledgeSourceType;
  entity?: string;
  text: string;
  metadata?: Record<string, string | number | boolean>;
  createdAt: number;
  vector: number[];
}

export interface HybridSearchHit {
  id: string;
  source: string;
  sourceType?: KnowledgeSourceType;
  entity?: string;
  text: string;
  bm25Score: number;
  vectorScore: number;
  rrfScore: number;
  createdAt?: number;
  metadata?: Record<string, string | number | boolean>;
}

const VEC_DIM = 96;
const HYBRID_INDEX_FILE = path.resolve(process.cwd(), '.a30_hybrid_index.json');
const MAX_CHUNKS = 1500;

function inferSourceType(source: string): KnowledgeSourceType {
  const s = String(source || '').toLowerCase();
  if (s.startsWith('gmail') || s.includes('email')) return 'gmail';
  if (s.startsWith('calendar') || s.includes('agenda')) return 'calendar';
  if (s.startsWith('whatsapp') || s.includes('wpp')) return 'whatsapp';
  if (s.startsWith('drive') || s.includes('docs') || s.includes('sheets')) return 'drive';
  if (s.startsWith('obsidian')) return 'obsidian';
  if (s.startsWith('note') || s.startsWith('nota')) return 'notes';
  if (s.startsWith('file') || s.startsWith('arquivo')) return 'file';
  if (s.startsWith('mem')) return 'memory';
  return 'manual';
}

function tokenize(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/**
 * Embedding deterministico local leve (hash de tokens + trigramas de caracteres),
 * permitindo busca vetorial offline sem dependencia externa.
 */
export function computeLocalEmbedding(text: string): number[] {
  const vec = new Array<number>(VEC_DIM).fill(0);
  const tokens = tokenize(text);
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % VEC_DIM;
    vec[idx] += 1;
    for (let j = 0; j <= tok.length - 3; j++) {
      const tri = tok.slice(j, j + 3);
      let th = 5381;
      for (let k = 0; k < tri.length; k++) {
        th = (th * 33) ^ tri.charCodeAt(k);
      }
      vec[Math.abs(th) % VEC_DIM] += 0.35;
    }
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(5)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

export function semanticChunkText(
  text: string,
  opts?: { chunkSize?: number; overlap?: number }
): string[] {
  const chunkSize = Math.max(120, opts?.chunkSize ?? 520);
  const overlap = Math.max(0, Math.min(chunkSize - 40, opts?.overlap ?? 80));
  const paragraphs = String(text || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let buf = '';
  for (const para of paragraphs) {
    if ((buf + '\n\n' + para).trim().length <= chunkSize) {
      buf = buf ? `${buf}\n\n${para}` : para;
    } else {
      if (buf) chunks.push(buf);
      if (para.length <= chunkSize) {
        buf = para;
      } else {
        for (let i = 0; i < para.length; i += chunkSize - overlap) {
          chunks.push(para.slice(i, i + chunkSize).trim());
        }
        buf = '';
      }
    }
  }
  if (buf) chunks.push(buf);
  return chunks.filter(Boolean);
}

class HybridKnowledgeIndex {
  private chunks: KnowledgeChunk[] = [];
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.load();
  }

  private load(): void {
    const raw = readJsonFileSafe<unknown>(HYBRID_INDEX_FILE, []);
    if (Array.isArray(raw)) {
      this.chunks = (raw as KnowledgeChunk[]).slice(-MAX_CHUNKS);
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 300);
    if (typeof this.saveTimer.unref === 'function') this.saveTimer.unref();
  }

  private saveNow(): void {
    try {
      writeJsonFileAtomic(HYBRID_INDEX_FILE, this.chunks.slice(-MAX_CHUNKS));
    } catch (err) {
      console.warn('[HybridIndex] Falha ao salvar indice local:', err instanceof Error ? err.message : err);
    }
  }

  ingest(
    source: string,
    rawText: string,
    metadata?: Record<string, string | number | boolean>,
    opts?: { sourceType?: KnowledgeSourceType; entity?: string; persist?: boolean }
  ): number {
    const pieces = semanticChunkText(rawText);
    const now = Date.now();
    const resolvedType = opts?.sourceType || inferSourceType(source);
    const entity = opts?.entity ? String(opts.entity).trim().slice(0, 120) : undefined;
    for (const p of pieces) {
      this.chunks.push({
        id: `chk_${now}_${Math.random().toString(36).slice(2, 8)}`,
        source,
        sourceType: resolvedType,
        entity,
        text: p,
        metadata,
        createdAt: now,
        vector: computeLocalEmbedding(p),
      });
    }
    if (this.chunks.length > MAX_CHUNKS) {
      this.chunks = this.chunks.slice(-MAX_CHUNKS);
    }
    if (opts?.persist !== false && pieces.length > 0) {
      this.scheduleSave();
    }
    return pieces.length;
  }

  replaceSource(
    source: string,
    rawText: string,
    metadata?: Record<string, string | number | boolean>,
    opts?: { sourceType?: KnowledgeSourceType; entity?: string; persist?: boolean }
  ): number {
    this.chunks = this.chunks.filter((c) => c.source !== source);
    return this.ingest(source, rawText, metadata, opts);
  }

  removeBySource(source: string): number {
    const before = this.chunks.length;
    this.chunks = this.chunks.filter((c) => c.source !== source);
    const removed = before - this.chunks.length;
    if (removed > 0) this.scheduleSave();
    return removed;
  }

  private scorePool(pool: KnowledgeChunk[], query: string, limit: number): HybridSearchHit[] {
    if (pool.length === 0) return [];
    const qTokens = tokenize(query);
    const qVec = computeLocalEmbedding(query);
    const avgDl = pool.reduce((s, c) => s + Math.max(1, tokenize(c.text).length), 0) / pool.length;
    const k1 = 1.5;
    const b = 0.75;

    const scored = pool.map((c) => {
      const toks = tokenize(c.text);
      const tfMap = new Map<string, number>();
      for (const t of toks) tfMap.set(t, (tfMap.get(t) || 0) + 1);
      let bm25 = 0;
      for (const qt of qTokens) {
        const tf = tfMap.get(qt) || 0;
        if (tf === 0) continue;
        const df = pool.filter((x) => x.text.toLowerCase().includes(qt)).length;
        const idf = Math.log(1 + (pool.length - df + 0.5) / (df + 0.5));
        bm25 += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * toks.length) / avgDl)));
      }
      const vecScore = cosineSimilarity(qVec, c.vector);
      return { chunk: c, bm25, vecScore };
    });

    const bm25Ranked = [...scored].sort((a, b) => b.bm25 - a.bm25);
    const vecRanked = [...scored].sort((a, b) => b.vecScore - a.vecScore);
    const rrfMap = new Map<string, number>();
    const RRF_K = 60;

    bm25Ranked.forEach((item, rank) => {
      rrfMap.set(item.chunk.id, (rrfMap.get(item.chunk.id) || 0) + 1 / (RRF_K + rank + 1));
    });
    vecRanked.forEach((item, rank) => {
      rrfMap.set(item.chunk.id, (rrfMap.get(item.chunk.id) || 0) + 1 / (RRF_K + rank + 1));
    });

    return scored
      .map((s) => ({
        id: s.chunk.id,
        source: s.chunk.source,
        sourceType: s.chunk.sourceType || inferSourceType(s.chunk.source),
        entity: s.chunk.entity,
        text: s.chunk.text,
        bm25Score: Number(s.bm25.toFixed(4)),
        vectorScore: Number(s.vecScore.toFixed(4)),
        rrfScore: Number((rrfMap.get(s.chunk.id) || 0).toFixed(5)),
        createdAt: s.chunk.createdAt,
        metadata: s.chunk.metadata,
      }))
      .sort((a, b) => b.rrfScore - a.rrfScore)
      .slice(0, Math.max(1, limit));
  }

  search(query: string, limit = 8, sourceFilter?: string): HybridSearchHit[] {
    const pool = sourceFilter
      ? this.chunks.filter(
          (c) =>
            c.source.toLowerCase().includes(sourceFilter.toLowerCase()) ||
            (c.sourceType || '').toLowerCase() === sourceFilter.toLowerCase()
        )
      : this.chunks;
    return this.scorePool(pool, query, limit);
  }

  searchBySources(query: string, sourceTypes: string[], limit = 8): HybridSearchHit[] {
    const allowed = new Set(sourceTypes.map((s) => s.toLowerCase().trim()).filter(Boolean));
    if (allowed.size === 0) return this.search(query, limit);
    const pool = this.chunks.filter((c) => {
      const st = (c.sourceType || inferSourceType(c.source)).toLowerCase();
      return allowed.has(st) || Array.from(allowed).some((a) => c.source.toLowerCase().includes(a));
    });
    return this.scorePool(pool, query, limit);
  }

  findEntityContext(entityQuery: string, limit = 10): {
    entity: string;
    totalMatches: number;
    groupedBySource: Record<string, Array<{ source: string; text: string; createdAt: number; score: number }>>;
  } {
    const needle = String(entityQuery || '').trim().toLowerCase();
    if (!needle) return { entity: '', totalMatches: 0, groupedBySource: {} };

    const matchingChunks = this.chunks.filter(
      (c) =>
        (c.entity || '').toLowerCase().includes(needle) ||
        c.text.toLowerCase().includes(needle) ||
        c.source.toLowerCase().includes(needle)
    );
    const hits = this.scorePool(matchingChunks, entityQuery, limit);
    const groupedBySource: Record<string, Array<{ source: string; text: string; createdAt: number; score: number }>> = {};
    for (const h of hits) {
      const bucket = h.sourceType || inferSourceType(h.source);
      if (!groupedBySource[bucket]) groupedBySource[bucket] = [];
      groupedBySource[bucket].push({
        source: h.source,
        text: h.text.slice(0, 280),
        createdAt: h.createdAt || 0,
        score: h.rrfScore,
      });
    }
    return { entity: entityQuery.trim(), totalMatches: matchingChunks.length, groupedBySource };
  }

  getRecentBySource(limitPerSource = 2): Record<string, Array<{ source: string; text: string; createdAt: number }>> {
    const sorted = [...this.chunks].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const grouped: Record<string, Array<{ source: string; text: string; createdAt: number }>> = {};
    for (const c of sorted) {
      const bucket = c.sourceType || inferSourceType(c.source);
      if (!grouped[bucket]) grouped[bucket] = [];
      if (grouped[bucket].length >= limitPerSource) continue;
      grouped[bucket].push({
        source: c.source,
        text: c.text.replace(/\s+/g, ' ').trim().slice(0, 140),
        createdAt: c.createdAt || 0,
      });
    }
    return grouped;
  }

  stats() {
    const sources = new Set(this.chunks.map((c) => c.source));
    const byType: Record<string, number> = {};
    for (const c of this.chunks) {
      const st = c.sourceType || inferSourceType(c.source);
      byType[st] = (byType[st] || 0) + 1;
    }
    return {
      totalChunks: this.chunks.length,
      sourcesCount: sources.size,
      sources: Array.from(sources),
      byType,
      persistedFile: HYBRID_INDEX_FILE,
    };
  }

  clear(): void {
    this.chunks = [];
    this.saveNow();
  }
}

export const hybridIndex = new HybridKnowledgeIndex();

