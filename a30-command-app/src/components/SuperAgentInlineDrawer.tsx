import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileDiff,
  GitBranch,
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

export type SuperAgentDrawerMode = 'dashboard' | 'browser' | 'code' | 'skills' | 'host';

interface SuperAgentInlineDrawerProps {
  mode: SuperAgentDrawerMode;
  defaultOpen?: boolean;
}

const META: Record<SuperAgentDrawerMode, { tag: string; title: string; subtitle: string; icon: typeof Sparkles }> = {
  dashboard: {
    tag: 'BRAIN // ULTRON × A30',
    title: 'Cérebro do Super Agente',
    subtitle: 'LoopGuard, compressão automática, memória híbrida, Deep Research, Digest e Workflows DAG',
    icon: Sparkles,
  },
  browser: {
    tag: 'PILOT // AXTREE & OCR',
    title: 'Pilot do PC, AXTree & App Tracker',
    subtitle: 'Cursor visual, pílula superior, kill-switch (Esc 2x) e leitura em texto para economizar tokens',
    icon: MousePointerClick,
  },
  code: {
    tag: 'PATCH // DIFF & SANDBOX',
    title: 'Apply-Patch Unificado, Self-Dev & Auditoria Sandbox',
    subtitle: 'Aplica diffs sem reescrever arquivos inteiros, com propostas reversíveis e checagem de segurança',
    icon: FileDiff,
  },
  skills: {
    tag: 'EXT // MCP, A2A & OVERLAYS',
    title: 'MCP (Local/Externo), A2A, Skill Overlays & Benchmark',
    subtitle: 'Plugue ferramentas externas, exponha suas skills como MCP e otimize prompts em sidecar',
    icon: Network,
  },
  host: {
    tag: 'SYS // REDE, VOZ & TELEMETRIA PRO',
    title: 'Tailscale, Ollama, Voice ID / STT, Traces & Custos',
    subtitle: 'Rede privada alternativa ao cloudflared, app Tauri/Orb, verificação de voz e economia real',
    icon: Cpu,
  },
};

