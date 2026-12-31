import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Code2,
  FileCode,
  Folder,
  HardDrive,
  Network,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import type { ToolTraceStep } from '../../types/a30';
import { isNoiseWorkspaceEntry } from '../../lib/workspaceTree';

export interface WorkspaceStatsSnapshot {
  folders: number;
  files: number;
  lines: number;
  bytes: number;
  topLanguage: string;
  exact: boolean;
}

export interface WorkspaceGraphifyBadge {
  ready: boolean;
  mode: 'cli' | 'fallback';
  nodeCount: number;
  edgeCount: number;
  projectCount: number;
}

export interface CodeWorkspaceStatsBarProps {
  workspaceRoot: string;
  projectLabel?: string;
  hostFiles: Array<{ tipo: 'dir' | 'file'; caminho: string; relativo?: string }>;
  fileContentCache: Record<string, string>;
  activeFilePath: string;
  activeContent: string;
  remoteStats?: WorkspaceStatsSnapshot | null;
  graphifyStats?: WorkspaceGraphifyBadge | null;
  graphifyLoading?: boolean;
  loading: boolean;
  syncingLive: boolean;
  lastAssistantMessage?: { content: string; model?: string; toolSteps?: ToolTraceStep[] } | null;
  onRefresh: () => void;
  onRefreshGraphify?: () => void;
  onOpenFile?: (path: string) => void;
}

const EXT_LANG_MAP: Record<string, string> = {
  html: 'HTML',
  htm: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  js: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  jsx: 'React JSX',
  ts: 'TypeScript',
  tsx: 'React TSX',
  py: 'Python',
  json: 'JSON',
  md: 'Markdown',
  sql: 'SQL',
  sh: 'Shell',
  ps1: 'PowerShell',
  go: 'Go',
  rs: 'Rust',
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

function formatNumber(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString('pt-BR');
}

function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r\n|\r|\n/).length;
}

