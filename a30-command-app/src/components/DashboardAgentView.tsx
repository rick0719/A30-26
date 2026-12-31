import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SuperAgentInlineDrawer } from './SuperAgentInlineDrawer';
import {
  Activity,
  BatteryCharging,
  Bot,
  ChevronDown,
  ChevronRight,
  Cpu,
  GitBranch,
  HardDrive,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShieldAlert,
  Skull,
  Square,
  Thermometer,
  Trash2,
  Video,
  Wrench,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  getGmailAccessToken,
  initGmailAuth,
  signInWithGoogleForGmail,
} from '../lib/gmailAuth';
import { useGithubOAuth } from '../lib/useGithubOAuth';
import { deduplicateChatMessages } from '../lib/selfHealing';
import { useSessionPersistedState } from '../lib/useSessionState';
import { useVoiceChat } from '../lib/useVoiceChat';
import { GithubDashboardPanel } from './GithubDashboardPanel';
import {
  MicSendButton,
  SpeakMessageButton,
  VoiceStatusStrip,
  VoiceToggleButton,
} from './VoiceControls';
import { DynamicNextStepsBar, extractNextStepSuggestions } from './DynamicNextStepsBar';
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
  type A30Skill,
  type BrowserFrame,
  type ChatAttachment,
  type ChatMessage,
  type CodeBuffer,
  type CodeTerminalEntry,
  type DashboardMemoryState,
  type HostProcessItem,
  type HostProcessListResponse,
  type HostStatus,
  type HostTelemetry,
  type RealtimeBridgeStatus,
  type TabDispatchOrder,
  type ToolTraceStep,
  type WorkspaceTab,
} from '../types/a30';

interface DashboardAgentViewProps {
  hostStatus: HostStatus;
  bridgeStatus: RealtimeBridgeStatus;
  projectMemory: A30ProjectMemory | null;
  telemetry: HostTelemetry | null;
  telemetryLoading: boolean;
  onRefreshTelemetry: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onDispatchToTab: (order: TabDispatchOrder) => void;
  selectedModel: string;
  onSelectModel: (model: string) => void;
  gambiarraModels: Array<{ id: string; providerID: string; name: string }>;
  browserFrame: BrowserFrame | null;
  onBrowserFrameUpdate: (frame: BrowserFrame) => void;
  codeBuffer: CodeBuffer;
  codeTerminalLog: CodeTerminalEntry[];
  skills: A30Skill[];
  hasNvidiaKey: boolean;
  serverMemory?: DashboardMemoryState | null;
  onServerMemoryUpdated?: (memory: DashboardMemoryState) => void;
  onSkillUpdated?: () => void;
  externalPrompt?: { id: string; text: string } | null;
  onExternalPromptHandled?: (id: string) => void;
}

interface DashboardMemoryMeta {
  rollingSummary: string;
  suggestions: string[];
  updatedAt: number;
  clearedAt: number;
}

const EMPTY_MEMORY_META: DashboardMemoryMeta = {
  rollingSummary: '',
  suggestions: [],
  updatedAt: 0,
  clearedAt: 0,
};

const QUICK_PROMPTS = [
  'Quem me mandou mensagem no WhatsApp recentemente e quais conversas tenho?',
  'Quantas skills eu tenho registradas agora e para que serve cada uma?',
  'Faça um diagnóstico completo do celular hospedeiro agora.',
  'Leia a tela atual do Android no hospedeiro e descreva o que está aberto.',
];

const trimDashboardMessages = (items: ChatMessage[]) => trimMessagesForStorage(items, 120);

function mergeAttachmentPreviews(
  incoming: ChatMessage[],
  local: ChatMessage[]
): ChatMessage[] {
  if (local.length === 0) return incoming;
  const localById = new Map(local.map((m) => [m.id, m]));
  return incoming.map((msg) => {
    const localMatch = localById.get(msg.id);
    if (!localMatch?.attachments?.length || !msg.attachments?.length) {
      return msg;
    }
    const localAttById = new Map(localMatch.attachments.map((a) => [a.id, a]));
    return {
      ...msg,
      attachments: msg.attachments.map((att) => {
        const lAtt = localAttById.get(att.id);
        if (!lAtt) return att;
        return {
          ...att,
          previewDataUrl: lAtt.previewDataUrl || att.previewDataUrl,
          fullDataUrl: lAtt.fullDataUrl || att.fullDataUrl,
        };
      }),
    };
  });
}

function mergeMessageHistories(serverMsgs: ChatMessage[], localMsgs: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const m of serverMsgs) {
    if (m?.id) byId.set(m.id, m);
  }
  for (const m of localMsgs) {
    if (!m?.id) continue;
    const existing = byId.get(m.id);
    if (!existing) {
      byId.set(m.id, m);
      continue;
    }
    const existingLen = (existing.content || '').length + (existing.toolSteps?.length || 0) * 50;
    const localLen = (m.content || '').length + (m.toolSteps?.length || 0) * 50;
    const mergedAttachments =
      existing.attachments && m.attachments
        ? mergeAttachmentPreviews([existing], [m])[0].attachments
        : m.attachments || existing.attachments;
    const chosen = localLen > existingLen ? m : existing;
    byId.set(m.id, {
      ...chosen,
      ...(mergedAttachments ? { attachments: mergedAttachments } : {}),
    });
  }
  return deduplicateChatMessages(
    Array.from(byId.values())
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
  ).slice(-120);
}

function buildContextualDashboardSuggestions(params: {
  messages: ChatMessage[];
  memoryMeta: DashboardMemoryMeta;
  hostOnline: boolean;
  ramPct?: number;
  signal9Risk?: 'nominal' | 'atencao' | 'critico';
  codeFilePath: string;
  codeLastRunError?: boolean;
  browserUrl?: string;
  browserTitle?: string;
  skillsCount: number;
  activeProjectName?: string;
}): string[] {
  const {
    messages,
    memoryMeta,
    hostOnline,
    ramPct,
    signal9Risk,
    codeFilePath,
    codeLastRunError,
    browserUrl,
    browserTitle,
    skillsCount,
    activeProjectName,
  } = params;

  const hasConversation = messages.length > 0 || Boolean(memoryMeta.rollingSummary.trim());
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant' && m.content);
  const parsedBlock = lastAssistant
    ? extractNextStepSuggestions(lastAssistant.content)
    : { cleanText: '', suggestions: [] as string[] };

  if (!hasConversation) {
    const initial: string[] = [];
    if (!hostOnline) {
      initial.push('Analisar por que o servidor hospedeiro caiu (Signal 9 / OOM) no último snapshot');
      initial.push('Verificar o que é possível consultar localmente sem o celular hospedeiro');
    } else if (signal9Risk && signal9Risk !== 'nominal') {
      initial.push('Diagnosticar risco de Signal 9 e blindar o Termux via Root agora');
    } else if ((ramPct ?? 0) >= 80) {
      initial.push('Listar processos com maior uso de RAM no Termux e liberar memória');
    }
    if (codeLastRunError) {
      initial.push(`Analisar e corrigir o último erro em ${codeFilePath}`);
    }
    if (browserUrl) {
      initial.push(`Resumir a página aberta no Navegador (${browserTitle || browserUrl})`);
    }
    if (skillsCount > 0) {
      initial.push(
        `Listar minhas ${skillsCount} skills e indicar a melhor para ${activeProjectName || 'este projeto'}`
      );
    }
    return [...new Set([...initial, ...QUICK_PROMPTS])].slice(0, 4);
  }

  const candidates: string[] = [...parsedBlock.suggestions];
  if (candidates.length < 3 && Array.isArray(memoryMeta.suggestions)) {
    for (const s of memoryMeta.suggestions) {
      if (typeof s === 'string' && s.trim()) candidates.push(s.trim());
    }
  }

  const recentWindow = messages.slice(-6);
  const lastUser = [...recentWindow].reverse().find((m) => m.role === 'user');
  const recentWithAttachment = [...recentWindow]
    .reverse()
    .find((m) => m.attachments && m.attachments.length > 0);
  const recentTools = recentWindow.flatMap((m) => m.toolSteps || []);
  const combinedText = [
    memoryMeta.rollingSummary,
    ...recentWindow.map((m) => extractNextStepSuggestions(m.content || '').cleanText),
    ...recentTools.map((t) => `${t.name} ${t.output || ''}`),
  ]
    .join('\n')
    .toLowerCase();

  if (recentWithAttachment?.attachments?.length) {
    const attNames = recentWithAttachment.attachments
      .map((a) => a.name)
      .slice(0, 2)
      .join(', ');
    candidates.push(`Extrair os detalhes ou gerar código com base em ${attNames}`);
    candidates.push(`Resumir os pontos principais encontrados em ${attNames}`);
  }

  if (
    recentTools.some((t) => t.status === 'error') ||
    /(erro|error|exception|traceback|falhou|failed|exit\s+[1-9]|permiss[aã]o negada)/i.test(
      combinedText
    )
  ) {
    candidates.push('Diagnosticar a causa desse erro e propor a correção passo a passo');
    if (hostOnline) {
      candidates.push('Consultar os logs recentes do hospedeiro para confirmar o problema');
    }
  }

  if (/(whatsapp|telegram|gmail|e-mail|mensagem|mensagens|contato|grupo|conversa)/i.test(combinedText)) {
    candidates.push('Resumir o que ainda está pendente de resposta nas mensagens');
    candidates.push('Preparar um rascunho de resposta e enviar para a aba Conectores');
  }

  if (
    signal9Risk &&
    signal9Risk !== 'nominal'
  ) {
    candidates.unshift('Diagnosticar risco de Signal 9 e aplicar blindagem preventiva via Root');
  }

  if (
    /(signal\s*9|sigkill|phantom|lmkd|oom|process completed|subir_tudo|caindo|caiu)/i.test(
      combinedText
    )
  ) {
    candidates.push('Executar autópsia Signal 9 (kernel/logcat) e aplicar blindagem no Termux');
  }

  if (/(ram|mem[oó]ria|processo|cpu|bateria|temperatura|armazenamento|telemetria)/i.test(combinedText)) {
    candidates.push('Listar os processos que mais consomem RAM no hospedeiro agora');
  }

  if (/(c[oó]digo|script|python|bash|node|skill|servidor|rota|api|arquivo)/i.test(combinedText)) {
    candidates.push('Transformar essa solução em uma Skill reutilizável ou testar no Código');
  }

  if (/(navegador|site|url|p[aá]gina|link|pesquis|tor|browser)/i.test(combinedText)) {
    candidates.push('Continuar a navegação ou extrair mais informações dessa página');
  }

  const cleanTopic = (lastUser?.content || '')
    .replace(/\s+/g, ' ')
    .replace(/^analise este anexo e explique o que voc[eê] v[eê]\.?$/i, '')
    .trim()
    .slice(0, 48);

  if (cleanTopic) {
    candidates.push(`Aprofundar o próximo passo prático sobre "${cleanTopic}"`);
    candidates.push(`Resumir o que já decidimos até agora sobre "${cleanTopic}"`);
  } else if (memoryMeta.rollingSummary) {
    candidates.push('Retomar as pendências registradas na memória desta conversa');
  }

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const item of candidates) {
    const clean = item.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(clean);
    if (unique.length >= 4) break;
  }
  return unique;
}

