import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode2,
  FolderOpen,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Wrench,
  AlertCircle,
} from 'lucide-react';
import type { ChatMessage, ToolTraceStep } from '../../types/a30';
import type { GambiarraModelOption } from './CodeEngineHeaderBar';

export type OpenCodeAgentMode = 'build' | 'plan';

export interface OpenCodeVisualPanelProps {
  openCodeUiUrl: string;
  workspaceRoot: string;
  selectedModel: string;
  gambiarraModels: GambiarraModelOption[];
  agentMode: OpenCodeAgentMode;
  transport?: 'local' | 'remote-gambiarra';
  hostOnline: boolean;
  sending: boolean;
  liveStatus?: string;
  liveToolSteps?: ToolTraceStep[];
  messages: ChatMessage[];
  onSelectModel: (modelId: string) => void;
  onChangeAgentMode: (mode: OpenCodeAgentMode) => void;
  onSubmitPrompt: (text: string) => void;
  onCancelRun?: () => void;
  onNewSession: () => void;
  onOpenFile: (filePath: string) => void;
  onReconnect: () => void;
}

function getToolTargetLabel(step: ToolTraceStep): string {
  const args = step.args || {};
  const candidate =
    args.filePath ||
    args.file_path ||
    args.path ||
    args.command ||
    args.cmd ||
    args.query ||
    args.pattern ||
    args.target ||
    args.file;
  if (typeof candidate === 'string' && candidate.trim()) {
    return candidate.trim().slice(0, 96);
  }
  return '';
}

function getToolFilePath(step: ToolTraceStep): string | null {
  const args = step.args || {};
  const pathVal = args.filePath || args.file_path || args.path || args.target || args.file;
  if (typeof pathVal !== 'string') return null;
  const trimmed = pathVal.trim();
  if (!trimmed || trimmed.includes('\n')) return null;
  return trimmed;
}

function renderFormattedText(content: string): React.ReactNode {
  const parts = content.split(/(```[\s\S]*?```)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('```') && part.endsWith('```')) {
      const inner = part.slice(3, -3);
      const nl = inner.indexOf('\n');
      const lang = nl >= 0 ? inner.slice(0, nl).trim() : '';
      const code = nl >= 0 ? inner.slice(nl + 1) : inner;
      return (
        <div
          key={idx}
          className="my-2 rounded-lg border border-white/10 bg-[#0D1117] overflow-hidden"
        >
          {lang && (
            <div className="px-2.5 py-1 border-b border-white/5 text-[10px] font-mono uppercase tracking-wider text-slate-400 bg-white/[0.03]">
              {lang}
            </div>
          )}
          <pre className="p-2.5 text-[11px] leading-relaxed font-mono text-slate-200 overflow-x-auto whitespace-pre">
            {code}
          </pre>
        </div>
      );
    }
    const trimmed = part.trim();
    if (!trimmed) return null;
    return (
      <div key={idx} className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-200">
        {part.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((seg, sIdx) => {
          if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
            return (
              <code
                key={sIdx}
                className="px-1 py-0.5 rounded bg-white/10 font-mono text-[11px] text-sky-200"
              >
                {seg.slice(1, -1)}
              </code>
            );
          }
          if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
            return (
              <strong key={sIdx} className="font-semibold text-slate-50">
                {seg.slice(2, -2)}
              </strong>
            );
          }
          return <React.Fragment key={sIdx}>{seg}</React.Fragment>;
        })}
      </div>
    );
  });
}

function getToolIcon(name: string) {
  const low = name.toLowerCase();
  if (low.includes('shell') || low.includes('bash') || low.includes('exec')) {
    return <Terminal className="w-3.5 h-3.5 text-amber-300 shrink-0" />;
  }
  if (low.includes('read') || low.includes('write') || low.includes('edit') || low.includes('patch') || low.includes('file')) {
    return <FileCode2 className="w-3.5 h-3.5 text-sky-300 shrink-0" />;
  }
  return <Wrench className="w-3.5 h-3.5 text-slate-300 shrink-0" />;
}

