import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Bot,
  Code2,
  FolderGit2,
  Globe,
  LayoutDashboard,
  MessageSquare,
  Network,
  Plug,
  ShieldCheck,
  Search,
  Server,
  Video,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import type { MemoryModalSectionTab } from './components/CommandPaletteModal';
import { trimMessagesForStorage } from './components/ChatAttachmentControls';

const PolicyGateView = lazy(() =>
  import('./components/PolicyGateView').then((m) => ({ default: m.PolicyGateView }))
);
const CodeStudioView = lazy(() =>
  import('./components/CodeStudioView').then((m) => ({ default: m.CodeStudioView }))
);
const CodeArchitectureView = lazy(() =>
  import('./components/CodeArchitectureView').then((m) => ({ default: m.CodeArchitectureView }))
);
const CommandPaletteModal = lazy(() =>
  import('./components/CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal }))
);
const ConnectorsView = lazy(() =>
  import('./components/ConnectorsView').then((m) => ({ default: m.ConnectorsView }))
);
const DashboardAgentView = lazy(() =>
  import('./components/DashboardAgentView').then((m) => ({ default: m.DashboardAgentView }))
);
const HostConnectionView = lazy(() =>
  import('./components/HostConnectionView').then((m) => ({ default: m.HostConnectionView }))
);
const LiveBrowserView = lazy(() =>
  import('./components/LiveBrowserView').then((m) => ({ default: m.LiveBrowserView }))
);
const ProjectMemoryModal = lazy(() =>
  import('./components/ProjectMemoryModal').then((m) => ({ default: m.ProjectMemoryModal }))
);
const SkillsManagerView = lazy(() =>
  import('./components/SkillsManagerView').then((m) => ({ default: m.SkillsManagerView }))
);
const YouTubeStudioView = lazy(() =>
  import('./components/YouTubeStudioView').then((m) => ({ default: m.YouTubeStudioView }))
);

function TabFallback() {
  return (
    <div className="flex items-center justify-center min-h-[260px] text-xs font-mono text-emerald-300/70">
      Carregando módulo...
    </div>
  );
}
import { api, getSessionToken, subscribeSessionToken } from './lib/api';
import {
  ackSymbiosisAlert,
  emitSymbiosisPulse,
  fetchSymbiosisAlerts,
  type SymbiosisAlert,
} from './lib/symbiosisClient';
import { useA30Realtime } from './lib/useA30Realtime';
import { useVisibilityPolling } from './lib/useVisibilityPolling';
import { useSessionPersistedState } from './lib/useSessionState';
import type {
  A30ProjectDecision,
  A30ProjectMemory,
  A30Skill,
  BrowserFrame,
  CodeBuffer,
  CodeSessionRecord,
  DashboardMemoryState,
  FileBackupSnapshot,
  HostStatus,
  HostTelemetry,
  ScheduledTaskRecord,
  SchedulerAlertEvent,
  SessionStatus,
  Signal9AlertEvent,
  TabDispatchOrder,
  UnifiedMemorySnapshot,
  WhatsAppRealtimeEvent,
  WorkspaceTab,
} from './types/a30';
import { NVIDIA_MODELS } from './types/a30';

const DEFAULT_CODE = `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Plugin A30 — Exemplo inicial para o celular hospedeiro
"""
import os
import json

def executar():
    info = {
        "usuario": os.environ.get("USER", "termux"),
        "diretorio": os.getcwd(),
    }
    print(json.dumps(info, indent=2, ensure_ascii=False))

if __name__ == "__main__":
    executar()
`;

const DEFAULT_SESSION_ID = 'default-code-session';

const INITIAL_CODE_SESSIONS: CodeSessionRecord[] = [
  {
    id: DEFAULT_SESSION_ID,
    name: 'Sessão Principal',
    workspaceRoot: '~/agente_a30/workspaces/sessao_principal',
    template: 'Plugin Python A30',
    requestedLang: 'auto',
    model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    autoHealEnabled: true,
    codeBuffer: {
      filePath: '~/agente_a30/workspaces/sessao_principal/main.py',
      language: 'python',
      content: DEFAULT_CODE,
      projectGoal: '',
      linkedFiles: [],
      history: [],
    },
    terminalLog: [],
    chatMessages: [],
    explanation: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  },
];

const trimCodeSessions = (items: CodeSessionRecord[]): CodeSessionRecord[] => {
  const list = Array.isArray(items) && items.length > 0 ? items.slice(0, 20) : INITIAL_CODE_SESSIONS;
  const allowedModels = new Set(NVIDIA_MODELS.map((m) => m.id));
  return list.map((s) => ({
    ...s,
    model: allowedModels.has(s.model) ? s.model : 'nvidia/nemotron-3.5-lightning-30b-a3b',
    terminalLog: Array.isArray(s.terminalLog) ? s.terminalLog.slice(-30) : [],
    chatMessages: Array.isArray(s.chatMessages) ? trimMessagesForStorage(s.chatMessages, 30) : [],
    workspaceFiles: Array.isArray(s.workspaceFiles) ? s.workspaceFiles.slice(0, 120) : undefined,
    codeBuffer: {
      ...s.codeBuffer,
      content:
        typeof s.codeBuffer?.content === 'string' && s.codeBuffer.content.length > 900_000
          ? s.codeBuffer.content.slice(0, 900_000)
          : s.codeBuffer?.content || '',
      history: Array.isArray(s.codeBuffer?.history) ? s.codeBuffer.history.slice(-16) : [],
      linkedFiles: Array.isArray(s.codeBuffer?.linkedFiles)
        ? s.codeBuffer.linkedFiles.slice(-6).map((lf) => ({
            ...lf,
            content:
              typeof lf.content === 'string' && lf.content.length > 120_000
                ? lf.content.slice(0, 120_000)
                : lf.content,
          }))
        : [],
    },
  }));
};

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  mobileLabel: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Painel & IA', mobileLabel: 'Painel', icon: LayoutDashboard },
  { id: 'videocall', label: 'YouTube Studio', mobileLabel: 'YouTube', icon: Video },
  { id: 'browser', label: 'Navegador IA', mobileLabel: 'Navegador', icon: Globe },
  { id: 'code', label: 'Gerar Código', mobileLabel: 'Código', icon: Code2 },
  { id: 'skills', label: 'Skills & Tools', mobileLabel: 'Skills', icon: Wrench },
  { id: 'connectors', label: 'Conectores', mobileLabel: 'Conect.', icon: Plug },
  { id: 'host', label: 'Hospedeiro', mobileLabel: 'Host', icon: Server },
  { id: 'architecture', label: 'Inteligência da Arquitetura', mobileLabel: 'Grafo', icon: Network },
  { id: 'policygate', label: 'PolicyGate', mobileLabel: 'PolicyGate', icon: ShieldCheck },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('dashboard');
  const [sessionToken, setSessionTokenState] = useState<string>(() => getSessionToken());
  const [sessionStatus, setSessionStatus] = useState<SessionStatus | null>(null);
  const [hostStatus, setHostStatus] = useState<HostStatus>({ online: false });

  useEffect(() => subscribeSessionToken(setSessionTokenState), []);

  useEffect(() => {
    emitSymbiosisPulse({
      type: 'tab',
      tab: activeTab,
      message: `Usuário abriu a aba ${activeTab}.`,
    });
  }, [activeTab]);

  useEffect(() => {
    const onWinError = (ev: ErrorEvent) => {
      if (!ev.message) return;
      emitSymbiosisPulse({
        type: 'error',
        tab: activeTab,
        message: `Erro UI: ${ev.message.slice(0, 200)}`,
      });
    };
    const onUnhandled = (ev: PromiseRejectionEvent) => {
      const reason = ev.reason instanceof Error ? ev.reason.message : String(ev.reason || '');
      if (!reason) return;
      emitSymbiosisPulse({
        type: 'error',
        tab: activeTab,
        message: `Promise rejeitada: ${reason.slice(0, 200)}`,
      });
    };
    window.addEventListener('error', onWinError);
    window.addEventListener('unhandledrejection', onUnhandled);
    return () => {
      window.removeEventListener('error', onWinError);
      window.removeEventListener('unhandledrejection', onUnhandled);
    };
  }, [activeTab]);
  const [telemetry, setTelemetry] = useState<HostTelemetry | null>(null);
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [watchdogAlert, setWatchdogAlert] = useState<SymbiosisAlert | null>(null);
  const [externalDashPrompt, setExternalDashPrompt] = useState<{ id: string; text: string } | null>(null);

  const pollWatchdogAlerts = useCallback(async () => {
    const list = await fetchSymbiosisAlerts();
    setWatchdogAlert(list[0] || null);
  }, []);
  useVisibilityPolling(pollWatchdogAlerts, 20_000);

  const [selectedModel, setSelectedModel] = useSessionPersistedState<string>(
    'a30_gambiarra_selected_model',
    'gambiarra::auto'
  );
  const [gambiarraModels, setGambiarraModels] = useState<
    Array<{ id: string; providerID: string; name: string; enabled: boolean; status: string }>
  >([]);
  const [modelCatalogError, setModelCatalogError] = useState('');
  const [browserFrame, setBrowserFrame] = useState<BrowserFrame | null>(null);
  const hasAiProvider = Boolean(
    sessionStatus?.hasNvidiaKey || gambiarraModels.length > 0 || selectedModel.startsWith('gambiarra::')
  );

  const refreshModelCatalog = useCallback(async () => {
    try {
      const result = await api.getGambiarraModels();
      const available = (result.models || []).filter((item) => item.enabled && item.status === 'active');
      setGambiarraModels(available);
      setModelCatalogError(available.length ? '' : 'Nenhum modelo Gambiarra ativo.');
      setSelectedModel((current) => {
        if (current === 'gambiarra::auto') return current;
        if (available.some((item) => `gambiarra::${item.providerID}/${item.id}` === current)) return current;
        const preferred =
          available.find((item) => item.id.toLowerCase().includes('deepseek-v4.1-flash-free')) || available[0];
        return preferred ? `gambiarra::${preferred.providerID}/${preferred.id}` : current;
      });
    } catch (error) {
      setModelCatalogError(error instanceof Error ? error.message : 'Conecte seu PC Windows para carregar modelos Gambiarra.');
    }
  }, [setSelectedModel]);
  useVisibilityPolling(refreshModelCatalog, 60_000, {
    enabled: Boolean(sessionToken || hostStatus.online),
  });
  const [skills, setSkills] = useState<A30Skill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsSyncedFromHost, setSkillsSyncedFromHost] = useState(false);
  const [projectMemory, setProjectMemory] = useState<A30ProjectMemory | null>(null);
  const [dashboardMemory, setDashboardMemory] = useState<DashboardMemoryState | null>(null);
  const [unifiedMemory, setUnifiedMemory] = useState<UnifiedMemorySnapshot | null>(null);
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);
  const [memoryModalTab, setMemoryModalTab] = useState<MemoryModalSectionTab>('project');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [scheduledTasks, setScheduledTasks] = useState<ScheduledTaskRecord[]>([]);
  const [fileBackups, setFileBackups] = useState<FileBackupSnapshot[]>([]);
  const [schedulerAlertBanner, setSchedulerAlertBanner] = useState<SchedulerAlertEvent | null>(null);
  const [pendingDispatches, setPendingDispatches] = useState<
    Partial<Record<TabDispatchOrder['targetTab'], TabDispatchOrder>>
  >({});

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const openMemorySection = useCallback((section: MemoryModalSectionTab) => {
    setMemoryModalTab(section);
    setMemoryModalOpen(true);
  }, []);

  const handleDispatchToTab = useCallback((order: TabDispatchOrder) => {
    setPendingDispatches((prev) => ({ ...prev, [order.targetTab]: order }));
    if (order.switchToTab) {
      setActiveTab(order.targetTab);
    }
  }, []);

  const consumeDispatch = useCallback(
    (tab: TabDispatchOrder['targetTab'], id: string) => {
      setPendingDispatches((prev) => {
        if (prev[tab]?.id !== id) return prev;
        const next = { ...prev };
        delete next[tab];
        return next;
      });
    },
    []
  );

  // Isolated Code Studio sessions (stored locally & synced to ~/agente_a30/code_sessions.json)
  const [codeSessions, setCodeSessions] = useSessionPersistedState<CodeSessionRecord[]>(
    'a30_code_sessions',
    INITIAL_CODE_SESSIONS,
    trimCodeSessions
  );
  const [activeCodeSessionId, setActiveCodeSessionId] = useSessionPersistedState<string>(
    'a30_active_code_session_id',
    DEFAULT_SESSION_ID
  );

  const activeCodeSession = useMemo(
    () => codeSessions.find((s) => s.id === activeCodeSessionId) || codeSessions[0] || INITIAL_CODE_SESSIONS[0],
    [codeSessions, activeCodeSessionId]
  );

  const sessionsHydratedRef = useRef(false);
  const sessionsSyncTimerRef = useRef<number | null>(null);

  const refreshCodeSessions = useCallback(async () => {
    try {
      const res = await api.getCodeSessions();
      if (Array.isArray(res.sessions) && res.sessions.length > 0) {
        setCodeSessions((prev) => {
          const isUntouchedDefault =
            prev.length === 1 &&
            prev[0].id === DEFAULT_SESSION_ID &&
            prev[0].codeBuffer.content === DEFAULT_CODE &&
            prev[0].codeBuffer.history.length === 0 &&
            (prev[0].chatMessages?.length || 0) === 0 &&
            prev[0].terminalLog.length === 0;
          const hostMaxUpdated = Math.max(...res.sessions.map((s) => s.updatedAt || 0));
          const localMaxUpdated = Math.max(...prev.map((s) => s.updatedAt || 0));
          if (isUntouchedDefault || (!sessionsHydratedRef.current && hostMaxUpdated > localMaxUpdated)) {
            return trimCodeSessions(res.sessions);
          }
          return prev;
        });
        if (res.activeSessionId) {
          setActiveCodeSessionId((prevId) =>
            prevId === DEFAULT_SESSION_ID || !sessionsHydratedRef.current ? res.activeSessionId : prevId
          );
        }
      }
      sessionsHydratedRef.current = true;
    } catch {
      sessionsHydratedRef.current = true;
    }
  }, [setActiveCodeSessionId, setCodeSessions]);

  useEffect(() => {
    if (!sessionsHydratedRef.current || !sessionStatus?.sessionTokenPresent) return;
    if (sessionsSyncTimerRef.current) {
      window.clearTimeout(sessionsSyncTimerRef.current);
    }
    sessionsSyncTimerRef.current = window.setTimeout(() => {
      void api.saveCodeSessions(codeSessions, activeCodeSession.id).catch(() => {});
    }, 1000);
    return () => {
      if (sessionsSyncTimerRef.current) {
        window.clearTimeout(sessionsSyncTimerRef.current);
      }
    };
  }, [codeSessions, activeCodeSession.id, sessionStatus?.sessionTokenPresent]);

  const handleOpenInCodeStudio = useCallback(
    (updater: (prev: CodeBuffer) => CodeBuffer) => {
      const targetId = activeCodeSession.id;
      setCodeSessions((prev) =>
        prev.map((s) =>
          s.id === targetId
            ? {
                ...s,
                codeBuffer: updater(s.codeBuffer),
                updatedAt: Date.now(),
              }
            : s
        )
      );
    },
    [activeCodeSession.id, setCodeSessions]
  );

  const refreshSkills = useCallback(async () => {
    setSkillsLoading(true);
    try {
      const res = await api.getSkills();
      setSkills(res.skills || []);
      setSkillsSyncedFromHost(Boolean(res.syncedFromHost));
    } catch {
      // ignore initial skills fetch error
    } finally {
      setSkillsLoading(false);
    }
  }, []);

  const refreshProjectMemory = useCallback(async () => {
    try {
      const res = await api.getProjectMemory();
      if (res.memory) {
        setProjectMemory(res.memory);
      }
    } catch {
      // ignore initial memory fetch error
    }
  }, []);

  const refreshDashboardMemory = useCallback(async () => {
    try {
      const res = await api.getDashboardMemory();
      if (res.memory) {
        setDashboardMemory(res.memory);
      }
    } catch {
      // ignore initial dashboard memory fetch error
    }
  }, []);

  const refreshUnifiedMemory = useCallback(async () => {
    try {
      const res = await api.getUnifiedMemory();
      if (res.snapshot) {
        setUnifiedMemory(res.snapshot);
      }
    } catch {
      // ignore initial unified memory fetch error
    }
  }, []);

  const handleUpdateProjectMemory = useCallback(
    async (patch: {
      activeProjectName?: string;
      projectGoal?: string;
      architectureSummary?: string;
      codeSnapshot?: Partial<A30ProjectMemory['codeSnapshot']>;
      browserSnapshot?: Partial<A30ProjectMemory['browserSnapshot']>;
      addDecision?: { tab: A30ProjectDecision['tab']; summary: string };
      createProject?: { name: string; goal?: string; architectureSummary?: string };
      switchProjectId?: string;
    }) => {
      const res = await api.updateProjectMemory(patch);
      if (res.memory) {
        setProjectMemory(res.memory);
      }
    },
    []
  );

  const handleSessionRefresh = useCallback(async () => {
    try {
      const sess = await api.getSessionStatus();
      setSessionStatus(sess);
    } catch {
      // ignore transient refresh failure
    }
  }, []);

  const handleBrowserError = useCallback(
    (errText: string) => {
      if (errText.includes('não conectado') || errText.includes('não configurado')) {
        void handleSessionRefresh();
      }
      setBrowserFrame((prev) => ({
        url: prev?.url || '',
        title: 'Erro no navegador do hospedeiro',
        textSnippet: '',
        elements: [],
        timestamp: Date.now(),
        viewportWidth: 1080,
        viewportHeight: 1920,
        mode: 'host-stream',
        profileId: prev?.profileId,
        profileMode: prev?.profileMode,
        error: errText,
      }));
    },
    [handleSessionRefresh]
  );

  const handleWsProjectMemory = useCallback((mem: A30ProjectMemory) => {
    setProjectMemory(mem);
  }, []);

  const handleWsSkillsUpdated = useCallback(
    (nextSkills?: A30Skill[]) => {
      if (nextSkills) {
        setSkills(nextSkills);
      } else {
        void refreshSkills();
      }
    },
    [refreshSkills]
  );

  const handleWsSignal9Alert = useCallback((alert: Signal9AlertEvent) => {
    setTelemetry((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        signal9_guard: alert.signal9_guard || {
          risco: alert.risco,
          termux_subprocs: prev.signal9_guard?.termux_subprocs ?? 0,
          alerta_resumo: alert.riscos?.[0] || prev.signal9_guard?.alerta_resumo || null,
        },
      };
    });
  }, []);

  const [latestWaEvent, setLatestWaEvent] = useState<WhatsAppRealtimeEvent | null>(null);
  const [waLiveBanner, setWaLiveBanner] = useState<WhatsAppRealtimeEvent | null>(null);

  const handleWsWhatsAppRealtime = useCallback((evt: WhatsAppRealtimeEvent) => {
    setLatestWaEvent(evt);
    setWaLiveBanner(evt);
  }, []);

  const handleWsSchedulerUpdated = useCallback(
    (tasks: ScheduledTaskRecord[], alert?: SchedulerAlertEvent) => {
      setScheduledTasks(tasks);
      if (alert) {
        setSchedulerAlertBanner(alert);
      }
    },
    []
  );

  const hostFailCountRef = useRef(0);

  const { bridgeStatus, sendBrowserActionWs, setBrowserStreamWs } = useA30Realtime({
    enabled: Boolean(sessionStatus?.sessionTokenPresent && sessionToken),
    sessionToken,
    onTelemetry: setTelemetry,
    onBrowserFrame: setBrowserFrame,
    onBrowserError: handleBrowserError,
    onProjectMemory: handleWsProjectMemory,
    onSkillsUpdated: handleWsSkillsUpdated,
    onDashboardMemory: setDashboardMemory,
    onUnifiedMemory: setUnifiedMemory,
    onSignal9Alert: handleWsSignal9Alert,
    onWhatsAppRealtime: handleWsWhatsAppRealtime,
    onSchedulerUpdated: handleWsSchedulerUpdated,
    onFileBackupsUpdated: setFileBackups,
    onNeedSessionRefresh: handleSessionRefresh,
  });

  const refreshHostAndTelemetry = useCallback(async (): Promise<HostStatus> => {
    setTelemetryLoading(true);
    try {
      const status = await api.getHostStatus();
      if (status.online) {
        hostFailCountRef.current = 0;
        setHostStatus(status);
        const tel = await api.getHostTelemetry();
        setTelemetry(tel.telemetria || null);
        return status;
      } else {
        hostFailCountRef.current += 1;
        if (hostFailCountRef.current >= 2 || !bridgeStatus.hostWsConnected) {
          setHostStatus(status);
          if (hostFailCountRef.current >= 2) {
            setTelemetry(null);
          }
        }
        return status;
      }
    } catch (err) {
      hostFailCountRef.current += 1;
      const errStatus: HostStatus = {
        online: false,
        error: err instanceof Error ? err.message : 'Falha ao testar conexão com o hospedeiro.',
      };
      if (hostFailCountRef.current >= 2 && !bridgeStatus.hostWsConnected) {
        setHostStatus(errStatus);
        setTelemetry(null);
      }
      return errStatus;
    } finally {
      setTelemetryLoading(false);
    }
  }, [bridgeStatus.hostWsConnected]);

  useEffect(() => {
    if (bridgeStatus.hostWsConnected) {
      hostFailCountRef.current = 0;
      setHostStatus((prev) =>
        prev.online && prev.websocket
          ? prev
          : { ...prev, online: true, websocket: true, engine: bridgeStatus.hostEngine }
      );
    }
  }, [bridgeStatus.hostWsConnected, bridgeStatus.hostEngine]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const sess = await api.getSessionStatus();
        if (!mounted) return;
        setSessionStatus(sess);
        await Promise.all([
          refreshSkills(),
          refreshProjectMemory(),
          refreshCodeSessions(),
          refreshDashboardMemory(),
          refreshUnifiedMemory(),
          api.getScheduler().then((r) => setScheduledTasks(r.tasks || [])).catch(() => {}),
          api.getFileBackups().then((r) => setFileBackups(r.backups || [])).catch(() => {}),
        ]);
        if (sess.hostConfigured) {
          await refreshHostAndTelemetry();
        }
      } catch {
        // ignore initial fetch error
      }
    })();
    return () => {
      mounted = false;
    };
  }, [
    refreshCodeSessions,
    refreshDashboardMemory,
    refreshHostAndTelemetry,
    refreshProjectMemory,
    refreshSkills,
    refreshUnifiedMemory,
  ]);

  useVisibilityPolling(refreshHostAndTelemetry, 25_000, {
    enabled: Boolean(sessionStatus?.hostConfigured && !bridgeStatus.hostWsConnected),
    immediate: false,
  });

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-transparent text-slate-100 flex flex-col lg:flex-row">
      {/* Desktop Sidebar (lg+) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-emerald-500/15 bg-[#05080D]/95 backdrop-blur-xl">
        <div className="h-16 px-5 flex items-center justify-between border-b border-emerald-500/15">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 group"
          >
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.9)] animate-pulse group-hover:scale-110 transition-transform" />
            <div className="flex flex-col leading-none">
              <span className="text-base font-display font-bold tracking-tight text-slate-50">
                A30 Command
              </span>
              <span className="font-mono text-[10px] tracking-widest text-emerald-400/80 uppercase mt-0.5">
                A30 × ULTRON
              </span>
            </div>
          </button>
        </div>

        <nav aria-label="Navegação Principal" className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const hasQueuedOrder =
              item.id !== 'dashboard' &&
              Boolean(pendingDispatches[item.id as TabDispatchOrder['targetTab']]);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-lg text-sm font-medium flex items-center justify-between gap-2 transition-all whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-emerald-500/10 text-emerald-200 border border-emerald-500/35 border-l-2 border-l-emerald-400 shadow-[inset_0_0_20px_rgba(16,185,129,0.08)]'
                    : 'text-slate-400 hover:text-emerald-100 hover:bg-emerald-500/5 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-400' : ''}`} />
                  <span>{item.label}</span>
                </span>
                {hasQueuedOrder && (
                  <span
                    title="Ordem pendente da IA do Painel"
                    className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)] animate-pulse shrink-0"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-emerald-500/15 space-y-2.5 text-xs">
          <button
            type="button"
            onClick={() => openMemorySection('project')}
            className="w-full min-h-[38px] px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/50 text-left flex items-center justify-between gap-2 transition-colors"
          >
            <span className="flex items-center gap-2 min-w-0">
              <FolderGit2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate text-slate-200 font-medium">
                {projectMemory?.activeProjectName || 'Projeto A30'}
              </span>
            </span>
            <span
              className={`font-mono text-[10px] shrink-0 tabular-nums ${
                (unifiedMemory?.stats.activeCriticalErrors ?? 0) > 0
                  ? 'text-red-400 font-semibold'
                  : 'text-emerald-400/70'
              }`}
            >
              {(unifiedMemory?.stats.activeCriticalErrors ?? 0) > 0
                ? `MEM · ${unifiedMemory?.stats.activeCriticalErrors}!`
                : 'MEM'}
            </span>
          </button>

          <div className="flex items-center justify-between font-mono text-[11px] text-slate-400 px-1">
            <span>HOST</span>
            <span className={hostStatus.online ? 'text-emerald-400 font-semibold' : 'text-slate-500'}>
              {hostStatus.online
                ? bridgeStatus.hostWsConnected
                  ? '[WS_ONLINE]'
                  : '[ONLINE]'
                : '[OFFLINE]'}
            </span>
          </div>
          <div className="flex items-center justify-between font-mono text-[11px] text-slate-400 px-1">
            <span>NIM_AI</span>
            <span
              className={
                sessionStatus?.hasNvidiaKey ? 'text-emerald-400 font-semibold' : 'text-amber-400'
              }
            >
              {sessionStatus?.hasNvidiaKey ? '[ARMED]' : '[NO_KEY]'}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 w-full lg:pl-64 flex flex-col min-h-screen">
        {/* Top Bar (3-zone contract, <=56px on mobile) */}
        <header className="sticky top-0 z-30 h-13 lg:h-16 px-2.5 sm:px-6 border-b border-emerald-500/15 bg-[#05080D]/90 backdrop-blur-xl flex items-center justify-between gap-2 sm:gap-4 w-full min-w-0">
          {/* Zone 1: Brand / Breadcrumb */}
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="lg:hidden flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)] animate-pulse" />
            <span className="text-sm sm:text-base font-display font-bold tracking-tight text-slate-50">
              A30<span className="text-emerald-400 font-mono text-[11px] sm:text-xs ml-1">//CMD</span>
            </span>
          </button>
          <span className="hidden lg:inline font-mono text-xs text-slate-400 whitespace-nowrap shrink-0">
            <span className="text-emerald-400/90">root@a30</span>:~/
            <span className="text-slate-200 font-medium ml-0.5">
              {NAV_ITEMS.find((n) => n.id === activeTab)?.id}
            </span>
          </span>

          {/* Zone 2: Concise Nav Links (Tablet md-lg) */}
          <nav className="hidden md:flex lg:hidden items-center gap-5 text-sm font-medium text-slate-400">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === item.id
                    ? 'text-emerald-300 underline underline-offset-4'
                    : 'hover:text-slate-200'
                }`}
              >
                {item.mobileLabel}
              </button>
            ))}
          </nav>

          {/* Zone 3: Quick Command Palette, Project Context & Host Connection */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
            <label className="flex items-center gap-1.5 min-w-0 rounded-lg border border-cyan-500/25 bg-[#080D12] px-2 py-1">
              <Bot className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <select
                aria-label="Modelo de IA global Gambiarra"
                title={modelCatalogError || 'Modelo Gambiarra compartilhado em todas as abas (leitura, escrita e tool-calls)'}
                value={selectedModel}
                onChange={(event) => setSelectedModel(event.target.value)}
                className="min-h-[30px] max-w-[150px] sm:max-w-[230px] min-w-0 bg-transparent text-[10px] sm:text-xs text-cyan-100 outline-none"
              >
                {gambiarraModels.length === 0 && (
                  <option value={selectedModel}>
                    {modelCatalogError ? 'Gambiarra · conecte o host' : 'Gambiarra · carregando'}
                  </option>
                )}
                <option value="gambiarra::auto">Auto ? fila inteligente A30 (benchmark + fallback)</option>
                {gambiarraModels.map((item) => (
                  <option key={`${item.providerID}/${item.id}`} value={`gambiarra::${item.providerID}/${item.id}`}>
                    {item.name} · {item.providerID}
                  </option>
                ))}
              </select>
              {gambiarraModels.length > 0 && (
                <span className="hidden xl:inline text-[9px] text-slate-500">{gambiarraModels.length} ativos</span>
              )}
            </label>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              title="Abrir Paleta de Comandos (Ctrl+K)"
              className="min-h-[36px] sm:min-h-[38px] px-2 sm:px-2.5 py-1.5 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/45 text-[11px] font-mono text-slate-300 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Search className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="hidden sm:inline">Ctrl+K</span>
            </button>
            <button
              type="button"
              onClick={() => openMemorySection('project')}
              className="min-h-[36px] sm:min-h-[38px] px-2 sm:px-3 py-1.5 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/45 text-[11px] sm:text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <FolderGit2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="max-w-[74px] sm:max-w-[160px] truncate">
                {projectMemory?.activeProjectName || 'Projeto'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('host')}
              className={`min-h-[36px] sm:min-h-[38px] px-2.5 sm:px-3.5 py-1.5 rounded-lg border font-mono text-[10px] sm:text-[11px] font-medium flex items-center gap-1.5 sm:gap-2 transition-colors whitespace-nowrap shrink-0 ${
                hostStatus.online
                  ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/20 shadow-[0_0_12px_rgba(16,185,129,0.12)]'
                  : 'border-emerald-500/20 bg-[#080D12] text-slate-300 hover:border-emerald-400/50 hover:text-emerald-100'
              }`}
            >
              {hostStatus.online ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
              <span>
                {hostStatus.online
                  ? bridgeStatus.hostWsConnected
                    ? 'HOST_WS'
                    : 'HOST_ON'
                  : 'CONNECT_HOST'}
              </span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 p-3 sm:p-6 pb-24 lg:pb-8 max-w-7xl w-full mx-auto">
          {watchdogAlert && (
            <div
              className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-3 backdrop-blur-md ${
                watchdogAlert.severity === 'critical'
                  ? 'border-rose-500/45 bg-rose-950/60 text-rose-100'
                  : 'border-amber-500/45 bg-amber-950/55 text-amber-100'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Bell className="w-4 h-4 shrink-0 text-rose-300" />
                <div className="min-w-0 truncate">
                  <span className="font-semibold">Vigia · {watchdogAlert.title}: </span>
                  <span className="text-slate-200">{watchdogAlert.detail}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const alr = watchdogAlert;
                    setWatchdogAlert(null);
                    void ackSymbiosisAlert(alr.id);
                    setActiveTab('dashboard');
                    setExternalDashPrompt({ id: alr.id, text: alr.suggestedPrompt });
                  }}
                  className="px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] font-medium text-emerald-200 whitespace-nowrap"
                >
                  Investigar com IA
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = watchdogAlert.id;
                    setWatchdogAlert(null);
                    void ackSymbiosisAlert(id);
                  }}
                  className="text-slate-400 hover:text-slate-200"
                  aria-label="Dispensar alerta do vigia"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          {schedulerAlertBanner && (
            <div
              className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-3 backdrop-blur-md ${
                schedulerAlertBanner.severity === 'critical'
                  ? 'border-red-500/45 bg-red-950/60 text-red-100'
                  : schedulerAlertBanner.severity === 'warning'
                    ? 'border-amber-500/45 bg-amber-950/55 text-amber-100'
                    : 'border-emerald-500/40 bg-emerald-950/50 text-emerald-100'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Bell className="w-4 h-4 shrink-0 text-amber-300" />
                <div className="min-w-0 truncate">
                  <span className="font-semibold">Agendador · {schedulerAlertBanner.taskName}: </span>
                  <span className="text-slate-200">{schedulerAlertBanner.summary}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openMemorySection('scheduler')}
                  className="px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] font-medium text-emerald-200 whitespace-nowrap"
                >
                  Ver Agendamentos
                </button>
                <button
                  type="button"
                  onClick={() => setSchedulerAlertBanner(null)}
                  className="text-slate-400 hover:text-slate-200"
                  aria-label="Fechar alerta do agendador"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          {waLiveBanner && (
            <div
              className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-3 backdrop-blur-md ${
                waLiveBanner.type === 'auto_replied'
                  ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-100'
                  : 'border-amber-500/40 bg-amber-950/50 text-amber-100'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <MessageSquare className="w-4 h-4 shrink-0 text-emerald-400" />
                <div className="min-w-0 truncate">
                  <span className="font-semibold">
                    {waLiveBanner.type === 'auto_replied'
                      ? `WhatsApp Auto-Respondido (${waLiveBanner.sender}): `
                      : `Nova mensagem no WhatsApp (${waLiveBanner.sender}): `}
                  </span>
                  <span className="text-slate-200">
                    {waLiveBanner.type === 'auto_replied' && waLiveBanner.replyText
                      ? `"${waLiveBanner.preview}" → Resp: "${waLiveBanner.replyText}"`
                      : waLiveBanner.preview}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {activeTab !== 'connectors' && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('connectors')}
                    className="px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] font-medium text-emerald-200 whitespace-nowrap"
                  >
                    Ver Conectores
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setWaLiveBanner(null)}
                  className="text-slate-400 hover:text-slate-200"
                  aria-label="Fechar aviso WhatsApp"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          <Suspense fallback={<TabFallback />}>
            {activeTab === 'dashboard' && (
              <DashboardAgentView
                hostStatus={hostStatus}
                bridgeStatus={bridgeStatus}
                projectMemory={projectMemory}
                telemetry={telemetry}
                telemetryLoading={telemetryLoading}
                onRefreshTelemetry={refreshHostAndTelemetry}
                onNavigateTab={setActiveTab}
                onDispatchToTab={handleDispatchToTab}
                selectedModel={selectedModel}
                onSelectModel={setSelectedModel}
                gambiarraModels={gambiarraModels}
                browserFrame={browserFrame}
                onBrowserFrameUpdate={setBrowserFrame}
                codeBuffer={activeCodeSession.codeBuffer}
                codeTerminalLog={activeCodeSession.terminalLog}
                skills={skills}
                hasNvidiaKey={hasAiProvider}
                serverMemory={dashboardMemory}
                onServerMemoryUpdated={setDashboardMemory}
                onSkillUpdated={() => {
                  void refreshSkills();
                }}
                externalPrompt={externalDashPrompt}
                onExternalPromptHandled={() => setExternalDashPrompt(null)}
              />
            )}

            {activeTab === 'browser' && (
              <LiveBrowserView
                hostStatus={hostStatus}
                bridgeStatus={bridgeStatus}
                projectMemory={projectMemory}
                vncUrl={sessionStatus?.vncUrl || ''}
                selectedModel={selectedModel}
                browserFrame={browserFrame}
                onBrowserFrameUpdate={setBrowserFrame}
                onSendBrowserActionWs={sendBrowserActionWs}
                onSetBrowserStreamWs={setBrowserStreamWs}
                onNavigateTab={setActiveTab}
                pendingDispatch={pendingDispatches.browser || null}
                onConsumeDispatch={(id) => consumeDispatch('browser', id)}
              />
            )}

            {activeTab === 'code' && (
              <CodeStudioView
                hostStatus={hostStatus}
                hasNvidiaKey={hasAiProvider}
                selectedModel={selectedModel}
                onSelectModel={setSelectedModel}
                gambiarraModels={gambiarraModels}
                skills={skills}
                sessions={codeSessions}
                activeSessionId={activeCodeSession.id}
                onSessionsChange={setCodeSessions}
                onSelectSession={setActiveCodeSessionId}
                onNavigateTab={setActiveTab}
                pendingDispatch={pendingDispatches.code || null}
                onConsumeDispatch={(id) => consumeDispatch('code', id)}
              />
            )}

            {activeTab === 'skills' && (
              <SkillsManagerView
                hostStatus={hostStatus}
                hasNvidiaKey={hasAiProvider}
                selectedModel={selectedModel}
                skills={skills}
                skillsLoading={skillsLoading}
                syncedFromHost={skillsSyncedFromHost}
                onSkillsChange={setSkills}
                onRefreshSkills={refreshSkills}
                onOpenInCodeStudio={handleOpenInCodeStudio}
                onNavigateTab={setActiveTab}
                pendingDispatch={pendingDispatches.skills || null}
                onConsumeDispatch={(id) => consumeDispatch('skills', id)}
              />
            )}

            {activeTab === 'connectors' && (
              <ConnectorsView
                hostStatus={hostStatus}
                hasNvidiaKey={hasAiProvider}
                selectedModel={selectedModel}
                projectMemory={projectMemory}
                onNavigateTab={setActiveTab}
                pendingDispatch={pendingDispatches.connectors || null}
                onConsumeDispatch={(id) => consumeDispatch('connectors', id)}
                latestWaEvent={latestWaEvent}
              />
            )}

            {activeTab === 'videocall' && <YouTubeStudioView selectedModel={selectedModel} />}

            {activeTab === 'architecture' && <CodeArchitectureView />}

            {activeTab === 'policygate' && <PolicyGateView />}

            {activeTab === 'host' && (
              <HostConnectionView
                sessionStatus={sessionStatus}
                hostStatus={hostStatus}
                onSessionUpdated={setSessionStatus}
                onRefreshHost={async () => {
                  await refreshHostAndTelemetry();
                  await Promise.all([
                    refreshSkills(),
                    refreshProjectMemory(),
                    refreshCodeSessions(),
                    refreshDashboardMemory(),
                    refreshUnifiedMemory(),
                  ]);
                }}
                pendingDispatch={pendingDispatches.host || null}
                onConsumeDispatch={(id) => consumeDispatch('host', id)}
              />
            )}
          </Suspense>
        </main>
      </div>

      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPaletteModal
            open={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            onNavigateTab={setActiveTab}
            onOpenMemorySection={openMemorySection}
            onDispatchSkill={(sk) => {
              handleDispatchToTab({
                id: `cmdk-skill-${Date.now()}`,
                targetTab: 'skills',
                instruction: `Abrir skill ${sk.name}`,
                autoExecute: false,
                switchToTab: true,
                summary: sk.title || sk.name,
                createdAt: Date.now(),
              });
            }}
            skills={skills}
            unifiedMemory={unifiedMemory}
            scheduledTasks={scheduledTasks}
          />
        </Suspense>
      )}

      {memoryModalOpen && (
        <Suspense fallback={null}>
          <ProjectMemoryModal
            open={memoryModalOpen}
            initialTab={memoryModalTab}
            onClose={() => setMemoryModalOpen(false)}
            projectMemory={projectMemory}
            unifiedMemory={unifiedMemory}
            onUnifiedMemoryChange={setUnifiedMemory}
            scheduledTasks={scheduledTasks}
            onScheduledTasksChange={setScheduledTasks}
            fileBackups={fileBackups}
            onFileBackupsChange={setFileBackups}
            onUpdateMemory={handleUpdateProjectMemory}
          />
        </Suspense>
      )}

      {/* Mobile Bottom Thumb-Zone Navigation (< lg) */}
      <nav
        aria-label="Navegação Mobile"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-[62px] pb-safe bg-[#05080D]/95 backdrop-blur-xl border-t border-emerald-500/20 grid grid-cols-8 items-center"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon === LayoutDashboard ? Bot : item.icon;
          const active = activeTab === item.id;
          const hasQueuedOrder =
            item.id !== 'dashboard' &&
            Boolean(pendingDispatches[item.id as TabDispatchOrder['targetTab']]);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`relative min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors ${
                active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {active && (
                <span className="absolute top-0 left-3 right-3 h-0.5 bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)] rounded-b" />
              )}
              {hasQueuedOrder && (
                <span className="absolute top-1.5 right-3 w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)] animate-pulse" />
              )}
              <Icon className="w-5 h-5" />
              <span className="text-[10px] sm:text-[11px] font-medium leading-none truncate max-w-full px-0.5">
                {item.mobileLabel}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
