import React from 'react';
import { Code2, Sparkles } from 'lucide-react';
import { api } from '../../lib/api';

export interface GambiarraModelOption {
  id: string;
  providerID: string;
  name: string;
}

export interface CodeEngineHeaderBarProps {
  sessionId: string;
  sessionName: string;
  codeEngine: 'a30' | 'opencode';
  selectedModel: string;
  gambiarraModels: GambiarraModelOption[];
  openCodeModelCount: number;
  onSelectModel: (modelId: string) => void;
  onChangeEngine: (engine: 'a30' | 'opencode') => void;
  onOpenCodeStatus: (
    workspaceRoot: string,
    modelCount: number,
    transport?: 'local' | 'remote-gambiarra',
    uiUrl?: string
  ) => void;
  onStatusMessage: (message: string) => void;
}

export function buildOpenCodeUiUrl(
  workspaceRoot: string,
  uiPort?: number,
  uiAccessToken?: string
): string {
  if (!uiPort || !uiAccessToken) return '';
  return `${window.location.protocol}//${window.location.hostname}:${uiPort}/?directory=${encodeURIComponent(
    workspaceRoot
  )}&token=${encodeURIComponent(uiAccessToken)}`;
}

export const CodeEngineHeaderBar: React.FC<CodeEngineHeaderBarProps> = ({
  sessionId,
  sessionName,
  codeEngine,
  selectedModel,
  gambiarraModels,
  openCodeModelCount,
  onSelectModel,
  onChangeEngine,
  onOpenCodeStatus,
  onStatusMessage,
}) => {
  const handleSelectA30 = () => {
    onChangeEngine('a30');
    onStatusMessage('Motor A30 + Gambiarra ativado (leitura, escrita, shell e tool-calls).');
  };

  const handleSelectOpenCode = async () => {
    onChangeEngine('opencode');
    onStatusMessage('Conectando ao painel oficial OpenCode...');
    try {
      const response = await api.getOpenCodeStatus(sessionId, sessionName);
      const modelCount = (response.status.providers || []).reduce(
        (total, provider) => total + provider.models.length,
        0
      );
      const effectiveCount = modelCount > 0 ? modelCount : gambiarraModels.length;
      const uiUrl = buildOpenCodeUiUrl(
        response.status.workspaceRoot,
        response.uiPort,
        response.uiAccessToken
      );
      onOpenCodeStatus(response.status.workspaceRoot, effectiveCount, response.status.transport, uiUrl);
      const originLabel =
        response.status.transport === 'remote-gambiarra' ? 'PC Windows · GambiarraFree' : 'local';
      onStatusMessage(
        effectiveCount > 0
          ? `OpenCode conectado (${originLabel}) · ${effectiveCount} modelos disponíveis.`
          : 'Painel OpenCode carregado. Configure um provedor em OpenCode Auth ou conecte seu PC Windows.'
      );
    } catch (error) {
      if (gambiarraModels.length > 0) {
        onOpenCodeStatus('', gambiarraModels.length, 'remote-gambiarra', '');
        onStatusMessage(`OpenCode usando catálogo GambiarraFree (${gambiarraModels.length} modelos).`);
      } else {
        onStatusMessage(`OpenCode indisponível: ${(error as Error).message}`);
      }
    }
  };

  const effectiveModelCount = openCodeModelCount > 0 ? openCodeModelCount : gambiarraModels.length;

  return (
    <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
      <div
        role="tablist"
        aria-label="Motor criador de código"
        className="flex items-center gap-1 rounded-lg border border-sky-500/25 bg-[#05080C] p-1 shrink-0"
      >
        <button
          type="button"
          role="tab"
          aria-selected={codeEngine === 'a30'}
          onClick={handleSelectA30}
          className={`min-h-[32px] px-3 rounded-md text-[11px] font-mono font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
            codeEngine === 'a30'
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
              : 'text-slate-400 hover:text-slate-200 border border-transparent'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>A30</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={codeEngine === 'opencode'}
          onClick={() => void handleSelectOpenCode()}
          className={`min-h-[32px] px-3 rounded-md text-[11px] font-mono font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
            codeEngine === 'opencode'
              ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50 shadow-[0_0_12px_rgba(56,189,248,0.2)]'
              : 'text-sky-300/80 hover:text-sky-200 border border-transparent'
          }`}
        >
          <Code2 className="w-3.5 h-3.5" />
          <span>OPENCODE</span>
        </button>
      </div>

      {codeEngine === 'opencode' && (
        <span className="px-2 py-1 rounded-md border border-sky-500/30 bg-sky-500/10 text-[10px] font-mono text-sky-300 whitespace-nowrap">
          {effectiveModelCount > 0 ? `${effectiveModelCount} MODELOS OPENCODE` : 'SEM MODELOS · CONECTE HOST'}
        </span>
      )}


    </div>
  );
};
