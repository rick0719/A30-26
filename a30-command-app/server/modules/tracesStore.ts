/**
 * A30 Traces Store (SQLite/JSON fallback)
 * Registra execucoes de ferramentas, latencias, tokens, erros e permite busca rapida
 * para alimentar o Self-Healing e o Benchmark de Skills.
 */
import path from 'path';
import { readJsonFileSafe, writeJsonFileAtomic } from './atomicStore.ts';
import { eventBus } from './eventBus.ts';

export interface AgentTraceRecord {
  id: string;
  sessionId: string;
  source: string;
  toolName: string;
  status: 'ok' | 'error' | 'blocked';
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  summary: string;
  error?: string;
  timestamp: number;
}

const TRACE_FILE = path.resolve(process.cwd(), '.a30_traces.json');

class TracesStore {
  private items: AgentTraceRecord[] = [];
  private maxItems = 500;

  constructor() {
    this.load();
  }

  private load(): void {
    const raw = readJsonFileSafe<unknown>(TRACE_FILE, []);
    this.items = Array.isArray(raw) ? (raw as AgentTraceRecord[]).slice(0, this.maxItems) : [];
  }

  private save(): void {
    try {
      writeJsonFileAtomic(TRACE_FILE, this.items.slice(0, this.maxItems));
    } catch (err) {
      console.warn('[Traces] Falha ao persistir traces:', err instanceof Error ? err.message : err);
    }
  }

  record(input: Omit<AgentTraceRecord, 'id' | 'timestamp'>): AgentTraceRecord {
    const rec: AgentTraceRecord = {
      ...input,
      id: `trc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
    };
    this.items.unshift(rec);
    if (this.items.length > this.maxItems) {
      this.items.length = this.maxItems;
    }
    this.save();
    eventBus.emit('trace.recorded', rec.source, rec);
    return rec;
  }

  query(opts?: { q?: string; status?: string; limit?: number }): AgentTraceRecord[] {
    const q = String(opts?.q || '').trim().toLowerCase();
    const status = String(opts?.status || '').trim().toLowerCase();
    const limit = Math.max(1, Math.min(200, opts?.limit ?? 60));

    return this.items
      .filter((t) => {
        if (status && t.status !== status) return false;
        if (!q) return true;
        return (
          t.toolName.toLowerCase().includes(q) ||
          t.source.toLowerCase().includes(q) ||
          t.summary.toLowerCase().includes(q) ||
          (t.error || '').toLowerCase().includes(q)
        );
      })
      .slice(0, limit);
  }

  analyze() {
    const total = this.items.length;
    const ok = this.items.filter((i) => i.status === 'ok').length;
    const err = this.items.filter((i) => i.status === 'error').length;
    const blocked = this.items.filter((i) => i.status === 'blocked').length;
    const avgLatencyMs = total > 0 ? Math.round(this.items.reduce((s, i) => s + i.latencyMs, 0) / total) : 0;
    const totalTokens = this.items.reduce((s, i) => s + i.tokensIn + i.tokensOut, 0);

    const byTool = new Map<string, { count: number; errors: number; avgMs: number }>();
    for (const item of this.items) {
      const cur = byTool.get(item.toolName) || { count: 0, errors: 0, avgMs: 0 };
      cur.avgMs = Math.round((cur.avgMs * cur.count + item.latencyMs) / (cur.count + 1));
      cur.count += 1;
      if (item.status !== 'ok') cur.errors += 1;
      byTool.set(item.toolName, cur);
    }

    return {
      total,
      ok,
      errors: err,
      blocked,
      successRate: total > 0 ? Number(((ok / total) * 100).toFixed(1)) : 100,
      avgLatencyMs,
      totalTokens,
      topTools: Array.from(byTool.entries())
        .map(([tool, s]) => ({ tool, ...s }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
    };
  }

  clear(): void {
    this.items = [];
    this.save();
  }
}

export const tracesStore = new TracesStore();
