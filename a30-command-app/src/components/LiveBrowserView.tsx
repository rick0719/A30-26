import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SuperAgentInlineDrawer } from './SuperAgentInlineDrawer';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bot,
  Check,
  FileDown,
  Globe,
  GraduationCap,
  Layers,
  Loader2,
  Lock,
  Monitor,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Share2,
  Shield,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { HOST_SERVER_VERSION } from '../lib/hostScriptTemplate';
import { useSessionPersistedState } from '../lib/useSessionState';
import { useVoiceChat } from '../lib/useVoiceChat';
import { BrowserStudyPanel } from './BrowserStudyPanel';
import {
  DynamicNextStepsBar,
  extractNextStepSuggestions,
  extractStudyArtifacts,
  type NextStepActionItem,
} from './DynamicNextStepsBar';
import {
  MicSendButton,
  SpeakMessageButton,
  VoiceStatusStrip,
  VoiceToggleButton,
} from './VoiceControls';
import {
  AttachFileButton,
  AttachmentPreviewTray,
  MessageAttachmentsList,
  extractClipboardFiles,
  processFilesForChat,
  toApiChatMessages,
  trimMessagesForStorage,
} from './ChatAttachmentControls';
import {
  type A30ProjectMemory,
  type BrowserFrame,
  type BrowserSessionRecord,
  type BrowserStudyExtract,
  type BrowserViewMode,
  type ChatAttachment,
  type ChatMessage,
  type HostStatus,
  type RealtimeBridgeStatus,
  type SmartNavigateResult,
  type StudyFlashcard,
  type StudyQuizQuestion,
  type TabDispatchOrder,
  type TorBrowserStatus,
  type WorkspaceTab,
} from '../types/a30';

const DEFAULT_BROWSER_SESSION_ID = 'sessao-principal';

const createDefaultBrowserSession = (
  id = DEFAULT_BROWSER_SESSION_ID,
  name = 'Sessão 1 · Principal',
  profileMode: 'isolated' | 'shared' = 'isolated'
): BrowserSessionRecord => ({
  id,
  name,
  profileMode,
  url: '',
  viewMode: 'host-stream',
  torMode: false,
  hybridSearch: true,
  aiWatchMode: true,
  lastFrame: null,
  smartResolution: null,
  studyData: null,
  flashcards: [],
  quizQuestions: [],
  copilotMessages: [],
  createdAt: Date.now(),
  updatedAt: Date.now(),
});

const INITIAL_BROWSER_SESSIONS: BrowserSessionRecord[] = [createDefaultBrowserSession()];

const sanitizeBrowserFrameForStorage = (frame?: BrowserFrame | null): BrowserFrame | null => {
  if (!frame) return null;
  return {
    ...frame,
    imageBase64: undefined,
  };
};

const trimBrowserSessions = (items: BrowserSessionRecord[]): BrowserSessionRecord[] => {
  const list =
    Array.isArray(items) && items.length > 0 ? items.slice(0, 12) : INITIAL_BROWSER_SESSIONS;
  return list.map((session) => ({
    ...session,
    profileMode: session.profileMode === 'shared' ? 'shared' : 'isolated',
    copilotMessages: Array.isArray(session.copilotMessages)
      ? trimMessagesForStorage(session.copilotMessages, 30)
      : [],
    lastFrame: sanitizeBrowserFrameForStorage(session.lastFrame),
    studyData: session.studyData
      ? {
          ...session.studyData,
          fullText: (session.studyData.fullText || '').slice(0, 16000),
          captionsText: (session.studyData.captionsText || '').slice(0, 12000),
          notes: (session.studyData.notes || '').slice(0, 12000),
        }
      : null,
    flashcards: Array.isArray(session.flashcards) ? session.flashcards.slice(0, 30) : [],
    quizQuestions: Array.isArray(session.quizQuestions) ? session.quizQuestions.slice(0, 20) : [],
    smartResolution: session.smartResolution
      ? {
          ...session.smartResolution,
          frame: undefined,
        }
      : null,
  }));
};

function sanitizeProfileSlug(raw: string): string {
  const base = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `${base || 'sessao'}-${Date.now().toString(36).slice(-4)}`;
}

function isLikelyNavigableUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^about:/i.test(trimmed)) return true;
  return /^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(trimmed);
}

function normalizeNavigableUrl(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed) || /^about:/i.test(trimmed)) return trimmed;
  const hostPart = trimmed.split('/')[0].split(':')[0].toLowerCase();
  return hostPart.endsWith('.onion') ? `http://${trimmed}` : `https://${trimmed}`;
}

function extractDomainShort(rawUrl?: string): string {
  if (!rawUrl || rawUrl === 'about:blank' || rawUrl === 'data:,') return 'Nova aba';
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname || rawUrl;
  } catch {
    return rawUrl.slice(0, 28);
  }
}

interface LiveBrowserViewProps {
  hostStatus: HostStatus;
  bridgeStatus: RealtimeBridgeStatus;
  projectMemory: A30ProjectMemory | null;
  vncUrl: string;
  selectedModel: string;
  browserFrame: BrowserFrame | null;
  onBrowserFrameUpdate: (frame: BrowserFrame) => void;
  onSendBrowserActionWs: (payload: Record<string, unknown>) => boolean;
  onSetBrowserStreamWs: (
    active: boolean,
    url?: string,
    profile?: { profileId?: string; profileMode?: 'isolated' | 'shared' }
  ) => boolean;
  onNavigateTab: (tab: WorkspaceTab) => void;
  pendingDispatch?: TabDispatchOrder | null;
  onConsumeDispatch?: (id: string) => void;
}

