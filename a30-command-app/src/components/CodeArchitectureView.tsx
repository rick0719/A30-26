import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Activity, AlertTriangle, ArrowUpRight, Boxes, CircleDot, GitBranch,
  Network, RefreshCw, Search, ShieldCheck, Sparkles, Workflow,
} from 'lucide-react';
import { api, type CodeGraphPreview } from '../lib/api';

type GraphStatus = {
  ready: boolean;
  graphExists?: boolean;
  reportExists?: boolean;
  graphBytes?: number;
  updatedAt?: string | null;
  nodeCount?: number | null;
  edgeCount?: number | null;
  mode?: string;
  readOnlyQueries?: boolean;
};

type ActionResult = { title: string; body: string; error?: boolean };

const fmtBytes = (value = 0) => value > 1024 * 1024
  ? `${(value / 1024 / 1024).toFixed(1)} MB`
  : `${Math.max(1, Math.round(value / 1024))} KB`;

export function CodeArchitectureView() {
  const [status, setStatus] = useState<GraphStatus | null>(null);
  const [graph, setGraph] = useState<CodeGraphPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [question, setQuestion] = useState('');
  const [impactTarget, setImpactTarget] = useState('');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<ActionResult | null>(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextStatus, nextGraph] = await Promise.all([
        api.getCodeGraphStatus(),
        api.getCodeGraphPreview(140),
      ]);
      setStatus(nextStatus);
      setGraph(nextGraph);
      setSelectedId((current) =>
        nextGraph.nodes.some((node) => node.id === current)
          ? current
          : nextGraph.nodes[0]?.id || ''
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar o grafo.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const visibleNodes = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    const nodes = graph?.nodes || [];
    return term
      ? nodes.filter((node) => `${node.label} ${node.file}`.toLocaleLowerCase().includes(term))
      : nodes;
  }, [graph, search]);

  const selected = useMemo(
    () => graph?.nodes.find((node) => node.id === selectedId) || visibleNodes[0] || null,
    [graph, selectedId, visibleNodes]
  );

  const layout = useMemo(() => {
    const nodes = visibleNodes.slice(0, 100);
    const positions = new Map<string, { x: number; y: number }>();
    const cols = 10;
    nodes.forEach((node, index) => {
      const community = Number(node.community || 0);
      const x = 42 + (index % cols) * 94;
      const y = 42 + Math.floor(index / cols) * 58;
      positions.set(node.id, { x: x + (community % 3) * 3, y });
    });
    const ids = new Set(nodes.map((node) => node.id));
    const edges = (graph?.edges || []).filter((edge) => ids.has(edge.source) && ids.has(edge.target)).slice(0, 260);
    return { nodes, positions, edges };
  }, [graph, visibleNodes]);

  const runAction = async (kind: 'query' | 'impact' | 'cycles') => {
    setBusy(kind);
    setResult(null);
    setError('');
    try {
      if (kind === 'query') {
        const response = await api.queryCodeGraph(question);
        setResult({ title: 'Consulta arquitetural', body: response.answer });
      } else if (kind === 'impact') {
        const response = await api.getCodeGraphImpact(impactTarget);
        setResult({ title: `Impacto: ${response.target}`, body: response.impact });
      } else {
        const response = await api.getCodeGraphCycles();
        setResult({ title: 'Dependências circulares', body: response.cycles });
      }
    } catch (err) {
      setResult({
        title: 'Não foi possível concluir a análise',
        body: err instanceof Error ? err.message : 'Erro desconhecido.',
        error: true,
      });
    } finally {
      setBusy('');
    }
  };

  const viewBoxHeight = Math.max(300, Math.ceil(layout.nodes.length / 10) * 58 + 30);

  return (
    <section className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-emerald-300 text-xs font-mono uppercase tracking-[0.22em]">
            <Network className="w-4 h-4" /> Intelligence Layer / Graphify
          </div>
          <h1 className="mt-2 text-2xl sm:text-3xl font-display font-bold text-slate-50">Inteligência da Arquitetura</h1>
          <p className="mt-1 text-sm text-slate-400 max-w-2xl">
            Explore símbolos, módulos e relações do A30. Consulte dependências e estime o impacto de mudanças antes de editar o código.
          </p>
        </div>
        <button onClick={() => void refresh()} disabled={loading} className="inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Atualizar leitura
        </button>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3 text-sm text-rose-200">{error}</div>}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <Metric icon={<Boxes />} label="Elementos no grafo" value={status?.nodeCount ?? graph?.totalNodes ?? '—'} />
        <Metric icon={<GitBranch />} label="Relações" value={status?.edgeCount ?? graph?.totalEdges ?? '—'} />
        <Metric icon={<Activity />} label="Índice local" value={status?.ready ? 'Disponível' : 'Indisponível'} accent={Boolean(status?.ready)} />
        <Metric icon={<ShieldCheck />} label="Modo de operação" value="Somente leitura" accent />
      </div>

      <div className="grid grid-cols-1 2xl:grid-cols-[minmax(0,1.7fr)_minmax(300px,0.8fr)] gap-4">
        <div className="rounded-2xl border border-emerald-500/20 bg-[#080D12]/90 overflow-hidden shadow-xl shadow-black/20">
          <div className="p-4 border-b border-emerald-500/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-100 flex items-center gap-2"><Workflow className="w-4 h-4 text-emerald-400" /> Mapa de componentes</h2>
              <p className="text-xs text-slate-500 mt-1">Visão resumida dos módulos próprios do A30</p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar símbolo ou arquivo..." className="w-full rounded-lg border border-slate-700 bg-slate-950/80 py-2 pl-9 pr-3 text-sm text-slate-200 outline-none focus:border-emerald-500/60" />
            </div>
          </div>
          {loading && !graph ? (
            <div className="h-80 flex items-center justify-center text-sm text-slate-500"><RefreshCw className="w-4 h-4 animate-spin mr-2" /> Carregando grafo local...</div>
          ) : !graph?.nodes.length ? (
            <div className="h-80 flex flex-col items-center justify-center gap-2 text-slate-500"><AlertTriangle className="w-6 h-6" /><span className="text-sm">O grafo ainda não está disponível.</span></div>
          ) : (
            <div className="overflow-auto max-h-[620px] p-2 sm:p-4">
              <svg viewBox={`0 0 960 ${viewBoxHeight}`} role="img" aria-label="Mapa de dependências do A30" className="w-full min-w-[620px] h-auto">
                <defs><pattern id="arch-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(16,185,129,.08)" strokeWidth="1" /></pattern></defs>
                <rect width="960" height={viewBoxHeight} fill="url(#arch-grid)" />
                {layout.edges.map((edge, index) => {
                  const a = layout.positions.get(edge.source);
                  const b = layout.positions.get(edge.target);
                  if (!a || !b) return null;
                  return <line key={`${edge.source}-${edge.target}-${index}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={edge.confidence === 'EXTRACTED' ? 'rgba(52,211,153,.32)' : 'rgba(100,116,139,.22)'} strokeWidth="1.2" />;
                })}
                {layout.nodes.map((node) => {
                  const pos = layout.positions.get(node.id)!;
                  const active = selected?.id === node.id;
                  return (
                    <g key={node.id} transform={`translate(${pos.x},${pos.y})`} onClick={() => setSelectedId(node.id)} className="cursor-pointer">
                      <circle r={active ? 8 : 5.5} fill={active ? '#34d399' : '#0f766e'} stroke={active ? '#a7f3d0' : '#2dd4bf'} strokeWidth={active ? 2 : 1} />
                      <text x="11" y="4" fill={active ? '#d1fae5' : '#94a3b8'} fontSize="10" fontWeight={active ? 700 : 400}>{node.label.length > 18 ? node.label.slice(0, 18) + '…' : node.label}</text>
                    </g>
                  );
                })}
              </svg>
              <div className="flex flex-wrap items-center gap-4 px-2 py-2 text-[11px] text-slate-500">
                <span className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-emerald-400" /> Selecionado</span>
                <span className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-teal-700" /> Símbolo</span>
                <span>Exibindo {layout.nodes.length} elementos · {layout.edges.length} relações</span>
                {graph.truncated && <span className="text-amber-400">Visualização limitada para desempenho</span>}
              </div>
            </div>
          )}
        </div>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-emerald-500/20 bg-[#080D12]/90 p-4">
            <h2 className="font-semibold text-slate-100 flex items-center gap-2"><CircleDot className="w-4 h-4 text-emerald-400" /> Elemento selecionado</h2>
            {selected ? (
              <div className="mt-3 space-y-2">
                <div className="text-base font-semibold text-emerald-200 break-words">{selected.label}</div>
                <div className="text-xs font-mono text-slate-400 break-all">{selected.file}</div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <span className="rounded-md bg-slate-800 px-2 py-1 text-[10px] text-slate-300">{selected.location || 'Local não informado'}</span>
                  <span className="rounded-md bg-slate-800 px-2 py-1 text-[10px] text-slate-300">{selected.callable ? 'Chamável' : 'Símbolo'}</span>
                  <span className="rounded-md bg-slate-800 px-2 py-1 text-[10px] text-slate-300">Grupo {selected.community ?? '—'}</span>
                </div>
                <button onClick={() => { setImpactTarget(selected.label); void runAction('impact'); }} disabled={Boolean(busy)} className="mt-2 w-full rounded-lg border border-emerald-500/30 bg-emerald-500/10 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50">
                  <span className="inline-flex items-center gap-2"><ArrowUpRight className="w-3.5 h-3.5" /> Analisar impacto deste elemento</span>
                </button>
              </div>
            ) : <p className="mt-3 text-sm text-slate-500">Selecione um nó no mapa para ver seus detalhes.</p>}
          </div>

          <div className="rounded-2xl border border-emerald-500/20 bg-[#080D12]/90 p-4 space-y-3">
            <h2 className="font-semibold text-slate-100 flex items-center gap-2"><Sparkles className="w-4 h-4 text-emerald-400" /> Perguntar ao grafo</h2>
            <textarea value={question} onChange={(event) => setQuestion(event.target.value)} rows={3} maxLength={600} placeholder="Ex.: Quais módulos dependem do sistema de conectores?" className="w-full resize-y rounded-lg border border-slate-700 bg-slate-950/80 p-3 text-sm text-slate-200 outline-none focus:border-emerald-500/60" />
            <button onClick={() => void runAction('query')} disabled={!question.trim() || Boolean(busy)} className="w-full rounded-lg bg-emerald-500 px-3 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40">
              {busy === 'query' ? 'Consultando...' : 'Consultar arquitetura'}
            </button>
          </div>

          <div className="rounded-2xl border border-emerald-500/20 bg-[#080D12]/90 p-4 space-y-3">
            <h2 className="font-semibold text-slate-100 flex items-center gap-2"><GitBranch className="w-4 h-4 text-emerald-400" /> Análise de impacto</h2>
            <input value={impactTarget} onChange={(event) => setImpactTarget(event.target.value)} maxLength={300} placeholder="Nome do símbolo ou caminho do arquivo" className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-200 outline-none focus:border-emerald-500/60" />
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => void runAction('impact')} disabled={!impactTarget.trim() || Boolean(busy)} className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-40">{busy === 'impact' ? 'Analisando...' : 'Ver impacto'}</button>
              <button onClick={() => void runAction('cycles')} disabled={Boolean(busy)} className="rounded-lg border border-slate-700 bg-slate-800/70 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40">{busy === 'cycles' ? 'Verificando...' : 'Ver ciclos'}</button>
            </div>
          </div>
        </aside>
      </div>

      {result && (
        <div className={`rounded-2xl border p-4 ${result.error ? 'border-rose-500/30 bg-rose-950/20' : 'border-cyan-500/25 bg-[#07131a]'}`}>
          <div className="flex items-center gap-2 font-semibold text-slate-100"><Sparkles className={`w-4 h-4 ${result.error ? 'text-rose-400' : 'text-cyan-300'}`} /> {result.title}</div>
          <pre className="mt-3 whitespace-pre-wrap break-words text-xs sm:text-sm leading-relaxed text-slate-300 font-mono max-h-96 overflow-auto">{result.body}</pre>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span className="flex items-center gap-2"><ShieldCheck className="w-3.5 h-3.5 text-emerald-500" /> Consultas locais e somente leitura. Nenhuma alteração de código é executada aqui.</span>
        <span>{status?.updatedAt ? `Índice atualizado em ${new Date(status.updatedAt).toLocaleString()}` : status?.ready ? fmtBytes(status.graphBytes) : 'Índice não disponível'}</span>
      </div>
    </section>
  );
}

function Metric({ icon, label, value, accent = false }: { icon: ReactNode; label: string; value: string | number; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-emerald-500/15 bg-[#080D12]/85 p-3 sm:p-4 min-w-0">
      <div className="flex items-center gap-2 text-xs text-slate-500">{icon}<span>{label}</span></div>
      <div className={`mt-2 text-xl sm:text-2xl font-display font-bold truncate ${accent ? 'text-emerald-300' : 'text-slate-100'}`}>{value}</div>
    </div>
  );
}