/**
 * Full OpenCode visual panel inside Gerar Código:
 * - On Windows/local (localhost:3000 with opencode.exe): renders the official OpenCode web UI iframe.
 * - In cloud / remote GambiarraFree mode: renders a complete OpenCode session UI right inside the panel
 *   with Build/Plan switching (Tab key), live execution status, expandable tool traces, clickable file pills,
 *   conversation history, and model selector.
 */
export const OpenCodeVisualPanel: React.FC<OpenCodeVisualPanelProps> = ({
  openCodeUiUrl,
  workspaceRoot,
  selectedModel,
  gambiarraModels,
  agentMode,
  transport,
  hostOnline,
  sending,
  liveStatus,
  liveToolSteps = [],
  messages,
  onSelectModel,
  onChangeAgentMode,
  onSubmitPrompt,
  onCancelRun,
  onNewSession,
  onOpenFile,
  onReconnect,
}) => {
  const [draft, setDraft] = useState('');
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages.length, sending, liveStatus]);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setDraft('');
    onSubmitPrompt(text);
  };

  const toggleStep = (id: string) => {
    setExpandedSteps((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const hasMessages = messages.length > 0;

  return (
    <div className="rounded-xl overflow-hidden border border-sky-500/35 bg-[#0C0F14] shadow-[0_0_28px_rgba(14,165,233,0.12)]">
      {/* Top Panel Chrome */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-sky-500/20 bg-[#0A111B]">
        <div className="flex flex-wrap items-center gap-2 text-xs text-sky-200 min-w-0">
          <Code2 className="w-4 h-4 shrink-0 text-sky-400" />
          <span className="font-mono tracking-wide font-semibold">
            OPENCODE // PAINEL VISUAL OFICIAL
          </span>
          <span className="text-slate-600">·</span>
          <span className="text-slate-400 truncate">
            {openCodeUiUrl
              ? 'Sessões, arquivos, diff e ferramentas'
              : `Agente ${agentMode === 'plan' ? 'Plan (leitura)' : 'Build (completo)'} · Tab alterna modo`}
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {!openCodeUiUrl && hasMessages && (
            <button
              type="button"
              onClick={onNewSession}
              disabled={sending}
              className="text-[11px] font-mono text-slate-300 hover:text-sky-200 disabled:opacity-40 inline-flex items-center gap-1 transition-colors"
              title="Iniciar nova sessão limpa no OpenCode"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>Nova sessão</span>
            </button>
          )}
          <button
            type="button"
            onClick={onReconnect}
            className="text-[11px] font-mono text-slate-400 hover:text-sky-200 inline-flex items-center gap-1 transition-colors"
            title="Reconectar painel OpenCode"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Reconectar</span>
          </button>
          {openCodeUiUrl && (
            <a
              href={openCodeUiUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[11px] text-sky-300 hover:text-sky-100 underline underline-offset-4 whitespace-nowrap"
            >
              Abrir em nova aba
            </a>
          )}
        </div>
      </div>

      {openCodeUiUrl ? (
        <iframe
          title="Painel visual oficial do OpenCode"
          src={openCodeUiUrl}
          className="block w-full h-[min(78vh,900px)] min-h-[620px] bg-[#070B12]"
          allow="clipboard-read; clipboard-write"
        />
      ) : (
        <div className="bg-gradient-to-b from-[#13161C] to-[#0E1116] flex flex-col">
          {/* Conversation & Live Execution Stream */}
          <div
            ref={scrollRef}
            className={`w-full overflow-y-auto px-3 sm:px-6 ${
              hasMessages || sending
                ? 'min-h-[340px] max-h-[540px] py-4 space-y-4'
                : 'min-h-[240px] py-10 flex flex-col items-center justify-center gap-3'
            }`}
          >
            {!hasMessages && !sending ? (
              <>
                <div
                  aria-label="OpenCode"
                  className="font-mono font-bold tracking-[0.14em] text-5xl sm:text-6xl text-slate-400/55 select-none lowercase"
                >
                  opencode
                </div>
                <p className="text-xs font-mono text-slate-500 text-center max-w-lg">
                  Peça um projeto completo ou uma alteração. Use <span className="text-slate-300">Build</span> para criar/editar/validar arquivos ou <span className="text-amber-300">Plan</span> para arquitetar sem mexer no disco.
                </p>
              </>
            ) : (
              <>
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const tools = msg.toolSteps || [];
                  return (
                    <div
                      key={msg.id}
                      className={`max-w-4xl mx-auto w-full ${
                        isUser ? 'flex justify-end' : 'space-y-2'
                      }`}
                    >
                      {isUser ? (
                        <div className="max-w-[90%] sm:max-w-[82%] rounded-xl rounded-br-sm border border-sky-500/30 bg-[#1B2230] px-3.5 py-2.5 text-[13px] text-slate-100 whitespace-pre-wrap break-words shadow-sm">
                          <div className="text-[10px] font-mono uppercase tracking-wider text-sky-300/80 mb-1">
                            Você
                          </div>
                          {msg.content}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-white/10 bg-[#181C24]/95 px-3.5 py-3 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400 border-b border-white/5 pb-1.5">
                            <span className="inline-flex items-center gap-1.5 text-slate-200 font-semibold">
                              <Code2 className="w-3.5 h-3.5 text-sky-400" />
                              <span>opencode</span>
                              {msg.model && (
                                <span className="text-slate-500 font-normal">· {msg.model}</span>
                              )}
                            </span>
                            <span>
                              {new Date(msg.timestamp).toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>

                          {tools.length > 0 && (
                            <div className="space-y-1.5">
                              {tools.map((step) => {
                                const isOpen = Boolean(expandedSteps[step.id]);
                                const target = getToolTargetLabel(step);
                                const filePath = getToolFilePath(step);
                                const cleanName = step.name.replace(/^opencode:/, '');
                                return (
                                  <div
                                    key={step.id}
                                    className="rounded-lg border border-white/10 bg-[#101319] overflow-hidden"
                                  >
                                    <div className="flex items-center gap-2 px-2.5 py-1.5 text-[11px] font-mono">
                                      <button
                                        type="button"
                                        onClick={() => toggleStep(step.id)}
                                        className="flex-1 min-w-0 flex items-center gap-2 text-left hover:text-white transition-colors"
                                      >
                                        {isOpen ? (
                                          <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                        ) : (
                                          <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                        )}
                                        {getToolIcon(cleanName)}
                                        <span className="text-slate-200 font-semibold shrink-0">
                                          {cleanName}
                                        </span>
                                        {target && (
                                          <span className="text-slate-400 truncate">{target}</span>
                                        )}
                                      </button>
                                      {filePath && (
                                        <button
                                          type="button"
                                          onClick={() => onOpenFile(filePath)}
                                          className="px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/25 text-[10px] text-sky-300 shrink-0"
                                          title={`Abrir ${filePath}`}
                                        >
                                          Abrir
                                        </button>
                                      )}
                                      {step.status === 'error' ? (
                                        <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                                      ) : step.status === 'running' ? (
                                        <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                                      ) : (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                      )}
                                    </div>
                                    {isOpen && (
                                      <div className="border-t border-white/5 px-3 py-2 bg-[#0A0D12] space-y-2 text-[10px] font-mono">
                                        {step.args && Object.keys(step.args).length > 0 && (
                                          <pre className="text-slate-400 overflow-x-auto whitespace-pre-wrap break-all max-h-40">
                                            {JSON.stringify(step.args, null, 2)}
                                          </pre>
                                        )}
                                        {step.output && (
                                          <pre className="text-emerald-200/85 overflow-x-auto whitespace-pre-wrap break-all max-h-48 border-t border-white/5 pt-1.5">
                                            {step.output.slice(0, 1600)}
                                          </pre>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          <div className="space-y-1">{renderFormattedText(msg.content)}</div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {sending && (
                  <div className="max-w-4xl mx-auto w-full rounded-xl border border-sky-500/30 bg-[#141A24] px-3.5 py-3 space-y-2.5">
                    <div className="flex items-start gap-3">
                      <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-mono text-sky-200 font-medium">
                          {liveStatus ||
                            (agentMode === 'plan'
                              ? 'Analisando projeto e montando plano técnico...'
                              : 'Executando ferramentas e escrevendo código no workspace...')}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                          Progresso ao vivo sem timeout · o Explorer acompanha pastas e arquivos automaticamente.
                        </div>
                      </div>
                      {onCancelRun && (
                        <button
                          type="button"
                          onClick={onCancelRun}
                          className="px-2 py-1 rounded border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-[10px] font-mono text-rose-200 shrink-0"
                        >
                          Parar espera
                        </button>
                      )}
                    </div>

                    {liveToolSteps.length > 0 && (
                      <div className="space-y-1 pl-7">
                        {liveToolSteps.slice(-8).map((step) => {
                          const target = getToolTargetLabel(step);
                          const cleanName = step.name.replace(/^opencode:/, '');
                          return (
                            <div
                              key={step.id}
                              className="flex items-center gap-2 px-2 py-1 rounded bg-[#0E131B] border border-white/5 text-[10px] font-mono"
                            >
                              {getToolIcon(cleanName)}
                              <span className="text-slate-200 font-semibold shrink-0">{cleanName}</span>
                              {target && <span className="text-slate-400 truncate flex-1">{target}</span>}
                              {step.status === 'error' ? (
                                <AlertCircle className="w-3 h-3 text-rose-400 shrink-0" />
                              ) : step.status === 'running' ? (
                                <Loader2 className="w-3 h-3 text-sky-400 animate-spin shrink-0" />
                              ) : (
                                <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* OpenCode Composer */}
          <div className="px-3 sm:px-6 pb-4 pt-2 border-t border-white/5">
            <form
              onSubmit={handleSubmit}
              className="w-full max-w-4xl mx-auto rounded-xl border border-white/10 bg-[#20242C] shadow-xl p-3 space-y-2.5 focus-within:border-sky-500/45 transition-colors"
            >
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    onChangeAgentMode(agentMode === 'build' ? 'plan' : 'build');
                    return;
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit();
                  }
                }}
                rows={2}
                placeholder={
                  agentMode === 'plan'
                    ? 'Peça um plano ou análise da arquitetura (somente leitura)...'
                    : 'Peça para criar um projeto completo, editar arquivos ou corrigir bugs...'
                }
                className="w-full resize-none bg-transparent text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none px-1"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/5">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <div
                    role="group"
                    aria-label="Modo do agente OpenCode"
                    className="inline-flex items-center rounded-md border border-white/10 bg-[#15181F] p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => onChangeAgentMode('build')}
                      className={`px-2 py-1 rounded text-[11px] font-mono font-semibold inline-flex items-center gap-1 transition-colors ${
                        agentMode === 'build'
                          ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                      title="Build: cria, edita, executa e valida arquivos"
                    >
                      <Wrench className="w-3 h-3" />
                      <span>Build</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeAgentMode('plan')}
                      className={`px-2 py-1 rounded text-[11px] font-mono font-semibold inline-flex items-center gap-1 transition-colors ${
                        agentMode === 'plan'
                          ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                      title="Plan: analisa e planeja sem alterar arquivos"
                    >
                      <ShieldAlert className="w-3 h-3" />
                      <span>Plan</span>
                    </button>
                  </div>

                </div>

                <button
                  type="submit"
                  disabled={!draft.trim() || sending || (!hostOnline && gambiarraModels.length === 0)}
                  className="w-8 h-8 rounded-lg bg-slate-100 text-slate-900 hover:bg-white disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors shrink-0"
                  title={agentMode === 'plan' ? 'Enviar para OpenCode Plan' : 'Enviar tarefa ao OpenCode Build'}
                >
                  {sending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowUp className="w-4 h-4" />
                  )}
                </button>
              </div>
            </form>

            <div className="w-full max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 px-1 mt-2">
              <span className="inline-flex items-center gap-1.5">
                <FolderOpen className="w-3.5 h-3.5 text-sky-400/80" />
                <span>
                  {transport === 'remote-gambiarra'
                    ? `Conectado via PC Windows (GambiarraFree · ${agentMode === 'plan' ? 'Plan' : 'Build'})`
                    : hostOnline
                      ? `Aguardando painel local (usando GambiarraFree · ${agentMode === 'plan' ? 'Plan' : 'Build'})`
                      : 'No PC local (localhost:3000) o painel oficial carrega automaticamente aqui'}
                </span>
              </span>
              <span className="text-slate-500 break-all">{workspaceRoot}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
