import React, { useState } from 'react';
import { SuperAgentInlineDrawer } from './SuperAgentInlineDrawer';
import {
  Activity,
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileDiff,
  FileSearch,
  FlaskConical,
  KeyRound,
  Laptop,
  Link2,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Terminal,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { analyzeHostServerLog, type HostLogDiagnosisReport } from '../lib/hostDiagnosis';
import {
  HOST_LAUNCHER_PY,
  HOST_SERVER_SCRIPT_V24,
  HOST_SERVER_VERSION,
  HOST_STACK_SCRIPT_SH,
  HOST_STARTUP_SCRIPT_SH,
  HOST_WINDOWS_BAT,
  HOST_WINDOWS_PS1,
} from '../lib/hostScriptTemplate';
import {
  buildClientPosixOneLiner,
  buildClientPowerShellOneLiner,
} from '../lib/hostBootstrapClient';
import { OS_KIT_CATALOG } from '../lib/osKitTemplates';
import type { HostLogSandboxHealProposal } from '../lib/selfHealing';
import { useSessionPersistedState } from '../lib/useSessionState';
import type {
  HostStatus,
  SessionStatus,
  Signal9AutopsyResponse,
  TabDispatchOrder,
} from '../types/a30';
import { DynamicNextStepsBar, type NextStepActionItem } from './DynamicNextStepsBar';

interface HostConnectionViewProps {
  sessionStatus: SessionStatus | null;
  hostStatus: HostStatus;
  onSessionUpdated: (status: SessionStatus) => void;
  onRefreshHost: () => Promise<HostStatus | void>;
  pendingDispatch?: TabDispatchOrder | null;
  onConsumeDispatch?: (id: string) => void;
}

export const HostConnectionView: React.FC<HostConnectionViewProps> = ({
  sessionStatus,
  hostStatus,
  onSessionUpdated,
  onRefreshHost,
  pendingDispatch,
  onConsumeDispatch,
}) => {
  const [hostUrl, setHostUrl] = useState(sessionStatus?.hostUrlMasked || '');
  const [hostToken, setHostToken] = useState('');
  const [nvidiaApiKey, setNvidiaApiKey] = useState('');
  const [coarenaApiKey, setCoarenaApiKey] = useState('');
  const [vncUrl, setVncUrl] = useState(sessionStatus?.vncUrl || '');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);
  const [activeScriptTab, setActiveScriptTab] = useState<
    'launcher' | 'bat' | 'ps1' | 'boot' | 'stack' | 'server'
  >('launcher');
  const [osGuideTab, setOsGuideTab] = useState<'windows' | 'posix' | 'termux'>('windows');
  const osGuideManualRef = React.useRef(false);
  const [installerNotice, setInstallerNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copyingOneLiner, setCopyingOneLiner] = useState<'posix' | 'windows' | 'url_posix' | 'url_windows' | null>(null);
  const [copiedKitCmd, setCopiedKitCmd] = useState<string | null>(null);
  const [downloadingZip, setDownloadingZip] = useState<string | null>(null);
  const [downloadProgressPct, setDownloadProgressPct] = useState<number | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [upgradingAll, setUpgradingAll] = useState(false);
  const [upgradeNotice, setUpgradeNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [sig9Loading, setSig9Loading] = useState(false);
  const [sig9Shielding, setSig9Shielding] = useState(false);
  const [sig9Report, setSig9Report] = useState<Signal9AutopsyResponse | null>(null);
  const [sig9Notice, setSig9Notice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagReport, setDiagReport] = useState<HostLogDiagnosisReport | null>(null);
  const [diagLogTail, setDiagLogTail] = useState('');
  const [diagManualInput, setDiagManualInput] = useState('');
  const [diagError, setDiagError] = useState('');
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const [sandboxApplying, setSandboxApplying] = useState(false);
  const [rotatingLog, setRotatingLog] = useState(false);
  const [sandboxProposal, setSandboxProposal] = useState<HostLogSandboxHealProposal | null>(null);
  const [sandboxApplyNotice, setSandboxApplyNotice] = useState('');
  const [restartAfterHeal, setRestartAfterHeal] = useState(true);
  const [deployTargetDir, setDeployTargetDir] = useSessionPersistedState<string>(
    'a30_host_app_dir',
    '~/a30-command-app'
  );
  const [deployRestartWeb, setDeployRestartWeb] = useState(true);
  const [deployPortMode, setDeployPortMode] = useState<'auto' | '4173' | '3000'>('auto');
  const [deployingApp, setDeployingApp] = useState(false);
  const [deployResult, setDeployResult] = useState<{
    type: 'ok' | 'err';
    text: string;
    details?: string;
    restarted?: boolean;
  } | null>(null);
  const [painelOrderBanner, setPainelOrderBanner] = useState<TabDispatchOrder | null>(null);

  React.useEffect(() => {
    if (sessionStatus?.hostUrlMasked) {
      setHostUrl((prev) => prev || sessionStatus.hostUrlMasked);
    }
    if (sessionStatus?.vncUrl) {
      setVncUrl((prev) => prev || sessionStatus.vncUrl);
    }
  }, [sessionStatus?.hostUrlMasked, sessionStatus?.vncUrl]);

  React.useEffect(() => {
    if (osGuideManualRef.current || !hostStatus.hostProfile) return;
    const osType = String(hostStatus.hostProfile.osType || '').toLowerCase();
    if (osType === 'windows') {
      setOsGuideTab('windows');
    } else if (hostStatus.hostProfile.isTermux || osType.startsWith('android')) {
      setOsGuideTab('termux');
    } else {
      setOsGuideTab('posix');
    }
  }, [hostStatus.hostProfile]);

  const currentScriptContent =
    activeScriptTab === 'launcher'
      ? HOST_LAUNCHER_PY
      : activeScriptTab === 'bat'
        ? HOST_WINDOWS_BAT
        : activeScriptTab === 'ps1'
          ? HOST_WINDOWS_PS1
          : activeScriptTab === 'boot'
            ? HOST_STARTUP_SCRIPT_SH
            : activeScriptTab === 'stack'
              ? HOST_STACK_SCRIPT_SH
              : HOST_SERVER_SCRIPT_V24;

  const currentScriptFilename =
    activeScriptTab === 'launcher'
      ? 'iniciar_a30.py'
      : activeScriptTab === 'bat'
        ? 'subir_tudo_a30.bat'
        : activeScriptTab === 'ps1'
          ? 'subir_tudo_a30.ps1'
          : activeScriptTab === 'boot'
            ? 'start_a30.sh'
            : activeScriptTab === 'stack'
              ? 'subir_tudo_a30.sh'
              : `servidor_a30_v${HOST_SERVER_VERSION.split('.')[0]}.py`;

  const currentScriptExt =
    activeScriptTab === 'launcher' || activeScriptTab === 'server'
      ? '.py'
      : activeScriptTab === 'bat'
        ? '.bat'
        : activeScriptTab === 'ps1'
          ? '.ps1'
          : '.sh';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await api.configureSession({
        hostUrl: hostUrl.trim() || undefined,
        hostToken: hostToken.trim() || undefined,
        nvidiaApiKey: nvidiaApiKey.trim() || undefined,
        coarenaApiKey: coarenaApiKey.trim() || undefined,
        vncUrl: vncUrl.trim() || undefined,
      });
      onSessionUpdated(updated);
      setHostToken('');
      setNvidiaApiKey('');
      setCoarenaApiKey('');
      const refreshed = await onRefreshHost();
      if (updated.hostConfigured && refreshed && !refreshed.online) {
        setFeedback({
          type: 'err',
          text:
            refreshed.error ||
            'URL salva, mas o hospedeiro respondeu OFFLINE. Confira se você colou a URL da API (:8000) e não a do App Web (:4173).',
        });
      } else {
        setFeedback({
          type: 'ok',
          text: 'Conectado e salvo com persistência criptografada (30 dias): URL e chaves NVIDIA/Coarena continuam ativas mesmo ao atualizar o navegador.',
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao salvar configuração.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    await api.clearSession();
    const fresh = await api.getSessionStatus();
    onSessionUpdated(fresh);
    setHostUrl(fresh.hostUrlMasked || '');
    setVncUrl(fresh.vncUrl || '');
    setFeedback({ type: 'ok', text: 'Credenciais desta sessão removidas da memória.' });
  };

  const handleCopyScript = async () => {
    await navigator.clipboard.writeText(currentScriptContent);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2000);
  };

  const handleCopyKitCommand = async (key: string, cmd: string) => {
    await navigator.clipboard.writeText(cmd);
    setCopiedKitCmd(key);
    window.setTimeout(() => {
      setCopiedKitCmd((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleDownloadZip = async (routePath: string, filename: string) => {
    if (downloadingZip) return;
    setDownloadingZip(filename);
    setDownloadProgressPct(0);
    setDownloadError(null);
    try {
      const res = await fetch(routePath, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`Servidor respondeu HTTP ${res.status}`);
      }
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (ctype.includes('text/html')) {
        throw new Error('O proxy retornou HTML em vez do arquivo ZIP. Recarregue a página e tente novamente.');
      }

      const contentLength = Number(res.headers.get('content-length') || 0);
      let blob: Blob;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks: BlobPart[] = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            if (contentLength > 0) {
              setDownloadProgressPct(Math.min(99, Math.round((received / contentLength) * 100)));
            }
          }
        }
        blob = new Blob(chunks, { type: 'application/zip' });
      } else {
        blob = await res.blob();
      }

      if (blob.size < 4) {
        throw new Error('Arquivo ZIP vazio recebido do servidor.');
      }
      const headerBytes = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
      if (headerBytes[0] !== 0x50 || headerBytes[1] !== 0x4b) {
        throw new Error('O servidor não retornou um ZIP válido (cabeçalho inválido).');
      }

      setDownloadProgressPct(100);
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.setTimeout(() => {
        a.remove();
        window.URL.revokeObjectURL(blobUrl);
      }, 2000);
    } catch (err) {
      setDownloadError(
        err instanceof Error ? `Erro ao baixar ${filename}: ${err.message}` : `Falha ao baixar ${filename}.`
      );
    } finally {
      setDownloadingZip(null);
      setDownloadProgressPct(null);
    }
  };

  const handleCopyOfflineOneLiner = async (target: 'posix' | 'windows') => {
    if (copyingOneLiner) return;
    setCopyingOneLiner(target);
    setInstallerNotice(null);
    try {
      const cmd =
        target === 'windows'
          ? await buildClientPowerShellOneLiner()
          : await buildClientPosixOneLiner();
      await navigator.clipboard.writeText(cmd);
      setInstallerNotice({
        type: 'ok',
        text:
          target === 'windows'
            ? 'Instalador Windows copiado! Cole no PowerShell e pressione Enter para gravar todos os 7 scripts em $HOME.'
            : 'Instalador POSIX copiado! Cole no Termux / Linux / macOS e pressione Enter para gravar todos os 7 scripts em ~.',
      });
    } catch (err) {
      setInstallerNotice({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Falha ao copiar instalador; use o download de a30-scripts.zip.',
      });
    } finally {
      setCopyingOneLiner(null);
    }
  };

  const handleCopyUrlOneLiner = async (target: 'posix' | 'windows') => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const cmd =
      target === 'windows'
        ? `irm "${origin}/a30-install.ps1" | iex`
        : `curl -fsSL "${origin}/a30-install.sh" | bash`;
    setCopyingOneLiner(target === 'windows' ? 'url_windows' : 'url_posix');
    try {
      await navigator.clipboard.writeText(cmd);
      setInstallerNotice({
        type: 'ok',
        text:
          target === 'windows'
            ? 'Comando URL PowerShell copiado (funciona em URLs públicas/locais/túnel).'
            : 'Comando curl | bash copiado (funciona em URLs públicas/locais/túnel).',
      });
    } finally {
      window.setTimeout(() => setCopyingOneLiner(null), 1500);
    }
  };

  const handleDownloadScript = () => {
    const mime =
      activeScriptTab === 'boot' || activeScriptTab === 'stack'
        ? 'text/x-shellscript;charset=utf-8'
        : activeScriptTab === 'launcher' || activeScriptTab === 'server'
          ? 'text/x-python;charset=utf-8'
          : 'text/plain;charset=utf-8';
    const blob = new Blob([currentScriptContent], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = currentScriptFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadSignal9Status = async () => {
    if (sig9Loading) return;
    setSig9Loading(true);
    setSig9Notice(null);
    try {
      const res = await api.getSignal9Status();
      setSig9Report(res);
    } catch (err) {
      setSig9Notice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao diagnosticar Signal 9.',
      });
    } finally {
      setSig9Loading(false);
    }
  };

  const handleApplySignal9Shield = async () => {
    if (sig9Shielding || !hostStatus.online) return;
    setSig9Shielding(true);
    setSig9Notice(null);
    try {
      const res = await api.applySignal9Shield(true);
      setSig9Notice({
        type: res.status === 'erro' ? 'err' : 'ok',
        text:
          res.saida ||
          (res.acoes?.length
            ? res.acoes.join(' · ')
            : 'Blindagem Root anti-Signal 9 aplicada com sucesso.'),
      });
      await handleLoadSignal9Status();
    } catch (err) {
      setSig9Notice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao aplicar blindagem Signal 9.',
      });
    } finally {
      setSig9Shielding(false);
    }
  };

  const handleSendAllScriptsToHost = async () => {
    if (upgradingAll || !hostStatus.online) return;
    setUpgradingAll(true);
    setFeedback(null);
    setUpgradeNotice(null);
    try {
      const r = await api.upgradeHostScript();
      const profileOsType = String(hostStatus.hostProfile?.osType || '').toLowerCase();
      const restartCmd =
        profileOsType === 'windows'
          ? 'python %USERPROFILE%\\iniciar_a30.py'
          : hostStatus.hostProfile?.isTermux || profileOsType.startsWith('android')
            ? 'bash ~/subir_tudo_a30.sh'
            : 'python3 ~/iniciar_a30.py';
      const msg = r.restarted
        ? r.message
        : `${r.message} Reinicie no hospedeiro com: ${restartCmd}`;
      setUpgradeNotice({ type: 'ok', text: msg });
      setFeedback({ type: 'ok', text: msg });
      if (r.restarted) {
        window.setTimeout(() => {
          void onRefreshHost();
        }, 2500);
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Falha ao enviar scripts para o hospedeiro.';
      setUpgradeNotice({ type: 'err', text: errMsg });
      setFeedback({ type: 'err', text: errMsg });
    } finally {
      setUpgradingAll(false);
    }
  };

  const handleRunLogDiagnosis = async () => {
    setDiagLoading(true);
    setDiagError('');
    try {
      const res = await api.getHostDiagnosis();
      setDiagReport(res.report);
      if (res.logTail) setDiagLogTail(res.logTail);
      if (res.hostFetchError) setDiagError(res.hostFetchError);
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : 'Falha ao consultar log no hospedeiro.');
    } finally {
      setDiagLoading(false);
    }
  };

  const handleAnalyzeManualLog = () => {
    if (!diagManualInput.trim()) return;
    setDiagError('');
    setDiagReport(analyzeHostServerLog(diagManualInput, diagManualInput));
  };

  const handleRunSandboxHeal = async () => {
    setSandboxLoading(true);
    setDiagError('');
    setSandboxApplyNotice('');
    try {
      const res = await api.sandboxHealHostLog({
        rawLog: diagManualInput.trim() || diagLogTail || undefined,
      });
      setSandboxProposal(res.proposal);
    } catch (err) {
      setDiagError(
        err instanceof Error ? err.message : 'Falha ao executar análise cirúrgica em sandbox.'
      );
    } finally {
      setSandboxLoading(false);
    }
  };

  const handleApplySandboxHeal = async () => {
    if (!sandboxProposal || sandboxApplying) return;
    setSandboxApplying(true);
    setDiagError('');
    try {
      const res = await api.applyHostSandboxHeal({
        targetFilePath: sandboxProposal.targetFilePath,
        proposedCode: sandboxProposal.proposedCode,
        backupPath: sandboxProposal.backupPath,
        restartAfter: restartAfterHeal,
      });
      setSandboxApplyNotice(res.message);
      setSandboxProposal((prev) => (prev ? { ...prev, status: 'applied' } : null));
      if (res.restarted) {
        setTimeout(() => {
          void onRefreshHost();
        }, 2500);
      }
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : 'Falha ao aplicar correção no hospedeiro.');
    } finally {
      setSandboxApplying(false);
    }
  };

  const handleRotateServerLog = async () => {
    if (rotatingLog || !sessionStatus?.hostConfigured) return;
    setRotatingLog(true);
    setDiagError('');
    try {
      await api.rotateHostServerLog();
      setSandboxApplyNotice('Log antigo arquivado em ~/agente_a30/backups/ e ~/servidor_a30.log limpo.');
      await handleRunLogDiagnosis();
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : 'Falha ao arquivar log antigo.');
    } finally {
      setRotatingLog(false);
    }
  };

  const handleDeployAppToHost = async () => {
    if (deployingApp || !hostStatus.online) return;
    setDeployingApp(true);
    setDeployResult(null);
    try {
      const target = deployTargetDir.trim() || '~/a30-command-app';
      const parsedPort = deployPortMode === 'auto' ? 'auto' : Number(deployPortMode);
      const res = await api.deployAppToHost({
        targetDir: target,
        restartWebApp: deployRestartWeb,
        port: parsedPort,
      });
      setDeployResult({
        type: 'ok',
        text: res.message,
        details: res.output,
        restarted: res.restartedWebApp,
      });
    } catch (err) {
      setDeployResult({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao enviar app completo para o hospedeiro.',
      });
    } finally {
      setDeployingApp(false);
    }
  };

  const diagRef = React.useRef(handleRunLogDiagnosis);
  diagRef.current = handleRunLogDiagnosis;
  const deployRef = React.useRef(handleDeployAppToHost);
  deployRef.current = handleDeployAppToHost;
  const handledDispatchIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!pendingDispatch || handledDispatchIdRef.current === pendingDispatch.id) return;
    handledDispatchIdRef.current = pendingDispatch.id;
    onConsumeDispatch?.(pendingDispatch.id);
    setPainelOrderBanner(pendingDispatch);

    if (pendingDispatch.autoExecute && hostStatus.online) {
      const lower = pendingDispatch.instruction.toLowerCase();
      if (lower.includes('log') || lower.includes('diagn')) {
        void diagRef.current();
      } else if (lower.includes('atualizar app') || lower.includes('deploy')) {
        void deployRef.current();
      }
    }
  }, [pendingDispatch, onConsumeDispatch, hostStatus.online]);

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      <SuperAgentInlineDrawer mode="host" />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-mono uppercase tracking-[0.22em] text-emerald-400/80 mb-0.5">
            NET // TUNEL &amp; BRIDGE_HOST
          </div>
          <h1 className="text-xl sm:text-2xl font-display font-semibold text-slate-50">
            Conexão Multi-SO e Servidor Hospedeiro
          </h1>
          <p className="text-xs font-mono text-slate-400 mt-1">
            Foco igual em Windows, Linux, macOS e Android/Termux · 2 túneis automáticos + Telegram
          </p>
        </div>

        <DynamicNextStepsBar
          contextLabel={hostStatus.online ? 'Host Online' : 'Host Offline'}
          placement="bottom"
          align="right"
          disabled={saving || diagLoading || sandboxLoading || sandboxApplying || rotatingLog}
          suggestions={(() => {
            const actions: NextStepActionItem[] = [];
            if (!hostStatus.online) {
              actions.push({
                id: 'test-host',
                label: 'Testar conexão e reconectar túnel do hospedeiro',
                onSelect: () => {
                  void onRefreshHost();
                },
              });
              actions.push({
                id: 'copy-boot',
                label: 'Copiar inicializador universal (iniciar_a30.py)',
                onSelect: () => {
                  setActiveScriptTab('launcher');
                  void handleCopyScript();
                },
              });
            } else {
              actions.push({
                id: 'diag-log',
                label: diagReport ? 'Reanalisar ~/servidor_a30.log agora' : 'Diagnosticar ~/servidor_a30.log no hospedeiro',
                onSelect: () => void handleRunLogDiagnosis(),
              });
            }

            if ((diagReport && !diagReport.healthy) || diagManualInput.trim()) {
              if (!sandboxProposal) {
                actions.push({
                  id: 'run-sandbox',
                  label: 'Testar Correção Cirúrgica no Sandbox (com backup)',
                  onSelect: () => void handleRunSandboxHeal(),
                });
              }
            }

            if (sandboxProposal && sandboxProposal.status !== 'applied') {
              actions.push({
                id: 'apply-sandbox',
                label: 'Aprovar e aplicar correção cirúrgica no hospedeiro',
                onSelect: () => void handleApplySandboxHeal(),
              });
            }

            if (hostStatus.online && diagReport && diagReport.totalLines > 80) {
              actions.push({
                id: 'rotate-log',
                label: 'Arquivar log antigo e limpar ~/servidor_a30.log',
                onSelect: () => void handleRotateServerLog(),
              });
            }

            return actions.slice(0, 4);
          })()}
        />
      </div>

      {painelOrderBanner && (
        <div className="rounded-xl border border-emerald-500/35 bg-[#05080C] p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-[0_0_20px_rgba(16,185,129,0.08)]">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-[11px] font-mono font-semibold text-emerald-300">
              PONTE_PAINEL // ORDEM RECEBIDA
            </div>
            <p className="text-xs font-mono text-slate-200 break-words">
              {painelOrderBanner.instruction}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hostStatus.online && (
              <>
                <button
                  type="button"
                  onClick={() => void handleDeployAppToHost()}
                  disabled={deployingApp}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-mono font-semibold"
                >
                  Atualizar App
                </button>
                <button
                  type="button"
                  onClick={() => void handleRunLogDiagnosis()}
                  disabled={diagLoading}
                  className="px-3 py-1.5 rounded-lg border border-emerald-500/35 bg-[#080D12] hover:border-emerald-400 text-emerald-200 text-[11px] font-mono"
                >
                  Analisar Log
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setPainelOrderBanner(null)}
              className="px-2 py-1.5 rounded-lg border border-emerald-500/20 text-[11px] font-mono text-slate-400 hover:text-emerald-200"
            >
              Dispensar
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Connection Configuration Form */}
        <section className="lg:col-span-5 min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-4 sm:p-5 space-y-5 shadow-[0_0_24px_rgba(0,0,0,0.65)]">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-emerald-500/15">
            <div className="flex items-center gap-2.5">
              <Link2 className="w-5 h-5 text-emerald-400" />
              <h2 className="text-xs sm:text-sm font-mono font-semibold text-emerald-100">
                AUTH // CREDENCIAIS
              </h2>
            </div>
            <span
              className={`text-xs font-mono font-medium ${
                hostStatus.online ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              {hostStatus.online
                ? `ONLINE · v${hostStatus.versao || HOST_SERVER_VERSION}${hostStatus.websocket ? ' · WS' : ''}`
                : 'OFFLINE'}
            </span>
          </div>

          {/* Active Environment Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[#05080C] border border-emerald-500/15">
              <div className="text-[11px] font-mono text-emerald-400/75 mb-1">NVIDIA_API</div>
              <div className="font-mono font-medium text-slate-100">
                {sessionStatus?.hasNvidiaKey ? 'ARMED' : 'NO_KEY'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#05080C] border border-emerald-500/15">
              <div className="text-[11px] font-mono text-emerald-400/75 mb-1">COARENA_API</div>
              <div className="font-mono font-medium text-slate-100">
                {sessionStatus?.hasCoarenaKey ? 'ARMED' : 'NO_KEY'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#05080C] border border-emerald-500/15">
              <div className="text-[11px] font-mono text-emerald-400/75 mb-1">HOST_TARGET</div>
              <div className="font-medium text-slate-100 truncate">
                {sessionStatus?.hostConfigured
                  ? sessionStatus.hostUrlMasked
                  : 'Não configurado'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#05080C] border border-emerald-500/15">
              <div className="text-[11px] font-mono text-emerald-400/75 mb-1">SISTEMA_HOST</div>
              <div className="font-mono font-medium text-slate-100 truncate">
                {hostStatus.online
                  ? hostStatus.hostProfile?.platformLabel || 'Online'
                  : 'Offline'}
              </div>
            </div>
          </div>

          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-slate-400" />
                <span>URL do Túnel da API do Hospedeiro (porta :8000)</span>
              </label>
              <input
                type="url"
                value={hostUrl}
                onChange={(e) => setHostUrl(e.target.value)}
                placeholder="https://seu-tunel-api.trycloudflare.com"
                className="w-full min-h-[44px] px-3.5 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs sm:text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
              />
              <p className="text-[11px] text-slate-400 leading-snug">
                Cole aqui a URL <strong className="text-emerald-300">API Hospedeiro (:8000)</strong>. A URL <strong className="text-sky-300">App Web (:4173)</strong> serve para abrir este painel direto no navegador (atualize-a abaixo em <span className="font-mono text-emerald-300">DEPLOY_DIRETO</span>).
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                <span>Chave da API NVIDIA (nvapi-...)</span>
              </label>
              <input
                type="password"
                value={nvidiaApiKey}
                onChange={(e) => setNvidiaApiKey(e.target.value)}
                placeholder={
                  sessionStatus?.hasNvidiaKey
                    ? '•••••••• (chave ativa no servidor)'
                    : 'nvapi-...'
                }
                className="w-full min-h-[44px] px-3.5 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs sm:text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                <span>Chave da API Coarena (coa_...)</span>
              </label>
              <input
                type="password"
                value={coarenaApiKey}
                onChange={(e) => setCoarenaApiKey(e.target.value)}
                placeholder={
                  sessionStatus?.hasCoarenaKey
                    ? '•••••••• (chave Coarena ativa no servidor)'
                    : 'coa_...'
                }
                className="w-full min-h-[44px] px-3.5 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs sm:text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-slate-400" />
                <span>URL do noVNC (opcional, para CAPTCHA manual)</span>
              </label>
              <input
                type="url"
                value={vncUrl}
                onChange={(e) => setVncUrl(e.target.value)}
                placeholder="https://vnc.seudominio.org/vnc.html?autoconnect=true"
                className="w-full min-h-[44px] px-3.5 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs sm:text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
              />
            </div>

            {feedback && (
              <div
                className={`p-3 rounded-lg text-xs border ${
                  feedback.type === 'ok'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-red-500/10 border-red-500/30 text-red-300'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2"
              >
                <RefreshCw className={`w-4 h-4 ${saving ? 'animate-spin' : ''}`} />
                <span>{saving ? 'Conectando...' : 'Salvar e Testar'}</span>
              </button>
              <button
                type="button"
                onClick={handleClear}
                className="min-h-[44px] px-3.5 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/40 text-xs text-slate-300 flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>Limpar</span>
              </button>
            </div>
          </form>
        </section>

        {/* Host Server Setup Guide & Host Script */}
        <section className="lg:col-span-7 min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-4 sm:p-5 space-y-4 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-emerald-500/15">
            <div>
              <h2 className="text-xs sm:text-sm font-mono font-semibold text-emerald-100">
                HYBRID_HOST // v{HOST_SERVER_VERSION} · Multi-SO (Win · Linux · Mac · Termux)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                FastAPI + WS v{HOST_SERVER_VERSION}, detecção automática de Windows/Linux/macOS/Termux, SQLite WAL, frames JPEG e 2 túneis Cloudflare
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {hostStatus.online && (
                <button
                  type="button"
                  disabled={upgradingAll}
                  onClick={() => void handleSendAllScriptsToHost()}
                  className="min-h-[40px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Server className={`w-3.5 h-3.5 ${upgradingAll ? 'animate-pulse' : ''}`} />
                  <span>{upgradingAll ? 'Enviando Tudo...' : 'Enviar Tudo para o Hospedeiro'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyScript}
                className="min-h-[40px] px-3 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/40 text-xs text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {copiedScript ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedScript ? 'Copiado' : 'Copiar Script'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadScript}
                className="min-h-[40px] px-3.5 rounded-lg bg-slate-100 hover:bg-white text-slate-950 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar {currentScriptExt}</span>
              </button>
              <button
                type="button"
                disabled={downloadingZip === 'a30-scripts.zip'}
                onClick={() => void handleDownloadZip('/api/download/scripts.zip', 'a30-scripts.zip')}
                className="min-h-[40px] px-3.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-50 text-sky-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{downloadingZip === 'a30-scripts.zip' ? 'Baixando...' : 'Baixar Scripts (.zip)'}</span>
              </button>
              <button
                type="button"
                disabled={downloadingZip === 'a30-command-app.zip'}
                onClick={() => void handleDownloadZip('/api/download/command-app.zip', 'a30-command-app.zip')}
                className="min-h-[40px] px-3.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{downloadingZip === 'a30-command-app.zip' ? 'Baixando...' : 'Baixar App (.zip)'}</span>
              </button>
            </div>
          </div>

          {upgradeNotice && (
            <div
              className={`p-3 rounded-lg border text-xs font-mono ${
                upgradeNotice.type === 'ok'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              }`}
            >
              {upgradeNotice.text}
            </div>
          )}

          {/* Direct 1-Click App Deploy to Host */}
          <div className="rounded-lg border border-emerald-500/25 bg-[#05080C] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-mono font-semibold text-emerald-300">
                  DEPLOY_DIRETO // Enviar Atualização Completa para o Hospedeiro
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Compila <code className="font-mono text-emerald-300">dist/</code> limpo, substitui o build antigo sem cache e reinicia na porta ativa (<code className="font-mono text-slate-300">4173</code> ou <code className="font-mono text-slate-300">3000</code>) em Windows, Linux, macOS ou Termux.
                </p>
              </div>
              <button
                type="button"
                disabled={!hostStatus.online || deployingApp}
                onClick={() => void handleDeployAppToHost()}
                className="min-h-[38px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-mono font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Upload className={`w-3.5 h-3.5 ${deployingApp ? 'animate-bounce' : ''}`} />
                <span>{deployingApp ? 'ENVIANDO_APP...' : 'Atualizar App no Hospedeiro'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <label className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-300 w-full sm:w-auto min-w-0">
                <span className="shrink-0">Pasta no Hospedeiro:</span>
                <input
                  type="text"
                  value={deployTargetDir}
                  onChange={(e) => setDeployTargetDir(e.target.value)}
                  placeholder="~/a30-command-app"
                  className="h-8 px-2.5 rounded bg-[#080D12] border border-emerald-500/25 text-[11px] font-mono text-emerald-200 focus:outline-none focus:border-emerald-400 w-full sm:w-52 min-w-0"
                />
              </label>

              <label className="flex items-center gap-1.5 text-[11px] font-mono text-slate-300">
                <span className="shrink-0">Porta Web:</span>
                <select
                  value={deployPortMode}
                  onChange={(e) => setDeployPortMode(e.target.value as 'auto' | '4173' | '3000')}
                  className="h-8 px-2 rounded bg-[#080D12] border border-emerald-500/25 text-[11px] font-mono text-emerald-200 focus:outline-none focus:border-emerald-400"
                >
                  <option value="auto">Auto (porta ativa)</option>
                  <option value="4173">4173 (Túnel Stack)</option>
                  <option value="3000">3000 (Manual)</option>
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-[11px] font-mono text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deployRestartWeb}
                  onChange={(e) => setDeployRestartWeb(e.target.checked)}
                  className="rounded border-emerald-500/40 bg-[#080D12] text-emerald-500 focus:ring-emerald-500"
                />
                <span>Reiniciar App Web (modo produção)</span>
              </label>
            </div>

            {deployResult && (
              <div
                className={`p-2.5 rounded-lg border text-[11px] font-mono space-y-1.5 ${
                  deployResult.type === 'ok'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{deployResult.text}</span>
                  {deployResult.type === 'ok' && deployResult.restarted && (
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-semibold whitespace-nowrap shrink-0"
                    >
                      Recarregar Nova Versão
                    </button>
                  )}
                </div>
                {deployResult.details && (
                  <pre className="text-[10px] text-slate-400 max-h-24 overflow-auto whitespace-pre-wrap">
                    {deployResult.details}
                  </pre>
                )}
              </div>
            )}
          </div>

          {/* 4 OS-Specific Complete ZIP Kits (Scripts + Cleanup/Installer + Updated a30-command-app) */}
          <div className="rounded-lg border border-emerald-500/30 bg-[#05080C] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-mono font-semibold text-emerald-300">
                  KITS_COMPLETOS_POR_SO // 4 ZIPs (Scripts + Faxina + App Atualizado)
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  Cada ZIP já traz os scripts do seu sistema, o kit completo de limpeza/instalação de dependências (sem alterar{' '}
                  <code translate="no" className="notranslate font-mono text-slate-300">~/.a30_env</code>) e a pasta{' '}
                  <code translate="no" className="notranslate font-mono text-emerald-300">a30-command-app/</code> atualizada.
                </p>
              </div>
            </div>

            {downloadError && (
              <div className="p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-200 text-[11px] font-mono">
                {downloadError}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {OS_KIT_CATALOG.map((kit) => {
                const extractKey = `${kit.id}:extract`;
                const runKey = `${kit.id}:run`;
                const Icon =
                  kit.id === 'termux'
                    ? Smartphone
                    : kit.id === 'windows'
                      ? Laptop
                      : Terminal;
                const osBadge =
                  kit.id === 'termux'
                    ? 'TERMUX'
                    : kit.id === 'windows'
                      ? 'WINDOWS'
                      : kit.id === 'linux'
                        ? 'LINUX'
                        : 'MACOS';

                return (
                  <div
                    key={kit.id}
                    className="min-w-0 rounded-lg border border-emerald-500/20 bg-[#080D12] p-3 flex flex-col justify-between gap-2.5"
                  >
                    <div className="space-y-2.5 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Icon className="w-4 h-4 text-emerald-400 shrink-0" />
                          <span className="text-xs font-semibold text-slate-100 truncate">
                            {kit.label}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 shrink-0">
                          {osBadge}
                        </span>
                      </div>

                      <button
                        type="button"
                        disabled={downloadingZip !== null}
                        onClick={() => void handleDownloadZip(kit.routePath, kit.zipFilename)}
                        className="w-full min-h-[40px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2"
                      >
                        <Archive className="w-4 h-4 shrink-0" />
                        <span translate="no" className="notranslate">
                          {downloadingZip === kit.zipFilename
                            ? `Baixando ZIP... ${downloadProgressPct ?? 0}%`
                            : `Baixar ${kit.zipFilename}`}
                        </span>
                      </button>

                      {/* 1. Comando para Extrair */}
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono text-sky-300 font-semibold">
                            1. COMANDO PARA EXTRAIR (~):
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyKitCommand(extractKey, kit.extractCmd)}
                            className="px-2 py-0.5 rounded border border-emerald-500/25 bg-[#05080C] hover:border-emerald-400 text-[10px] font-mono text-slate-200 flex items-center gap-1 shrink-0"
                          >
                            {copiedKitCmd === extractKey ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedKitCmd === extractKey ? 'Copiado' : 'Copiar'}</span>
                          </button>
                        </div>
                        <code
                          translate="no"
                          className="notranslate block p-2 rounded bg-[#05080C] border border-emerald-500/15 font-mono text-[10px] leading-4 text-slate-200 break-all"
                        >
                          {kit.extractCmd}
                        </code>
                      </div>

                      {/* 2. Comando para Limpar, Instalar Tudo e Rodar */}
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono text-emerald-300 font-semibold">
                            2. LIMPAR, INSTALAR TUDO E RODAR:
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyKitCommand(runKey, kit.runCmd)}
                            className="px-2 py-0.5 rounded border border-emerald-500/25 bg-[#05080C] hover:border-emerald-400 text-[10px] font-mono text-slate-200 flex items-center gap-1 shrink-0"
                          >
                            {copiedKitCmd === runKey ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedKitCmd === runKey ? 'Copiado' : 'Copiar'}</span>
                          </button>
                        </div>
                        <code
                          translate="no"
                          className="notranslate block p-2 rounded bg-[#05080C] border border-emerald-500/15 font-mono text-[10px] leading-4 text-emerald-300 break-all"
                        >
                          {kit.runCmd}
                        </code>
                      </div>
                    </div>

                    <p className="text-[10px] text-slate-400 leading-snug pt-1 border-t border-emerald-500/10">
                      {kit.notes}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 1-Click All-Scripts Bootstrap Installer (Offline / New Host) */}
          <div className="rounded-lg border border-sky-500/25 bg-[#05080C] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-[11px] font-mono font-semibold text-sky-300">
                  INSTALADOR_1_CLIQUE // Gravar Todos os 7 Scripts de Uma Vez (Sem Copiar Um por Um)
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  Quando o hospedeiro ainda está offline: copie o instalador único abaixo (imune ao Google Tradutor!) ou baixe{' '}
                  <code translate="no" className="notranslate font-mono text-sky-300">
                    a30-scripts.zip
                  </code>{' '}
                  para criar todos os arquivos em <code translate="no" className="notranslate font-mono text-slate-300">~</code> de uma só vez.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={copyingOneLiner !== null}
                onClick={() => void handleCopyOfflineOneLiner('posix')}
                className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>
                  {copyingOneLiner === 'posix'
                    ? 'Gerando...'
                    : 'Copiar Tudo-em-1 Offline (Termux / Linux / Mac)'}
                </span>
              </button>
              <button
                type="button"
                disabled={copyingOneLiner !== null}
                onClick={() => void handleCopyOfflineOneLiner('windows')}
                className="min-h-[36px] px-3 rounded-lg border border-sky-500/35 bg-[#080D12] hover:border-sky-400 disabled:opacity-50 text-sky-200 text-[11px] font-semibold flex items-center gap-1.5"
              >
                <Laptop className="w-3.5 h-3.5" />
                <span>
                  {copyingOneLiner === 'windows'
                    ? 'Gerando...'
                    : 'Copiar Tudo-em-1 Offline (Windows PowerShell)'}
                </span>
              </button>
              <button
                type="button"
                disabled={downloadingZip === 'a30-scripts.zip'}
                onClick={() => void handleDownloadZip('/api/download/scripts.zip', 'a30-scripts.zip')}
                className="min-h-[36px] px-3 rounded-lg border border-emerald-500/30 bg-[#080D12] hover:border-emerald-400 disabled:opacity-50 text-emerald-300 text-[11px] font-semibold flex items-center gap-1.5"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{downloadingZip === 'a30-scripts.zip' ? 'Baixando...' : 'Baixar a30-scripts.zip'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
              <div className="p-2 rounded bg-[#080D12] border border-emerald-500/15 flex items-center justify-between gap-2 min-w-0">
                <code
                  translate="no"
                  className="notranslate font-mono text-[10px] text-emerald-300 truncate"
                >
                  {`curl -fsSL "${typeof window !== 'undefined' ? window.location.origin : ''}/a30-install.sh" | bash`}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyUrlOneLiner('posix')}
                  className="px-2 py-1 rounded border border-emerald-500/25 text-[10px] font-mono text-slate-200 hover:border-emerald-400 shrink-0"
                >
                  {copyingOneLiner === 'url_posix' ? 'Copiado' : 'Copiar URL .sh'}
                </button>
              </div>
              <div className="p-2 rounded bg-[#080D12] border border-emerald-500/15 flex items-center justify-between gap-2 min-w-0">
                <code
                  translate="no"
                  className="notranslate font-mono text-[10px] text-emerald-300 truncate"
                >
                  {`irm "${typeof window !== 'undefined' ? window.location.origin : ''}/a30-install.ps1" | iex`}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyUrlOneLiner('windows')}
                  className="px-2 py-1 rounded border border-emerald-500/25 text-[10px] font-mono text-slate-200 hover:border-emerald-400 shrink-0"
                >
                  {copyingOneLiner === 'url_windows' ? 'Copiado' : 'Copiar URL .ps1'}
                </button>
              </div>
            </div>

            {installerNotice && (
              <div
                className={`p-2 rounded border text-[11px] font-mono ${
                  installerNotice.type === 'ok'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                }`}
              >
                {installerNotice.text}
              </div>
            )}
          </div>

          {/* Interactive Multi-OS Setup Guide */}
          <div className="rounded-lg border border-emerald-500/20 bg-[#05080C] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-mono font-semibold text-emerald-300">
                GUIA_MULTI_SO // Foco Igual em Todos os Sistemas (2 Túneis + Telegram)
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    osGuideManualRef.current = true;
                    setOsGuideTab('windows');
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono border flex items-center gap-1 ${
                    osGuideTab === 'windows'
                      ? 'bg-emerald-600/20 border-emerald-500/45 text-emerald-200'
                      : 'bg-[#080D12] border-emerald-500/15 text-slate-400 hover:text-emerald-200'
                  }`}
                >
                  <Laptop className="w-3 h-3" />
                  <span>Windows (PC/Notebook)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    osGuideManualRef.current = true;
                    setOsGuideTab('posix');
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono border flex items-center gap-1 ${
                    osGuideTab === 'posix'
                      ? 'bg-emerald-600/20 border-emerald-500/45 text-emerald-200'
                      : 'bg-[#080D12] border-emerald-500/15 text-slate-400 hover:text-emerald-200'
                  }`}
                >
                  <Terminal className="w-3 h-3" />
                  <span>Linux / macOS</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    osGuideManualRef.current = true;
                    setOsGuideTab('termux');
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono border flex items-center gap-1 ${
                    osGuideTab === 'termux'
                      ? 'bg-emerald-600/20 border-emerald-500/45 text-emerald-200'
                      : 'bg-[#080D12] border-emerald-500/15 text-slate-400 hover:text-emerald-200'
                  }`}
                >
                  <Smartphone className="w-3 h-3" />
                  <span>Android / Termux</span>
                </button>
              </div>
            </div>

            {osGuideTab === 'windows' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="min-w-0 p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                  <div className="font-semibold text-slate-100">1. Dependências (PowerShell)</div>
                  <code translate="no" className="notranslate block font-mono text-[11px] text-emerald-300 break-all">
                    winget install Cloudflare.cloudflared OpenJS.NodeJS.LTS Python.Python.3.12 &amp;&amp; pip install fastapi uvicorn websockets pydantic requests beautifulsoup4 selenium pillow
                  </code>
                </div>
                <div className="min-w-0 p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                  <div className="font-semibold text-slate-100">2. Subir Stack (2 Túneis)</div>
                  <code translate="no" className="notranslate block font-mono text-[11px] text-emerald-300 break-all">
                    python %USERPROFILE%\iniciar_a30.py
                  </code>
                  <p className="text-[10px] text-slate-400">
                    Ou execute <code translate="no" className="notranslate font-mono text-slate-300">subir_tudo_a30.bat</code> / <code translate="no" className="notranslate font-mono text-slate-300">.ps1</code>. Pede token/Chat ID na 1ª vez e salva em <code translate="no" className="notranslate font-mono text-slate-300">~/.a30_env</code>.
                  </p>
                </div>
                <div className="min-w-0 p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                  <div className="font-semibold text-slate-100">3. Telegram Automático</div>
                  <code translate="no" className="notranslate block font-mono text-[11px] text-emerald-300 break-all">
                    API (:8000) + Painel (:4173)
                  </code>
                  <p className="text-[10px] text-slate-400">
                    Abre os 2 túneis Cloudflare em paralelo e envia ambos os links no seu Telegram.
                  </p>
                </div>
              </div>
            )}

            {osGuideTab === 'posix' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="min-w-0 p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                  <div className="font-semibold text-slate-100">1. Dependências (Linux / Mac)</div>
                  <code translate="no" className="notranslate block font-mono text-[11px] text-emerald-300 break-all">
                    pip3 install fastapi uvicorn websockets pydantic requests beautifulsoup4 selenium pillow
                  </code>
                  <p className="text-[10px] text-slate-400">
                    Instale <code translate="no" className="notranslate font-mono text-slate-300">cloudflared</code> e <code translate="no" className="notranslate font-mono text-slate-300">nodejs</code> via apt/dnf ou brew.
                  </p>
                </div>
                <div className="min-w-0 p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                  <div className="font-semibold text-slate-100">2. Subir Universal / Stack</div>
                  <code translate="no" className="notranslate block font-mono text-[11px] text-emerald-300 break-all">
                    python3 ~/iniciar_a30.py
                  </code>
                  <p className="text-[10px] text-slate-400">
                    Ou <code translate="no" className="notranslate font-mono text-slate-300">bash ~/subir_tudo_a30.sh</code>. Cria <code translate="no" className="notranslate font-mono text-slate-300">~/.a30_env</code> (<code translate="no" className="notranslate font-mono text-slate-300">chmod 600</code>).
                  </p>
                </div>
                <div className="min-w-0 p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                  <div className="font-semibold text-slate-100">3. 2 Túneis + Telegram</div>
                  <code translate="no" className="notranslate block font-mono text-[11px] text-emerald-300 break-all">
                    A30_TUNEIS=2 (padrão)
                  </code>
                  <p className="text-[10px] text-slate-400">
                    Envia API (:8000) e Painel Web (:4173) juntos; use <code translate="no" className="notranslate font-mono text-slate-300">--1-tunel</code> se quiser só a API.
                  </p>
                </div>
              </div>
            )}

            {osGuideTab === 'termux' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="min-w-0 p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                  <div className="font-semibold text-slate-100">1. Instalar no Termux</div>
                  <code translate="no" className="notranslate block font-mono text-[11px] text-emerald-300 break-all">
                    pkg install python x11-repo cloudflared nodejs-lts &amp;&amp; pkg install chromium &amp;&amp; pip install fastapi uvicorn websockets pydantic requests beautifulsoup4 selenium pillow
                  </code>
                </div>
                <div className="min-w-0 p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                  <div className="font-semibold text-slate-100">2. Subir Blindado (2 Túneis)</div>
                  <code translate="no" className="notranslate block font-mono text-[11px] text-emerald-300 break-all">
                    bash ~/subir_tudo_a30.sh
                  </code>
                  <p className="text-[10px] text-slate-400">
                    Também funciona com <code translate="no" className="notranslate font-mono text-slate-300">python3 ~/iniciar_a30.py</code> (Wake-Lock + OOM Guard).
                  </p>
                </div>
                <div className="min-w-0 p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                  <div className="font-semibold text-slate-100">3. Anti-Signal 9 + Telegram</div>
                  <code translate="no" className="notranslate block font-mono text-[11px] text-emerald-300 break-all">
                    A30_TUNEIS=2 + termux-wake-lock
                  </code>
                  <p className="text-[10px] text-slate-400">
                    Aplica proteção root anti-Signal 9 e envia os 2 links Cloudflare para o Telegram.
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['launcher', 'iniciar_a30.py (Universal Multi-SO)'],
                ['bat', 'subir_tudo_a30.bat (Windows CMD)'],
                ['ps1', 'subir_tudo_a30.ps1 (Windows PS)'],
                ['boot', 'start_a30.sh (Boot POSIX)'],
                ['stack', 'subir_tudo_a30.sh (Stack POSIX)'],
                ['server', `servidor_a30_v${HOST_SERVER_VERSION.split('.')[0]}.py (FastAPI + WS)`],
              ] as const
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setActiveScriptTab(tabKey)}
                className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium border ${
                  activeScriptTab === tabKey
                    ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300'
                    : 'bg-[#05080C] border-emerald-500/20 text-slate-400 hover:text-emerald-200'
                }`}
              >
                <span translate="no" className="notranslate">{label}</span>
              </button>
            ))}
          </div>

          {(activeScriptTab === 'stack' || activeScriptTab === 'launcher' || activeScriptTab === 'bat' || activeScriptTab === 'ps1') && (
            <div className="rounded-lg border border-emerald-500/25 bg-[#05080C] p-3 text-[11px] text-slate-300 space-y-1">
              <div className="font-mono font-semibold text-emerald-300">
                Persistência segura (~/.a30_env) e 2 túneis automáticos
              </div>
              <p className="text-slate-400 leading-relaxed">
                Ao clicar em <span className="font-mono text-emerald-300">Enviar Tudo para o Hospedeiro</span>, todos os arquivos (<code translate="no" className="notranslate font-mono text-slate-200">servidor_a30</code>, <code translate="no" className="notranslate font-mono text-slate-200">iniciar_a30.py</code>, <code translate="no" className="notranslate font-mono text-slate-200">subir_tudo_a30.bat/.ps1/.sh</code>, <code translate="no" className="notranslate font-mono text-slate-200">start_a30.sh</code> e <code translate="no" className="notranslate font-mono text-slate-200">.a30_browser_daemon.py</code>) são sincronizados no hospedeiro. O Token/Chat ID do Telegram é salvo diretamente pelo prompt inicial no terminal (<code translate="no" className="notranslate font-mono text-slate-200">~/.a30_env</code>).
              </p>
            </div>
          )}

          <div className="rounded-lg border border-emerald-500/20 bg-[#05080C] overflow-hidden">
            <div className="px-3.5 py-2 border-b border-emerald-500/15 flex items-center justify-between text-xs text-slate-400">
              <span translate="no" className="notranslate font-mono">{currentScriptFilename}</span>
              <span className="tabular-nums">{currentScriptContent.split('\n').length} linhas</span>
            </div>
            <pre translate="no" className="notranslate p-3.5 font-mono text-[11px] leading-5 text-slate-300 max-h-80 overflow-auto">
              {currentScriptContent}
            </pre>
          </div>
        </section>
      </div>

      {/* Anti-Signal 9 Root + RAM Guard & Kernel Autopsy */}
      <section className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-4 sm:p-5 space-y-4 min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-emerald-500/15">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            <div>
              <h2 className="text-xs sm:text-sm font-mono font-semibold text-emerald-100">
                {hostStatus.hostProfile &&
                !hostStatus.hostProfile.isTermux &&
                !String(hostStatus.hostProfile.osType || '').toLowerCase().startsWith('android')
                  ? 'HOST_GUARD // MONITORAMENTO DE RAM & PROTEÇÃO DO SISTEMA'
                  : 'SIGNAL9_GUARD // BLINDAGEM ROOT & AUTÓPSIA DO KERNEL'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {hostStatus.hostProfile &&
                !hostStatus.hostProfile.isTermux &&
                !String(hostStatus.hostProfile.osType || '').toLowerCase().startsWith('android')
                  ? `Host detectado (${hostStatus.hostProfile.platformLabel}): monitora RAM livre, processos órfãos e mantém prioridade operacional no sistema.`
                  : 'Monitora RAM, subprocessos do Termux, Phantom Process Killer (Android 12+), Doze e lê evidências do dmesg/logcat ou último cache pré-queda'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleLoadSignal9Status()}
              disabled={sig9Loading}
              className="min-h-[40px] px-3.5 rounded-lg border border-emerald-500/30 bg-[#05080C] hover:border-emerald-400 disabled:opacity-50 text-emerald-200 text-xs font-semibold flex items-center gap-2"
            >
              <Activity className={`w-3.5 h-3.5 ${sig9Loading ? 'animate-spin' : ''}`} />
              <span>{sig9Loading ? 'Diagnosticando...' : 'Diagnosticar Signal 9'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleApplySignal9Shield()}
              disabled={sig9Shielding || !hostStatus.online}
              className="min-h-[40px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{sig9Shielding ? 'Blindando...' : 'Blindar via Root Agora'}</span>
            </button>
          </div>
        </div>

        {sig9Notice && (
          <div
            className={`p-3 rounded-lg border text-xs font-mono ${
              sig9Notice.type === 'ok'
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
            }`}
          >
            {sig9Notice.text}
          </div>
        )}

        {!sig9Report ? (
          <div className="p-4 rounded-lg border border-emerald-500/20 bg-[#05080C] text-xs text-slate-400">
            Clique em <span className="text-slate-200 font-medium">Diagnosticar Signal 9</span> para verificar ao vivo (ou recuperar o último snapshot pré-queda salvo) se o Termux está protegido contra <span className="font-mono text-slate-200">[Process completed (signal 9)]</span>, ou clique em <span className="text-slate-200 font-medium">Blindar via Root Agora</span> para desativar o Phantom Process Killer e proteger os processos.
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            {sig9Report.offlineHint && (
              <div className="p-3 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-200 font-mono">
                {sig9Report.offlineHint}
              </div>
            )}

            {(() => {
              const snap = sig9Report.atual || sig9Report.snapshot_anterior_queda;
              if (!snap) return null;
              return (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono tabular-nums">
                  <div className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C]">
                    <div className="text-[10px] text-slate-400">RISCO ATUAL</div>
                    <div
                      className={`text-sm font-semibold mt-0.5 uppercase ${
                        snap.risco === 'critico'
                          ? 'text-rose-400'
                          : snap.risco === 'atencao'
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      {snap.risco || 'nominal'}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C]">
                    <div className="text-[10px] text-slate-400">RAM USADA</div>
                    <div className="text-sm font-semibold text-slate-100 mt-0.5">
                      {snap.ram_usada_pct !== undefined ? `${snap.ram_usada_pct}%` : '—'}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C]">
                    <div className="text-[10px] text-slate-400">SUBPROCESSOS</div>
                    <div className="text-sm font-semibold text-slate-100 mt-0.5">
                      {snap.termux_subprocs ?? '—'}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C]">
                    <div className="text-[10px] text-slate-400">PHANTOM KILLER</div>
                    <div
                      className={`text-sm font-semibold mt-0.5 ${
                        snap.phantom_killer_ativo === false
                          ? 'text-emerald-300'
                          : snap.phantom_killer_ativo === true
                            ? 'text-rose-400'
                            : 'text-slate-300'
                      }`}
                    >
                      {snap.phantom_killer_ativo === false
                        ? 'DESATIVADO'
                        : snap.phantom_killer_ativo === true
                          ? 'ATIVO'
                          : 'N/D'}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C]">
                    <div className="text-[10px] text-slate-400">OOM SCORE ADJ</div>
                    <div className="text-sm font-semibold text-slate-100 mt-0.5">
                      {snap.oom_score_adj !== undefined && snap.oom_score_adj !== null
                        ? snap.oom_score_adj
                        : '—'}
                    </div>
                  </div>
                </div>
              );
            })()}

            {sig9Report.causas_provaveis && sig9Report.causas_provaveis.length > 0 && (
              <div className="p-3.5 rounded-lg border border-emerald-500/20 bg-[#05080C] space-y-1.5">
                <div className="font-mono font-semibold text-slate-200">
                  Diagnóstico &amp; Causas Detectadas
                </div>
                <ul className="space-y-1 text-slate-300 list-disc list-inside">
                  {sig9Report.causas_provaveis.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              </div>
            )}

            {((sig9Report.evidencias_kernel?.length || 0) > 0 ||
              (sig9Report.evidencias_logcat?.length || 0) > 0 ||
              sig9Report.snapshot_anterior_queda) && (
              <details className="rounded-lg border border-emerald-500/20 bg-[#05080C]">
                <summary className="px-3.5 py-2 text-xs text-slate-300 cursor-pointer font-mono">
                  Ver evidências do kernel (dmesg / logcat) e snapshot pré-queda
                </summary>
                <div className="p-3.5 border-t border-emerald-500/15 space-y-3 font-mono text-[11px] text-slate-400">
                  {sig9Report.evidencias_kernel && sig9Report.evidencias_kernel.length > 0 && (
                    <div>
                      <div className="text-slate-200 mb-1">dmesg (OOM / LMK):</div>
                      <pre className="p-2 rounded bg-[#04070A] overflow-x-auto max-h-40">
                        {sig9Report.evidencias_kernel.join('\n')}
                      </pre>
                    </div>
                  )}
                  {sig9Report.evidencias_logcat && sig9Report.evidencias_logcat.length > 0 && (
                    <div>
                      <div className="text-slate-200 mb-1">logcat (Phantom / am_kill):</div>
                      <pre className="p-2 rounded bg-[#04070A] overflow-x-auto max-h-40">
                        {sig9Report.evidencias_logcat.join('\n')}
                      </pre>
                    </div>
                  )}
                  {sig9Report.snapshot_anterior_queda && (
                    <div>
                      <div className="text-slate-200 mb-1">Snapshot salvo antes da última queda:</div>
                      <pre className="p-2 rounded bg-[#04070A] overflow-x-auto max-h-44">
                        {JSON.stringify(sig9Report.snapshot_anterior_queda, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>
        )}
      </section>

      {/* Server Log Parser & HTTP 500 Diagnosis */}
      <section className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-4 sm:p-5 space-y-4 min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-emerald-500/15">
          <div className="flex items-center gap-2.5">
            <FileSearch className="w-5 h-5 text-emerald-400 shrink-0" />
            <div>
              <h2 className="text-xs sm:text-sm font-mono font-semibold text-emerald-100">
                LOG_DIAGNOSIS // ~/servidor_a30.log &amp; SANDBOX
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Analisa <span className="font-mono text-slate-300">~/servidor_a30.log</span> no hospedeiro (Windows, Linux, macOS ou Termux) ou um trecho colado para classificar falhas automaticamente
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRunLogDiagnosis}
              disabled={diagLoading || !sessionStatus?.hostConfigured}
              className="min-h-[40px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
            >
              <Activity className={`w-3.5 h-3.5 ${diagLoading ? 'animate-pulse' : ''}`} />
              <span>{diagLoading ? 'Analisando...' : 'Analisar ~/servidor_a30.log'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRunSandboxHeal()}
              disabled={sandboxLoading || !sessionStatus?.hostConfigured || !sessionStatus?.hasNvidiaKey}
              className="min-h-[40px] px-3.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
            >
              <FlaskConical className={`w-3.5 h-3.5 ${sandboxLoading ? 'animate-pulse' : ''}`} />
              <span>
                {sandboxLoading
                  ? 'Validando em Sandbox...'
                  : 'Testar Correção Cirúrgica (Sandbox)'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handleRotateServerLog()}
              disabled={rotatingLog || !sessionStatus?.hostConfigured}
              title="Arquiva o ~/servidor_a30.log atual em ~/agente_a30/backups/ e inicia um log limpo"
              className="min-h-[40px] px-3 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/40 disabled:opacity-40 text-xs text-slate-200 flex items-center gap-1.5"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>{rotatingLog ? 'Arquivando...' : 'Arquivar Log'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-5 min-w-0 space-y-2.5">
            <label className="block text-xs font-medium text-slate-300">
              Ou cole aqui um trecho do log / erro HTTP 500 para classificar offline
            </label>
            <textarea
              value={diagManualInput}
              onChange={(e) => setDiagManualInput(e.target.value)}
              rows={5}
              placeholder="Ex: RuntimeError: No response returned. / PermissionError / No module named... / TimeoutError"
              className="w-full p-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
            />
            <button
              type="button"
              onClick={handleAnalyzeManualLog}
              disabled={!diagManualInput.trim()}
              className="min-h-[38px] px-3.5 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/40 disabled:opacity-40 text-xs font-medium text-slate-200"
            >
              Classificar Trecho Colado
            </button>
            {diagError && (
              <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-300">
                {diagError}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 min-w-0 space-y-3">
            {!diagReport ? (
              <div className="p-4 rounded-lg border border-emerald-500/20 bg-[#05080C] text-xs text-slate-400">
                Clique em <span className="text-slate-200 font-medium">Analisar ~/servidor_a30.log</span> ou cole um erro para identificar automaticamente se o problema é de permissão, falta de dependências, timeout ou runtime HTTP 500.
              </div>
            ) : (
              <div className="space-y-3">
                <div
                  className={`p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
                    diagReport.healthy
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-red-500/10 border-red-500/30 text-red-200'
                  }`}
                >
                  {diagReport.healthy ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                  )}
                  <div className="space-y-1">
                    <div className="font-semibold">
                      {diagReport.http500Classification
                        ? diagReport.http500Classification.label
                        : diagReport.healthy
                          ? 'Servidor Saudável'
                          : `Categoria Principal: ${diagReport.primaryCategory}`}
                      {diagReport.detectedVersion ? ` · v${diagReport.detectedVersion}` : ''}
                    </div>
                    <div className="text-slate-300 whitespace-pre-wrap leading-relaxed">
                      {diagReport.summaryText}
                    </div>
                    <div className="text-[11px] text-slate-400 pt-1">
                      Linhas lidas: {diagReport.totalLines} · Erros: {diagReport.errorCount} · Avisos: {diagReport.warningCount}
                    </div>
                  </div>
                </div>

                {diagReport.findings.map((finding) => (
                  <div
                    key={finding.id}
                    className="p-3.5 rounded-lg border border-emerald-500/20 bg-[#05080C] space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{finding.title}</span>
                      <span
                        className={`text-[11px] font-mono ${
                          finding.severity === 'critical' ? 'text-red-400' : 'text-amber-300'
                        }`}
                      >
                        {finding.category} · {finding.occurrences}x
                      </span>
                    </div>
                    <p className="text-slate-300">{finding.summary}</p>
                    <p className="text-emerald-300">
                      <span className="font-semibold">Ação:</span> {finding.suggestedFix}
                    </p>
                    {finding.evidence.length > 0 && (
                      <pre className="p-2 rounded bg-[#04070A] border border-emerald-500/15 text-[11px] font-mono text-slate-400 overflow-x-auto">
                        {finding.evidence.join('\n')}
                      </pre>
                    )}
                  </div>
                ))}

                {diagLogTail && (
                  <details className="rounded-lg border border-emerald-500/20 bg-[#05080C]">
                    <summary className="px-3.5 py-2 text-xs text-slate-300 cursor-pointer">
                      Ver últimas linhas brutas de ~/servidor_a30.log
                    </summary>
                    <pre className="p-3.5 border-t border-emerald-500/15 font-mono text-[11px] leading-5 text-slate-400 max-h-60 overflow-auto">
                      {diagLogTail}
                    </pre>
                  </details>
                )}
              </div>
            )}
          </div>
        </div>

        {sandboxApplyNotice && (
          <div className="p-3.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{sandboxApplyNotice}</span>
          </div>
        )}

        {sandboxProposal && (
          <div className="rounded-xl border border-sky-500/30 bg-[#05080C] p-4 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-emerald-500/15">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <FileDiff className="w-4 h-4 text-sky-400 shrink-0" />
                  <h3 className="text-sm font-semibold text-slate-100">
                    Revisão Cirúrgica em Sandbox · {sandboxProposal.targetFilePath}
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      sandboxProposal.sandboxPassed
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {sandboxProposal.sandboxPassed
                      ? 'SANDBOX APROVADO'
                      : 'ATENÇÃO: VALIDAÇÃO PARCIAL'}
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  Sandbox: <span className="font-mono text-slate-300">{sandboxProposal.sandboxDir}</span> ·
                  Backup: <span className="font-mono text-slate-300">{sandboxProposal.backupPath}</span> ·
                  Tentativas: {sandboxProposal.attemptsUsed}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSandboxProposal(null)}
                className="px-2.5 py-1 rounded border border-emerald-500/20 text-xs text-slate-300 hover:border-emerald-400/40"
              >
                Descartar
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                <div className="font-semibold text-slate-200">Causa Raiz Identificada</div>
                <p className="text-slate-300 leading-relaxed">{sandboxProposal.rootCause}</p>
              </div>
              <div className="p-3 rounded-lg bg-[#080D12] border border-emerald-500/20 space-y-1">
                <div className="font-semibold text-slate-200">Resumo da Blindagem</div>
                <p className="text-slate-300 leading-relaxed">{sandboxProposal.diagnosisSummary}</p>
              </div>
            </div>

            {/* Sandbox Checks */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-300">
                Verificações Executadas no Sandbox do Hospedeiro
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {sandboxProposal.checks.map((chk, idx) => (
                  <div
                    key={idx}
                    className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                      chk.passed
                        ? 'bg-emerald-500/5 border-emerald-500/30'
                        : 'bg-red-500/5 border-red-500/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100 flex items-center gap-1.5">
                        {chk.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                        )}
                        <span>{chk.name}</span>
                      </span>
                      <span
                        className={`text-[10px] font-mono font-semibold ${
                          chk.passed ? 'text-emerald-300' : 'text-red-300'
                        }`}
                      >
                        {chk.passed ? 'PASSOU' : 'FALHOU'}
                      </span>
                    </div>
                    {chk.output && (
                      <pre className="p-2 rounded bg-[#04070A] text-[11px] font-mono text-slate-300 overflow-x-auto max-h-28">
                        {chk.output}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Unified Diff Review */}
            <div className="rounded-lg border border-emerald-500/20 bg-[#04070A] overflow-hidden">
              <div className="px-3.5 py-2 border-b border-emerald-500/15 flex items-center justify-between text-xs text-slate-300">
                <span className="font-semibold">Diff Cirúrgico Proposto (Revise antes de aplicar)</span>
                <span className="font-mono text-[11px] text-slate-400">
                  {sandboxProposal.targetFilePath}
                </span>
              </div>
              <pre className="p-3 font-mono text-[11px] leading-5 overflow-auto max-h-72">
                {sandboxProposal.unifiedDiff.split('\n').map((line, i) => {
                  const cls = line.startsWith('+') && !line.startsWith('+++')
                    ? 'text-emerald-300 bg-emerald-500/10 block px-1'
                    : line.startsWith('-') && !line.startsWith('---')
                      ? 'text-red-300 bg-red-500/10 block px-1'
                      : line.startsWith('@@')
                        ? 'text-sky-300 block px-1'
                        : 'text-slate-400 block px-1';
                  return (
                    <span key={i} className={cls}>
                      {line}
                    </span>
                  );
                })}
              </pre>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={restartAfterHeal}
                  onChange={(e) => setRestartAfterHeal(e.target.checked)}
                  className="rounded border-emerald-500/30 bg-[#080D12] text-emerald-500"
                />
                <span>Reiniciar servidor do hospedeiro automaticamente após aplicar</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleApplySandboxHeal()}
                  disabled={sandboxApplying || sandboxProposal.status === 'applied'}
                  className="min-h-[40px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {sandboxApplying
                      ? 'Aplicando com Backup...'
                      : sandboxProposal.status === 'applied'
                        ? 'Correção Aplicada'
                        : 'Aprovar e Aplicar no Hospedeiro'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