export const DashboardAgentView: React.FC<DashboardAgentViewProps> = ({
  hostStatus,
  bridgeStatus,
  projectMemory,
  telemetry,
  telemetryLoading,
  onRefreshTelemetry,
  onNavigateTab,
  onDispatchToTab,
  selectedModel,
  onSelectModel,
  gambiarraModels,
  browserFrame,
  onBrowserFrameUpdate,
  codeBuffer,
  codeTerminalLog,
  skills,
  hasNvidiaKey,
  serverMemory,
  onServerMemoryUpdated,
  onSkillUpdated,
  externalPrompt,
  onExternalPromptHandled,
}) => {
  const handledExternalPromptRef = useRef<string | null>(null);
  const [messages, setMessages] = useSessionPersistedState<ChatMessage[]>(
    'a30_dashboard_chat',
    [],
    trimDashboardMessages
  );
  const [memoryMeta, setMemoryMeta] = useSessionPersistedState<DashboardMemoryMeta>(
    'a30_dashboard_memory_meta',
    EMPTY_MEMORY_META
  );
  const [confirmClearMemory, setConfirmClearMemory] = useState(false);
  const [clearingMemory, setClearingMemory] = useState(false);
  const [input, setInput] = useState('');
  const [autoTools, setAutoTools] = useState(true);
  const [bypassCache, setBypassCache] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamPhase, setStreamPhase] = useState('');
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [bridgeMenuMsgId, setBridgeMenuMsgId] = useState<string | null>(null);
  const [customModel, setCustomModel] = useState('');
  const [showCustomModel, setShowCustomModel] = useState(false);
  const [chrootBusy, setChrootBusy] = useState(false);

  const [showProcesses, setShowProcesses] = useState(false);
  const [procData, setProcData] = useState<HostProcessListResponse | null>(null);
  const [procLoading, setProcLoading] = useState(false);
  const [procError, setProcError] = useState('');
  const [procOriginFilter, setProcOriginFilter] = useState<
    'all' | 'safe' | 'restartable' | 'android' | 'termux' | 'system'
  >('all');
  const [procSearch, setProcSearch] = useState('');
  const [confirmKillPid, setConfirmKillPid] = useState<number | null>(null);
  const [killingPid, setKillingPid] = useState<number | null>(null);
  const [confirmBatchKill, setConfirmBatchKill] = useState(false);
  const [batchKilling, setBatchKilling] = useState(false);
  const [leanModeBusy, setLeanModeBusy] = useState<'limpar_seguro' | 'pausar_gms' | 'restaurar_gms' | null>(null);
  const [killFeedback, setKillFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [shieldingSignal9, setShieldingSignal9] = useState(false);
  const [signal9Feedback, setSignal9Feedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const githubOAuth = useGithubOAuth();
  const [showGithubPanel, setShowGithubPanel] = useState(false);
  const githubAutoOpenedRef = useRef(false);
  const [googleConnected, setGoogleConnected] = useState<boolean>(() => Boolean(getGmailAccessToken()));
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);

  useEffect(() => {
    const syncToken = () => setGoogleConnected(Boolean(getGmailAccessToken()));
    const unsub = initGmailAuth(
      (user) => {
        setGoogleConnected(true);
        setGoogleEmail(user.email || null);
      },
      (user) => {
        setGoogleConnected(Boolean(getGmailAccessToken()));
        setGoogleEmail(user?.email || null);
      }
    );
    window.addEventListener('focus', syncToken);
    return () => {
      unsub();
      window.removeEventListener('focus', syncToken);
    };
  }, []);

  const handleQuickGoogleConnect = useCallback(async () => {
    setGoogleBusy(true);
    try {
      const { user } = await signInWithGoogleForGmail();
      setGoogleConnected(true);
      setGoogleEmail(user.email || null);
    } catch {
      setGoogleConnected(Boolean(getGmailAccessToken()));
    } finally {
      setGoogleBusy(false);
    }
  }, []);

  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attProcessing, setAttProcessing] = useState(false);
  const [attError, setAttError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const voice = useVoiceChat();
  const wasStreamingRef = useRef(false);
  const lastSpokenIdRef = useRef<string | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const memoryMetaRef = useRef(memoryMeta);
  memoryMetaRef.current = memoryMeta;
  const prevHostOnlineRef = useRef(hostStatus.online);
  const lastPushedSigRef = useRef('');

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

  const loadProcesses = useCallback(async () => {
    if (!hostStatus.online) return;
    setProcLoading(true);
    setProcError('');
    try {
      const data = await api.getHostProcesses(100);
      setProcData(data);
    } catch (err) {
      setProcError(err instanceof Error ? err.message : 'Falha ao carregar processos.');
    } finally {
      setProcLoading(false);
    }
  }, [hostStatus.online]);

  useEffect(() => {
    if (showProcesses && hostStatus.online && !procData && !procLoading) {
      void loadProcesses();
    }
  }, [showProcesses, hostStatus.online, procData, procLoading, loadProcesses]);

  useEffect(() => {
    if (githubOAuth.status?.connected && !githubAutoOpenedRef.current) {
      githubAutoOpenedRef.current = true;
      setShowGithubPanel(true);
    } else if (githubOAuth.status && !githubOAuth.status.connected) {
      githubAutoOpenedRef.current = false;
    }
  }, [githubOAuth.status]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    const finished = wasStreamingRef.current && !isStreaming;
    wasStreamingRef.current = isStreaming;
    if (!finished || !voice.voiceEnabled) return;
    const last = messages[messages.length - 1];
    if (last && last.role === 'assistant' && last.content && lastSpokenIdRef.current !== last.id) {
      lastSpokenIdRef.current = last.id;
      voice.speakMessage(last.id, extractNextStepSuggestions(last.content).cleanText);
    }
  }, [isStreaming, messages, voice]);

  const pullServerMemory = useCallback(async () => {
    try {
      const res = await api.getDashboardMemory();
      if (res.memory) {
        onServerMemoryUpdated?.(res.memory);
      }
    } catch {
      // ignore offline or transient pull errors
    }
  }, [onServerMemoryUpdated]);

  // Pull from server/Termux host on mount (if not yet provided) and whenever host reconnects
  useEffect(() => {
    if (!serverMemory) {
      void pullServerMemory();
    }
  }, [serverMemory, pullServerMemory]);

  useEffect(() => {
    const wasOnline = prevHostOnlineRef.current;
    prevHostOnlineRef.current = hostStatus.online;
    if (!wasOnline && hostStatus.online) {
      void pullServerMemory();
    }
  }, [hostStatus.online, pullServerMemory]);

  // Reconcile 3-way persistent memory (browser localStorage <-> Node disk <-> Termux host)
  useEffect(() => {
    if (!serverMemory || isStreaming) return;
    const localMsgs = messagesRef.current;
    const localMeta = memoryMetaRef.current;
    const localLatestMsgTs = localMsgs.reduce((max, m) => Math.max(max, m.timestamp || 0), 0);
    const localClearedAt = localMeta.clearedAt || 0;
    const serverClearedAt = serverMemory.clearedAt || 0;

    // Respect remote trash tombstone
    if (serverClearedAt > localClearedAt && serverClearedAt >= localLatestMsgTs) {
      if (localMsgs.length > 0 || localMeta.rollingSummary || localMeta.clearedAt !== serverClearedAt) {
        setMessages([]);
        setMemoryMeta({
          rollingSummary: '',
          suggestions: [],
          updatedAt: serverClearedAt,
          clearedAt: serverClearedAt,
        });
      }
      return;
    }

    // Propagate local clear tombstone if server still holds older history
    if (
      localClearedAt > (serverMemory.updatedAt || 0) &&
      localClearedAt > serverClearedAt &&
      localMsgs.length === 0
    ) {
      void api.clearDashboardMemory().then((res) => {
        if (res.memory) onServerMemoryUpdated?.(res.memory);
      }).catch(() => {});
      return;
    }

    const serverMsgs = Array.isArray(serverMemory.messages) ? serverMemory.messages : [];
    const mergedMsgs = mergeMessageHistories(serverMsgs, localMsgs);
    const localIds = new Set(localMsgs.map((m) => m.id));
    const serverIds = new Set(serverMsgs.map((m) => m.id));
    const serverHasMissing = serverMsgs.some((m) => !localIds.has(m.id));
    const localHasMissing = localMsgs.some((m) => !serverIds.has(m.id));
    const dedupChanged = mergedMsgs.length !== localMsgs.length;

    if (serverHasMissing || dedupChanged || (localMsgs.length === 0 && serverMsgs.length > 0)) {
      setMessages(mergedMsgs);
    }

    const nextRolling =
      serverMemory.rollingSummary &&
      serverMemory.rollingSummary.length >= (localMeta.rollingSummary || '').length
        ? serverMemory.rollingSummary
        : localMeta.rollingSummary;
    const nextSuggestions =
      Array.isArray(serverMemory.suggestions) && serverMemory.suggestions.length > 0
        ? serverMemory.suggestions
        : localMeta.suggestions;
    const nextUpdatedAt = Math.max(localMeta.updatedAt || 0, serverMemory.updatedAt || 0);

    if (
      nextRolling !== localMeta.rollingSummary ||
      JSON.stringify(nextSuggestions) !== JSON.stringify(localMeta.suggestions) ||
      nextUpdatedAt !== localMeta.updatedAt
    ) {
      setMemoryMeta({
        rollingSummary: nextRolling,
        suggestions: nextSuggestions,
        updatedAt: nextUpdatedAt,
        clearedAt: Math.max(localClearedAt, serverClearedAt),
      });
    }

    // If client still holds messages not yet saved on server (e.g., server restarted cleanly), back them up
    if (localHasMissing && mergedMsgs.length > 0) {
      const sig = `${mergedMsgs.length}:${mergedMsgs[mergedMsgs.length - 1]?.id || ''}`;
      if (lastPushedSigRef.current !== sig) {
        lastPushedSigRef.current = sig;
        void api
          .saveDashboardMemory({
            messages: mergedMsgs,
            rollingSummary: nextRolling,
            suggestions: nextSuggestions,
            updatedAt: Math.max(nextUpdatedAt, Date.now()),
          })
          .then((res) => {
            if (res.memory) onServerMemoryUpdated?.(res.memory);
          })
          .catch(() => {});
      }
    }
  }, [serverMemory, isStreaming, setMessages, setMemoryMeta, onServerMemoryUpdated]);

  const maxTemp = telemetry?.temperaturas_celsius
    ? Math.max(0, ...Object.values(telemetry.temperaturas_celsius))
    : null;

  const dynamicNextSteps = useMemo(
    () =>
      buildContextualDashboardSuggestions({
        messages,
        memoryMeta,
        hostOnline: hostStatus.online,
        ramPct: telemetry?.ram_usada_pct,
        signal9Risk: telemetry?.signal9_guard?.risco,
        codeFilePath: codeBuffer.filePath,
        codeLastRunError: codeBuffer.lastRunError,
        browserUrl: browserFrame?.url,
        browserTitle: browserFrame?.title,
        skillsCount: skills.length,
        activeProjectName: projectMemory?.activeProjectName,
      }),
    [
      messages,
      memoryMeta,
      hostStatus.online,
      telemetry?.ram_usada_pct,
      telemetry?.signal9_guard?.risco,
      codeBuffer.filePath,
      codeBuffer.lastRunError,
      browserFrame?.url,
      browserFrame?.title,
      skills.length,
      projectMemory?.activeProjectName,
    ]
  );

  const handleShieldSignal9Now = async () => {
    if (!hostStatus.online || shieldingSignal9) return;
    setShieldingSignal9(true);
    setSignal9Feedback(null);
    try {
      const res = await api.applySignal9Shield(true);
      const actionsText = res.acoes?.length
        ? res.acoes.join(' · ')
        : 'Blindagem Root anti-Signal 9 aplicada.';
      setSignal9Feedback({
        type: res.status === 'erro' ? 'err' : 'ok',
        text: res.saida || actionsText,
      });
      onRefreshTelemetry();
    } catch (err) {
      setSignal9Feedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao aplicar blindagem anti-Signal 9.',
      });
    } finally {
      setShieldingSignal9(false);
    }
  };

  const handleClearMemory = async () => {
    if (isStreaming || clearingMemory) return;
    setClearingMemory(true);
    const now = Date.now();
    try {
      const res = await api.clearDashboardMemory().catch(() => null);
      const clearedAt = res?.memory?.clearedAt || now;
      setMessages([]);
      setMemoryMeta({
        rollingSummary: '',
        suggestions: [],
        updatedAt: clearedAt,
        clearedAt,
      });
      setBridgeMenuMsgId(null);
      setExpandedTools({});
      setConfirmClearMemory(false);
      lastPushedSigRef.current = '';
      if (res?.memory) {
        onServerMemoryUpdated?.(res.memory);
      }
    } finally {
      setClearingMemory(false);
    }
  };

  const handleSendAgent = async (overrideText?: string) => {
    const rawText = (overrideText ?? input).trim();
    const usedAttachments = pendingAttachments;
    if ((!rawText && usedAttachments.length === 0) || isStreaming) return;
    const prompt = rawText || 'Analise este anexo e explique o que você vê.';

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: prompt,
      timestamp: Date.now(),
      ...(usedAttachments.length > 0 ? { attachments: usedAttachments } : {}),
    };

    const effectiveModel =
      !autoTools && selectedModel === 'minimaxai/minimax-m3.1-flash'
        ? 'deepseek-ai/deepseek-v4.1-flash'
        : selectedModel;

    const assistantId = crypto.randomUUID();
    const initialAssistant: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      timestamp: Date.now(),
      model: effectiveModel,
      toolSteps: [],
    };

    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, initialAssistant]);
    setConfirmClearMemory(false);
    if (!overrideText) setInput('');
    if (usedAttachments.length > 0) setPendingAttachments([]);
    setAttError(null);
    setIsStreaming(true);
    setStreamPhase('Conectando à IA NVIDIA...');

    const controller = new AbortController();
    abortRef.current = controller;
    let streamCompleted = false;

    try {
      await api.streamAgentChat(
        {
          messages: toApiChatMessages(nextHistory, 24),
          model: effectiveModel,
          autoTools,
          agentScope: 'dashboard',
          bypassCache,
          systemContext: {
            browser: browserFrame
              ? {
                  url: browserFrame.url,
                  title: browserFrame.title,
                  mode: browserFrame.mode,
                  torMode: Boolean(browserFrame.torMode),
                  textSnippet: browserFrame.textSnippet || '',
                  elements: Array.isArray(browserFrame.elements) ? browserFrame.elements.slice(0, 20) : [],
                }
              : null,
            code: {
              projectGoal: codeBuffer.projectGoal,
              filePath: codeBuffer.filePath,
              language: codeBuffer.language,
              linkedFiles: codeBuffer.linkedFiles.map((f) => ({ path: f.path })),
              history: codeBuffer.history.slice(-4),
              content: codeBuffer.content,
              lastRunOutput: codeBuffer.lastRunOutput,
            },
            codeTerminal: codeTerminalLog.slice(-8),
          },
        },
        {
          onStatus: (s) => {
            if (s.phase === 'thinking') {
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId && m.content ? { ...m, content: '' } : m))
              );
            }
            setStreamPhase(
              s.phase === 'analyzing_image'
                ? `Lendo imagem/print com Visão IA (${s.detail || 'NIM'})...`
                : s.phase === 'cache_hit'
                ? `Cache Local NVIDIA (${s.model})...`
                : s.phase === 'thinking'
                ? `Raciocinando (${s.model})...`
                : s.phase
            );
          },
          onToken: (tk) => {
            if (!tk?.delta) return;
            setStreamPhase(tk.model ? `Respondendo ao vivo (${tk.model})...` : 'Respondendo ao vivo...');
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: `${m.content || ''}${tk.delta}`,
                      ...(tk.model ? { model: tk.model } : {}),
                    }
                  : m
              )
            );
          },
          onToolCall: (tc) => {
            setStreamPhase(`Executando ${tc.name} no hospedeiro...`);
            const step: ToolTraceStep = {
              id: tc.id,
              name: tc.name,
              args: tc.args,
              status: 'running',
              timestamp: Date.now(),
            };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, toolSteps: [...(m.toolSteps || []), step] } : m
              )
            );
          },
          onToolResult: (tr) => {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                const updatedSteps = (m.toolSteps || []).map((s) =>
                  s.id === tr.id
                    ? {
                        ...s,
                        output: tr.output,
                        status: (tr.output.startsWith('Erro') ? 'error' : 'completed') as
                          | 'error'
                          | 'completed',
                      }
                    : s
                );
                return { ...m, toolSteps: updatedSteps };
              })
            );
          },
          onBrowserFrame: (frame) => {
            onBrowserFrameUpdate(frame);
          },
          onSkillUpdated: () => {
            onSkillUpdated?.();
          },
          onTabDispatch: (order) => {
            onDispatchToTab(order);
          },
          onAssistantAttachments: (atts) => {
            if (!Array.isArray(atts) || atts.length === 0) return;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, attachments: [...(m.attachments || []), ...atts] }
                  : m
              )
            );
          },
          onMessage: (data) => {
            streamCompleted = true;
            const parsed = extractNextStepSuggestions(data.content);
            setMessages((prev) =>
              prev.map((m) =>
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
              )
            );
            setMemoryMeta((prev) => ({
              ...prev,
              suggestions: parsed.suggestions.length > 0 ? parsed.suggestions : prev.suggestions,
              updatedAt: Date.now(),
            }));
          },
          onError: (err) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: `Erro: ${err}` } : m
              )
            );
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: `Falha na requisição: ${err instanceof Error ? err.message : String(err)}` }
              : m
          )
        );
      }
    } finally {
      setIsStreaming(false);
      setStreamPhase('');
      abortRef.current = null;
      if (streamCompleted) {
        window.setTimeout(() => {
          void pullServerMemory();
        }, 450);
      } else {
        window.setTimeout(() => {
          const snapshot = messagesRef.current.filter(
            (m) => m.role === 'user' || Boolean(m.content) || Boolean(m.toolSteps?.length)
          );
          if (snapshot.length > 0) {
            void api
              .saveDashboardMemory({
                messages: snapshot,
                rollingSummary: memoryMetaRef.current.rollingSummary,
                suggestions: memoryMetaRef.current.suggestions,
                updatedAt: Date.now(),
              })
              .then((res) => {
                if (res.memory) onServerMemoryUpdated?.(res.memory);
              })
              .catch(() => {});
          }
        }, 80);
      }
    }
  };

  useEffect(() => {
    if (!externalPrompt || !externalPrompt.text || isStreaming) return;
    if (handledExternalPromptRef.current === externalPrompt.id) return;
    handledExternalPromptRef.current = externalPrompt.id;
    onExternalPromptHandled?.(externalPrompt.id);
    void handleSendAgent(externalPrompt.text);
  });

  const handleStopStream = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setStreamPhase('');
  };

  const handleToggleChroot = async (action: 'start' | 'stop') => {
    if (!hostStatus.online || chrootBusy) return;
    setChrootBusy(true);
    try {
      await api.controlChroot(action);
      onRefreshTelemetry();
    } catch {
      // ignore
    } finally {
      setChrootBusy(false);
    }
  };

  const handleKillProcess = async (proc: HostProcessItem) => {
    if (killingPid !== null) return;
    setKillingPid(proc.pid);
    setKillFeedback(null);
    try {
      const res = await api.killHostProcess({
        pid: proc.pid,
        packageName: proc.packageName || undefined,
        signal: 'KILL',
        allowProtected: proc.protected,
      });
      setConfirmKillPid(null);
      setKillFeedback({
        type: 'ok',
        text: `PID ${proc.pid} (${proc.name}) encerrado · ${res.saida}`,
      });
      await loadProcesses();
      onRefreshTelemetry();
    } catch (err) {
      setKillFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : `Falha ao encerrar PID ${proc.pid}.`,
      });
    } finally {
      setKillingPid(null);
    }
  };

  const filteredProcesses = useMemo(() => {
    const items = procData?.processos || [];
    const q = procSearch.trim().toLowerCase();
    return items.filter((p) => {
      const safety = p.protected ? 'protected' : p.killSafety || (p.origem === 'system' ? 'restartable' : 'safe');
      if (procOriginFilter === 'safe') {
        if (safety !== 'safe') return false;
      } else if (procOriginFilter === 'restartable') {
        if (safety !== 'restartable') return false;
      } else if (procOriginFilter !== 'all' && p.origem !== procOriginFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.friendlyLabel || '').toLowerCase().includes(q) ||
        (p.killNote || '').toLowerCase().includes(q) ||
        p.command.toLowerCase().includes(q) ||
        (p.packageName || '').toLowerCase().includes(q) ||
        String(p.pid).includes(q)
      );
    });
  }, [procData?.processos, procOriginFilter, procSearch]);

  const killableBatchTargets = useMemo(
    () =>
      filteredProcesses.filter((p) => {
        if (p.protected || p.killSafety === 'protected' || p.pid <= 2) return false;
        if (p.killSafety === 'restartable' && procOriginFilter !== 'restartable') return false;
        return true;
      }),
    [filteredProcesses, procOriginFilter]
  );

  const killableBatchMb = useMemo(
    () => killableBatchTargets.reduce((sum, p) => sum + (Number(p.rssMb) || 0), 0),
    [killableBatchTargets]
  );

  const handleBatchKillNonProtected = async () => {
    if (batchKilling || killableBatchTargets.length === 0) return;
    setBatchKilling(true);
    setKillFeedback(null);
    try {
      const res = await api.killHostProcessesBatch({
        targets: killableBatchTargets.map((p) => ({
          pid: p.pid,
          packageName: p.packageName || undefined,
        })),
        signal: 'KILL',
      });
      setConfirmBatchKill(false);
      setKillFeedback({
        type: 'ok',
        text: `Lote executado: ${res.saida}${
          res.ram_usada_pct !== undefined ? ` · RAM atual: ${res.ram_usada_pct}%` : ''
        }`,
      });
      await loadProcesses();
      onRefreshTelemetry();
    } catch (err) {
      setKillFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha na limpeza em lote.',
      });
    } finally {
      setBatchKilling(false);
    }
  };

  const handleRunLeanMode = async (modo: 'limpar_seguro' | 'pausar_gms' | 'restaurar_gms') => {
    if (leanModeBusy) return;
    setLeanModeBusy(modo);
    setKillFeedback(null);
    try {
      const res = await api.setHostLeanMode(modo);
      setKillFeedback({
        type: 'ok',
        text: res.saida,
      });
      await loadProcesses();
      onRefreshTelemetry();
    } catch (err) {
      setKillFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao executar otimização de RAM.',
      });
    } finally {
      setLeanModeBusy(null);
    }
  };

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      <SuperAgentInlineDrawer mode="dashboard" />
      {/* Telemetry KPI Row */}
      <section aria-label="Telemetria do Celular Hospedeiro" className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="min-w-0">
            <div className="text-[10px] font-mono uppercase tracking-[0.22em] text-emerald-400/80 mb-0.5">
              SYS // TELEMETRIA &amp; COMANDO
            </div>
            <h1 className="text-xl sm:text-2xl font-display font-semibold tracking-tight text-slate-50">
              Central de Controle e Agente NVIDIA
            </h1>
            <div className="flex flex-wrap items-center gap-2 mt-0.5">
              <p className="text-xs font-mono text-slate-400 break-words">
                {hostStatus.online
                  ? `HOST_ONLINE · v${hostStatus.versao || '28.3'} · ${
                      bridgeStatus.hostWsConnected ? 'WS_BRIDGE_ACTIVE' : 'HTTP_BRIDGE'
                    } · ${hostStatus.latencyMs ?? 0}ms`
                  : 'HOST_OFFLINE — configure o servidor do hospedeiro na aba Hospedeiro'}
              </p>
              {hostStatus.online && telemetry?.host_profile && (
                <span className="px-2 py-0.5 rounded border border-emerald-500/25 bg-emerald-500/10 text-[10px] font-mono text-emerald-300">
                  {telemetry.host_profile.platformLabel}
                  {telemetry.host_profile.deviceModel ? ` · ${telemetry.host_profile.deviceModel}` : ''}
                  {` · ${telemetry.host_profile.hasRoot ? 'ROOT' : 'USER'}`}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!hostStatus.online && (
              <button
                type="button"
                onClick={() => onNavigateTab('host')}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono font-semibold transition-colors whitespace-nowrap shrink-0 shadow-[0_0_16px_rgba(16,185,129,0.2)]"
              >
                CONECTAR_HOST
              </button>
            )}
            <button
              type="button"
              disabled={googleBusy}
              onClick={() => {
                if (googleConnected) {
                  onNavigateTab('connectors');
                } else {
                  void handleQuickGoogleConnect();
                }
              }}
              title={
                googleConnected
                  ? `Google Workspace conectado${googleEmail ? ` (${googleEmail})` : ''} — clique para abrir Conectores`
                  : 'Conectar Gmail, Calendar, Drive, Tasks, Contatos, Classroom e Chat nesta sessão'
              }
              className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs font-mono flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                googleConnected
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200 hover:border-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:border-amber-400/70'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  googleConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span>
                {googleBusy
                  ? 'GOOGLE...'
                  : googleConnected
                    ? `GOOGLE · ON`
                    : 'CONECTAR GOOGLE'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowGithubPanel((v) => !v)}
              className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs font-mono flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                showGithubPanel || githubOAuth.status?.connected
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200 hover:border-emerald-300'
                  : 'border-emerald-500/25 bg-[#080D12] hover:border-emerald-400/50 text-slate-300'
              }`}
            >
              <GitBranch className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {githubOAuth.status?.connected && githubOAuth.status.user
                  ? `GITHUB · @${githubOAuth.status.user.login}`
                  : 'GITHUB'}
              </span>
            </button>
            <button
              type="button"
              onClick={onRefreshTelemetry}
              disabled={telemetryLoading || !hostStatus.online}
              className="min-h-[40px] px-3.5 py-2 rounded-lg border border-emerald-500/25 bg-[#080D12] hover:border-emerald-400/50 disabled:opacity-50 text-xs font-mono text-emerald-200 flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${telemetryLoading ? 'animate-spin' : ''}`} />
              <span>SYNC</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="min-w-0 p-3 sm:p-4 rounded-xl border border-emerald-500/20 bg-[#080D12]/95">
            <div className="flex items-center justify-between text-[11px] font-mono text-emerald-400/80 mb-1.5">
              <span className="truncate">MEM // RAM</span>
              <HardDrive className="w-3.5 h-3.5 text-emerald-400/60 shrink-0" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="text-lg sm:text-2xl font-mono font-semibold tabular-nums text-slate-50">
                {telemetry?.ram_usada_pct !== undefined ? `${telemetry.ram_usada_pct}%` : '—'}
              </div>
              {hostStatus.online && (
                <button
                  type="button"
                  onClick={() => setShowProcesses((v) => !v)}
                  className={`px-2 py-1 rounded border text-[10px] sm:text-[11px] font-mono transition-colors shrink-0 ${
                    showProcesses
                      ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                      : 'border-emerald-500/30 bg-[#05080C] hover:border-emerald-400 text-emerald-300'
                  }`}
                >
                  {showProcesses ? 'OCULTAR' : 'PROCESSOS'}
                </button>
              )}
            </div>
            <div className="text-[11px] font-mono text-slate-400 mt-1 tabular-nums truncate">
              {telemetry?.ram_disponivel_mb !== undefined
                ? `${telemetry.ram_disponivel_mb}/${telemetry.ram_total_mb} MB`
                : 'aguardando_dados'}
            </div>
          </div>

          <div
            className="min-w-0 p-3 sm:p-4 rounded-xl border border-emerald-500/20 bg-[#080D12]/95"
            title={telemetry?.sensores_status || undefined}
          >
            <div className="flex items-center justify-between text-[11px] font-mono text-emerald-400/80 mb-1.5">
              <span className="truncate">TEMP // CPU</span>
              <Thermometer className="w-3.5 h-3.5 text-emerald-400/60 shrink-0" />
            </div>
            <div
              className={`text-lg sm:text-2xl font-mono font-semibold tabular-nums ${
                maxTemp && maxTemp > 75 ? 'text-amber-400' : 'text-slate-50'
              }`}
            >
              {maxTemp ? `${maxTemp.toFixed(1)}°C` : '—'}
            </div>
            <div className="text-[11px] font-mono text-slate-400 mt-1 truncate">
              {maxTemp
                ? maxTemp > 75
                  ? 'ALERTA_TERMICO'
                  : telemetry?.temperaturas_fonte?.length
                    ? telemetry.temperaturas_fonte[0]
                    : 'NOMINAL'
                : telemetry?.host_profile?.osType === 'windows'
                  ? telemetry?.admin_elevado
                    ? 'sem_sensor_wmi'
                    : 'sem_sensor_win'
                  : 'sem_leitura'}
            </div>
          </div>

          <div className="min-w-0 p-3 sm:p-4 rounded-xl border border-emerald-500/20 bg-[#080D12]/95">
            <div className="flex items-center justify-between text-[11px] font-mono text-emerald-400/80 mb-1.5">
              <span className="truncate">PWR // BAT</span>
              <BatteryCharging className="w-3.5 h-3.5 text-emerald-400/60 shrink-0" />
            </div>
            <div className="text-lg sm:text-2xl font-mono font-semibold tabular-nums text-slate-50 truncate">
              {telemetry?.bateria ? telemetry.bateria.split(' ')[0] : '—'}
            </div>
            <div className="text-[11px] font-mono text-slate-400 mt-1 truncate">
              {telemetry?.bateria || 'sem_leitura'}
            </div>
          </div>

          {telemetry?.host_profile?.osType === 'windows' ? (
            <div
              className="min-w-0 p-3 sm:p-4 rounded-xl border border-emerald-500/20 bg-[#080D12]/95"
              title={telemetry.disco_livre || undefined}
            >
              <div className="flex items-center justify-between text-[11px] font-mono text-emerald-400/80 mb-1.5">
                <span className="truncate">DISK // VOLUMES</span>
                <HardDrive className="w-3.5 h-3.5 text-emerald-400/60 shrink-0" />
              </div>
              <div className="text-lg sm:text-2xl font-mono font-semibold tabular-nums text-slate-50 truncate">
                {telemetry.discos && telemetry.discos.length > 0
                  ? `${telemetry.discos.length} ${telemetry.discos.length === 1 ? 'disco' : 'discos'}`
                  : '—'}
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1 truncate">
                {telemetry.disco_livre || 'aguardando_dados'}
              </div>
            </div>
          ) : (
            <div className="min-w-0 p-3 sm:p-4 rounded-xl border border-emerald-500/20 bg-[#080D12]/95">
              <div className="flex items-center justify-between text-[11px] font-mono text-emerald-400/80 mb-1.5">
                <span className="truncate">ENV // CHROOT</span>
                <Cpu className="w-3.5 h-3.5 text-emerald-400/60 shrink-0" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="text-lg sm:text-2xl font-mono font-semibold text-slate-50 truncate min-w-0">
                  {telemetry?.chroot_ubuntu || (hostStatus.chroot ? 'ATIVO' : 'STANDBY')}
                </div>
                {hostStatus.online && (
                  <button
                    type="button"
                    disabled={chrootBusy}
                    onClick={() =>
                      void handleToggleChroot(
                        telemetry?.chroot_ubuntu === 'ATIVO' ? 'stop' : 'start'
                      )
                    }
                    className="px-2 py-1 rounded border border-emerald-500/30 bg-[#05080C] hover:border-emerald-400 text-[11px] font-mono text-emerald-300 disabled:opacity-40 shrink-0"
                  >
                    {chrootBusy
                      ? '...'
                      : telemetry?.chroot_ubuntu === 'ATIVO'
                        ? 'STOP'
                        : 'START'}
                  </button>
                )}
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1 truncate">
                {hostStatus.v24Features ? 'STREAM_V27_OK' : 'HTTP_COMPAT'}
              </div>
            </div>
          )}
        </div>

        {/* Preventive Anti-Signal 9 Alert Banner */}
        {((hostStatus.online &&
          telemetry?.signal9_guard &&
          telemetry.signal9_guard.risco !== 'nominal') ||
          signal9Feedback) && (
          <div
            className={`mt-3 rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs font-mono ${
              signal9Feedback?.type === 'ok'
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                : telemetry?.signal9_guard?.risco === 'critico' || signal9Feedback?.type === 'err'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 font-semibold tabular-nums">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  SIGNAL9_GUARD · Risco{' '}
                  {(telemetry?.signal9_guard?.risco || 'atencao').toUpperCase()}
                  {telemetry?.signal9_guard?.termux_subprocs !== undefined
                    ? ` · ${telemetry.signal9_guard.termux_subprocs} subprocessos`
                    : ''}
                  {telemetry?.ram_usada_pct !== undefined
                    ? ` · RAM ${telemetry.ram_usada_pct}%`
                    : ''}
                </span>
              </div>
              <p className="text-[11px] opacity-90 break-words">
                {signal9Feedback
                  ? signal9Feedback.text
                  : telemetry?.signal9_guard?.alerta_resumo ||
                    'Pressão elevada detectada no Android; recomenda-se aplicar blindagem Root + limpeza preventiva.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {hostStatus.online && (
                <button
                  type="button"
                  disabled={shieldingSignal9}
                  onClick={() => void handleShieldSignal9Now()}
                  className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-semibold whitespace-nowrap"
                >
                  {shieldingSignal9 ? 'Blindando...' : 'Blindar Agora'}
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigateTab('host')}
                className="min-h-[34px] px-2.5 rounded-lg border border-current/25 bg-[#05080C]/70 hover:bg-[#05080C] text-[11px] whitespace-nowrap"
              >
                Autópsia
              </button>
            </div>
          </div>
        )}

        {/* GitHub Total Workspace Explorer */}
        {showGithubPanel && (
          <div className="mt-4">
            <GithubDashboardPanel
              status={githubOAuth.status}
              connecting={githubOAuth.connecting}
              loadingAuth={githubOAuth.loading}
              authError={githubOAuth.error}
              fallbackAuthUrl={githubOAuth.fallbackAuthUrl}
              onConnect={() => void githubOAuth.connect()}
              onDisconnect={() => void githubOAuth.disconnect()}
              onAskAiWithPrompt={(prompt) => setInput(prompt)}
              onClose={() => setShowGithubPanel(false)}
            />
          </div>
        )}

        {/* Live RAM Process Monitor + KILL */}
        {showProcesses && hostStatus.online && (
          <div className="mt-4 rounded-xl border border-emerald-500/25 bg-[#05080C]/95 p-4 space-y-3 shadow-[0_0_24px_rgba(16,185,129,0.06)]">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-emerald-500/15">
              <div>
                <div className="text-[11px] font-mono font-semibold text-emerald-300 flex flex-wrap items-center gap-2">
                  <span>MEM_PROCESSES // MONITOR DE RAM &amp; KILL</span>
                  {procData && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] text-emerald-300">
                      {procData.root ? 'ROOT_ALL_PROCS' : 'USER_PROCS'}
                    </span>
                  )}
                  {(procData?.host_profile || telemetry?.host_profile) && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/25 text-[10px] text-sky-300">
                      {(procData?.host_profile || telemetry?.host_profile)?.platformLabel}
                      {(procData?.host_profile || telemetry?.host_profile)?.deviceModel
                        ? ` · ${(procData?.host_profile || telemetry?.host_profile)?.deviceModel}`
                        : ''}
                      {` · ${(procData?.host_profile || telemetry?.host_profile)?.hasRoot ? 'ROOT' : 'USER'}`}
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                  {procData
                    ? `RAM: ${procData.ram_usada_pct}% · ${procData.ram_disponivel_mb}/${procData.ram_total_mb} MB livres · ${procData.total_processos} processos ativos`
                    : 'Coletando consumo de RAM por processo no hospedeiro...'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                <div className="relative min-w-0 flex-1 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 text-emerald-500/60 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={procSearch}
                    onChange={(e) => setProcSearch(e.target.value)}
                    placeholder="Filtrar PID, serviço ou app..."
                    className="h-8 pl-8 pr-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-[11px] font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400 w-full sm:w-52 min-w-0"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void loadProcesses()}
                  disabled={procLoading}
                  className="h-8 px-3 rounded-lg border border-emerald-500/30 bg-[#080D12] hover:border-emerald-400 disabled:opacity-50 text-[11px] font-mono text-emerald-200 flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${procLoading ? 'animate-spin' : ''}`} />
                  <span>SYNC</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'Todos' },
                    { id: 'safe', label: 'Matáveis Seguros' },
                    { id: 'restartable', label: 'Play Services / Reiniciáveis' },
                    { id: 'android', label: 'Android Apps' },
                    { id: 'termux', label: 'Termux' },
                    { id: 'system', label: 'Sistema' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setProcOriginFilter(tab.id);
                      setConfirmBatchKill(false);
                    }}
                    className={`px-2.5 py-1 rounded border text-[11px] font-mono transition-colors ${
                      procOriginFilter === tab.id
                        ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                        : 'border-emerald-500/15 bg-[#080D12] text-slate-400 hover:text-emerald-300'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {killableBatchTargets.length > 0 && (
                confirmBatchKill ? (
                  <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg border border-rose-500/40 bg-rose-500/10 text-[11px] font-mono">
                    <span className="text-rose-200">
                      Encerrar {killableBatchTargets.length}{' '}
                      {procOriginFilter === 'restartable' ? 'reiniciáveis' : 'seguros'} (~
                      {killableBatchMb.toFixed(0)} MB)?
                    </span>
                    <button
                      type="button"
                      disabled={batchKilling}
                      onClick={() => void handleBatchKillNonProtected()}
                      className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold"
                    >
                      {batchKilling ? 'Limpando...' : 'Confirmar Lote'}
                    </button>
                    <button
                      type="button"
                      disabled={batchKilling}
                      onClick={() => setConfirmBatchKill(false)}
                      className="px-2 py-0.5 rounded border border-emerald-500/20 bg-[#05080C] text-slate-300 hover:border-emerald-400/40 hover:text-slate-100"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={batchKilling || procLoading}
                    onClick={() => setConfirmBatchKill(true)}
                    title={
                      procOriginFilter === 'restartable'
                        ? 'Força encerramento dos processos reiniciáveis listados; serviços como Google Play Services voltam a abrir sozinhos salvo se pausados via Modo Enxuto'
                        : 'Encerra todos os processos seguros listados abaixo em 1 única chamada (preserva servidor A30, Node, Termux, túnel e sistema; exclui serviços que reiniciam sozinhos)'
                    }
                    className="px-2.5 py-1 rounded border border-rose-500/40 bg-rose-500/10 hover:bg-rose-600 hover:text-white disabled:opacity-45 text-[11px] font-mono text-rose-300 flex items-center gap-1.5 transition-colors"
                  >
                    <Skull className="w-3 h-3" />
                    <span>
                      {procOriginFilter === 'restartable' ? 'Matar Reiniciáveis' : 'Matar Seguros'} (
                      {killableBatchTargets.length} · ~{killableBatchMb.toFixed(0)} MB)
                    </span>
                  </button>
                )
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                disabled={Boolean(leanModeBusy) || procLoading}
                onClick={() => void handleRunLeanMode('limpar_seguro')}
                title="Fecha apps Android em 2º plano, cache e Chromium zumbi preservando Google Play Services, Termux e sistema"
                className="px-2.5 py-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-600 hover:text-white disabled:opacity-45 text-[11px] font-mono text-emerald-200 transition-colors whitespace-nowrap"
              >
                {leanModeBusy === 'limpar_seguro' ? 'Limpando Apps...' : 'Limpeza Segura (2º Plano)'}
              </button>

              {procData?.root && (
                procData.gms_pausado ? (
                  <button
                    type="button"
                    disabled={Boolean(leanModeBusy) || procLoading}
                    onClick={() => void handleRunLeanMode('restaurar_gms')}
                    title="Reativa Google Play Services, Play Store e notificações push"
                    className="px-2.5 py-1.5 rounded border border-sky-500/40 bg-sky-500/15 hover:bg-sky-600 hover:text-white disabled:opacity-45 text-[11px] font-mono text-sky-200 transition-colors whitespace-nowrap"
                  >
                    {leanModeBusy === 'restaurar_gms' ? 'Reativando GMS...' : 'Reativar Google Play Services'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(leanModeBusy) || procLoading}
                    onClick={() => void handleRunLeanMode('pausar_gms')}
                    title="Modo Servidor Dedicado (Root): pausa Google Play Services, Play Store e bloatware Samsung para máxima RAM livre (reversível em 1 clique; pausa push/Play Store enquanto ativo)"
                    className="px-2.5 py-1.5 rounded border border-amber-500/40 bg-amber-500/10 hover:bg-amber-600 hover:text-white disabled:opacity-45 text-[11px] font-mono text-amber-200 transition-colors whitespace-nowrap"
                  >
                    {leanModeBusy === 'pausar_gms' ? 'Pausando GMS...' : 'Modo Enxuto: Pausar Play Services (Root)'}
                  </button>
                )
              )}
            </div>

            {killFeedback && (
              <div
                className={`p-2.5 rounded-lg border text-[11px] font-mono ${
                  killFeedback.type === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                }`}
              >
                {killFeedback.text}
              </div>
            )}

            {procError && (
              <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-[11px] font-mono text-rose-200">
                {procError}
              </div>
            )}

            <div className="max-h-72 overflow-y-auto rounded-lg border border-emerald-500/15 bg-[#080D12]">
              {procLoading && !procData ? (
                <div className="p-6 text-center text-xs font-mono text-slate-400">
                  Escaneando memória e processos do hospedeiro...
                </div>
              ) : filteredProcesses.length === 0 ? (
                <div className="p-6 text-center text-xs font-mono text-slate-500">
                  Nenhum processo encontrado com o filtro atual.
                </div>
              ) : (
                <div className="divide-y divide-emerald-500/10">
                  {filteredProcesses.map((proc) => {
                    const isConfirming = confirmKillPid === proc.pid;
                    const isKilling = killingPid === proc.pid;
                    const safety = proc.protected
                      ? 'protected'
                      : proc.killSafety || (proc.origem === 'system' ? 'restartable' : 'safe');
                    const isGmsRow =
                      (proc.packageName || '').startsWith('com.google.android.gms') ||
                      proc.name.toLowerCase().includes('com.google.android.gms') ||
                      (proc.friendlyLabel || '').toLowerCase().includes('play services');
                    const displayName = proc.friendlyLabel || proc.name;
                    const showTechSubtitle =
                      Boolean(proc.friendlyLabel) && proc.friendlyLabel !== proc.name;
                    return (
                      <div
                        key={proc.pid}
                        className="px-3 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs font-mono hover:bg-emerald-500/5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-emerald-400/90 tabular-nums">
                              #{proc.pid}
                            </span>
                            <span className="font-semibold text-slate-100 truncate max-w-[220px] sm:max-w-[300px]">
                              {displayName}
                            </span>
                            {showTechSubtitle && (
                              <span className="text-[10px] text-slate-400 truncate max-w-[180px]">
                                ({proc.packageName || proc.name})
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[9px] uppercase ${
                                proc.origem === 'android'
                                  ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
                                  : proc.origem === 'termux'
                                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                    : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                              }`}
                            >
                              {proc.origem}
                            </span>
                            {safety === 'protected' ? (
                              <span
                                title={proc.killNote || 'Processo crítico do sistema, Termux ou túnel A30'}
                                className="px-1.5 py-0.5 rounded border border-rose-500/30 bg-rose-500/10 text-[9px] text-rose-300 flex items-center gap-1"
                              >
                                <ShieldAlert className="w-2.5 h-2.5" />
                                PROTEGIDO
                              </span>
                            ) : safety === 'restartable' ? (
                              <span
                                title={
                                  proc.killNote ||
                                  'Reinicia sozinho se fechado só com KILL; use Pausar GMS (Root) para suspender de verdade'
                                }
                                className="px-1.5 py-0.5 rounded border border-amber-500/35 bg-amber-500/10 text-[9px] text-amber-300"
                              >
                                REINICIA_SOZINHO
                              </span>
                            ) : (
                              <span
                                title={
                                  proc.killNote ||
                                  'Seguro para encerrar: não derruba o servidor A30 nem o túnel'
                                }
                                className="px-1.5 py-0.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-[9px] text-emerald-300"
                              >
                                SEGURO
                              </span>
                            )}
                          </div>
                          {proc.killNote && (
                            <div className="text-[10px] text-slate-400 truncate mt-0.5">
                              {proc.killNote}
                            </div>
                          )}
                          <div className="text-[10px] text-slate-500 truncate mt-0.5">
                            {proc.command}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0 ml-auto">
                          <div className="text-right tabular-nums">
                            <div className="text-xs font-semibold text-emerald-200">
                              {proc.rssMb.toFixed(1)} MB
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {proc.ramPct.toFixed(1)}% RAM
                              {proc.cpuPct > 0 ? ` · ${proc.cpuPct.toFixed(1)}% CPU` : ''}
                            </div>
                          </div>

                          {isGmsRow && procData?.root && !procData?.gms_pausado && (
                            <button
                              type="button"
                              disabled={Boolean(leanModeBusy)}
                              onClick={() => void handleRunLeanMode('pausar_gms')}
                              title="Google Play Services reinicia sozinho com KILL comum; clique aqui para suspender de verdade via Root (reversível)"
                              className="px-2 py-1 rounded border border-amber-500/40 bg-amber-500/15 hover:bg-amber-600 hover:text-white disabled:opacity-45 text-[10px] font-mono text-amber-200 whitespace-nowrap transition-colors"
                            >
                              {leanModeBusy === 'pausar_gms' ? 'Pausando...' : 'Pausar GMS'}
                            </button>
                          )}

                          {isConfirming ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isKilling}
                                onClick={() => void handleKillProcess(proc)}
                                className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-[10px] font-semibold text-white"
                              >
                                {isKilling ? '...' : proc.protected ? 'Forçar?' : 'Sim'}
                              </button>
                              <button
                                type="button"
                                disabled={isKilling}
                                onClick={() => setConfirmKillPid(null)}
                                className="px-2 py-1 rounded border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/40 text-[10px] text-slate-300"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmKillPid(proc.pid)}
                              title={
                                proc.packageName && procData?.root
                                  ? `Encerrar via am force-stop (${proc.packageName}) + KILL`
                                  : `Enviar sinal KILL para PID ${proc.pid}`
                              }
                              className="px-2.5 py-1 rounded border border-rose-500/35 bg-rose-500/10 hover:bg-rose-600 hover:text-white text-[11px] font-mono text-rose-300 flex items-center gap-1 transition-colors"
                            >
                              <Skull className="w-3 h-3" />
                              <span>KILL</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Full-width Autonomous NVIDIA AI Agent */}
      <section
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
        className={`w-full min-w-0 max-w-full overflow-hidden flex flex-col rounded-xl border bg-[#080D12]/95 min-h-[540px] max-h-[760px] shadow-[0_0_24px_rgba(0,0,0,0.65)] transition-colors ${
          isDragging ? 'border-emerald-400/70 ring-1 ring-emerald-400/40' : 'border-emerald-500/20'
        }`}
      >
        {/* Agent Header */}
        <div className="p-3 sm:p-4 border-b border-emerald-500/15 bg-[#05080C] rounded-t-xl flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-mono font-semibold text-emerald-100 truncate">
                A30 // GAMBIARRA AI CORE
              </h2>
              <p className="text-[11px] font-mono text-slate-400 truncate">
                {projectMemory?.activeProjectName ? `${projectMemory.activeProjectName} · ` : ''}
                {skills.length}_SKILLS · {browserFrame ? 'BROWSER_SYNC' : 'WEB'} ·{' '}
                {messages.length > 0 || memoryMeta.rollingSummary
                  ? `Memória contínua (${messages.length} msgs${
                      memoryMeta.rollingSummary ? ' · resumo longo' : ''
                    })`
                  : 'Memória contínua pronta'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">
            {!showCustomModel ? (
              <select
                aria-label="Selecionar modelo Gambiarra"
                value={selectedModel}
                onChange={(e) => {
                  if (e.target.value === '__custom__') {
                    setShowCustomModel(true);
                  } else {
                    onSelectModel(e.target.value);
                  }
                }}
                className="min-h-[40px] w-full sm:w-auto max-w-full min-w-0 px-3 py-1.5 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-200 focus:outline-none focus:border-emerald-400"
              >
                {gambiarraModels.length === 0 && (
                  <option value={selectedModel}>Gambiarra · {selectedModel.replace('gambiarra::', '')}</option>
                )}
                {gambiarraModels.map((m) => (
                  <option key={`${m.providerID}/${m.id}`} value={`gambiarra::${m.providerID}/${m.id}`}>
                    {m.name} · {m.providerID}
                  </option>
                ))}
                <option value="__custom__">Informar provider/model...</option>
              </select>
            ) : (
              <div className="flex items-center gap-1.5 max-w-full min-w-0">
                <input
                  type="text"
                  value={customModel}
                  onChange={(e) => setCustomModel(e.target.value)}
                  placeholder="provider/model"
                  className="min-h-[40px] w-36 sm:w-44 min-w-0 px-2.5 py-1 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs font-mono text-slate-200 focus:outline-none focus:border-emerald-400"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (customModel.trim()) onSelectModel(`gambiarra::${customModel.trim().replace(/^gambiarra::/, '')}`);
                    setShowCustomModel(false);
                  }}
                  className="min-h-[40px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white whitespace-nowrap"
                >
                  Usar
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setAutoTools((v) => !v)}
              className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                autoTools
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-[#080D12] border-emerald-500/20 text-slate-400 hover:text-slate-200'
              }`}
            >
              {autoTools ? 'Ferramentas: Auto' : 'Ferramentas: Off'}
            </button>

            <button
              type="button"
              onClick={() => setBypassCache((v) => !v)}
              title="Cache Local NVIDIA reduz latência e tokens em consultas repetidas"
              className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                !bypassCache
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                  : 'bg-[#080D12] border-emerald-500/20 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{bypassCache ? 'Cache: Ignorar' : 'Cache: Auto'}</span>
            </button>

            <VoiceToggleButton
              voiceEnabled={voice.voiceEnabled}
              onToggle={voice.toggleVoiceEnabled}
            />

            <button
              type="button"
              onClick={() => onNavigateTab('videocall')}
              title="Abrir Estúdio YouTube IA (tendências, roteiros, monetização e upload)"
              className="min-h-[40px] px-3 py-1.5 rounded-lg border border-rose-500/35 bg-[#080D12] hover:border-rose-400 text-xs font-medium text-rose-300 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Video className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">YouTube Studio</span>
            </button>

            {(messages.length > 0 || Boolean(memoryMeta.rollingSummary)) && !isStreaming && (
              confirmClearMemory ? (
                <div className="min-h-[40px] px-2.5 py-1 rounded-lg border border-rose-500/40 bg-rose-500/10 flex items-center gap-1.5 text-xs">
                  <span className="text-rose-200 font-medium whitespace-nowrap">
                    Apagar memória?
                  </span>
                  <button
                    type="button"
                    disabled={clearingMemory}
                    onClick={() => void handleClearMemory()}
                    className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold"
                  >
                    {clearingMemory ? 'Apagando...' : 'Sim'}
                  </button>
                  <button
                    type="button"
                    disabled={clearingMemory}
                    onClick={() => setConfirmClearMemory(false)}
                    className="px-2 py-1 rounded border border-emerald-500/20 bg-[#080D12] text-slate-300 hover:text-slate-100"
                  >
                    Não
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  title="Apagar toda a memória e histórico da conversa da IA"
                  aria-label="Apagar memória da IA"
                  onClick={() => setConfirmClearMemory(true)}
                  className="min-h-[40px] px-2.5 rounded-lg border border-rose-500/25 bg-[#080D12] hover:border-rose-400/60 hover:bg-rose-500/10 text-xs text-slate-400 hover:text-rose-300 flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Apagar</span>
                </button>
              )
            )}
          </div>
        </div>

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {!hasNvidiaKey && (
            <div className="p-3.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>
                Chave da API NVIDIA não detectada nesta sessão. Configure para ativar o agente.
              </span>
              <button
                type="button"
                onClick={() => onNavigateTab('host')}
                className="px-3 py-1.5 rounded-md bg-amber-500 text-slate-950 font-semibold whitespace-nowrap"
              >
                Configurar Chave
              </button>
            </div>
          )}

          {messages.length === 0 && (
            <div className="py-5 px-4 rounded-lg border border-emerald-500/15 bg-[#05080C]/85 space-y-1.5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-400">
                &gt;_ TERMINAL CENTRAL A30 ONLINE
              </div>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Consciência unificada ativa: celular hospedeiro, {skills.length} skills, WhatsApp/Telegram/Gmail, Navegador e Estúdio de Código. Envie uma ordem abaixo ou clique em <span className="font-mono text-emerald-300">&gt;_ Sugestões</span> acima da barra.
              </p>
            </div>
          )}

          {messages.map((msg) => {
            const timeStr = new Date(msg.timestamp).toLocaleTimeString('pt-BR', {
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <div
                key={msg.id}
                className={`min-w-0 rounded-lg px-3.5 sm:px-4 py-3 text-sm leading-relaxed border-l-2 ${
                  msg.role === 'user'
                    ? 'bg-emerald-500/10 border border-emerald-500/25 border-l-emerald-400 text-emerald-50 ml-2 sm:ml-10'
                    : 'bg-[#05080C]/90 border border-emerald-500/15 border-l-emerald-500/50 text-slate-100 mr-1 sm:mr-6'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2 font-mono text-[10px]">
                  <span className={msg.role === 'user' ? 'text-emerald-300' : 'text-slate-400'}>
                    {msg.role === 'user'
                      ? `ROOT@USER // ${timeStr}`
                      : `A30_AGENT // ${(msg.model || 'NIM').split('/').pop()} · ${timeStr}`}
                  </span>
                  <div className="flex items-center gap-2 relative">
                    {msg.role === 'assistant' && msg.cacheHit && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[9px] text-emerald-300">
                        CACHE_HIT
                      </span>
                    )}
                    {msg.role === 'assistant' && Boolean(msg.content) && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setBridgeMenuMsgId((cur) => (cur === msg.id ? null : msg.id))
                          }
                          title="Enviar essa instrução/contexto diretamente para outra aba executar"
                          className="px-2 py-0.5 rounded border border-emerald-500/25 bg-[#080D12] hover:border-emerald-400 text-[10px] font-mono text-emerald-300 flex items-center gap-1"
                        >
                          <Share2 className="w-3 h-3" />
                          <span>PONTE</span>
                        </button>
                        {bridgeMenuMsgId === msg.id && (
                          <div className="absolute right-0 top-6 z-20 p-1.5 rounded-lg border border-emerald-500/35 bg-[#05080C] shadow-xl flex flex-wrap gap-1 w-60">
                            {(
                              [
                                { tab: 'browser', label: 'Navegador' },
                                { tab: 'code', label: 'Código' },
                                { tab: 'skills', label: 'Skills' },
                                { tab: 'connectors', label: 'Conectores' },
                                { tab: 'host', label: 'Hospedeiro' },
                              ] as const
                            ).map((dest) => (
                              <button
                                key={dest.tab}
                                type="button"
                                onClick={() => {
                                  const clean = extractNextStepSuggestions(msg.content).cleanText;
                                  setBridgeMenuMsgId(null);
                                  onDispatchToTab({
                                    id: crypto.randomUUID(),
                                    targetTab: dest.tab,
                                    instruction: clean.slice(0, 1200),
                                    autoExecute: dest.tab !== 'host',
                                    switchToTab: true,
                                    summary: clean.slice(0, 120),
                                    createdAt: Date.now(),
                                  });
                                }}
                                className="px-2 py-1 rounded border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400 text-[10px] font-mono text-emerald-200"
                              >
                                &rarr; {dest.label}
                              </button>
                            ))}
                          </div>
                        )}
                        <SpeakMessageButton
                          isSpeaking={voice.speakingId === msg.id}
                          onClick={() =>
                            voice.speakMessage(msg.id, extractNextStepSuggestions(msg.content).cleanText)
                          }
                        />
                      </>
                    )}
                  </div>
                </div>

                {msg.toolSteps && msg.toolSteps.length > 0 && (
                  <div className="mb-3 space-y-1.5">
                    {msg.toolSteps.map((step) => {
                      const isOpen = Boolean(expandedTools[step.id]);
                      return (
                        <div
                          key={step.id}
                          className="rounded-md border border-emerald-500/20 bg-[#080D12] text-xs"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTools((p) => ({ ...p, [step.id]: !p[step.id] }))
                            }
                            className="w-full min-h-[36px] px-3 py-1.5 flex items-center justify-between gap-2 text-left"
                          >
                            <span className="flex items-center gap-2 font-mono text-emerald-200 truncate">
                              <Wrench className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span className="truncate">[EXEC] {step.name}</span>
                            </span>
                            <span className="flex items-center gap-1.5 font-mono text-[11px] text-slate-400 shrink-0">
                              <span>
                                {step.status === 'running'
                                  ? 'running'
                                  : step.status === 'error'
                                  ? 'err'
                                  : 'ok'}
                              </span>
                              {isOpen ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </span>
                          </button>
                          {isOpen && (
                            <div className="px-3 pb-2.5 pt-1 border-t border-emerald-500/15 space-y-1.5 font-mono text-[11px] text-slate-300 overflow-x-auto">
                              <div className="text-slate-400 break-words">
                                Args: {JSON.stringify(step.args)}
                              </div>
                              {step.output && (
                                <pre className="whitespace-pre-wrap break-words text-emerald-200/90 max-h-48 overflow-y-auto">
                                  {step.output}
                                </pre>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <MessageAttachmentsList attachments={msg.attachments} />

                <div className="whitespace-pre-wrap break-words">
                  {(msg.role === 'assistant'
                    ? extractNextStepSuggestions(msg.content).cleanText
                    : msg.content) || (isStreaming ? 'Processando resposta...' : '')}
                </div>
              </div>
            );
          })}
          <div ref={chatEndRef} />
        </div>

        {/* Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendAgent();
          }}
          className="p-3 border-t border-emerald-500/15 bg-[#05080C] rounded-b-xl space-y-2"
        >
          {streamPhase && (
            <div className="text-xs font-mono text-emerald-400 px-1 flex items-center gap-2">
              <Activity className="w-3.5 h-3.5 animate-pulse" />
              <span>{streamPhase}</span>
            </div>
          )}
          <VoiceStatusStrip
            isRecording={voice.isRecording}
            isTranscribing={voice.isTranscribing}
            liveTranscript={voice.liveTranscript}
            voiceError={voice.voiceError}
            onDismissError={voice.clearVoiceError}
          />
          <AttachmentPreviewTray
            attachments={pendingAttachments}
            onRemove={(id) => setPendingAttachments((prev) => prev.filter((a) => a.id !== id))}
            isProcessing={attProcessing}
            errorText={attError}
          />
          <div className="flex items-center justify-between gap-2">
            <DynamicNextStepsBar
              placement="top"
              align="left"
              contextLabel={
                messages.length > 0 || memoryMeta.rollingSummary
                  ? 'Sugestões desta conversa'
                  : projectMemory?.activeProjectName || 'Painel & IA'
              }
              hintText="Enviar ou ↵ editar"
              suggestions={dynamicNextSteps}
              disabled={isStreaming}
              onSelectPrompt={(p) => void handleSendAgent(p)}
              onFillPrompt={(p) => setInput(p)}
            />
            <span className="font-mono text-[10px] text-emerald-400/70 hidden sm:inline">
              root@a30:~/command$
            </span>
          </div>
          <div className="flex items-center gap-2">
            <AttachFileButton
              onFilesSelected={(files) => void handleAddFiles(files)}
              disabled={isStreaming}
              isProcessing={attProcessing}
            />
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handlePaste}
                placeholder="Dê uma ordem, cole print (Ctrl+V) ou anexe qualquer arquivo..."
                className="flex-1 min-w-0 min-h-[44px] px-3 sm:px-3.5 py-2 rounded-lg bg-[#080D12] border border-emerald-500/25 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
            <MicSendButton
              isRecording={voice.isRecording}
              isTranscribing={voice.isTranscribing}
              disabled={isStreaming}
              onClick={() => voice.toggleRecording((spoken) => void handleSendAgent(spoken))}
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={handleStopStream}
                className="min-h-[44px] min-w-[44px] px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-mono font-semibold flex items-center justify-center gap-1.5 shrink-0"
              >
                <Square className="w-4 h-4" />
                <span className="hidden sm:inline">PARAR</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() && pendingAttachments.length === 0}
                className="min-h-[44px] min-w-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-mono font-semibold flex items-center justify-center gap-1.5 shrink-0 shadow-[0_0_16px_rgba(16,185,129,0.22)]"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">ENVIAR</span>
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
};