export const CodeWorkspaceStatsBar: React.FC<CodeWorkspaceStatsBarProps> = ({
  workspaceRoot,
  projectLabel,
  hostFiles,
  fileContentCache,
  activeFilePath,
  activeContent,
  remoteStats,
  graphifyStats,
  graphifyLoading,
  loading,
  syncingLive,
  lastAssistantMessage,
  onRefresh,
  onRefreshGraphify,
  onOpenFile,
}) => {
  const [showLog, setShowLog] = useState(false);

  const localStats = useMemo<WorkspaceStatsSnapshot>(() => {
    let folders = 0;
    let files = 0;
    let lines = 0;
    let bytes = 0;
    const langCounts = new Map<string, number>();
    const countedPaths = new Set<string>();

    for (const item of hostFiles) {
      if (isNoiseWorkspaceEntry(item.relativo || item.caminho)) continue;
      if (item.tipo === 'dir') {
        folders++;
      } else {
        files++;
        const ext = (item.caminho.split('.').pop() || '').toLowerCase();
        const lang = EXT_LANG_MAP[ext];
        if (lang) langCounts.set(lang, (langCounts.get(lang) || 0) + 1);
        const cached = fileContentCache[item.caminho];
        if (typeof cached === 'string') {
          countedPaths.add(item.caminho);
          lines += countLines(cached);
          bytes += new TextEncoder().encode(cached).length;
        }
      }
    }

    if (activeFilePath && activeContent && !countedPaths.has(activeFilePath)) {
      lines += countLines(activeContent);
      bytes += new TextEncoder().encode(activeContent).length;
    }

    let topLanguage = '—';
    let bestCount = 0;
    for (const [lang, cnt] of langCounts.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt;
        topLanguage = lang;
      }
    }

    return { folders, files, lines, bytes, topLanguage, exact: false };
  }, [hostFiles, fileContentCache, activeFilePath, activeContent]);

  const stats = remoteStats && (remoteStats.files > 0 || localStats.files === 0) ? remoteStats : localStats;
  const topLangLabel = stats.topLanguage !== '—' ? stats.topLanguage : localStats.topLanguage;

  const hasLastOutput = Boolean(
    lastAssistantMessage?.content &&
      (lastAssistantMessage.content.trim().length > 0 || (lastAssistantMessage.toolSteps || []).length > 0)
  );

  return (
    <div className="rounded-xl border border-sky-500/20 bg-[#05080C] overflow-hidden">
      {projectLabel && (
        <div className="px-3 py-1.5 border-b border-sky-500/15 bg-[#070C14] flex items-center justify-between gap-2 text-[10px] font-mono">
          <span className="text-slate-400 flex items-center gap-1.5 min-w-0">
            <Folder className="w-3 h-3 text-sky-400 shrink-0" />
            <span>Projeto ativo:</span>
            <span className="text-sky-200 font-semibold truncate">{projectLabel}</span>
          </span>
          <span className="text-slate-500 shrink-0">Backups/caches excluídos</span>
        </div>
      )}
      <div className="p-2.5 sm:p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 flex-1 min-w-0">
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#090F17] border border-sky-500/15">
            <Folder className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="min-w-0 leading-tight">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Pastas</div>
              <div className="text-sm font-mono font-semibold text-slate-100">{formatNumber(stats.folders)}</div>
            </div>
          </div>

          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#090F17] border border-sky-500/15">
            <FileCode className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0 leading-tight">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Arquivos</div>
              <div className="text-sm font-mono font-semibold text-slate-100">{formatNumber(stats.files)}</div>
            </div>
          </div>

          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#090F17] border border-sky-500/15">
            <Code2 className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0 leading-tight">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Linhas</div>
              <div className="text-sm font-mono font-semibold text-slate-100">
                {stats.lines > 0 ? formatNumber(stats.lines) : '—'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#090F17] border border-sky-500/15">
            <HardDrive className="w-4 h-4 text-violet-400 shrink-0" />
            <div className="min-w-0 leading-tight">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Tamanho</div>
              <div className="text-sm font-mono font-semibold text-slate-100">
                {stats.bytes > 0 ? formatBytes(stats.bytes) : '0 KB'}
              </div>
            </div>
          </div>

          <div className="col-span-2 sm:col-span-1 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#090F17] border border-sky-500/15">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                syncingLive
                  ? 'bg-sky-400 animate-pulse shadow-[0_0_8px_rgba(56,189,248,0.85)]'
                  : 'bg-emerald-400/80'
              }`}
            />
            <div className="min-w-0 leading-tight">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Principal</div>
              <div className="text-xs font-mono font-semibold text-sky-200 truncate">{topLangLabel}</div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {onRefreshGraphify && (
            <button
              type="button"
              onClick={onRefreshGraphify}
              disabled={graphifyLoading}
              title={
                graphifyStats
                  ? `Grafo Graphify (${graphifyStats.mode === 'cli' ? 'AST CLI' : 'estrutural'}) · ${graphifyStats.nodeCount} nós, ${graphifyStats.edgeCount} relações · clique para reindexar`
                  : 'Gerar grafo de conhecimento Graphify do workspace'
              }
              className="min-h-[34px] px-2.5 rounded-lg border border-violet-500/30 bg-violet-500/10 hover:border-violet-400/60 disabled:opacity-50 text-[11px] font-mono text-violet-200 inline-flex items-center gap-1.5 transition-colors"
            >
              <Network className={`w-3.5 h-3.5 text-violet-300 ${graphifyLoading ? 'animate-pulse' : ''}`} />
              <span>
                {graphifyLoading
                  ? 'Indexando...'
                  : graphifyStats
                    ? `Graphify · ${graphifyStats.nodeCount}`
                    : 'Graphify'}
              </span>
            </button>
          )}
          {hasLastOutput && (
            <button
              type="button"
              onClick={() => setShowLog((v) => !v)}
              className="min-h-[34px] px-2.5 rounded-lg border border-sky-500/25 bg-[#090F17] hover:border-sky-400/50 text-[11px] font-mono text-sky-200 inline-flex items-center gap-1.5 transition-colors"
            >
              <Terminal className="w-3.5 h-3.5 text-sky-400" />
              <span>Última execução</span>
              {showLog ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title={`Sincronizar arquivos e métricas em ${workspaceRoot}`}
            className="min-h-[34px] px-2.5 rounded-lg border border-sky-500/25 bg-[#090F17] hover:border-sky-400/50 disabled:opacity-50 text-[11px] font-mono text-slate-200 inline-flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${loading || syncingLive ? 'animate-spin' : ''}`} />
            <span>{syncingLive ? 'Sincronizando...' : 'Atualizar'}</span>
          </button>
        </div>
      </div>

      {showLog && hasLastOutput && lastAssistantMessage && (
        <div className="border-t border-sky-500/15 bg-[#070C14] p-3 space-y-2 max-h-[240px] overflow-y-auto">
          <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
            <span>OpenCode · {lastAssistantMessage.model || 'Build'}</span>
            <span>{(lastAssistantMessage.toolSteps || []).length} ferramenta(s)</span>
          </div>
          {(lastAssistantMessage.toolSteps || []).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {(lastAssistantMessage.toolSteps || []).map((step) => {
                const candidatePath =
                  typeof step.args?.path === 'string'
                    ? step.args.path
                    : typeof step.args?.filePath === 'string'
                      ? step.args.filePath
                      : '';
                return (
                  <button
                    key={step.id}
                    type="button"
                    disabled={!candidatePath || !onOpenFile}
                    onClick={() => candidatePath && onOpenFile?.(candidatePath)}
                    className={`px-2 py-0.5 rounded border text-[10px] font-mono ${
                      step.status === 'error'
                        ? 'border-red-500/35 bg-red-500/10 text-red-300'
                        : 'border-sky-500/25 bg-sky-500/10 text-sky-200'
                    } ${candidatePath && onOpenFile ? 'hover:border-sky-400 cursor-pointer' : 'cursor-default'}`}
                    title={step.output || step.name}
                  >
                    {step.name}
                    {candidatePath ? `: ${candidatePath.split(/[\\/]/).pop()}` : ''}
                  </button>
                );
              })}
            </div>
          )}
          <div className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
            {lastAssistantMessage.content}
          </div>
        </div>
      )}
    </div>
  );
};
