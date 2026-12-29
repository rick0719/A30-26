import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Cpu,
  FileDiff,
  GitBranch,
  Layers,
  Mic,
  MousePointerClick,
  Network,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { upgradesApi } from '../lib/upgradesApi';
import { ConnectorsHubPanel } from './ConnectorsHubPanel';

type SubTab = 'overview' | 'pilot' | 'workflows' | 'mcp' | 'traces' | 'patch' | 'voice' | 'extras';

const SUB_TABS: Array<{ id: SubTab; label: string; icon: typeof Sparkles }> = [
  { id: 'overview', label: 'Resumo', icon: Sparkles },
  { id: 'pilot', label: 'Pilot & OCR', icon: MousePointerClick },
  { id: 'workflows', label: 'Workflows DAG', icon: GitBranch },
  { id: 'mcp', label: 'MCP & A2A', icon: Network },
  { id: 'traces', label: 'Traces & Custos', icon: Activity },
  { id: 'patch', label: 'Patch & Sandbox', icon: FileDiff },
  { id: 'voice', label: 'Voz, Digest & Pesquisa', icon: Mic },
  { id: 'extras', label: 'Extras & Rede', icon: Layers },
];

export function UltronUpgradesView() {
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [overview, setOverview] = useState<Record<string, any> | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [busy, setBusy] = useState(false);

  // Pilot
  const [axResult, setAxResult] = useState<string>('');
  const [axRef, setAxRef] = useState('ax1');
  const [appsUsage, setAppsUsage] = useState<Record<string, any> | null>(null);

  // Workflows
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [wfName, setWfName] = useState('Briefing Matinal Automatico');
  const [wfRunOut, setWfRunOut] = useState<string>('');

  // MCP & A2A
  const [mcpTools, setMcpTools] = useState<any[]>([]);
  const [mcpServers, setMcpServers] = useState<any[]>([]);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpOut, setMcpOut] = useState('');

  // Traces / Cost / Overlays / Benchmark
  const [tracesData, setTracesData] = useState<Record<string, any> | null>(null);
  const [overlays, setOverlays] = useState<any[]>([]);
  const [ovSkillId, setOvSkillId] = useState('assistente-geral');
  const [ovPatch, setOvPatch] = useState('Sempre confirme backup antes de editar e responda em portugues objetivo.');
  const [benchOut, setBenchOut] = useState('');
  const [costProj, setCostProj] = useState<Record<string, any> | null>(null);

  // Patch / Self-Dev / Sandbox / Compression
  const [patchOrig, setPatchOrig] = useState('const modo = "padrao";\nconsole.log(modo);');
  const [patchDiff, setPatchDiff] = useState('@@ -1,2 +1,2 @@\n-const modo = "padrao";\n+const modo = "pilot-axtree";\n console.log(modo);');
  const [patchOut, setPatchOut] = useState('');
  const [sandboxCode, setSandboxCode] = useState('console.log("ok");');
  const [sandboxOut, setSandboxOut] = useState('');
  const [proposals, setProposals] = useState<any[]>([]);

  // Voice / Research / Digest / Hybrid Search
  const [hybridSource, setHybridSource] = useState('nota-a30');
  const [hybridText, setHybridText] = useState('A30 Command agora combina AXTree, MCP, A2A, Workflows DAG, Voice ID e busca hibrida BM25+vetorial.');
  const [researchQuery, setResearchQuery] = useState('AXTree MCP');
  const [researchOut, setResearchOut] = useState('');
  const [digestOut, setDigestOut] = useState('');
  const [voiceInfo, setVoiceInfo] = useState<Record<string, any> | null>(null);

  // Extras & Network
  const [tailscaleInfo, setTailscaleInfo] = useState<Record<string, any> | null>(null);

  const loadOverview = useCallback(async () => {
    setBusy(true);
    try {
      const ov = await upgradesApi.overview();
      setOverview(ov);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : 'Erro ao carregar visao geral.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (subTab === 'workflows') void upgradesApi.workflowsList().then((r) => setWorkflows(r.workflows || []));
    if (subTab === 'mcp') void upgradesApi.mcpList().then((r) => { setMcpTools(r.tools || []); setMcpServers(r.externalServers || []); });
    if (subTab === 'traces') {
      void upgradesApi.traces().then(setTracesData);
      void upgradesApi.overlaysList().then((r) => setOverlays(r.overlays || []));
    }
    if (subTab === 'patch') void upgradesApi.selfDevList().then((r) => setProposals(r.proposals || []));
    if (subTab === 'voice') void upgradesApi.voiceStatus().then(setVoiceInfo);
    if (subTab === 'extras') {
      void upgradesApi.tailscaleStatus().then(setTailscaleInfo);
    }
  }, [subTab]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/20 bg-[#0F172A]/80 p-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Evolucoes Pro do A30</h2>
          <p className="text-xs text-slate-400">
            Todas as melhorias selecionadas integradas sem remover nenhuma funcao original do A30.
          </p>
        </div>
        <button
          onClick={() => void loadOverview()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500/40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          {statusMsg}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => { setSubTab(t.id); setStatusMsg(''); }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                  : 'bg-slate-900/70 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {subTab === 'overview' && (
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <div className="text-xs text-slate-400">Host & Roteamento</div>
            <div className="mt-1 text-sm font-semibold text-white">
              {overview?.hostConnected ? 'Host Python conectado' : 'Host Python desconectado'}
            </div>
            <div className="mt-2 space-y-1 text-xs text-slate-400">
              <div>Ollama local: {overview?.ollama?.online ? `Online (${overview.ollama.models?.length || 0} modelos)` : 'Offline (opcional)'}</div>
              <div>Sandbox: {overview?.sandbox?.recommendedMode || 'policy-only'}</div>
              <div>Fuso: {overview?.timeContext?.timezone || '-'}</div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <div className="text-xs text-slate-400">Agente, MCP & Memoria</div>
            <div className="mt-1 text-sm font-semibold text-white">
              {overview?.mcpLocalTools ?? 0} tools MCP · {overview?.workflowsCount ?? 0} DAGs
            </div>
            <div className="mt-2 space-y-1 text-xs text-slate-400">
              <div>Chunks hibridos: {overview?.hybridIndex?.totalChunks ?? 0}</div>
              <div>Skill Overlays: {overview?.overlaysCount ?? 0}</div>
              <div>Loop Guard bloqueios: {overview?.loopGuard?.blockedCount ?? 0}</div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <div className="text-xs text-slate-400">Traces & Economia</div>
            <div className="mt-1 text-sm font-semibold text-emerald-300">
              US$ {overview?.cost?.totalSavedUsd ?? 0} economizados
            </div>
            <div className="mt-2 space-y-1 text-xs text-slate-400">
              <div>Traces: {overview?.traces?.total ?? 0} ({overview?.traces?.successRate ?? 100}% OK)</div>
              <div>Latencia media: {overview?.traces?.avgLatencyMs ?? 0}ms</div>
              <div>Custo acumulado: US$ {overview?.cost?.totalCostUsd ?? 0}</div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'pilot' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <h3 className="text-sm font-semibold text-white">Pilot (Cursor, Pilula e Kill-Switch)</h3>
            <p className="text-xs text-slate-400">
              No Windows, ativa cursor flutuante, pilula superior e parada imediata com Esc 2x ou movimento abrupto do mouse.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => setStatusMsg(JSON.stringify(await upgradesApi.pilotStart('Navegando com AXTree')))}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
              >
                <Play className="h-3.5 w-3.5" /> Iniciar Pilot
              </button>
              <button
                onClick={async () => setStatusMsg(JSON.stringify(await upgradesApi.pilotEsc()))}
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200"
              >
                Simular Esc
              </button>
              <button
                onClick={async () => setStatusMsg(JSON.stringify(await upgradesApi.pilotStop()))}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-200"
              >
                <Square className="h-3.5 w-3.5" /> Parar
              </button>
            </div>
            <div className="border-t border-slate-800 pt-3">
              <div className="mb-2 flex items-center gap-2">
                <button
                  onClick={async () => {
                    const r = await upgradesApi.appsUsage();
                    setAppsUsage(r);
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
                >
                  Ver uso de apps (hoje)
                </button>
                <button
                  onClick={async () => setStatusMsg(JSON.stringify(await upgradesApi.appsUsageStart()))}
                  className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-200"
                >
                  Ativar Tracker
                </button>
              </div>
              {appsUsage && (
                <pre className="max-h-40 overflow-auto rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300">
                  {JSON.stringify(appsUsage, null, 2)}
                </pre>
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <h3 className="text-sm font-semibold text-white">AXTree do Navegador</h3>
            <p className="text-xs text-slate-400">
              Extrai roles, nomes e referencias [axN] em texto compacto para economizar tokens antes de mandar screenshot.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => {
                  const r = await upgradesApi.pilotAxTree();
                  setAxResult(r?.axtree?.text || JSON.stringify(r, null, 2));
                }}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
              >
                Extrair AXTree
              </button>
              <input
                value={axRef}
                onChange={(e) => setAxRef(e.target.value)}
                placeholder="ax1"
                className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
              />
              <button
                onClick={async () => setAxResult(JSON.stringify(await upgradesApi.pilotClickRef(axRef), null, 2))}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
              >
                Clicar Ref
              </button>
            </div>
            <pre className="max-h-56 overflow-auto rounded-lg bg-slate-950 p-2.5 text-[11px] text-slate-300">
              {axResult || 'Clique em "Extrair AXTree" com o host Python conectado.'}
            </pre>
          </div>
        </div>
      )}

      {subTab === 'workflows' && (
        <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
          <div className="flex flex-wrap gap-2">
            <input
              value={wfName}
              onChange={(e) => setWfName(e.target.value)}
              className="flex-1 min-w-[200px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
            />
            <button
              onClick={async () => {
                const res = await upgradesApi.workflowSave({
                  name: wfName,
                  description: 'Pipeline DAG: coletar -> resumir -> notificar',
                  nodes: [
                    { id: 'coletar', label: 'Coletar memoria & agenda', kind: 'tool', config: {}, dependsOn: [] },
                    { id: 'resumir', label: 'Sintetizar resumo diario', kind: 'prompt', config: {}, dependsOn: ['coletar'] },
                    { id: 'notificar', label: 'Enviar alerta A30', kind: 'notify', config: {}, dependsOn: ['resumir'] },
                  ],
                });
                setStatusMsg(res.ok ? `Workflow salvo (ordem: ${(res.order || []).join(' -> ')})` : res.error);
                const l = await upgradesApi.workflowsList();
                setWorkflows(l.workflows || []);
              }}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
            >
              Criar DAG exemplo
            </button>
          </div>

          <div className="space-y-2">
            {workflows.map((wf) => (
              <div key={wf.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                <div>
                  <div className="text-xs font-semibold text-white">{wf.name}</div>
                  <div className="text-[11px] text-slate-400">{(wf.nodes || []).length} etapas</div>
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={async () => {
                      const r = await upgradesApi.workflowRun(wf.id);
                      setWfRunOut(JSON.stringify(r.result || r, null, 2));
                    }}
                    className="rounded bg-emerald-600/20 px-2.5 py-1 text-[11px] text-emerald-200"
                  >
                    Executar
                  </button>
                  <button
                    onClick={async () => {
                      await upgradesApi.workflowDelete(wf.id);
                      setWorkflows((prev) => prev.filter((x) => x.id !== wf.id));
                    }}
                    className="rounded bg-rose-500/10 p-1 text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
          {wfRunOut && <pre className="max-h-48 overflow-auto rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300">{wfRunOut}</pre>}
        </div>
      )}

      {subTab === 'mcp' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <h3 className="text-sm font-semibold text-white">Servidor MCP Local ({mcpTools.length} tools)</h3>
            <div className="space-y-1.5">
              {mcpTools.map((t) => (
                <div key={t.name} className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
                  <div>
                    <div className="font-mono text-[11px] text-emerald-300">{t.name}</div>
                    <div className="text-[11px] text-slate-400">{t.description}</div>
                  </div>
                  <button
                    onClick={async () => setMcpOut(JSON.stringify(await upgradesApi.mcpCallLocal(t.name), null, 2))}
                    className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-emerald-600/30"
                  >
                    Testar
                  </button>
                </div>
              ))}
            </div>
            <button
              onClick={async () => setMcpOut(JSON.stringify(await upgradesApi.a2aCard(), null, 2))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
            >
              <Bot className="h-3.5 w-3.5" /> Ver Agent Card A2A
            </button>
          </div>

          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <h3 className="text-sm font-semibold text-white">Cliente MCP Externo</h3>
            <div className="flex flex-wrap gap-2">
              <input value={mcpName} onChange={(e) => setMcpName(e.target.value)} placeholder="Nome" className="w-32 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white" />
              <input value={mcpUrl} onChange={(e) => setMcpUrl(e.target.value)} placeholder="http://127.0.0.1:9001/mcp" className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white" />
              <button
                onClick={async () => {
                  if (!mcpName || !mcpUrl) return;
                  await upgradesApi.mcpAddServer(mcpName, mcpUrl);
                  setMcpName(''); setMcpUrl('');
                  const l = await upgradesApi.mcpList();
                  setMcpServers(l.externalServers || []);
                }}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
              >
                Adicionar
              </button>
            </div>
            {mcpServers.map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs">
                <div>
                  <div className="font-medium text-white">{s.name}</div>
                  <div className="font-mono text-[10px] text-slate-400">{s.endpointUrl}</div>
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={async () => setMcpOut(JSON.stringify(await upgradesApi.mcpDiscover(s.id), null, 2))}
                    className="rounded bg-slate-800 px-2 py-1 text-[11px] text-emerald-200"
                  >
                    Descobrir
                  </button>
                  <button
                    onClick={async () => {
                      await upgradesApi.mcpDeleteServer(s.id);
                      setMcpServers((p) => p.filter((x) => x.id !== s.id));
                    }}
                    className="rounded bg-rose-500/10 p-1 text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {mcpOut && <pre className="max-h-52 overflow-auto rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300">{mcpOut}</pre>}
          </div>
        </div>
      )}

      {subTab === 'traces' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Traces & Loop Guard</h3>
              <div className="flex gap-1.5">
                <button
                  onClick={async () => { await upgradesApi.loopReset(); setStatusMsg('Loop Guard zerado.'); }}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                >
                  Zerar LoopGuard
                </button>
                <button
                  onClick={async () => { await upgradesApi.tracesClear(); setTracesData(await upgradesApi.traces()); }}
                  className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200"
                >
                  Limpar
                </button>
              </div>
            </div>
            <pre className="max-h-52 overflow-auto rounded-lg bg-slate-950 p-2.5 text-[11px] text-slate-300">
              {JSON.stringify(tracesData?.summary || {}, null, 2)}
            </pre>
            <button
              onClick={async () => setCostProj(await upgradesApi.costProject(120, 900, 450, 'nvidia-nemotron'))}
              className="rounded-lg bg-emerald-600/20 border border-emerald-500/30 px-3 py-1.5 text-xs text-emerald-200"
            >
              Simular economia mensal (120 req/dia)
            </button>
            {costProj && (
              <pre className="rounded-lg bg-slate-950 p-2 text-[11px] text-emerald-200">{JSON.stringify(costProj, null, 2)}</pre>
            )}
          </div>

          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <h3 className="text-sm font-semibold text-white">SkillOverlay & Benchmark</h3>
            <input value={ovSkillId} onChange={(e) => setOvSkillId(e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white" />
            <textarea value={ovPatch} onChange={(e) => setOvPatch(e.target.value)} rows={3} className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-white" />
            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => {
                  await upgradesApi.overlaySave(ovSkillId, ovPatch, 'Otimizacao sidecar');
                  const r = await upgradesApi.overlaysList();
                  setOverlays(r.overlays || []);
                }}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
              >
                Salvar Overlay
              </button>
              <button
                onClick={async () => {
                  const r = await upgradesApi.runBenchmark(ovSkillId, 'Responda de forma tecnica.', [
                    { id: 'c1', input: 'Planejar mudanca', expectedKeywords: ['backup', 'portugues'] },
                  ]);
                  setBenchOut(JSON.stringify(r.report, null, 2));
                }}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
              >
                Rodar Benchmark
              </button>
            </div>
            <div className="text-[11px] text-slate-400">{overlays.length} overlay(s) ativos em sidecar separado.</div>
            {benchOut && <pre className="max-h-40 overflow-auto rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300">{benchOut}</pre>}
          </div>
        </div>
      )}

      {subTab === 'patch' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <h3 className="text-sm font-semibold text-white">Apply-Patch (Unified Diff) & Self-Dev</h3>
            <textarea value={patchOrig} onChange={(e) => setPatchOrig(e.target.value)} rows={3} className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-[11px] text-slate-200" />
            <textarea value={patchDiff} onChange={(e) => setPatchDiff(e.target.value)} rows={4} className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-[11px] text-emerald-200" />
            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => setPatchOut(JSON.stringify(await upgradesApi.applyPatch(patchOrig, patchDiff, true), null, 2))}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
              >
                Validar Dry-Run
              </button>
              <button
                onClick={async () => {
                  const res = await upgradesApi.selfDevPropose({
                    title: 'Atualizar modo do exemplo',
                    filePath: 'demo.ts',
                    originalContent: patchOrig,
                    diffText: patchDiff,
                    plan: ['Validar hunk', 'Aplicar com rollback disponivel'],
                  });
                  setPatchOut(JSON.stringify(res, null, 2));
                  const l = await upgradesApi.selfDevList();
                  setProposals(l.proposals || []);
                }}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
              >
                Criar Proposta Self-Dev ({proposals.length})
              </button>
            </div>
            {patchOut && <pre className="max-h-44 overflow-auto rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300">{patchOut}</pre>}
          </div>

          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-400" /> Sandbox Audit
            </h3>
            <textarea value={sandboxCode} onChange={(e) => setSandboxCode(e.target.value)} rows={4} className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-[11px] text-white" />
            <button
              onClick={async () => setSandboxOut(JSON.stringify(await upgradesApi.sandboxAudit(sandboxCode), null, 2))}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
            >
              Auditar Script
            </button>
            {sandboxOut && <pre className="rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300">{sandboxOut}</pre>}
          </div>
        </div>
      )}

      {subTab === 'voice' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <h3 className="text-sm font-semibold text-white">Busca Hibrida & Deep Research</h3>
            <input value={hybridSource} onChange={(e) => setHybridSource(e.target.value)} placeholder="Fonte" className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white" />
            <textarea value={hybridText} onChange={(e) => setHybridText(e.target.value)} rows={3} className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-white" />
            <button
              onClick={async () => setStatusMsg(JSON.stringify(await upgradesApi.hybridIngest(hybridSource, hybridText)))}
              className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200"
            >
              Indexar no BM25 + Vetor
            </button>
            <div className="flex gap-2 pt-2">
              <input value={researchQuery} onChange={(e) => setResearchQuery(e.target.value)} className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white" />
              <button
                onClick={async () => {
                  const r = await upgradesApi.runResearch(researchQuery, 3);
                  setResearchOut(r?.report?.synthesis || JSON.stringify(r, null, 2));
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
              >
                <Search className="h-3.5 w-3.5" /> Pesquisar
              </button>
            </div>
            {researchOut && <pre className="max-h-44 overflow-auto rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300">{researchOut}</pre>}
          </div>

          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <h3 className="text-sm font-semibold text-white">Voice ID, STT Local & Morning Digest</h3>
            <pre className="rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300">
              {JSON.stringify(voiceInfo || { note: 'Conecte o host Python para cadastrar voiceprint e usar faster-whisper.' }, null, 2)}
            </pre>
            <button
              onClick={async () => {
                const r = await upgradesApi.generateDigest();
                setDigestOut(r?.report?.markdown || JSON.stringify(r, null, 2));
              }}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
            >
              Gerar Morning Digest
            </button>
            {digestOut && <pre className="max-h-48 overflow-auto rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300">{digestOut}</pre>}
          </div>
        </div>
      )}

      {subTab === 'extras' && (
        <div className="space-y-4">
          <ConnectorsHubPanel />

          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0F172A]/70 p-4">
            <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
              <Cpu className="h-4 w-4 text-emerald-400" /> Tailscale (Alternativa ao cloudflared) & Tauri
            </h3>
            <p className="text-xs text-slate-400">
              O tunel cloudflared continua intacto. Use Tailscale quando quiser link privado ponto a ponto. O app desktop nativo Tauri + Orb esta em <code className="text-emerald-300">desktop-tauri/</code>.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => setTailscaleInfo(await upgradesApi.tailscaleStatus())}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
              >
                Status Tailscale
              </button>
              <button
                onClick={async () =>
                  setTailscaleInfo(
                    await upgradesApi.tailscaleServe({ app_port: 4173, api_port: 8010, funnel: false })
                  )
                }
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
              >
                Ativar Tailscale Serve
              </button>
              <button
                onClick={async () => setTailscaleInfo(await upgradesApi.tailscaleStop())}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
              >
                Desativar
              </button>
            </div>
            {tailscaleInfo && <pre className="rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300">{JSON.stringify(tailscaleInfo, null, 2)}</pre>}
          </div>
        </div>
      )}
    </div>
  );
}