export function SuperAgentInlineDrawer({ mode, defaultOpen = false }: SuperAgentInlineDrawerProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [statusMsg, setStatusMsg] = useState('');
  const [overview, setOverview] = useState<Record<string, any> | null>(null);

  // Dashboard brain state
  const [researchQuery, setResearchQuery] = useState('');
  const [researchOut, setResearchOut] = useState('');
  const [digestOut, setDigestOut] = useState('');
  const [hybridSource, setHybridSource] = useState('nota-super-agente');
  const [hybridText, setHybridText] = useState('');
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [wfName, setWfName] = useState('Briefing Matinal Automático');
  const [wfRunOut, setWfRunOut] = useState('');

  // Browser / Pilot state
  const [axResult, setAxResult] = useState('');
  const [axRef, setAxRef] = useState('ax1');
  const [appsUsage, setAppsUsage] = useState<Record<string, any> | null>(null);

  // Code / Patch / Self-Dev / Sandbox
  const [patchOrig, setPatchOrig] = useState('const modo = "padrao";\nconsole.log(modo);');
  const [patchDiff, setPatchDiff] = useState(
    '@@ -1,2 +1,2 @@\n-const modo = "padrao";\n+const modo = "super-agente";\n console.log(modo);'
  );
  const [patchOut, setPatchOut] = useState('');
  const [sandboxCode, setSandboxCode] = useState('console.log("ok");');
  const [sandboxOut, setSandboxOut] = useState('');
  const [proposals, setProposals] = useState<any[]>([]);

  // Skills / MCP / A2A / Overlays
  const [mcpTools, setMcpTools] = useState<any[]>([]);
  const [mcpServers, setMcpServers] = useState<any[]>([]);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpOut, setMcpOut] = useState('');
  const [overlays, setOverlays] = useState<any[]>([]);
  const [ovSkillId, setOvSkillId] = useState('assistente-geral');
  const [ovPatch, setOvPatch] = useState('Sempre confirme backup antes de editar e responda em português objetivo.');
  const [benchOut, setBenchOut] = useState('');

  // Host / Tailscale / Voice / Traces / Cost
  const [tailscaleInfo, setTailscaleInfo] = useState<Record<string, any> | null>(null);
  const [voiceInfo, setVoiceInfo] = useState<Record<string, any> | null>(null);
  const [tracesData, setTracesData] = useState<Record<string, any> | null>(null);
  const [costProj, setCostProj] = useState<Record<string, any> | null>(null);

  const loadModeData = useCallback(async () => {
    try {
      if (mode === 'dashboard') {
        const [ov, wfs] = await Promise.all([upgradesApi.overview(), upgradesApi.workflowsList()]);
        setOverview(ov);
        setWorkflows(wfs.workflows || []);
      } else if (mode === 'code') {
        const p = await upgradesApi.selfDevList();
        setProposals(p.proposals || []);
      } else if (mode === 'skills') {
        const [m, o] = await Promise.all([upgradesApi.mcpList(), upgradesApi.overlaysList()]);
        setMcpTools(m.tools || []);
        setMcpServers(m.externalServers || []);
        setOverlays(o.overlays || []);
      } else if (mode === 'host') {
        const [ov, ts, vi, tr] = await Promise.all([
          upgradesApi.overview(),
          upgradesApi.tailscaleStatus(),
          upgradesApi.voiceStatus(),
          upgradesApi.traces(),
        ]);
        setOverview(ov);
        setTailscaleInfo(ts);
        setVoiceInfo(vi);
        setTracesData(tr);
      }
    } catch {
      // silent best-effort
    }
  }, [mode]);

  useEffect(() => {
    if (mode === 'dashboard' || open) {
      void loadModeData();
    }
  }, [mode, open, loadModeData]);

  const info = META[mode];
  const Icon = info.icon;

  return (
    <section className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex flex-1 items-center gap-3 text-left min-w-0"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <Icon className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-emerald-400/80">
              {info.tag}
            </div>
            <div className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
              {info.title}
            </div>
            <p className="text-[11px] text-slate-400 truncate">{info.subtitle}</p>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {mode === 'dashboard' && overview && (
            <div className="hidden md:flex items-center gap-3 font-mono text-[11px] text-slate-300 mr-2">
              <span className="text-emerald-300">
                US$ {overview?.cost?.totalSavedUsd ?? 0} econ.
              </span>
              <span className="text-slate-500">·</span>
              <span>{overview?.mcpLocalTools ?? 0} MCP</span>
              <span className="text-slate-500">·</span>
              <span>{overview?.hybridIndex?.totalChunks ?? 0} chunks</span>
              <span className="text-slate-500">·</span>
              <span>{overview?.loopGuard?.blockedCount ?? 0} loops bloq.</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1.5 text-[11px] font-mono text-slate-200 hover:border-emerald-500/40"
          >
            {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {open ? 'Ocultar' : 'Abrir'}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-emerald-500/15 p-4 space-y-4">
          {statusMsg && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 break-words">
              {statusMsg}
            </div>
          )}

          {/* MODE: DASHBOARD (Super-Agent Brain) */}
          {mode === 'dashboard' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">Deep Research &amp; Morning Digest</span>
                  <button
                    type="button"
                    onClick={() => void loadModeData()}
                    className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:text-white"
                    title="Atualizar métricas"
                  >
                    <RefreshCw className="h-3 w-3" />
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    value={researchQuery}
                    onChange={(e) => setResearchQuery(e.target.value)}
                    placeholder="Pergunta para pesquisa profunda multi-etapas..."
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!researchQuery.trim()) return;
                      const r = await upgradesApi.runResearch(researchQuery.trim(), 3);
                      setResearchOut(r?.report?.synthesis || JSON.stringify(r, null, 2));
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    <Search className="h-3.5 w-3.5" /> Pesquisar
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await upgradesApi.generateDigest();
                      setDigestOut(r?.report?.markdown || JSON.stringify(r, null, 2));
                    }}
                    className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/20"
                  >
                    Gerar Morning Digest
                  </button>
                  <input
                    value={hybridSource}
                    onChange={(e) => setHybridSource(e.target.value)}
                    placeholder="Fonte"
                    className="w-28 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                  />
                  <input
                    value={hybridText}
                    onChange={(e) => setHybridText(e.target.value)}
                    placeholder="Nota rápida p/ memória híbrida..."
                    className="flex-1 min-w-[140px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!hybridText.trim()) return;
                      const r = await upgradesApi.hybridIngest(hybridSource || 'manual', hybridText.trim());
                      setStatusMsg(`Indexado na memória híbrida (${r.chunksAdded ?? 0} chunk(s)).`);
                      setHybridText('');
                      void loadModeData();
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:border-emerald-500/40"
                  >
                    Indexar
                  </button>
                </div>
                {researchOut && (
                  <pre className="max-h-36 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-slate-300">
                    {researchOut}
                  </pre>
                )}
                {digestOut && (
                  <pre className="max-h-36 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-emerald-100">
                    {digestOut}
                  </pre>
                )}
              </div>

              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <GitBranch className="h-3.5 w-3.5 text-emerald-400" />
                  Workflows DAG ({workflows.length})
                </div>
                <div className="flex gap-2">
                  <input
                    value={wfName}
                    onChange={(e) => setWfName(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await upgradesApi.workflowSave({
                        name: wfName,
                        description: 'Coletar -> Resumir -> Notificar',
                        nodes: [
                          { id: 'coletar', label: 'Coletar memória & agenda', kind: 'tool', config: {}, dependsOn: [] },
                          { id: 'resumir', label: 'Sintetizar resumo', kind: 'prompt', config: {}, dependsOn: ['coletar'] },
                          { id: 'notificar', label: 'Notificar A30', kind: 'notify', config: {}, dependsOn: ['resumir'] },
                        ],
                      });
                      setStatusMsg(res.ok ? `Workflow salvo (${(res.order || []).join(' → ')})` : String(res.error));
                      const l = await upgradesApi.workflowsList();
                      setWorkflows(l.workflows || []);
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    Criar DAG
                  </button>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-auto">
                  {workflows.map((wf) => (
                    <div
                      key={wf.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate text-slate-200">{wf.name}</span>
                      <div className="flex gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await upgradesApi.workflowRun(wf.id);
                            setWfRunOut(JSON.stringify(r.result || r, null, 2));
                          }}
                          className="rounded bg-emerald-600/25 px-2 py-0.5 text-[11px] text-emerald-200"
                        >
                          Executar
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await upgradesApi.workflowDelete(wf.id);
                            setWorkflows((p) => p.filter((x) => x.id !== wf.id));
                          }}
                          className="rounded bg-rose-500/15 p-1 text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                {wfRunOut && (
                  <pre className="max-h-32 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-slate-300">
                    {wfRunOut}
                  </pre>
                )}
              </div>
            </div>
          )}

          {/* MODE: BROWSER (Pilot + AXTree + App Tracker) */}
          {mode === 'browser' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="text-xs font-semibold text-white">Pilot Visual &amp; Kill-Switch (Esc 2x)</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => setStatusMsg(JSON.stringify(await upgradesApi.pilotStart('Pilot ativo via Super Agente')))}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    <Play className="h-3.5 w-3.5" /> Iniciar Pilot
                  </button>
                  <button
                    type="button"
                    onClick={async () => setStatusMsg(JSON.stringify(await upgradesApi.pilotEsc()))}
                    className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200"
                  >
                    Simular Esc
                  </button>
                  <button
                    type="button"
                    onClick={async () => setStatusMsg(JSON.stringify(await upgradesApi.pilotStop()))}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
                  >
                    <Square className="h-3.5 w-3.5" /> Parar
                  </button>
                  <button
                    type="button"
                    onClick={async () => setAppsUsage(await upgradesApi.appsUsage())}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    Uso de Apps
                  </button>
                </div>
                {appsUsage && (
                  <pre className="max-h-36 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-slate-300">
                    {JSON.stringify(appsUsage, null, 2)}
                  </pre>
                )}
              </div>

              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="text-xs font-semibold text-white">AXTree Compacta (economia de tokens)</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await upgradesApi.pilotAxTree();
                      setAxResult(r?.axtree?.text || JSON.stringify(r, null, 2));
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    Extrair AXTree
                  </button>
                  <input
                    value={axRef}
                    onChange={(e) => setAxRef(e.target.value)}
                    placeholder="ax1"
                    className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => setAxResult(JSON.stringify(await upgradesApi.pilotClickRef(axRef), null, 2))}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
                  >
                    Clicar Ref
                  </button>
                </div>
                <pre className="max-h-36 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-slate-300">
                  {axResult || 'Conecte o host Python para extrair elementos [axN] em texto.'}
                </pre>
              </div>
            </div>
          )}

          {/* MODE: CODE (Apply-Patch + Self-Dev + Sandbox Audit) */}
          {mode === 'code' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="text-xs font-semibold text-white">Unified Diff (apply_patch) &amp; Self-Dev ({proposals.length})</div>
                <textarea
                  value={patchOrig}
                  onChange={(e) => setPatchOrig(e.target.value)}
                  rows={3}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 font-mono text-[11px] text-slate-200"
                />
                <textarea
                  value={patchDiff}
                  onChange={(e) => setPatchDiff(e.target.value)}
                  rows={3}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 font-mono text-[11px] text-emerald-200"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => setPatchOut(JSON.stringify(await upgradesApi.applyPatch(patchOrig, patchDiff, true), null, 2))}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
                  >
                    Validar Dry-Run
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await upgradesApi.selfDevPropose({
                        title: 'Patch via Estúdio',
                        filePath: 'arquivo.ts',
                        originalContent: patchOrig,
                        diffText: patchDiff,
                        plan: ['Validar hunk', 'Aplicar com rollback'],
                      });
                      setPatchOut(JSON.stringify(res, null, 2));
                      const l = await upgradesApi.selfDevList();
                      setProposals(l.proposals || []);
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    Criar Proposta
                  </button>
                </div>
                {patchOut && <pre className="max-h-36 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-slate-300">{patchOut}</pre>}
              </div>

              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" /> Auditoria Sandbox
                </div>
                <textarea
                  value={sandboxCode}
                  onChange={(e) => setSandboxCode(e.target.value)}
                  rows={5}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 font-mono text-[11px] text-white"
                />
                <button
                  type="button"
                  onClick={async () => setSandboxOut(JSON.stringify(await upgradesApi.sandboxAudit(sandboxCode), null, 2))}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
                >
                  Auditar Script
                </button>
                {sandboxOut && <pre className="max-h-36 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-slate-300">{sandboxOut}</pre>}
              </div>
            </div>
          )}

          {/* MODE: SKILLS (MCP + A2A + Skill Overlays + Benchmark) */}
          {mode === 'skills' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">MCP ({mcpTools.length} tools locais · {mcpServers.length} externos)</span>
                  <button
                    type="button"
                    onClick={async () => setMcpOut(JSON.stringify(await upgradesApi.a2aCard(), null, 2))}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                  >
                    <Bot className="h-3 w-3" /> Agent Card A2A
                  </button>
                </div>
                <div className="flex gap-2">
                  <input value={mcpName} onChange={(e) => setMcpName(e.target.value)} placeholder="Nome" className="w-28 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white" />
                  <input value={mcpUrl} onChange={(e) => setMcpUrl(e.target.value)} placeholder="http://127.0.0.1:9001/mcp" className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white" />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!mcpName || !mcpUrl) return;
                      await upgradesApi.mcpAddServer(mcpName, mcpUrl);
                      setMcpName(''); setMcpUrl('');
                      const l = await upgradesApi.mcpList();
                      setMcpServers(l.externalServers || []);
                    }}
                    className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs text-white"
                  >
                    Plugar
                  </button>
                </div>
                <div className="max-h-32 overflow-auto space-y-1">
                  {mcpTools.map((t) => (
                    <div key={t.name} className="flex items-center justify-between rounded bg-slate-900/70 px-2 py-1 text-[11px]">
                      <span className="font-mono text-emerald-300 truncate">{t.name}</span>
                      <button
                        type="button"
                        onClick={async () => setMcpOut(JSON.stringify(await upgradesApi.mcpCallLocal(t.name), null, 2))}
                        className="rounded bg-slate-800 px-2 py-0.5 text-slate-200"
                      >
                        Testar
                      </button>
                    </div>
                  ))}
                </div>
                {mcpOut && <pre className="max-h-36 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-slate-300">{mcpOut}</pre>}
              </div>

              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="text-xs font-semibold text-white">Skill Overlays ({overlays.length}) &amp; Benchmark</div>
                <input value={ovSkillId} onChange={(e) => setOvSkillId(e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white" />
                <textarea value={ovPatch} onChange={(e) => setOvPatch(e.target.value)} rows={2} className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-xs text-white" />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await upgradesApi.overlaySave(ovSkillId, ovPatch, 'Otimização sidecar');
                      const r = await upgradesApi.overlaysList();
                      setOverlays(r.overlays || []);
                      setStatusMsg('Overlay salvo e já ativo automaticamente no cérebro do agente.');
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    Salvar Overlay
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await upgradesApi.runBenchmark(ovSkillId, 'Responda de forma técnica.', [
                        { id: 'c1', input: 'Planejar mudança', expectedKeywords: ['backup', 'português'] },
                      ]);
                      setBenchOut(JSON.stringify(r.report, null, 2));
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
                  >
                    Benchmark
                  </button>
                </div>
                {benchOut && <pre className="max-h-36 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-slate-300">{benchOut}</pre>}
              </div>
            </div>
          )}

          {/* MODE: HOST (Tailscale + Voice ID/STT + Ollama + Traces & Costs) */}
          {mode === 'host' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-white">Tailscale (Opcional / Manual) &amp; Ollama</div>
                  <span
                    className={`font-mono text-[10px] ${
                      tailscaleInfo?.connected ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    {tailscaleInfo?.connected
                      ? tailscaleInfo?.funnel_active
                        ? 'FUNNEL ATIVO'
                        : tailscaleInfo?.serve_active
                          ? 'SERVE PRIVADO ATIVO'
                          : 'ONLINE'
                      : tailscaleInfo?.installed === false
                        ? 'NÃO INSTALADO'
                        : 'DESCONECTADO'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  O <code className="text-slate-200">iniciar_a30.py</code> conecta por padrão via <code className="text-emerald-300">cloudflared</code> (túnel HTTPS público compatível com a nuvem). Tailscale fica apenas opcional (use <code className="text-slate-200">--funnel</code> para URL pública). Ollama: {overview?.ollama?.online ? 'Online' : 'Offline (opcional)'} · Desktop: <code className="text-emerald-300">desktop-tauri/</code>
                </p>

                {tailscaleInfo?.serve_url && (
                  <div className="rounded-lg border border-emerald-500/25 bg-black/50 p-2 space-y-1 font-mono text-[11px] text-slate-200">
                    <div className="truncate">
                      <span className="text-slate-500">App Web:</span>{' '}
                      <span className="text-emerald-300">{String(tailscaleInfo.serve_url)}</span>
                    </div>
                    {tailscaleInfo?.api_serve_url && (
                      <div className="truncate">
                        <span className="text-slate-500">API Host:</span>{' '}
                        <span className="text-sky-300">{String(tailscaleInfo.api_serve_url)}</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => setTailscaleInfo(await upgradesApi.tailscaleStatus())}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    Status
                  </button>
                  <button
                    type="button"
                    onClick={async () =>
                      setTailscaleInfo(
                        await upgradesApi.tailscaleServe({ app_port: 4173, api_port: 8010, funnel: false })
                      )
                    }
                    className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    Ativar Privado (Dia a Dia)
                  </button>
                  <button
                    type="button"
                    onClick={async () =>
                      setTailscaleInfo(
                        await upgradesApi.tailscaleServe({ app_port: 4173, api_port: 8010, funnel: true })
                      )
                    }
                    className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-xs text-sky-200 hover:bg-sky-500/20"
                  >
                    Funnel (Público Fixo)
                  </button>
                  <button
                    type="button"
                    onClick={async () => setTailscaleInfo(await upgradesApi.tailscaleStop())}
                    className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200"
                  >
                    Desativar
                  </button>
                </div>
                {tailscaleInfo?.error && (
                  <p className="text-[11px] text-amber-300 break-words">{String(tailscaleInfo.error)}</p>
                )}
                {voiceInfo && <pre className="max-h-24 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-slate-400">{JSON.stringify(voiceInfo, null, 2)}</pre>}
              </div>

              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Activity className="h-3.5 w-3.5 text-emerald-400" /> Traces, LoopGuard &amp; Economia
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={async () => { await upgradesApi.loopReset(); setStatusMsg('LoopGuard zerado.'); }}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-slate-200"
                    >
                      Zerar Loop
                    </button>
                    <button
                      type="button"
                      onClick={async () => { await upgradesApi.tracesClear(); setTracesData(await upgradesApi.traces()); }}
                      className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-200"
                    >
                      Limpar
                    </button>
                  </div>
                </div>
                <pre className="max-h-28 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-slate-300">
                  {JSON.stringify(tracesData?.summary || {}, null, 2)}
                </pre>
                <button
                  type="button"
                  onClick={async () => setCostProj(await upgradesApi.costProject(120, 900, 450, 'nvidia-nemotron'))}
                  className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-200"
                >
                  Simular economia mensal
                </button>
                {costProj && <pre className="max-h-24 overflow-auto rounded-lg bg-black/60 p-2 text-[11px] text-emerald-200">{JSON.stringify(costProj, null, 2)}</pre>}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