export const LiveBrowserView: React.FC<LiveBrowserViewProps> = ({
  hostStatus,
  bridgeStatus,
  projectMemory,
  vncUrl,
  selectedModel,
  browserFrame,
  onBrowserFrameUpdate,
  onSendBrowserActionWs,
  onSetBrowserStreamWs,
  onNavigateTab,
  pendingDispatch,
  onConsumeDispatch,
}) => {
  const [browserSessions, setBrowserSessions] = useSessionPersistedState<BrowserSessionRecord[]>(
    'a30_browser_sessions',
    INITIAL_BROWSER_SESSIONS,
    trimBrowserSessions
  );
  const [activeSessionId, setActiveSessionId] = useSessionPersistedState<string>(
    'a30_active_browser_session_id',
    DEFAULT_BROWSER_SESSION_ID
  );

  // In-memory live frames (keeps screenshot base64 per session during tab lifetime without filling sessionStorage)
  const [sessionFrames, setSessionFrames] = useState<Record<string, BrowserFrame>>({});
  const [hostActiveProfileId, setHostActiveProfileId] = useState<string>(
    browserFrame?.profileId || DEFAULT_BROWSER_SESSION_ID
  );

  const activeSession = useMemo(
    () =>
      browserSessions.find((s) => s.id === activeSessionId) ||
      browserSessions[0] ||
      INITIAL_BROWSER_SESSIONS[0],
    [browserSessions, activeSessionId]
  );

  const activeSessionIdRef = useRef(activeSession.id);
  activeSessionIdRef.current = activeSession.id;

  const updateSessionById = useCallback(
    (targetId: string, updater: (prev: BrowserSessionRecord) => BrowserSessionRecord) => {
      setBrowserSessions((prev) =>
        prev.map((s) => (s.id === targetId ? updater(s) : s))
      );
    },
    [setBrowserSessions]
  );

  const updateActiveSession = useCallback(
    (updater: (prev: BrowserSessionRecord) => BrowserSessionRecord) => {
      updateSessionById(activeSessionIdRef.current, updater);
    },
    [updateSessionById]
  );

  const pushSessionFrame = useCallback(
    (targetId: string, frame: BrowserFrame) => {
      const normalizedFrame: BrowserFrame = {
        ...frame,
        elements: Array.isArray(frame.elements) ? frame.elements : [],
        profileId: frame.profileId || targetId,
      };
      if (normalizedFrame.profileId) {
        setHostActiveProfileId(normalizedFrame.profileId);
      }
      setSessionFrames((prev) => ({
        ...prev,
        [targetId]: normalizedFrame,
      }));
      updateSessionById(targetId, (prev) => ({
        ...prev,
        url:
          normalizedFrame.url &&
          normalizedFrame.url !== 'about:blank' &&
          normalizedFrame.url !== 'data:,'
            ? normalizedFrame.url
            : prev.url,
        lastFrame: sanitizeBrowserFrameForStorage(normalizedFrame),
        updatedAt: Date.now(),
      }));
      if (targetId === activeSessionIdRef.current) {
        onBrowserFrameUpdate(normalizedFrame);
      }
    },
    [onBrowserFrameUpdate, updateSessionById]
  );

  // Session creation UI state
  const [creatingSession, setCreatingSession] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');
  const [newSessionMode, setNewSessionMode] = useState<'isolated' | 'shared'>('isolated');
  const [switchingProfile, setSwitchingProfile] = useState(false);

  const [urlInput, setUrlInput] = useState(
    activeSession.url || browserFrame?.url || ''
  );
  const [viewMode, setViewMode] = useState<BrowserViewMode>(
    hostStatus.online ? activeSession.viewMode || 'host-stream' : 'http-inspect'
  );
  const [liveStreamActive, setLiveStreamActive] = useState(false);
  const [loadingFrame, setLoadingFrame] = useState(false);
  const [typeText, setTypeText] = useState('');

  const copilotMessages = Array.isArray(activeSession.copilotMessages)
    ? activeSession.copilotMessages
    : [];
  const setCopilotMessages = useCallback(
    (updater: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => {
      updateActiveSession((prev) => {
        const current = Array.isArray(prev.copilotMessages) ? prev.copilotMessages : [];
        return {
          ...prev,
          copilotMessages: typeof updater === 'function' ? updater(current) : updater,
          updatedAt: Date.now(),
        };
      });
    },
    [updateActiveSession]
  );

  const [copilotInput, setCopilotInput] = useState('');
  const [copilotBusy, setCopilotBusy] = useState(false);
  const [copilotPhase, setCopilotPhase] = useState('');
  const [userChoseMode, setUserChoseMode] = useState(false);

  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attProcessing, setAttProcessing] = useState(false);
  const [attError, setAttError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleAddFiles = useCallback(
    async (files: FileList | File[]) => {
      if (!files || files.length === 0) return;
      setAttProcessing(true);
      setAttError(null);
      try {
        const res = await processFilesForChat(files, pendingAttachments.length);
        if (res.attachments.length > 0) {
          setPendingAttachments((prev) => [...prev, ...res.attachments].slice(0, 5));
        }
        if (res.errors.length > 0) {
          setAttError(res.errors.join(' · '));
        }
      } finally {
        setAttProcessing(false);
      }
    },
    [pendingAttachments.length]
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const files = extractClipboardFiles(e);
      if (files.length > 0) {
        e.preventDefault();
        void handleAddFiles(files);
      }
    },
    [handleAddFiles]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        void handleAddFiles(e.dataTransfer.files);
      }
    },
    [handleAddFiles]
  );

  const hybridSearch = activeSession.hybridSearch;
  const setHybridSearch = useCallback(
    (val: boolean | ((prev: boolean) => boolean)) => {
      updateActiveSession((prev) => ({
        ...prev,
        hybridSearch: typeof val === 'function' ? val(prev.hybridSearch) : val,
        updatedAt: Date.now(),
      }));
    },
    [updateActiveSession]
  );

  const smartResolution = activeSession.smartResolution || null;
  const setSmartResolution = useCallback(
    (val: SmartNavigateResult | null) => {
      updateActiveSession((prev) => ({
        ...prev,
        smartResolution: val ? { ...val, frame: undefined } : null,
        updatedAt: Date.now(),
      }));
    },
    [updateActiveSession]
  );
  const [smartBusy, setSmartBusy] = useState(false);

  const [torStatus, setTorStatus] = useState<TorBrowserStatus>({
    active: Boolean(browserFrame?.torMode || activeSession.torMode),
    torRunning: Boolean(browserFrame?.torMode || activeSession.torMode),
    torInstalled: true,
  });
  const [torBusy, setTorBusy] = useState(false);
  const [torRotating, setTorRotating] = useState(false);
  const [torMessage, setTorMessage] = useState<string | null>(null);

  const [diagnosticResult, setDiagnosticResult] = useState<string | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const copilotAbortRef = useRef<AbortController | null>(null);
  const pendingTorUrlRef = useRef<string | null>(null);

  // Displayed frame is bound to the currently selected session (standby sessions keep their own cached frame without polling)
  const displayedFrame = useMemo(() => {
    if (sessionFrames[activeSession.id]) return sessionFrames[activeSession.id];
    if (
      browserFrame &&
      (!browserFrame.profileId || browserFrame.profileId === activeSession.id)
    ) {
      return browserFrame;
    }
    return activeSession.lastFrame || null;
  }, [sessionFrames, activeSession.id, activeSession.lastFrame, browserFrame]);

  const loadingTimerRef = useRef<number | null>(null);
  const startLoadingWithGuard = useCallback(() => {
    setLoadingFrame(true);
    if (loadingTimerRef.current !== null) {
      window.clearTimeout(loadingTimerRef.current);
    }
    loadingTimerRef.current = window.setTimeout(() => {
      loadingTimerRef.current = null;
      setLoadingFrame(false);
    }, 20000);
  }, []);
  const clearLoadingState = useCallback(() => {
    if (loadingTimerRef.current !== null) {
      window.clearTimeout(loadingTimerRef.current);
      loadingTimerRef.current = null;
    }
    setLoadingFrame(false);
  }, []);

  useEffect(() => {
    return () => {
      if (loadingTimerRef.current !== null) {
        window.clearTimeout(loadingTimerRef.current);
      }
    };
  }, []);

  // Sync incoming WS / App browserFrame updates into the matching session
  useEffect(() => {
    if (!browserFrame) return;
    const ownerSessionId = browserFrame.profileId || activeSessionIdRef.current;
    if (browserFrame.profileId) {
      setHostActiveProfileId(browserFrame.profileId);
    }
    setSessionFrames((prev) => {
      const normalized: BrowserFrame = {
        ...browserFrame,
        elements: Array.isArray(browserFrame.elements)
          ? browserFrame.elements
          : prev[ownerSessionId]?.elements || [],
      };
      return { ...prev, [ownerSessionId]: normalized };
    });
    if (ownerSessionId === activeSessionIdRef.current) {
      clearLoadingState();
      if (browserFrame.url && browserFrame.mode === 'host-stream') {
        setUrlInput(browserFrame.url);
      }
      if (browserFrame.error) {
        setLiveStreamActive(false);
      }
    }
  }, [browserFrame, clearLoadingState]);

  useEffect(() => {
    if (!hostStatus.online) {
      setTorStatus((prev) => ({ ...prev, active: false, torRunning: false }));
      return;
    }
    let cancelled = false;
    api
      .getTorBrowserStatus()
      .then((st) => {
        if (!cancelled) {
          setTorStatus(st);
          if (st.active) {
            setViewMode('host-stream');
          }
        }
      })
      .catch(() => {
        // ignore transient status poll error
      });
    return () => {
      cancelled = true;
    };
  }, [hostStatus.online]);

  useEffect(() => {
    if (displayedFrame?.torMode !== undefined) {
      setTorStatus((prev) =>
        prev.active === Boolean(displayedFrame.torMode)
          ? prev
          : { ...prev, active: Boolean(displayedFrame.torMode) }
      );
    }
  }, [displayedFrame?.torMode]);

  const handleDiagnoseHostBrowser = async () => {
    if (!hostStatus.online || diagnosing) return;
    setDiagnosing(true);
    try {
      const res = await api.executeHostCommand(
        'echo "Termux Chrome:" $(which chromium-browser chromium 2>/dev/null); echo "Termux Driver:" $(which chromedriver 2>/dev/null); echo "Python Selenium:" $(python3 -c "import selenium; print(selenium.__version__)" 2>&1)',
        'normal'
      );
      setDiagnosticResult(res.saida || 'Sem saída do diagnóstico.');
    } catch (err) {
      setDiagnosticResult(`Falha no diagnóstico: ${(err as Error).message}`);
    } finally {
      setDiagnosing(false);
    }
  };

  const formatFriendlyBrowserError = (raw: string): string => {
    if (raw.includes('no chrome binary') || raw.includes('/usr/bin/chromium-browser')) {
      return `O servidor no hospedeiro tentou abrir o navegador em /usr/bin/chromium-browser (caminho do Ubuntu Chroot), mas no Termux nativo o binário fica em /data/data/com.termux/files/usr/bin/chromium-browser. Atualize para o script v${HOST_SERVER_VERSION} (FastAPI + WebSockets) na aba Hospedeiro para detecção automática.`;
    }
    if (raw.includes('Connection refused') && raw.includes('9515')) {
      return `A porta 9515 do ChromeDriver não abriu no Ubuntu Chroot. Atualize para a versão v${HOST_SERVER_VERSION} na aba Hospedeiro para usar o Chromium e ChromeDriver nativos do Termux automaticamente.`;
    }
    if (raw.includes('não conectado') && hostStatus.online) {
      return 'A ponte WebSocket ainda estava sincronizando a sessão do hospedeiro. Clique em "Tentar Novamente" para abrir via sessão ativa.';
    }
    return raw;
  };

  const imgRef = useRef<HTMLImageElement | null>(null);
  const lastObservedUrlRef = useRef<string>('');
  const voice = useVoiceChat();
  const wasCopilotBusyRef = useRef(false);
  const lastSpokenIdRef = useRef<string | null>(null);

  useEffect(() => {
    const finished = wasCopilotBusyRef.current && !copilotBusy;
    wasCopilotBusyRef.current = copilotBusy;
    if (!finished || !voice.voiceEnabled) return;
    const last = copilotMessages[copilotMessages.length - 1];
    if (last && last.role === 'assistant' && last.content && lastSpokenIdRef.current !== last.id) {
      lastSpokenIdRef.current = last.id;
      const { cleanText } = extractNextStepSuggestions(last.content);
      voice.speakMessage(last.id, cleanText || last.content);
    }
  }, [copilotBusy, copilotMessages, voice]);

  useEffect(() => {
    if (!userChoseMode && hostStatus.online && viewMode !== 'host-stream') {
      setViewMode('host-stream');
    }
  }, [hostStatus.online, userChoseMode, viewMode]);

  useEffect(() => {
    setLiveStreamActive(bridgeStatus.streamingBrowser);
  }, [bridgeStatus.streamingBrowser]);

  useEffect(() => {
    return () => {
      onSetBrowserStreamWs(false);
    };
  }, [onSetBrowserStreamWs]);

  const activeProfilePayload = useMemo(
    () => ({
      profileId: activeSession.id,
      profileMode: activeSession.profileMode,
    }),
    [activeSession.id, activeSession.profileMode]
  );

  const fetchFrame = useCallback(
    async (explicitUrl?: string) => {
      const targetSessionId = activeSession.id;
      const targetProfile = {
        profileId: activeSession.id,
        profileMode: activeSession.profileMode,
      };
      startLoadingWithGuard();
      try {
        if (viewMode === 'http-inspect' && !torStatus.active) {
          const target = explicitUrl || urlInput;
          const res = await api.inspectPublicWeb(target);
          pushSessionFrame(targetSessionId, res.frame);
          setUrlInput(res.frame.url);
        } else if (viewMode === 'host-stream' || viewMode === 'study' || torStatus.active) {
          const forceHttpFallback =
            Boolean(displayedFrame?.error?.includes('não conectado')) || !bridgeStatus.clientWsConnected;
          const sentWs = !forceHttpFallback
            ? onSendBrowserActionWs({
                acao: 'observe',
                ...(explicitUrl ? { url: explicitUrl } : {}),
                ...(torStatus.active ? { torMode: true } : {}),
                profileId: targetProfile.profileId,
                profileMode: targetProfile.profileMode,
              })
            : false;
          if (sentWs) {
            return;
          }
          const res = await api.getHostBrowserFrame(explicitUrl, torStatus.active, targetProfile);
          if (res.upgradeRequired) {
            pushSessionFrame(targetSessionId, {
              url: explicitUrl || urlInput,
              title: `Atualização v${HOST_SERVER_VERSION} necessária no hospedeiro`,
              textSnippet: res.error || '',
              elements: [],
              timestamp: Date.now(),
              viewportWidth: 1080,
              viewportHeight: 1920,
              mode: 'host-stream',
              profileId: targetProfile.profileId,
              profileMode: targetProfile.profileMode,
              upgradeRequired: true,
              error: res.error,
            });
            setLiveStreamActive(false);
          } else if (res.error || res.status === 'erro') {
            pushSessionFrame(targetSessionId, {
              url: explicitUrl || urlInput,
              title: 'Erro no navegador do hospedeiro',
              textSnippet: '',
              elements: [],
              timestamp: Date.now(),
              viewportWidth: 1080,
              viewportHeight: 1920,
              mode: 'host-stream',
              profileId: targetProfile.profileId,
              profileMode: targetProfile.profileMode,
              error: res.error || res.saida || 'Falha desconhecida no navegador.',
            });
            setLiveStreamActive(false);
          } else if (res.frame) {
            pushSessionFrame(targetSessionId, {
              ...res.frame,
              mode: 'host-stream',
              profileId: res.frame.profileId || targetProfile.profileId,
              profileMode: res.frame.profileMode || targetProfile.profileMode,
            });
            if (res.frame.url && targetSessionId === activeSessionIdRef.current) {
              setUrlInput(res.frame.url);
            }
          }
        }
      } catch (err) {
        pushSessionFrame(targetSessionId, {
          url: explicitUrl || urlInput,
          title: 'Erro ao carregar página',
          textSnippet: '',
          elements: [],
          timestamp: Date.now(),
          viewportWidth: 1080,
          viewportHeight: 1920,
          mode: viewMode === 'http-inspect' || viewMode === 'vnc' ? viewMode : 'host-stream',
          profileId: targetProfile.profileId,
          profileMode: targetProfile.profileMode,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        clearLoadingState();
      }
    },
    [
      activeSession.id,
      activeSession.profileMode,
      bridgeStatus.clientWsConnected,
      clearLoadingState,
      displayedFrame?.error,
      urlInput,
      viewMode,
      torStatus.active,
      onSendBrowserActionWs,
      pushSessionFrame,
      startLoadingWithGuard,
    ]
  );

  const toggleLiveStream = () => {
    const next = !liveStreamActive;
    setLiveStreamActive(next);
    const sent = onSetBrowserStreamWs(
      next,
      next && !displayedFrame?.url ? urlInput : undefined,
      activeProfilePayload
    );
    if (!sent && next) {
      void fetchFrame(urlInput);
    }
  };

  const handleSelectSession = useCallback(
    (targetId: string) => {
      if (targetId === activeSession.id) return;
      const target = browserSessions.find((s) => s.id === targetId);
      if (!target) return;

      // Stop active JPEG streaming immediately so only the newly active session can ever stream
      if (liveStreamActive) {
        setLiveStreamActive(false);
        onSetBrowserStreamWs(false);
      }
      if (copilotBusy && copilotAbortRef.current) {
        copilotAbortRef.current.abort();
        copilotAbortRef.current = null;
        setCopilotBusy(false);
      }

      setTorMessage(null);
      setDiagnosticResult(null);
      setActiveSessionId(targetId);
      setUrlInput(target.url || '');
      setViewMode(hostStatus.online ? target.viewMode || 'host-stream' : 'http-inspect');

      const cached = sessionFrames[targetId] || target.lastFrame;
      if (cached) {
        onBrowserFrameUpdate(cached);
      }
    },
    [
      activeSession.id,
      browserSessions,
      copilotBusy,
      hostStatus.online,
      liveStreamActive,
      onBrowserFrameUpdate,
      onSetBrowserStreamWs,
      sessionFrames,
      setActiveSessionId,
    ]
  );

  const handleCreateSession = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName =
      newSessionName.trim() || `Sessão ${browserSessions.length + 1}`;
    const id = sanitizeProfileSlug(cleanedName);
    const created = createDefaultBrowserSession(id, cleanedName, newSessionMode);

    if (liveStreamActive) {
      setLiveStreamActive(false);
      onSetBrowserStreamWs(false);
    }

    setBrowserSessions((prev) => [created, ...prev].slice(0, 12));
    setActiveSessionId(id);
    setUrlInput(created.url);
    setViewMode(hostStatus.online ? 'host-stream' : 'http-inspect');
    setCreatingSession(false);
    setNewSessionName('');
    setTorMessage(null);
    setDiagnosticResult(null);
  };

  const handleToggleSessionProfileMode = () => {
    const nextMode: 'isolated' | 'shared' =
      activeSession.profileMode === 'isolated' ? 'shared' : 'isolated';
    updateActiveSession((prev) => ({
      ...prev,
      profileMode: nextMode,
      updatedAt: Date.now(),
    }));
  };

  const handleDeleteSession = (targetId: string) => {
    if (browserSessions.length <= 1) return;
    const remaining = browserSessions.filter((s) => s.id !== targetId);
    setBrowserSessions(remaining);
    setSessionFrames((prev) => {
      const copy = { ...prev };
      delete copy[targetId];
      return copy;
    });
    if (targetId === activeSession.id && remaining[0]) {
      handleSelectSession(remaining[0].id);
    }
  };

  const handleActivateProfileOnHost = async () => {
    if (!hostStatus.online || switchingProfile) return;
    setSwitchingProfile(true);
    setLoadingFrame(true);
    try {
      const res = await api.sendHostBrowserAction({
        acao: 'switch_profile',
        profileId: activeSession.id,
        profileMode: activeSession.profileMode,
        ...(activeSession.url && activeSession.url !== 'about:blank'
          ? { url: activeSession.url }
          : {}),
        ...(torStatus.active ? { torMode: true } : {}),
      });
      if (res.frame) {
        pushSessionFrame(activeSession.id, {
          ...res.frame,
          mode: 'host-stream',
          profileId: activeSession.id,
          profileMode: activeSession.profileMode,
        });
      }
      setHostActiveProfileId(activeSession.id);
    } catch (err) {
      setDiagnosticResult(
        `Falha ao ativar perfil sob demanda: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setSwitchingProfile(false);
      setLoadingFrame(false);
    }
  };

  const handleCopilotAsk = useCallback(
    async (
      promptText: string,
      frameOverride?: BrowserFrame,
      studyOverride?: BrowserStudyExtract | null,
      options?: { isAutoObservation?: boolean; attachmentsOverride?: ChatAttachment[] }
    ) => {
      const rawText = promptText.trim();
      const isAuto = Boolean(options?.isAutoObservation);
      const usedAttachments = isAuto
        ? []
        : options?.attachmentsOverride ?? pendingAttachments;
      if ((!rawText && usedAttachments.length === 0) || copilotBusy) return;
      const text = rawText || 'Analise este anexo e explique o que você vê.';

      const targetSessionId = activeSession.id;
      const targetSessionName = activeSession.name;
      const targetProfileMode = activeSession.profileMode;
      const currentMsgs = Array.isArray(activeSession.copilotMessages)
        ? activeSession.copilotMessages
        : [];
      const activeStudy =
        studyOverride !== undefined ? studyOverride : activeSession.studyData || null;

      const existingGoal = (activeSession.conversationGoal || '').trim();
      const derivedGoal = !isAuto
        ? text.length > 8
          ? text.slice(0, 240)
          : existingGoal || text
        : existingGoal ||
          currentMsgs
            .filter((m) => m.role === 'user' && !m.isAutoObservation)
            .slice(-2)
            .map((m) => m.content)
            .join(' → ')
            .slice(0, 240);

      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: text,
        timestamp: Date.now(),
        ...(isAuto ? { isAutoObservation: true } : {}),
        ...(usedAttachments.length > 0 ? { attachments: usedAttachments } : {}),
      };
      const assistantId = crypto.randomUUID();
      const nextHistory = [...currentMsgs, userMsg];
      updateSessionById(targetSessionId, (prev) => ({
        ...prev,
        ...(derivedGoal ? { conversationGoal: derivedGoal } : {}),
        copilotMessages: [
          ...nextHistory,
          {
            id: assistantId,
            role: 'assistant',
            content: '',
            timestamp: Date.now(),
            model: selectedModel,
            toolSteps: [],
          },
        ],
        updatedAt: Date.now(),
      }));
      if (!isAuto && !options?.attachmentsOverride && usedAttachments.length > 0) {
        setPendingAttachments([]);
        setAttError(null);
      }
      setCopilotBusy(true);
      setCopilotPhase(
        usedAttachments.some((a) => a.kind === 'image')
          ? 'Analisando anexo com Visão IA...'
          : 'Processando comando...'
      );

      const activeFrame = frameOverride || displayedFrame;

      // Prioritize real conversation turns so auto-observations never crowd out user context
      const realTurns = nextHistory.filter((m) => !m.isAutoObservation);
      const recentAuto = nextHistory.filter((m) => m.isAutoObservation).slice(-2);
      const contextualMessages = [...realTurns.slice(-14), ...recentAuto]
        .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
        .slice(-16);

      const conversationSummary = realTurns
        .slice(-6)
        .map((m) => `${m.role === 'user' ? 'Usuário' : 'IA'}: ${m.content.slice(0, 220)}`)
        .join('\n');

      const ctrl = new AbortController();
      copilotAbortRef.current = ctrl;

      try {
        await api.streamAgentChat(
          {
            messages: toApiChatMessages(contextualMessages, 16),
            model: selectedModel,
            autoTools: true,
            agentScope: 'browser',
            systemContext: {
              browser: activeFrame
                ? {
                    sessionId: targetSessionId,
                    sessionName: targetSessionName,
                    profileId: targetSessionId,
                    profileMode: targetProfileMode,
                    studyMode: viewMode === 'study',
                    studyData: activeStudy,
                    conversationGoal: derivedGoal,
                    conversationSummary,
                    url: activeFrame.url,
                    title: activeFrame.title,
                    mode: activeFrame.mode,
                    torMode: torStatus.active,
                    textSnippet: activeFrame.textSnippet || '',
                    formFields: Array.isArray(activeFrame.formFields)
                      ? activeFrame.formFields.slice(0, 20)
                      : [],
                    elements: Array.isArray(activeFrame.elements)
                      ? activeFrame.elements.slice(0, 60)
                      : [],
                  }
                : {
                    sessionId: targetSessionId,
                    sessionName: targetSessionName,
                    profileId: targetSessionId,
                    profileMode: targetProfileMode,
                    studyMode: viewMode === 'study',
                    studyData: activeStudy,
                    conversationGoal: derivedGoal,
                    conversationSummary,
                    url: activeSession.url || '',
                    title: torStatus.active
                      ? 'Navegador Tor Ativo (Deep Web / Dark Web)'
                      : `Sessão ${targetSessionName} (${targetProfileMode})`,
                    mode: viewMode,
                    torMode: torStatus.active,
                    textSnippet: '',
                    elements: [],
                  },
            },
          },
          {
            onStatus: (s) => {
              if (s.phase === 'thinking') {
                updateSessionById(targetSessionId, (prev) => ({
                  ...prev,
                  copilotMessages: prev.copilotMessages.map((m) =>
                    m.id === assistantId && m.content ? { ...m, content: '' } : m
                  ),
                }));
              }
              setCopilotPhase(
                s.phase === 'analyzing_image'
                  ? `Lendo imagem/print (${s.detail || 'Visão IA'})...`
                  : s.phase === 'cache_hit'
                  ? `Cache Local (${s.model})...`
                  : s.phase === 'thinking'
                  ? `Raciocinando (${s.model})...`
                  : s.phase
              );
            },
            onToken: (tk) => {
              if (!tk?.delta) return;
              setCopilotPhase(tk.model ? `Respondendo (${tk.model})...` : 'Respondendo ao vivo...');
              updateSessionById(targetSessionId, (prev) => ({
                ...prev,
                copilotMessages: prev.copilotMessages.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        content: `${m.content || ''}${tk.delta}`,
                        ...(tk.model ? { model: tk.model } : {}),
                      }
                    : m
                ),
              }));
            },
            onToolCall: (tc) => {
              setCopilotPhase(`Executando ${tc.name}...`);
              updateSessionById(targetSessionId, (prev) => ({
                ...prev,
                copilotMessages: prev.copilotMessages.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        toolSteps: [
                          ...(m.toolSteps || []),
                          {
                            id: tc.id,
                            name: tc.name,
                            args: tc.args,
                            status: 'running',
                            timestamp: Date.now(),
                          },
                        ],
                      }
                    : m
                ),
              }));
            },
            onToolResult: (tr) => {
              updateSessionById(targetSessionId, (prev) => ({
                ...prev,
                copilotMessages: prev.copilotMessages.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        toolSteps: (m.toolSteps || []).map((s) =>
                          s.id === tr.id
                            ? {
                                ...s,
                                output: tr.output,
                                status: tr.output.startsWith('Erro') ? 'error' : 'completed',
                              }
                            : s
                        ),
                      }
                    : m
                ),
              }));
            },
            onBrowserFrame: (frame) => {
              if (frame.url) {
                lastObservedUrlRef.current = frame.url;
              }
              pushSessionFrame(targetSessionId, {
                ...frame,
                profileId: frame.profileId || targetSessionId,
                profileMode: frame.profileMode || targetProfileMode,
              });
              if (frame.url && targetSessionId === activeSessionIdRef.current) {
                setUrlInput(frame.url);
              }
            },
            onAssistantAttachments: (atts) => {
              if (!Array.isArray(atts) || atts.length === 0) return;
              updateSessionById(targetSessionId, (prev) => ({
                ...prev,
                copilotMessages: prev.copilotMessages.map((m) =>
                  m.id === assistantId
                    ? { ...m, attachments: [...(m.attachments || []), ...atts] }
                    : m
                ),
              }));
            },
            onMessage: (data) => {
              const artifacts = extractStudyArtifacts(data.content);
              updateSessionById(targetSessionId, (prev) => {
                const nextFlashcards: StudyFlashcard[] =
                  artifacts.flashcards.length > 0
                    ? artifacts.flashcards.map((fc) => ({
                        id: crypto.randomUUID(),
                        front: fc.front,
                        back: fc.back,
                        mastered: false,
                      }))
                    : prev.flashcards || [];
                const nextQuiz: StudyQuizQuestion[] =
                  artifacts.quiz.length > 0
                    ? artifacts.quiz.map((q) => ({
                        id: crypto.randomUUID(),
                        question: q.question,
                        options: q.options,
                        correctIndex: q.correctIndex,
                        explanation: q.explanation,
                      }))
                    : prev.quizQuestions || [];
                return {
                  ...prev,
                  flashcards: nextFlashcards,
                  quizQuestions: nextQuiz,
                  copilotMessages: prev.copilotMessages.map((m) =>
                    m.id === assistantId
                      ? {
                          ...m,
                          content: data.content,
                          model: data.model,
                          cacheHit: Boolean(data.cacheHit),
                          ...(Array.isArray(data.attachments) && data.attachments.length > 0
                            ? { attachments: data.attachments }
                            : {}),
                        }
                      : m
                  ),
                  updatedAt: Date.now(),
                };
              });
            },
            onError: (err) => {
              updateSessionById(targetSessionId, (prev) => ({
                ...prev,
                copilotMessages: prev.copilotMessages.map((m) =>
                  m.id === assistantId ? { ...m, content: `Erro: ${err}` } : m
                ),
              }));
            },
          },
          ctrl.signal
        );
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          updateSessionById(targetSessionId, (prev) => ({
            ...prev,
            copilotMessages: prev.copilotMessages.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    content: `Erro: ${err instanceof Error ? err.message : String(err)}`,
                  }
                : m
            ),
          }));
        }
      } finally {
        copilotAbortRef.current = null;
        setCopilotBusy(false);
        setCopilotPhase('');
      }
    },
    [
      activeSession.id,
      activeSession.name,
      activeSession.profileMode,
      activeSession.conversationGoal,
      activeSession.copilotMessages,
      activeSession.studyData,
      activeSession.url,
      copilotBusy,
      displayedFrame,
      pendingAttachments,
      pushSessionFrame,
      selectedModel,
      torStatus.active,
      updateSessionById,
      viewMode,
    ]
  );

  const copilotDispatchRef = useRef(handleCopilotAsk);
  copilotDispatchRef.current = handleCopilotAsk;
  const handledDispatchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingDispatch || handledDispatchIdRef.current === pendingDispatch.id) return;
    handledDispatchIdRef.current = pendingDispatch.id;
    onConsumeDispatch?.(pendingDispatch.id);

    const urlHint = pendingDispatch.browserUrl?.trim();
    if (urlHint) {
      setUrlInput(urlHint);
    }
    const orderText = urlHint && !pendingDispatch.instruction.includes(urlHint)
      ? `[Ordem do Painel] URL sugerida: ${urlHint}\n${pendingDispatch.instruction}`
      : `[Ordem do Painel] ${pendingDispatch.instruction}`;

    if (pendingDispatch.autoExecute) {
      void copilotDispatchRef.current(orderText);
    } else {
      setCopilotInput(orderText);
    }
  }, [pendingDispatch, onConsumeDispatch]);

  const torAutoNavigatedRef = useRef(false);

  useEffect(() => {
    if (!hostStatus.online || !torStatus.active) return;
    if (torStatus.torRunning && !torStatus.bootstrapping && torStatus.torIp) return;

    let cancelled = false;
    let attempts = 0;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const pollTorReady = async () => {
      if (cancelled || attempts >= 36) return;
      attempts += 1;
      try {
        const st = await api.getTorBrowserStatus();
        if (cancelled) return;
        setTorStatus(st);
        if (!st.active) return;

        if (st.installing) {
          setTorMessage('Instalando pacote Tor no Termux em segundo plano (primeira vez)...');
        } else if (!st.torRunning || st.bootstrapping) {
          const pct = typeof st.bootstrapPct === 'number' ? st.bootstrapPct : 0;
          setTorMessage(`Construindo circuito anônimo Tor (${pct}%)...`);
        } else {
          setTorMessage(
            st.torIp
              ? `Rede Tor ativa (${st.torIp}). Agora toda busca e navegação passa pela Deep/Dark Web.`
              : 'Rede Tor ativa. Agora toda busca e navegação passa pela Deep/Dark Web.'
          );
          const targetAfterBoot = pendingTorUrlRef.current || 'https://ahmia.fi/';
          if (
            !torAutoNavigatedRef.current &&
            (pendingTorUrlRef.current ||
              !displayedFrame?.url ||
              displayedFrame.url === 'about:blank' ||
              displayedFrame.url === 'data:,')
          ) {
            torAutoNavigatedRef.current = true;
            pendingTorUrlRef.current = null;
            setUrlInput(targetAfterBoot);
            void fetchFrame(targetAfterBoot);
          }
          if (st.torIp || attempts >= 4) return;
        }
      } catch {
        // ignore transient poll error while bootstrapping
      }
      if (!cancelled) {
        timerId = setTimeout(() => void pollTorReady(), 2500);
      }
    };

    timerId = setTimeout(() => void pollTorReady(), 2200);
    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [
    hostStatus.online,
    torStatus.active,
    torStatus.torRunning,
    torStatus.bootstrapping,
    torStatus.torIp,
    displayedFrame?.url,
    fetchFrame,
  ]);

  const handleToggleTor = async () => {
    if (torBusy || !hostStatus.online) return;
    const nextEnabled = !torStatus.active;
    torAutoNavigatedRef.current = false;
    setTorBusy(true);
    setTorMessage(
      nextEnabled
        ? 'Iniciando serviço Tor no Termux e isolando navegador Chromium...'
        : 'Encerrando sessão Tor e apagando perfil temporário...'
    );
    try {
      if (nextEnabled) {
        setUserChoseMode(true);
        setViewMode('host-stream');
        if (liveStreamActive) {
          setLiveStreamActive(false);
          onSetBrowserStreamWs(false);
        }
      }
      const res = await api.toggleTorBrowser(nextEnabled);
      setTorStatus(res.status);
      updateActiveSession((prev) => ({
        ...prev,
        torMode: res.status.active,
        viewMode: res.status.active ? 'host-stream' : prev.viewMode,
        updatedAt: Date.now(),
      }));
      if (res.frame) {
        pushSessionFrame(activeSession.id, {
          ...res.frame,
          mode: 'host-stream',
          torMode: res.status.active,
          profileId: activeSession.id,
          profileMode: activeSession.profileMode,
        });
        if (res.frame.url && res.frame.url !== 'about:blank' && res.frame.url !== 'data:,') {
          setUrlInput(res.frame.url);
        }
      }
      if (nextEnabled && res.status.active) {
        if (res.status.installing) {
          setTorMessage('Instalando pacote Tor no Termux em segundo plano (primeira vez)...');
        } else if (!res.status.torRunning || res.status.bootstrapping) {
          const pct = typeof res.status.bootstrapPct === 'number' ? res.status.bootstrapPct : 0;
          setTorMessage(`Construindo circuito anônimo Tor (${pct}%)...`);
        } else {
          setTorMessage(
            res.status.torIp
              ? `Rede Tor ativa (${res.status.torIp}). Abrindo Ahmia pela Deep/Dark Web...`
              : 'Rede Tor ativa. Abrindo Ahmia pela Deep/Dark Web...'
          );
          torAutoNavigatedRef.current = true;
          setUrlInput('https://ahmia.fi/');
          void fetchFrame('https://ahmia.fi/');
        }
      } else if (!nextEnabled) {
        setTorMessage('Modo Tor desligado. Perfil descartável apagado.');
      }
    } catch (err) {
      setTorMessage(err instanceof Error ? err.message : 'Falha ao alternar Modo Tor.');
    } finally {
      setTorBusy(false);
    }
  };

  const handleRotateTorIp = async () => {
    if (torRotating || !torStatus.active) return;
    setTorRotating(true);
    try {
      const res = await api.newTorIdentity();
      if (res.torIp) {
        setTorStatus((prev) => ({
          ...prev,
          torIp: res.torIp,
          isTorConfirmed: res.isTorConfirmed ?? prev.isTorConfirmed,
        }));
        setTorMessage(`Novo circuito Tor conectado · IP de saída: ${res.torIp}`);
      } else {
        setTorMessage('Novo circuito Tor solicitado (NEWNYM).');
      }
    } catch (err) {
      setTorMessage(err instanceof Error ? err.message : 'Falha ao trocar IP Tor.');
    } finally {
      setTorRotating(false);
    }
  };

  // Sync URL ref silently on page changes — browser context stays in memory and is only sent when the user asks something
  useEffect(() => {
    if (!displayedFrame || displayedFrame.error) return;
    const currentUrl = (displayedFrame.url || '').trim();
    if (!currentUrl || currentUrl === 'about:blank' || currentUrl === 'data:,') {
      return;
    }
    if (currentUrl !== lastObservedUrlRef.current) {
      lastObservedUrlRef.current = currentUrl;
    }
  }, [displayedFrame]);

  const [pdfDownloading, setPdfDownloading] = useState(false);
  const [activeTabIdx, setActiveTabIdx] = useState(0);

  const handleBrowserAction = async (
    acao:
      | 'goto'
      | 'click'
      | 'type'
      | 'scroll'
      | 'scroll_to'
      | 'hover'
      | 'key'
      | 'new_tab'
      | 'switch_tab'
      | 'close_tab'
      | 'viewport'
      | 'pdf'
      | 'reset'
      | 'execute'
      | 'back'
      | 'forward'
      | 'reload',
    extra?: {
      url?: string;
      seletor?: string;
      x?: number;
      y?: number;
      texto?: string;
      submit?: boolean;
      deltaY?: number;
      indice?: number;
      codigo?: string;
      script?: string;
      largura?: number;
      altura?: number;
    }
  ) => {
    if (viewMode === 'http-inspect' && !torStatus.active) {
      if (acao === 'goto' && extra?.url) {
        await fetchFrame(extra.url);
      }
      return;
    }

    const targetSessionId = activeSession.id;
    const targetProfile = {
      profileId: activeSession.id,
      profileMode: activeSession.profileMode,
    };

    startLoadingWithGuard();
    const payloadExtra = {
      ...extra,
      ...(torStatus.active ? { torMode: true } : {}),
      profileId: targetProfile.profileId,
      profileMode: targetProfile.profileMode,
    };
    const useHttpDirect =
      acao === 'pdf' ||
      acao === 'reset' ||
      !bridgeStatus.clientWsConnected ||
      Boolean(displayedFrame?.error?.includes('não conectado'));
    if (!useHttpDirect) {
      const sentViaWs = onSendBrowserActionWs({ acao, ...payloadExtra });
      if (sentViaWs) {
        return;
      }
    }

    try {
      const res =
        acao === 'reset'
          ? await api.resetHostBrowser(torStatus.active, targetProfile)
          : await api.sendHostBrowserAction({ acao, ...payloadExtra });
      if ('pdf' in res && res.pdf) {
        const binStr = atob(res.pdf);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i += 1) bytes[i] = binStr.charCodeAt(i);
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = `pagina_a30_${Date.now()}.pdf`;
        a.click();
        URL.revokeObjectURL(blobUrl);
      }
      if ('error' in res && (res.error || (!res.frame && res.saida))) {
        pushSessionFrame(targetSessionId, {
          url: extra?.url || urlInput,
          title: 'Erro no navegador do hospedeiro',
          textSnippet: '',
          elements: [],
          timestamp: Date.now(),
          viewportWidth: 1080,
          viewportHeight: 1920,
          mode: 'host-stream',
          torMode: torStatus.active,
          profileId: targetProfile.profileId,
          profileMode: targetProfile.profileMode,
          upgradeRequired: 'upgradeRequired' in res ? res.upgradeRequired : undefined,
          error: res.error || res.saida || 'Falha ao executar ação no navegador.',
        });
      } else if (res.frame) {
        pushSessionFrame(targetSessionId, {
          ...res.frame,
          mode: 'host-stream',
          torMode: torStatus.active || res.frame.torMode,
          profileId: res.frame.profileId || targetProfile.profileId,
          profileMode: res.frame.profileMode || targetProfile.profileMode,
        });
        if (res.frame.url && targetSessionId === activeSessionIdRef.current) {
          setUrlInput(res.frame.url);
        }
      }
    } catch (err) {
      pushSessionFrame(targetSessionId, {
        url: urlInput,
        title: 'Falha na ação do navegador',
        textSnippet: '',
        elements: [],
        timestamp: Date.now(),
        viewportWidth: 1080,
        viewportHeight: 1920,
        mode: 'host-stream',
        torMode: torStatus.active,
        profileId: targetProfile.profileId,
        profileMode: targetProfile.profileMode,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearLoadingState();
    }
  };

  const handleExportPdf = async () => {
    if (pdfDownloading || !hostStatus.online) return;
    setPdfDownloading(true);
    try {
      await handleBrowserAction('pdf');
    } finally {
      setPdfDownloading(false);
    }
  };

  const handleImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!imgRef.current || !displayedFrame) return;
    const rect = imgRef.current.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;
    const hostX = Math.round(relX * (displayedFrame.viewportWidth || 1080));
    const hostY = Math.round(relY * (displayedFrame.viewportHeight || 1920));
    void handleBrowserAction('click', { x: hostX, y: hostY });
  };

  const dynamicBrowserNextSteps = useMemo<Array<string | NextStepActionItem>>(() => {
    const lastAssistant = [...copilotMessages]
      .reverse()
      .find((m) => m.role === 'assistant' && Boolean(m.content));
    if (lastAssistant) {
      const { suggestions } = extractNextStepSuggestions(lastAssistant.content);
      if (suggestions.length > 0) return suggestions;
    }

    const actions: Array<string | NextStepActionItem> = [];
    if (displayedFrame?.error) {
      if (hostStatus.online) {
        actions.push({
          id: 'browser-diag',
          label: 'Diagnosticar Chromium no hospedeiro',
          onSelect: () => void handleDiagnoseHostBrowser(),
        });
      } else {
        actions.push({
          id: 'browser-http-fallback',
          label: 'Alternar para Inspeção HTTP na nuvem',
          onSelect: () => {
            setUserChoseMode(true);
            setViewMode('http-inspect');
            void fetchFrame(urlInput);
          },
        });
      }
      actions.push('Analise este erro do navegador e sugira a correção mais rápida.');
      return actions.slice(0, 4);
    }

    if (torStatus.active) {
      actions.push('Verifique meu IP de saída e anonimato em https://check.torproject.org');
      actions.push('Analise os links da página Tor atual e liste os mais seguros');
      if (displayedFrame?.url) {
        actions.push('Resuma o conteúdo visível agora sem vazar dados locais');
      }
      return actions.slice(0, 4);
    }

    if (viewMode === 'study') {
      actions.push('Explique a aula extraída passo a passo com exemplos práticos');
      actions.push('Crie 5 flashcards no bloco [FLASHCARDS] para revisão');
      actions.push('Gere um simulado com 4 questões no bloco [QUIZ]');
      return actions.slice(0, 4);
    }

    if (displayedFrame?.url && displayedFrame.url !== 'about:blank') {
      actions.push('Resuma a página atual e liste os próximos cliques úteis');
      if ((displayedFrame.formFields?.length || 0) > 0 || (displayedFrame.elements?.length || 0) > 0) {
        actions.push('Identifique campos e botões principais visíveis na tela agora');
      }
      actions.push('Extraia o conteúdo desta aula para estudar como professor');
    } else {
      actions.push('Busque e abra uma fonte confiável sobre o projeto atual');
      actions.push('Pesquise exemplos práticos no GitHub para o meu workspace');
      if (hostStatus.online && hostActiveProfileId !== activeSession.id) {
        actions.push({
          id: 'activate-profile',
          label: `Ativar perfil "${activeSession.name}" no host`,
          onSelect: () => void handleActivateProfileOnHost(),
        });
      }
    }
    return actions.slice(0, 4);
  }, [
    copilotMessages,
    displayedFrame,
    hostStatus.online,
    torStatus.active,
    urlInput,
    viewMode,
    hostActiveProfileId,
    activeSession.id,
    activeSession.name,
  ]);

  const isSessionActiveOnHost =
    hostStatus.online &&
    (hostActiveProfileId === activeSession.id ||
      displayedFrame?.profileId === activeSession.id);

  return (
    <div className="space-y-4 min-w-0 max-w-full">
      <SuperAgentInlineDrawer mode="browser" />
      {/* Top Navigation, Sessions Bar & Controls */}
      <div className="p-3 sm:p-4 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 space-y-3 shadow-[0_0_24px_rgba(0,0,0,0.55)] min-w-0">
        {/* Browser Sessions Bar (On-Demand Isolated Profiles — 1 Chromium at a time) */}
        <div className="rounded-lg border border-emerald-500/20 bg-[#05080C] p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-200 whitespace-nowrap">
                Sessões do Navegador ({browserSessions.length})
              </span>
              <span className="text-[11px] text-slate-500 hidden sm:inline">
                1 Chromium ativo por vez · inativas em espera (0 MB extra)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleSessionProfileMode}
                title={
                  activeSession.profileMode === 'isolated'
                    ? 'Perfil Isolado: cookies, logins e localStorage salvos separados em ~/agente_a30/browser_profiles/'
                    : 'Perfil Compartilhado: troca rápida usando o perfil padrão do Chromium'
                }
                className={`min-h-[32px] px-2.5 py-1 rounded-md border text-[11px] font-medium flex items-center gap-1.5 transition-colors ${
                  activeSession.profileMode === 'isolated'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-sky-500/40 bg-sky-500/10 text-sky-200'
                }`}
              >
                {activeSession.profileMode === 'isolated' ? (
                  <Lock className="w-3 h-3 shrink-0" />
                ) : (
                  <Share2 className="w-3 h-3 shrink-0" />
                )}
                <span>
                  {activeSession.profileMode === 'isolated'
                    ? 'Perfil: Isolado'
                    : 'Perfil: Compartilhado'}
                </span>
              </button>

              {hostStatus.online && !isSessionActiveOnHost && (
                <button
                  type="button"
                  onClick={() => void handleActivateProfileOnHost()}
                  disabled={switchingProfile}
                  className="min-h-[32px] px-2.5 py-1 rounded-md border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] font-medium text-amber-200 flex items-center gap-1.5 disabled:opacity-50"
                >
                  {switchingProfile ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Check className="w-3 h-3" />
                  )}
                  <span>{switchingProfile ? 'Trocando...' : 'Ativar Perfil no Host'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setCreatingSession((v) => !v)}
                className="min-h-[32px] px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nova Sessão</span>
              </button>
            </div>
          </div>

          {creatingSession && (
            <form
              onSubmit={handleCreateSession}
              className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-emerald-500/15"
            >
              <input
                type="text"
                value={newSessionName}
                onChange={(e) => setNewSessionName(e.target.value)}
                placeholder="Nome da sessão (ex: Conta Trabalho, Pesquisa OSINT)..."
                className="flex-1 min-w-0 w-full sm:w-auto min-h-[36px] px-3 rounded-md bg-[#080D12] border border-emerald-500/25 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
              <button
                type="button"
                onClick={() =>
                  setNewSessionMode((m) => (m === 'isolated' ? 'shared' : 'isolated'))
                }
                className={`min-h-[36px] px-2.5 rounded-md border text-[11px] font-medium flex items-center gap-1.5 ${
                  newSessionMode === 'isolated'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-sky-500/40 bg-sky-500/10 text-sky-200'
                }`}
              >
                {newSessionMode === 'isolated' ? (
                  <Lock className="w-3 h-3" />
                ) : (
                  <Share2 className="w-3 h-3" />
                )}
                <span>
                  {newSessionMode === 'isolated' ? 'Isolado (Recomendado)' : 'Compartilhado'}
                </span>
              </button>
              <button
                type="submit"
                className="min-h-[36px] px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                Criar
              </button>
              <button
                type="button"
                onClick={() => setCreatingSession(false)}
                className="min-h-[36px] px-2.5 rounded-md border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/40 text-slate-300 text-xs"
              >
                Cancelar
              </button>
            </form>
          )}

          <div className="flex flex-wrap gap-1.5">
            {browserSessions.map((sess) => {
              const isSelected = sess.id === activeSession.id;
              const isLoadedOnHost = hostStatus.online && hostActiveProfileId === sess.id;
              return (
                <div
                  key={sess.id}
                  className={`flex items-center rounded-lg border transition-colors max-w-full ${
                    isSelected
                      ? 'border-emerald-500/50 bg-emerald-500/10 text-slate-100'
                      : 'border-emerald-500/15 bg-[#080D12] text-slate-400 hover:border-emerald-500/35 hover:text-slate-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectSession(sess.id)}
                    className="px-2.5 py-1.5 text-left flex items-center gap-2 min-w-0"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isLoadedOnHost
                          ? 'bg-emerald-400'
                          : isSelected
                          ? 'bg-amber-400'
                          : 'bg-slate-600'
                      }`}
                      title={
                        isLoadedOnHost
                          ? 'Perfil ativo no Chromium do host'
                          : 'Em espera (0 MB extra)'
                      }
                    />
                    <span className="text-xs font-medium truncate max-w-[140px]">
                      {sess.name}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400 truncate max-w-[100px] hidden sm:inline">
                      {extractDomainShort(sess.url)}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${
                        sess.profileMode === 'isolated'
                          ? 'border-emerald-500/30 text-emerald-300'
                          : 'border-sky-500/30 text-sky-300'
                      }`}
                    >
                      {sess.profileMode === 'isolated' ? 'Isolado' : 'Compart.'}
                    </span>
                    {!isSelected && (
                      <span className="text-[10px] text-slate-500 hidden md:inline shrink-0">
                        Em espera
                      </span>
                    )}
                  </button>
                  {browserSessions.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remover sessão ${sess.name}`}
                      onClick={() => handleDeleteSession(sess.id)}
                      className="pr-2 pl-1 py-1.5 text-slate-500 hover:text-red-300"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-semibold text-slate-50">
              Navegador ao Vivo com IA
            </h1>
            <p className="text-xs text-slate-400">
              Sessão ativa: <span className="text-slate-200 font-medium">{activeSession.name}</span>{' '}
              ·{' '}
              {activeSession.profileMode === 'isolated'
                ? 'cookies/logins isolados sob demanda'
                : 'perfil padrão compartilhado'}
            </p>
          </div>

          {/* Mode Selector + Tor Toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleToggleTor()}
              disabled={!hostStatus.online || torBusy}
              title={
                hostStatus.online
                  ? torStatus.active
                    ? 'Desativar Modo Tor e apagar perfil temporário'
                    : 'Ativar Modo Tor (Deep Web / Dark Web anônima no hospedeiro)'
                  : 'Conecte o celular hospedeiro para usar o Modo Tor'
              }
              className={`min-h-[40px] px-3.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap disabled:opacity-45 ${
                torStatus.active
                  ? 'bg-purple-600/25 border-purple-400/60 text-purple-100'
                  : 'bg-[#05080C] border-emerald-500/20 text-slate-200 hover:border-purple-500/50 hover:text-purple-200'
              }`}
            >
              {torBusy ? (
                <Loader2 className="w-4 h-4 animate-spin text-purple-300" />
              ) : torStatus.active ? (
                <ShieldCheck className="w-4 h-4 text-purple-300" />
              ) : (
                <Shield className="w-4 h-4 text-slate-400" />
              )}
              <span>{torBusy ? 'Conectando Tor...' : torStatus.active ? 'Tor Ativo' : 'Tor'}</span>
            </button>

            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#05080C] border border-emerald-500/20">
              <button
                type="button"
                onClick={() => {
                  setUserChoseMode(true);
                  setViewMode('host-stream');
                  updateActiveSession((prev) => ({ ...prev, viewMode: 'host-stream' }));
                }}
                className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'host-stream'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Stream Hospedeiro
              </button>
              <button
                type="button"
                disabled={torStatus.active}
                title={
                  torStatus.active
                    ? 'Bloqueado durante o Modo Tor para evitar requisições fora da rede Tor'
                    : 'Inspecionar HTML público pela nuvem'
                }
                onClick={() => {
                  setUserChoseMode(true);
                  setViewMode('http-inspect');
                  updateActiveSession((prev) => ({ ...prev, viewMode: 'http-inspect' }));
                }}
                className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-35 ${
                  viewMode === 'http-inspect'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Inspeção HTTP
              </button>
              <button
                type="button"
                onClick={() => {
                  setUserChoseMode(true);
                  setViewMode('vnc');
                  updateActiveSession((prev) => ({ ...prev, viewMode: 'vnc' }));
                }}
                className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'vnc'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                noVNC
              </button>
              <button
                type="button"
                onClick={() => {
                  setUserChoseMode(true);
                  setViewMode('study');
                  updateActiveSession((prev) => ({ ...prev, viewMode: 'study' }));
                }}
                className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                  viewMode === 'study'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                <span>Estudos</span>
              </button>
            </div>
          </div>
        </div>

        {(torStatus.active || torMessage) && (
          <div
            className={`rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
              torStatus.active
                ? 'border-purple-500/40 bg-purple-950/30 text-purple-100'
                : 'border-emerald-500/20 bg-[#05080C] text-slate-300'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${torStatus.active ? 'text-purple-300' : 'text-slate-400'}`}
              />
              <span className="truncate">
                {torMessage ||
                  (torStatus.active
                    ? `Deep & Dark Web via Tor ativa${torStatus.torIp ? ` · IP: ${torStatus.torIp}` : ''} · DNS/WebRTC isolados`
                    : '')}
              </span>
            </div>
            {torStatus.active && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setHybridSearch((v) => !v)}
                  title={
                    hybridSearch
                      ? 'Tor Híbrido: se o índice .onion não encontrar, busca a URL na Web Normal e abre anonimamente no Tor'
                      : 'Tor Estrito: todas as buscas ficam 100% restritas à rede Tor'
                  }
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                    hybridSearch
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                      : 'border-purple-400/40 bg-purple-900/40 text-purple-200'
                  }`}
                >
                  {hybridSearch ? 'Auto-URL Híbrido: On' : 'Tor Estrito: 100%'}
                </button>
                {torStatus.torIp && (
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-purple-900/50 border border-purple-500/30 text-purple-200">
                    IP: {torStatus.torIp}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void handleRotateTorIp()}
                  disabled={torRotating}
                  className="px-2.5 py-1 rounded-md border border-purple-400/40 bg-purple-600/20 hover:bg-purple-600/35 text-[11px] font-medium text-purple-100 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RotateCcw className={`w-3 h-3 ${torRotating ? 'animate-spin' : ''}`} />
                  <span>{torRotating ? 'Trocando...' : 'Trocar IP'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Smart Query Parser + Address / Search Bar */}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const raw = urlInput.trim();
            if (!raw || smartBusy) return;

            if (isLikelyNavigableUrl(raw)) {
              const target = normalizeNavigableUrl(raw);
              setUrlInput(target);
              setSmartResolution(null);
              updateActiveSession((prev) => ({ ...prev, url: target, updatedAt: Date.now() }));
              if (viewMode === 'host-stream' || torStatus.active) {
                void handleBrowserAction('goto', { url: target });
              } else if (viewMode === 'http-inspect') {
                void fetchFrame(target);
              } else if (hostStatus.online) {
                setViewMode('host-stream');
                updateActiveSession((prev) => ({ ...prev, viewMode: 'host-stream' }));
                void handleBrowserAction('goto', { url: target });
              } else {
                setViewMode('http-inspect');
                updateActiveSession((prev) => ({ ...prev, viewMode: 'http-inspect' }));
                void fetchFrame(target);
              }
              return;
            }

            // Intercept generic natural-language queries with Context-Aware Smart Query Parser
            const targetSessionId = activeSession.id;
            const targetProfileMode = activeSession.profileMode;
            setSmartBusy(true);
            setLoadingFrame(true);
            try {
              const resolved = await api.smartNavigateBrowser({
                query: raw,
                model: selectedModel,
                torMode: torStatus.active,
                hybridFallback: hybridSearch,
                viewMode,
                profileId: targetSessionId,
                profileMode: targetProfileMode,
                currentUrl: displayedFrame?.url || activeSession.url || '',
                currentTitle: displayedFrame?.title || '',
                currentTextSnippet: (displayedFrame?.textSnippet || '').slice(0, 1400),
                currentElements: (displayedFrame?.elements || []).slice(0, 45).map((el) => ({
                  index: el.index,
                  tag: el.tag,
                  text: el.text,
                  href: el.href,
                  selector: el.selector,
                })),
                conversationGoal:
                  activeSession.conversationGoal ||
                  copilotMessages
                    .filter((m) => m.role === 'user' && !m.isAutoObservation)
                    .slice(-2)
                    .map((m) => m.content)
                    .join(' · ')
                    .slice(0, 240),
                recentMessages: copilotMessages
                  .filter((m) => !m.isAutoObservation)
                  .slice(-14)
                  .map((m) => ({
                    role: m.role,
                    content: m.content.slice(0, 500),
                  })),
              });
              updateSessionById(targetSessionId, (prev) => ({
                ...prev,
                conversationGoal: raw.slice(0, 240),
                updatedAt: Date.now(),
              }));
              setSmartResolution(resolved);
              setUrlInput(resolved.selectedUrl);

              if (resolved.status) {
                setTorStatus(resolved.status);
                if (resolved.torActivated) {
                  setUserChoseMode(true);
                  setViewMode('host-stream');
                  if (!resolved.status.torRunning || resolved.status.bootstrapping) {
                    pendingTorUrlRef.current = resolved.selectedUrl;
                    torAutoNavigatedRef.current = false;
                    setTorMessage(
                      `Tor ativado — abrindo ${resolved.selectedUrl} assim que o circuito conectar...`
                    );
                  }
                }
              }

              if (resolved.frame) {
                if (resolved.frame.url) {
                  lastObservedUrlRef.current = resolved.frame.url;
                }
                pushSessionFrame(targetSessionId, {
                  ...resolved.frame,
                  profileId: resolved.frame.profileId || targetSessionId,
                  profileMode: resolved.frame.profileMode || targetProfileMode,
                });
                setViewMode(resolved.frame.mode);
              }

              const actionSummary =
                resolved.actionType === 'click'
                  ? `Cliquei em "${resolved.clickedLabel || 'elemento da tela'}" na página atual (${resolved.reason}).`
                  : `${resolved.reason} (destino: ${resolved.selectedUrl}).`;

              if (resolved.frame && !copilotBusy) {
                void handleCopilotAsk(
                  `Meu objetivo ao usar o Auto-Ir foi: "${raw}". ${actionSummary} Analise a tela aberta agora na mesma aba e me ajude no próximo passo sem abrir outra aba.`,
                  resolved.frame
                );
              } else {
                updateSessionById(targetSessionId, (prev) => ({
                  ...prev,
                  url: resolved.selectedUrl,
                  copilotMessages: [
                    ...prev.copilotMessages,
                    {
                      id: crypto.randomUUID(),
                      role: 'user',
                      content: raw,
                      timestamp: Date.now(),
                    },
                    {
                      id: crypto.randomUUID(),
                      role: 'assistant',
                      content: actionSummary,
                      timestamp: Date.now(),
                      model: selectedModel,
                    },
                  ],
                  updatedAt: Date.now(),
                }));
              }
            } catch (err) {
              setTorMessage(
                err instanceof Error ? err.message : 'Falha ao resolver destino.'
              );
            } finally {
              setSmartBusy(false);
              setLoadingFrame(false);
            }
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Voltar"
              onClick={() => void handleBrowserAction('back')}
              disabled={viewMode !== 'host-stream'}
              className="min-h-[44px] min-w-[44px] rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/40 disabled:opacity-40 flex items-center justify-center text-slate-300"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Avançar"
              onClick={() => void handleBrowserAction('forward')}
              disabled={viewMode !== 'host-stream'}
              className="min-h-[44px] min-w-[44px] rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/40 disabled:opacity-40 flex items-center justify-center text-slate-300"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Recarregar"
              onClick={() =>
                viewMode === 'host-stream'
                  ? void handleBrowserAction('reload')
                  : void fetchFrame()
              }
              className="min-h-[44px] min-w-[44px] rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/40 flex items-center justify-center text-slate-300"
            >
              <RefreshCw className={`w-4 h-4 ${loadingFrame ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex-1 min-w-0 w-full sm:w-auto flex items-center gap-2">
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder={
                torStatus.active
                  ? 'Link .onion OU objetivo (ex: diretórios acadêmicos)...'
                  : 'URL direta OU objetivo (ex: entrar no app da faculdade, área do aluno)...'
              }
              className={`w-full min-w-0 min-h-[44px] px-3.5 rounded-lg bg-[#05080C] border text-xs sm:text-sm font-mono text-slate-100 focus:outline-none ${
                torStatus.active
                  ? 'border-purple-500/40 focus:border-purple-400'
                  : 'border-emerald-500/25 focus:border-emerald-400'
              }`}
            />
            <button
              type="submit"
              disabled={loadingFrame || copilotBusy || smartBusy}
              className={`min-h-[44px] px-4 rounded-lg text-white text-xs font-semibold shrink-0 whitespace-nowrap flex items-center gap-1.5 disabled:opacity-50 ${
                torStatus.active
                  ? 'bg-purple-600 hover:bg-purple-500'
                  : !isLikelyNavigableUrl(urlInput)
                  ? 'bg-indigo-600 hover:bg-indigo-500'
                  : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {smartBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : !isLikelyNavigableUrl(urlInput) ? (
                <Sparkles className="w-3.5 h-3.5" />
              ) : null}
              <span>
                {smartBusy
                  ? 'Resolvendo URL...'
                  : !isLikelyNavigableUrl(urlInput)
                  ? torStatus.active
                    ? 'Auto-Ir (Tor)'
                    : 'Auto-Ir com IA'
                  : 'Navegar'}
              </span>
            </button>
          </div>

          {viewMode === 'host-stream' && (
            <button
              type="button"
              onClick={toggleLiveStream}
              disabled={!hostStatus.online}
              className={`min-h-[44px] px-3.5 rounded-lg border text-xs font-medium flex items-center gap-2 shrink-0 whitespace-nowrap ${
                liveStreamActive
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-[#05080C] border-emerald-500/20 text-slate-300 hover:border-emerald-400/40'
              }`}
            >
              {liveStreamActive ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span>{liveStreamActive ? 'Stream WS Ativo' : 'Stream Tempo Real'}</span>
            </button>
          )}
        </form>

        {smartResolution && !smartResolution.isDirectUrl && (
          <div className="rounded-lg border border-emerald-500/20 bg-[#05080C] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span
                className={`px-2 py-0.5 rounded font-semibold text-[11px] shrink-0 ${
                  smartResolution.targetNetwork === 'darkweb'
                    ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40'
                    : smartResolution.targetNetwork === 'tor-clearnet'
                    ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
                    : 'bg-sky-500/15 text-sky-200 border border-sky-500/30'
                }`}
              >
                {smartResolution.targetNetwork === 'darkweb'
                  ? 'Dark Web (.onion)'
                  : smartResolution.targetNetwork === 'tor-clearnet'
                  ? 'Web via Tor'
                  : 'Web Normal'}
              </span>
              <span className="text-slate-300 truncate">{smartResolution.reason}</span>
              {Array.isArray(smartResolution.alternatives) && smartResolution.alternatives.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">Outras:</span>
                  {smartResolution.alternatives.map((alt) => (
                    <button
                      key={alt.url}
                      type="button"
                      onClick={() => {
                        setUrlInput(alt.url);
                        if (viewMode === 'host-stream' || torStatus.active) {
                          void handleBrowserAction('goto', { url: alt.url });
                        } else {
                          void fetchFrame(alt.url);
                        }
                      }}
                      className="px-2 py-0.5 rounded border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/50 text-[11px] text-slate-200 truncate max-w-[160px]"
                      title={alt.url}
                    >
                      {alt.title || alt.url}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              aria-label="Fechar resumo Smart Query Parser"
              onClick={() => setSmartResolution(null)}
              className="p-1 rounded text-slate-500 hover:text-slate-200 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Split: Browser Viewport + Real-Time NVIDIA Co-Pilot */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Browser Viewport */}
        <div className="lg:col-span-7 min-w-0 flex flex-col rounded-xl border border-emerald-500/20 bg-[#080D12]/95 overflow-hidden min-h-[540px] shadow-[0_0_24px_rgba(0,0,0,0.65)]">
          <div className="px-4 py-2.5 border-b border-emerald-500/15 bg-[#05080C] a30-scanlines flex items-center justify-between gap-2 text-xs text-slate-400 min-w-0">
            <span className="truncate flex-1 min-w-0 flex items-center gap-2 font-mono">
              <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate text-emerald-100 font-medium">
                {displayedFrame?.title || 'BROWSER // STANDBY'}
              </span>
            </span>
            <div className="flex items-center gap-2.5 shrink-0">
              {typeof displayedFrame?.tabsCount === 'number' && displayedFrame.tabsCount > 1 && (
                <span className="text-[11px] font-mono text-slate-300">
                  Abas: {displayedFrame.tabsCount}
                </span>
              )}
              {displayedFrame?.imageMime && (
                <span className="text-[11px] font-mono text-slate-400">
                  {displayedFrame.imageMime.includes('jpeg') ? 'JPEG' : 'PNG'}
                  {displayedFrame.imageBytes
                    ? ` · ${Math.round(displayedFrame.imageBytes / 1024)}KB`
                    : ''}
                </span>
              )}
              {torStatus.active && (
                <span className="text-[11px] font-mono text-purple-300">
                  Tor SOCKS5 (9050)
                </span>
              )}
              {viewMode === 'host-stream' && !torStatus.active && (
                <span
                  className={`text-[11px] font-mono ${
                    bridgeStatus.hostWsConnected
                      ? 'text-emerald-400'
                      : bridgeStatus.clientWsConnected
                      ? 'text-amber-300'
                      : 'text-slate-500'
                  }`}
                >
                  {bridgeStatus.hostWsConnected
                    ? 'FastAPI WS'
                    : bridgeStatus.clientWsConnected
                    ? 'App WS'
                    : 'HTTP'}
                </span>
              )}
              {displayedFrame?.timestamp && (
                <span className="tabular-nums">
                  {new Date(displayedFrame.timestamp).toLocaleTimeString('pt-BR')}
                </span>
              )}
            </div>
          </div>

          {viewMode === 'study' ? (
            <BrowserStudyPanel
              sessionId={activeSession.id}
              sessionName={activeSession.name}
              profileMode={activeSession.profileMode}
              hostOnline={hostStatus.online}
              torMode={torStatus.active}
              currentUrl={displayedFrame?.url || activeSession.url}
              currentTitle={displayedFrame?.title}
              studyData={activeSession.studyData || null}
              flashcards={activeSession.flashcards || []}
              quizQuestions={activeSession.quizQuestions || []}
              professorBusy={copilotBusy}
              onUpdateStudyData={(nextStudy) =>
                updateActiveSession((prev) => ({
                  ...prev,
                  studyData: nextStudy,
                  updatedAt: Date.now(),
                }))
              }
              onUpdateFlashcards={(nextCards) =>
                updateActiveSession((prev) => ({
                  ...prev,
                  flashcards: nextCards,
                  updatedAt: Date.now(),
                }))
              }
              onUpdateQuizQuestions={(nextQuiz) =>
                updateActiveSession((prev) => ({
                  ...prev,
                  quizQuestions: nextQuiz,
                  updatedAt: Date.now(),
                }))
              }
              onSwitchToLiveBrowser={() => {
                setUserChoseMode(true);
                setViewMode('host-stream');
                updateActiveSession((prev) => ({ ...prev, viewMode: 'host-stream' }));
              }}
              onOpenUrlInBrowser={(targetUrl) => {
                setUserChoseMode(true);
                setViewMode('host-stream');
                setUrlInput(targetUrl);
                updateActiveSession((prev) => ({
                  ...prev,
                  viewMode: 'host-stream',
                  url: targetUrl,
                  updatedAt: Date.now(),
                }));
                void handleBrowserAction('goto', { url: targetUrl });
              }}
              onAskProfessor={(prompt, overrideStudy) =>
                void handleCopilotAsk(prompt, undefined, overrideStudy)
              }
            />
          ) : viewMode === 'vnc' ? (
            <div className="flex-1 flex flex-col p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-300">
                  Controle gráfico noVNC do Ubuntu Chroot no celular hospedeiro
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => api.controlVnc('start')}
                    disabled={!hostStatus.online}
                    className="min-h-[40px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-medium disabled:opacity-40"
                  >
                    Iniciar VNC
                  </button>
                  <button
                    type="button"
                    onClick={() => api.controlVnc('stop')}
                    disabled={!hostStatus.online}
                    className="min-h-[40px] px-3 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/40 text-slate-200 text-xs font-medium disabled:opacity-40"
                  >
                    Parar VNC
                  </button>
                </div>
              </div>
              {vncUrl ? (
                <iframe
                  title="noVNC Host Browser"
                  src={vncUrl}
                  className="w-full flex-1 min-h-[440px] rounded-lg border border-emerald-500/20 bg-black"
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3 border border-dashed border-emerald-500/25 rounded-lg">
                  <Monitor className="w-8 h-8 text-slate-500" />
                  <p className="text-sm text-slate-300">URL do noVNC não configurada.</p>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('host')}
                    className="min-h-[44px] px-4 rounded-lg border border-emerald-500/25 bg-[#05080C] hover:border-emerald-400/50 text-xs font-medium text-slate-100"
                  >
                    Configurar na aba Hospedeiro
                  </button>
                </div>
              )}
            </div>
          ) : viewMode === 'host-stream' ? (
            <div className="flex-1 flex flex-col">
              {displayedFrame?.upgradeRequired ? (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
                  <p className="text-sm font-medium text-amber-300">
                    Atualize o script do hospedeiro para a versão v{HOST_SERVER_VERSION}
                  </p>
                  <p className="text-xs text-slate-400 max-w-md">
                    A versão v{HOST_SERVER_VERSION} adiciona streaming JPEG contínuo, múltiplas abas, exportação PDF, stealth anti-WAF e interação em tempo real. Você também pode usar o modo &quot;Inspeção HTTP&quot; agora mesmo.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigateTab('host')}
                      className="min-h-[44px] px-4 rounded-lg bg-emerald-600 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      Baixar Servidor v{HOST_SERVER_VERSION}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setViewMode('http-inspect');
                        void fetchFrame();
                      }}
                      className="min-h-[44px] px-4 rounded-lg border border-emerald-500/25 bg-[#05080C] hover:border-emerald-400/40 text-slate-200 text-xs font-medium"
                    >
                      Usar Inspeção HTTP
                    </button>
                  </div>
                </div>
              ) : displayedFrame?.imageBase64 ? (
                <div className="flex-1 flex flex-col bg-[#04070A] relative">
                  {(smartBusy || loadingFrame) && (
                    <div className="px-3 py-1.5 bg-indigo-950/70 border-b border-indigo-500/30 flex items-center gap-2 text-[11px] text-indigo-200">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span>
                        {smartBusy
                          ? 'Smart Query Parser escolhendo o melhor destino e navegando...'
                          : 'Carregando página no hospedeiro...'}
                      </span>
                    </div>
                  )}
                  <div className="relative flex-1 flex items-center justify-center overflow-auto p-2">
                    <img
                      ref={imgRef}
                      src={`data:${displayedFrame.imageMime || 'image/png'};base64,${displayedFrame.imageBase64}`}
                      alt={displayedFrame.title || 'Tela do navegador no celular hospedeiro'}
                      referrerPolicy="no-referrer"
                      onClick={handleImageClick}
                      className="max-h-[480px] max-w-full w-auto rounded-lg border border-emerald-500/20 cursor-crosshair select-none"
                    />
                  </div>

                  {/* Quick Interactive Controls below image */}
                  <div className="p-3 border-t border-emerald-500/15 bg-[#05080C] space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleBrowserAction('scroll', { deltaY: -450 })}
                        className="min-h-[40px] px-3 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/40 text-xs text-slate-200 flex items-center gap-1"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                        <span>Subir</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleBrowserAction('scroll', { deltaY: 450 })}
                        className="min-h-[40px] px-3 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/40 text-xs text-slate-200 flex items-center gap-1"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                        <span>Descer</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleBrowserAction('new_tab', { url: 'about:blank' })}
                        title="Abrir nova aba"
                        className="min-h-[40px] px-2.5 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/40 text-xs text-slate-200 flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Aba</span>
                      </button>
                      {(displayedFrame.tabsCount ?? 1) > 1 && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const nextIdx =
                                (activeTabIdx + 1) % (displayedFrame.tabsCount || 1);
                              setActiveTabIdx(nextIdx);
                              void handleBrowserAction('switch_tab', { indice: nextIdx });
                            }}
                            title="Alternar entre abas abertas"
                            className="min-h-[40px] px-2.5 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/40 text-xs text-slate-200 flex items-center gap-1"
                          >
                            <Layers className="w-3.5 h-3.5" />
                            <span>Trocar ({displayedFrame.tabsCount})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleBrowserAction('close_tab')}
                            title="Fechar aba atual"
                            className="min-h-[40px] px-2.5 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:text-red-300 text-xs text-slate-300 flex items-center gap-1"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      {!torStatus.active && (
                        <button
                          type="button"
                          onClick={() => void handleExportPdf()}
                          disabled={pdfDownloading}
                          title="Exportar página atual em PDF"
                          className="min-h-[40px] px-2.5 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/40 text-xs text-slate-200 flex items-center gap-1 disabled:opacity-50"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          <span>{pdfDownloading ? 'PDF...' : 'PDF'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleBrowserAction('reset')}
                        title="Reiniciar sessão do Chromium no hospedeiro"
                        className="min-h-[40px] px-2.5 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-amber-500/40 text-xs text-slate-300 flex items-center gap-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset</span>
                      </button>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (typeText.trim()) {
                            void handleBrowserAction('type', { texto: typeText, submit: true });
                            setTypeText('');
                          }
                        }}
                        className="flex-1 min-w-0 w-full sm:w-auto flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={typeText}
                          onChange={(e) => setTypeText(e.target.value)}
                          placeholder="Digitar no campo ativo + Enter..."
                          className="flex-1 min-w-0 min-h-[40px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                        />
                        <button
                          type="submit"
                          className="min-h-[40px] px-3 rounded-lg border border-emerald-500/25 bg-[#080D12] hover:border-emerald-400/50 text-xs text-emerald-200 flex items-center gap-1"
                        >
                          <Type className="w-3.5 h-3.5" />
                          <span>Enviar</span>
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                  <MousePointerClick className="w-8 h-8 text-slate-500" />
                  <div className="text-sm text-slate-300 max-w-lg space-y-2">
                    {displayedFrame?.error ? (
                      <>
                        <p className="text-red-300 font-medium">
                          Diagnóstico do Navegador no Hospedeiro
                        </p>
                        <p className="text-xs text-slate-200 leading-relaxed">
                          {formatFriendlyBrowserError(displayedFrame.error)}
                        </p>
                        <details className="text-left">
                          <summary className="text-[11px] text-slate-400 cursor-pointer">
                            Ver erro técnico bruto
                          </summary>
                          <p className="mt-1.5 text-[11px] font-mono text-slate-400 bg-[#05080C] border border-emerald-500/20 rounded-lg p-2.5 break-words">
                            {displayedFrame.error}
                          </p>
                        </details>
                        {diagnosticResult && (
                          <pre className="text-left text-[11px] font-mono text-emerald-300 bg-[#05080C] border border-emerald-500/20 rounded-lg p-2.5 whitespace-pre-wrap break-words">
                            {diagnosticResult}
                          </pre>
                        )}
                      </>
                    ) : hostStatus.online ? (
                      `Sessão "${activeSession.name}" pronta (${
                        activeSession.profileMode === 'isolated' ? 'perfil isolado' : 'compartilhado'
                      }). Toque em "Navegar" para abrir no Chromium sob demanda.`
                    ) : (
                      'Celular hospedeiro desconectado. Conecte na aba Hospedeiro ou alterne para Inspeção HTTP.'
                    )}
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    {hostStatus.online ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleBrowserAction('goto', { url: urlInput })}
                          className="min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap"
                        >
                          {displayedFrame?.error
                            ? 'Tentar Novamente'
                            : 'Abrir Navegador no Hospedeiro'}
                        </button>
                        {displayedFrame?.error && (
                          <>
                            <button
                              type="button"
                              onClick={handleDiagnoseHostBrowser}
                              disabled={diagnosing}
                              className="min-h-[44px] px-4 rounded-lg border border-emerald-500/25 bg-[#05080C] hover:border-emerald-400/40 text-slate-200 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                            >
                              {diagnosing ? 'Diagnosticando...' : 'Diagnosticar Hospedeiro'}
                            </button>
                            <button
                              type="button"
                              onClick={() => onNavigateTab('host')}
                              className="min-h-[44px] px-4 rounded-lg border border-emerald-500/25 bg-[#05080C] hover:border-emerald-400/40 text-slate-200 text-xs font-medium whitespace-nowrap"
                            >
                              Atualizar Servidor v{HOST_SERVER_VERSION}
                            </button>
                          </>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onNavigateTab('host')}
                        className="min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap"
                      >
                        Ir para Aba Hospedeiro
                      </button>
                    )}
                    {!torStatus.active && (
                      <button
                        type="button"
                        onClick={() => {
                          setUserChoseMode(true);
                          setViewMode('http-inspect');
                          updateActiveSession((prev) => ({
                            ...prev,
                            viewMode: 'http-inspect',
                          }));
                          void fetchFrame(urlInput);
                        }}
                        className="min-h-[44px] px-4 rounded-lg border border-emerald-500/25 bg-[#05080C] hover:border-emerald-400/40 text-slate-100 text-xs font-medium"
                      >
                        Usar Inspeção HTTP
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* HTTP Inspect Readable Viewport */
            <div className="flex-1 flex flex-col overflow-hidden">
              {displayedFrame?.error ? (
                <div className="p-6 text-sm text-red-300">{displayedFrame.error}</div>
              ) : displayedFrame ? (
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  <div className="space-y-1">
                    <div className="text-xs font-mono text-emerald-400 break-all">
                      {displayedFrame.url}
                    </div>
                    <h3 className="text-base font-semibold text-slate-100">
                      {displayedFrame.title}
                    </h3>
                  </div>
                  <div className="p-3.5 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-300 leading-relaxed max-h-60 overflow-y-auto">
                    {displayedFrame.textSnippet || 'Sem texto legível.'}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                  <Globe className="w-8 h-8 text-slate-500" />
                  <p className="text-sm text-slate-300">
                    Digite uma URL acima e toque em &quot;Navegar&quot; para inspecionar a página em conjunto com a IA.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Real-Time AI Co-Pilot / Professor IA Column */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!isDragging) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setIsDragging(false);
            }
          }}
          onDrop={handleDrop}
          className={`lg:col-span-5 min-w-0 overflow-hidden flex flex-col rounded-xl border transition-colors bg-[#080D12]/95 min-h-[540px] max-h-[680px] shadow-[0_0_24px_rgba(0,0,0,0.65)] ${
            isDragging ? 'border-emerald-400 ring-2 ring-emerald-500/30' : 'border-emerald-500/20'
          }`}
        >
          <div className="p-3.5 border-b border-emerald-500/15 bg-[#05080C] rounded-t-xl space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {viewMode === 'study' ? (
                  <GraduationCap className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <Bot className="w-4 h-4 text-emerald-400 shrink-0" />
                )}
                <div className="min-w-0">
                  <h2 className="text-xs font-mono font-semibold tracking-wide text-emerald-100 truncate">
                    {viewMode === 'study'
                      ? `PROF_IA // ${activeSession.name}`
                      : `COPILOT_WEB // ${activeSession.name}`}
                  </h2>
                  <p className="text-[11px] font-mono text-slate-400 truncate">
                    {viewMode === 'study' && activeSession.studyData?.title
                      ? `STUDY: ${activeSession.studyData.title}`
                      : displayedFrame?.url
                      ? `SYNC_SILENT: ${(() => {
                          try {
                            return new URL(displayedFrame.url).hostname;
                          } catch {
                            return displayedFrame.url;
                          }
                        })()}`
                      : projectMemory?.activeProjectName
                      ? `PRJ: ${projectMemory.activeProjectName}`
                      : 'STANDBY // contexto em memória'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <VoiceToggleButton
                  voiceEnabled={voice.voiceEnabled}
                  onToggle={voice.toggleVoiceEnabled}
                  compact
                />
                {copilotMessages.some((m) => !m.isAutoObservation) && !copilotBusy && (
                  <button
                    type="button"
                    title="Limpar histórico do Co-Piloto desta sessão"
                    onClick={() =>
                      updateActiveSession((prev) => ({
                        ...prev,
                        conversationGoal: undefined,
                        copilotMessages: [],
                        updatedAt: Date.now(),
                      }))
                    }
                    className="min-h-[36px] px-2.5 rounded-lg border border-emerald-500/20 bg-[#0A1017] hover:border-emerald-400/40 text-xs text-slate-400 hover:text-emerald-200 flex items-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {activeSession.conversationGoal && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-500/8 border border-emerald-500/25 text-[11px] font-mono text-emerald-200">
                <span className="truncate">
                  OBJ // <strong className="font-medium text-emerald-300">{activeSession.conversationGoal}</strong>
                </span>
                <button
                  type="button"
                  title="Limpar foco da aba"
                  onClick={() =>
                    updateActiveSession((prev) => ({
                      ...prev,
                      conversationGoal: undefined,
                    }))
                  }
                  className="text-slate-400 hover:text-emerald-200 shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {(() => {
              const visibleMessages = copilotMessages.filter((m) => !m.isAutoObservation);
              if (visibleMessages.length === 0) {
                return (
                  <div className="py-5 px-3 rounded-lg border border-emerald-500/15 bg-[#05080C]/80 font-mono space-y-2">
                    <div className="text-[11px] text-emerald-400 uppercase tracking-wider">
                      &gt;_ TERMINAL DE CONTEXTO SILENCIOSO
                    </div>
                    <p className="text-xs text-slate-300 font-sans leading-relaxed">
                      {viewMode === 'study'
                        ? 'Modo Professor IA ativo. Extraia a aula ao lado e pergunte aqui quando quiser explicações, resumos ou simulados.'
                        : torStatus.active
                        ? 'Rede Tor sincronizada em segundo plano. Pergunte sobre qualquer página ou use ">_ Sugestões" acima da barra.'
                        : 'A IA acompanha a página atual em silêncio e só responde quando você perguntar. Use ">_ Sugestões" acima da barra se quiser atalhos.'}
                    </p>
                  </div>
                );
              }
              return visibleMessages.map((msg) => {
                const parsed =
                  msg.role === 'assistant'
                    ? extractNextStepSuggestions(msg.content)
                    : { cleanText: msg.content, suggestions: [] };
                const timeStr = new Date(msg.timestamp).toLocaleTimeString('pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                });
                return (
                  <div
                    key={msg.id}
                    className={`min-w-0 rounded-lg px-3 py-2.5 text-xs leading-relaxed border-l-2 ${
                      msg.role === 'user'
                        ? 'bg-emerald-500/10 border border-emerald-500/25 border-l-emerald-400 text-emerald-50 ml-2 sm:ml-4'
                        : 'bg-[#05080C]/90 border border-emerald-500/15 border-l-emerald-500/50 text-slate-200 mr-1 sm:mr-2'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5 font-mono text-[10px]">
                      <span className={msg.role === 'user' ? 'text-emerald-300' : 'text-slate-400'}>
                        {msg.role === 'user'
                          ? `VOCÊ // ${timeStr}`
                          : `A30_COPILOT // ${(msg.model || 'NIM').split('/').pop()} · ${timeStr}`}
                      </span>
                      {msg.role === 'assistant' && msg.cacheHit && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[9px] text-emerald-300">
                          CACHE
                        </span>
                      )}
                    </div>
                    {msg.toolSteps && msg.toolSteps.length > 0 && (
                      <div className="mb-2 space-y-1">
                        {msg.toolSteps.map((s) => (
                          <div
                            key={s.id}
                            className="px-2 py-1 rounded bg-[#080D12] border border-emerald-500/20 font-mono text-[11px] text-emerald-300 truncate"
                          >
                            [EXEC] {s.name} ({s.status === 'running' ? 'running...' : 'ok'})
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap break-words">
                      {parsed.cleanText || (copilotBusy ? copilotPhase || 'Processando tela e comando...' : '')}
                    </div>
                    <MessageAttachmentsList attachments={msg.attachments} />
                    {msg.role === 'assistant' && Boolean(parsed.cleanText) && (
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <SpeakMessageButton
                          isSpeaking={voice.speakingId === msg.id}
                          onClick={() => voice.speakMessage(msg.id, parsed.cleanText)}
                        />
                      </div>
                    )}
                  </div>
                );
              });
            })()}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (copilotInput.trim() || pendingAttachments.length > 0) {
                const txt = copilotInput;
                setCopilotInput('');
                void handleCopilotAsk(txt);
              }
            }}
            className="p-3 border-t border-emerald-500/15 bg-[#05080C] rounded-b-xl space-y-2"
          >
            {isDragging && (
              <div className="px-3 py-2 rounded-lg border border-dashed border-emerald-400 bg-emerald-500/10 text-[11px] font-mono text-emerald-300 text-center">
                Solte fotos, prints ou arquivos aqui para enviar ao Co-Piloto IA
              </div>
            )}
            <AttachmentPreviewTray
              attachments={pendingAttachments}
              onRemove={(id) =>
                setPendingAttachments((prev) => prev.filter((item) => item.id !== id))
              }
              isProcessing={attProcessing}
              errorText={attError}
            />
            <VoiceStatusStrip
              isRecording={voice.isRecording}
              isTranscribing={voice.isTranscribing}
              liveTranscript={voice.liveTranscript}
              voiceError={voice.voiceError}
              onDismissError={voice.clearVoiceError}
            />
            <div className="flex items-center justify-between gap-2">
              <DynamicNextStepsBar
                placement="top"
                align="left"
                contextLabel={`${activeSession.name} · ${
                  viewMode === 'study'
                    ? 'Professor IA'
                    : activeSession.profileMode === 'isolated'
                    ? 'Isolado'
                    : 'Compart.'
                }`}
                suggestions={dynamicBrowserNextSteps}
                disabled={copilotBusy}
                onSelectPrompt={(promptText) => void handleCopilotAsk(promptText)}
              />
              {displayedFrame?.url && (
                <span className="font-mono text-[10px] text-emerald-400/75 truncate">
                  CTX //{' '}
                  {(() => {
                    try {
                      return new URL(displayedFrame.url).hostname;
                    } catch {
                      return 'ativo';
                    }
                  })()}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <AttachFileButton
                onFilesSelected={(files) => void handleAddFiles(files)}
                disabled={copilotBusy}
                isProcessing={attProcessing}
              />
              <input
                type="text"
                value={copilotInput}
                onChange={(e) => setCopilotInput(e.target.value)}
                onPaste={handlePaste}
                placeholder={
                  viewMode === 'study'
                    ? 'Pergunte ao Professor IA ou cole/anexe print da aula...'
                    : 'Pergunte sobre a página, envie foto/print (Ctrl+V) ou dê um comando...'
                }
                className="flex-1 min-w-0 min-h-[44px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/25 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
              <MicSendButton
                isRecording={voice.isRecording}
                isTranscribing={voice.isTranscribing}
                disabled={copilotBusy}
                onClick={() => voice.toggleRecording((spoken) => void handleCopilotAsk(spoken))}
              />
              {copilotBusy ? (
                <button
                  type="button"
                  onClick={() => {
                    copilotAbortRef.current?.abort();
                    setCopilotBusy(false);
                  }}
                  aria-label="Parar resposta da IA"
                  className="min-h-[44px] min-w-[44px] px-3.5 rounded-lg bg-red-600/80 hover:bg-red-500 text-white flex items-center justify-center shrink-0"
                >
                  <Square className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!copilotInput.trim() && pendingAttachments.length === 0}
                  className="min-h-[44px] min-w-[44px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white flex items-center justify-center shrink-0 shadow-[0_0_14px_rgba(16,185,129,0.25)]"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
