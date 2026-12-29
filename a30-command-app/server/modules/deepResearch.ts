/**
 * A30 Deep Research Agent (Multi-Hop Cited Retrieval)
 * Cruza multiplas fontes (indice hibrido local, memoria, conectores extras)
 * em rodadas iterativas e devolve um relatorio consolidado com citacoes numeradas.
 */
import { eventBus } from './eventBus.ts';
import { hybridIndex, type HybridSearchHit } from './hybridSearch.ts';

export interface ResearchCitation {
  index: number;
  source: string;
  snippet: string;
  score: number;
}

export interface ResearchReport {
  query: string;
  hops: number;
  subQueries: string[];
  citations: ResearchCitation[];
  synthesis: string;
  createdAt: number;
}

function deriveFollowUpQueries(query: string, initialHits: HybridSearchHit[], maxHops: number): string[] {
  const out = [query];
  if (maxHops <= 1) return out;
  const words = new Set<string>();
  for (const h of initialHits.slice(0, 3)) {
    for (const w of h.text.split(/\s+/)) {
      const clean = w.replace(/[^a-zA-Z0-9À-ÿ]/g, '');
      if (clean.length >= 6 && !query.toLowerCase().includes(clean.toLowerCase())) {
        words.add(clean);
      }
      if (words.size >= 3) break;
    }
  }
  const extra = Array.from(words);
  for (let i = 0; i < Math.min(maxHops - 1, extra.length); i++) {
    out.push(`${query} ${extra[i]}`);
  }
  return out;
}

export async function runDeepResearch(input: {
  query: string;
  maxHops?: number;
  extraSources?: Array<{ source: string; text: string }>;
}): Promise<ResearchReport> {
  const maxHops = Math.max(1, Math.min(4, input.maxHops ?? 3));

  if (input.extraSources?.length) {
    for (const s of input.extraSources) {
      if (s.text?.trim()) {
        hybridIndex.ingest(s.source || 'contexto-externo', s.text);
      }
    }
  }

  const hop1 = hybridIndex.search(input.query, 6);
  const subQueries = deriveFollowUpQueries(input.query, hop1, maxHops);

  const seenIds = new Set<string>();
  const collected: HybridSearchHit[] = [];

  for (const sq of subQueries) {
    const hits = hybridIndex.search(sq, 5);
    for (const h of hits) {
      if (!seenIds.has(h.id)) {
        seenIds.add(h.id);
        collected.push(h);
      }
    }
  }

  collected.sort((a, b) => b.rrfScore - a.rrfScore);
  const citations: ResearchCitation[] = collected.slice(0, 10).map((h, i) => ({
    index: i + 1,
    source: h.source,
    snippet: h.text.slice(0, 260),
    score: h.rrfScore,
  }));

  const synthesis =
    citations.length > 0
      ? [
          `Relatorio de Pesquisa Profunda: "${input.query}"`,
          `Foram executados ${subQueries.length} saltos de busca e encontradas ${citations.length} referencias relevantes:`,
          ...citations.map((c) => `[${c.index}] (${c.source}) ${c.snippet.replace(/\n+/g, ' ')}`),
        ].join('\n\n')
      : `Nenhum trecho indexado encontrado para "${input.query}". Indexe notas, PDFs ou Obsidian no Indice Hibrido para obter relatorios com citacoes.`;

  const report: ResearchReport = {
    query: input.query,
    hops: subQueries.length,
    subQueries,
    citations,
    synthesis,
    createdAt: Date.now(),
  };
  eventBus.emit('research.completed', 'deepResearch', { query: report.query, citations: citations.length });
  return report;
}
