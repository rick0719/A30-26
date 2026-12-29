import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  GitBranch,
  Globe,
  Image as ImageIcon,
  Inbox,
  Link2,
  ListTodo,
  Loader2,
  LogOut,
  Mail,
  MailPlus,
  MessageSquare,
  Mic,
  Plus,
  QrCode,
  RefreshCw,
  Rss,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Video,
  Webhook,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api';
import { ConnectorsHubPanel } from './ConnectorsHubPanel';
import { useVoiceChat } from '../lib/useVoiceChat';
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
} from './ChatAttachmentControls';
import {
  getGmailAccessToken,
  getLastWorkspaceAuthError,
  initGmailAuth,
  logoutGmail,
  signInWithGoogleForGmail,
} from '../lib/gmailAuth';
import { useGithubOAuth } from '../lib/useGithubOAuth';
import type {
  A30ProjectMemory,
  ChatAttachment,
  ChatMessage,
  ConnectorAiSummary,
  ConnectorChannel,
  ConnectorChatMessage,
  ConnectorMessage,
  CustomConnectorKind,
  CustomConnectorRecord,
  GoogleWorkspaceOverview,
  HostStatus,
  PendingApprovalDraft,
  TabDispatchOrder,
  TelegramConnectorStatus,
  WhatsAppAutoRule,
  WhatsAppConnectorStatus,
  WhatsAppRealtimeEvent,
  WorkspaceTab,
} from '../types/a30';

interface ConnectorsViewProps {
  hostStatus: HostStatus;
  hasNvidiaKey: boolean;
  selectedModel: string;
  projectMemory: A30ProjectMemory | null;
  onNavigateTab: (tab: WorkspaceTab) => void;
  pendingDispatch?: TabDispatchOrder | null;
  onConsumeDispatch?: (id: string) => void;
  latestWaEvent?: WhatsAppRealtimeEvent | null;
}

interface PendingConfirmAction {
  title: string;
  channelLabel: string;
  recipient: string;
  subject?: string;
  bodyText: string;
  confirmLabel: string;
  onConfirm: (editedBody: string) => Promise<void>;
}

const CHANNEL_LABELS: Record<ConnectorChannel, string> = {
  gmail: 'Gmail',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  custom: 'Externo',
};

interface ConnectorPreset {
  kind: CustomConnectorKind;
  label: string;
  shortDesc: string;
  defaultName: string;
  urlPlaceholder: string;
  supportsSend: boolean;
  supportsPull: boolean;
}

const CONNECTOR_CATALOG: ConnectorPreset[] = [
  {
    kind: 'discord',
    label: 'Discord',
    shortDesc: 'Webhook de servidor',
    defaultName: 'Discord Principal',
    urlPlaceholder: 'https://discord.com/api/webhooks/...',
    supportsSend: true,
    supportsPull: false,
  },
  {
    kind: 'slack',
    label: 'Slack',
    shortDesc: 'Incoming Webhook',
    defaultName: 'Slack Equipe',
    urlPlaceholder: 'https://hooks.slack.com/services/...',
    supportsSend: true,
    supportsPull: false,
  },
  {
    kind: 'teams',
    label: 'Microsoft Teams',
    shortDesc: 'Webhook / Workflow',
    defaultName: 'Teams Trabalho',
    urlPlaceholder: 'https://outlook.office.com/webhook/...',
    supportsSend: true,
    supportsPull: false,
  },
  {
    kind: 'github',
    label: 'GitHub',
    shortDesc: 'Issues / Releases API',
    defaultName: 'GitHub Notificações',
    urlPlaceholder: 'https://api.github.com/repos/USUARIO/REPO/issues',
    supportsSend: false,
    supportsPull: true,
  },
  {
    kind: 'notion',
    label: 'Notion',
    shortDesc: 'Database / API REST',
    defaultName: 'Notion Tarefas',
    urlPlaceholder: 'https://api.notion.com/v1/databases/ID/query',
    supportsSend: false,
    supportsPull: true,
  },
  {
    kind: 'trello',
    label: 'Trello',
    shortDesc: 'Cards / Board API',
    defaultName: 'Trello Quadro',
    urlPlaceholder: 'https://api.trello.com/1/boards/BOARD_ID/cards',
    supportsSend: false,
    supportsPull: true,
  },
  {
    kind: 'n8n',
    label: 'n8n',
    shortDesc: 'Automação Workflow',
    defaultName: 'n8n Fluxo',
    urlPlaceholder: 'https://seu-n8n.app/webhook/...',
    supportsSend: true,
    supportsPull: false,
  },
  {
    kind: 'zapier',
    label: 'Zapier / Make',
    shortDesc: 'Webhook Gatilho',
    defaultName: 'Zapier Automação',
    urlPlaceholder: 'https://hooks.zapier.com/hooks/catch/...',
    supportsSend: true,
    supportsPull: false,
  },
  {
    kind: 'imap_smtp',
    label: 'E-mail IMAP/SMTP',
    shortDesc: 'Outlook, Yahoo, Faculdade',
    defaultName: 'E-mail Faculdade / Outlook',
    urlPlaceholder: 'imap.office365.com',
    supportsSend: false,
    supportsPull: true,
  },
  {
    kind: 'rest_pull',
    label: 'API REST JSON',
    shortDesc: 'Consultar endpoint GET',
    defaultName: 'API Personalizada',
    urlPlaceholder: 'https://api.exemplo.com/v1/mensagens',
    supportsSend: false,
    supportsPull: true,
  },
  {
    kind: 'rss',
    label: 'Feed RSS / Atom',
    shortDesc: 'Notícias, Editais, Blogs',
    defaultName: 'Feed Notícias / Portal',
    urlPlaceholder: 'https://exemplo.com/feed.xml',
    supportsSend: false,
    supportsPull: true,
  },
  {
    kind: 'webhook',
    label: 'Webhook Genérico',
    shortDesc: 'POST JSON customizado',
    defaultName: 'Webhook Custom',
    urlPlaceholder: 'https://seu-endpoint.com/webhook',
    supportsSend: true,
    supportsPull: false,
  },
];

export const ConnectorsView: React.FC<ConnectorsViewProps> = ({
  hostStatus,
  hasNvidiaKey,
  selectedModel,
  projectMemory,
  onNavigateTab,
  pendingDispatch,
  onConsumeDispatch,
  latestWaEvent,
}) => {
  const [subTab, setSubTab] = useState<'inbox' | 'approvals' | 'oauth_hub' | 'setup'>('inbox');
  const [channelFilter, setChannelFilter] = useState<'all' | ConnectorChannel>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Google Workspace (Gmail, Calendar, Drive, Tasks, Contacts)
  const [gmailUser, setGmailUser] = useState<User | null>(null);
  const [gmailConnected, setGmailConnected] = useState(Boolean(getGmailAccessToken()));
  const [gmailAuthLoading, setGmailAuthLoading] = useState(false);
  const [gmailAuthDiagnostic, setGmailAuthDiagnostic] = useState<string | null>(() =>
    getLastWorkspaceAuthError()
  );
  const [workspaceOverview, setWorkspaceOverview] = useState<GoogleWorkspaceOverview | null>(null);
  const githubOAuth = useGithubOAuth();
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [calSummary, setCalSummary] = useState('');
  const [calStart, setCalStart] = useState('');
  const [calLocation, setCalLocation] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDue, setTaskDue] = useState('');

  // WhatsApp & Telegram Bridge state
  const [waStatus, setWaStatus] = useState<WhatsAppConnectorStatus>({
    bridgeInstalled: false,
    bridgeRunning: false,
    connected: false,
    state: 'stopped',
    approvalMode: 'approval',
    rules: [],
  });
  const [waRulesDraft, setWaRulesDraft] = useState<WhatsAppAutoRule[]>([]);
  const [waModeDraft, setWaModeDraft] = useState<'approval' | 'auto_rules'>('approval');
  const [waBusy, setWaBusy] = useState(false);
  const [testingWaRules, setTestingWaRules] = useState(false);
  const [waPollingUntil, setWaPollingUntil] = useState<number>(0);
  const [waPairingPhone, setWaPairingPhone] = useState('');
  const [waPairingCode, setWaPairingCode] = useState('');
  const [waPairBusy, setWaPairBusy] = useState(false);
  const [waRealtimeEvents, setWaRealtimeEvents] = useState<WhatsAppRealtimeEvent[]>([]);
  const [waLastCheckAt, setWaLastCheckAt] = useState<number>(0);
  const [waLastAutoReplyError, setWaLastAutoReplyError] = useState<string | undefined>(undefined);

  const [tgStatus, setTgStatus] = useState<TelegramConnectorStatus>({
    bridgeInstalled: false,
    bridgeRunning: false,
    connected: false,
    state: 'stopped',
    hasApiConfig: false,
  });
  const [tgBusy, setTgBusy] = useState(false);
  const [tgApiId, setTgApiId] = useState('');
  const [tgApiHash, setTgApiHash] = useState('');
  const [tgPhone, setTgPhone] = useState('');
  const [tgCode, setTgCode] = useState('');
  const [tgPassword, setTgPassword] = useState('');

  // Custom connectors ("Catálogo de Conectores")
  const [customConnectors, setCustomConnectors] = useState<CustomConnectorRecord[]>([]);
  const [newConnName, setNewConnName] = useState('');
  const [newConnKind, setNewConnKind] = useState<CustomConnectorKind>('discord');
  const [newConnUrl, setNewConnUrl] = useState('');
  const [newConnAuth, setNewConnAuth] = useState('');
  const [newConnSendSummaries, setNewConnSendSummaries] = useState(true);
  const [newConnPullEnabled, setNewConnPullEnabled] = useState(false);
  const [imapHost, setImapHost] = useState('imap.office365.com');
  const [imapPort, setImapPort] = useState('993');
  const [imapEmail, setImapEmail] = useState('');
  const [imapPassword, setImapPassword] = useState('');

  // Unified messages, summary, approval queue
  const [messages, setMessages] = useState<ConnectorMessage[]>([]);
  const [selectedMsgId, setSelectedMsgId] = useState<string>('');
  const [pendingApprovals, setPendingApprovals] = useState<PendingApprovalDraft[]>([]);
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [aiSummary, setAiSummary] = useState<ConnectorAiSummary | null>(null);

  // Operational state
  const [syncingAll, setSyncingAll] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [analyzingMediaId, setAnalyzingMediaId] = useState<string | null>(null);
  const [draftingMsgId, setDraftingMsgId] = useState<string | null>(null);
  const [replyInstruction, setReplyInstruction] = useState('');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Explicit Confirmation Modal state (for all sends/mutations)
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [confirmBodyEdit, setConfirmBodyEdit] = useState('');
  const [confirmSubmitting, setConfirmSubmitting] = useState(false);

  // Summary direct dispatch target input for WhatsApp
  const [summaryWaTarget, setSummaryWaTarget] = useState('');

  // Interactive AI chat inside Summary panel
  const [chatMessages, setChatMessages] = useState<ConnectorChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [analyzingImages, setAnalyzingImages] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attProcessing, setAttProcessing] = useState(false);
  const [attError, setAttError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const voice = useVoiceChat();
  const lastSpokenChatIdRef = useRef<string | null>(null);

  const handleAddFiles = useCallback(async (fileList: FileList | File[]) => {
    setAttProcessing(true);
    setAttError(null);
    try {
      const { attachments, errors } = await processFilesForChat(
        fileList,
        pendingAttachments.length
      );
      if (attachments.length > 0) {
        setPendingAttachments((prev) => [...prev, ...attachments].slice(0, 6));
      }
      if (errors.length > 0) {
        setAttError(errors.join(' | '));
      }
    } finally {
      setAttProcessing(false);
    }
  }, [pendingAttachments.length]);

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
      e.stopPropagation();
      setIsDragging(false);
      if (e.dataTransfer?.files?.length) {
        void handleAddFiles(e.dataTransfer.files);
      }
    },
    [handleAddFiles]
  );

  const loadWorkspaceOverview = useCallback(async () => {
    if (!getGmailAccessToken()) return;
    setWorkspaceLoading(true);
    try {
      const res = await api.getWorkspaceOverview();
      setWorkspaceOverview(res.overview);
    } catch {
      // ignore background overview refresh errors
    } finally {
      setWorkspaceLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = initGmailAuth(
      (user) => {
        setGmailUser(user);
        setGmailConnected(true);
        setGmailAuthDiagnostic(null);
        void loadWorkspaceOverview();
      },
      (user, diagnosticError) => {
        setGmailUser(user);
        setGmailConnected(Boolean(getGmailAccessToken()));
        if (diagnosticError) {
          setGmailAuthDiagnostic(diagnosticError);
          setNotice({ type: 'err', text: diagnosticError });
        }
      }
    );
    return () => unsub();
  }, [loadWorkspaceOverview]);

  const refreshBridgeAndState = useCallback(async () => {
    try {
      const [stateRes, waRes, tgRes] = await Promise.all([
        api.getConnectorsState(),
        api.getWhatsAppStatus().catch(() => null),
        api.getTelegramStatus().catch(() => null),
      ]);
      setCustomConnectors(stateRes.customConnectors || []);
      setPendingApprovals(stateRes.pendingApprovals || []);
      if (stateRes.lastSummary) setAiSummary(stateRes.lastSummary);
      setWaModeDraft(stateRes.whatsappApprovalMode);
      setWaRulesDraft(stateRes.whatsappRules || []);
      if (waRes) {
        setWaStatus(waRes);
        setWaModeDraft(waRes.approvalMode);
        setWaRulesDraft(waRes.rules || []);
        if (Array.isArray(waRes.realtimeEvents)) {
          setWaRealtimeEvents(waRes.realtimeEvents);
        }
        if (typeof waRes.lastWatcherCheckAt === 'number') {
          setWaLastCheckAt(waRes.lastWatcherCheckAt);
        }
        setWaLastAutoReplyError(waRes.lastAutoReplyError);
      }
      if (tgRes) {
        setTgStatus(tgRes);
      }
    } catch {
      // ignore initial load error
    }
  }, []);

  useEffect(() => {
    void refreshBridgeAndState();
  }, [refreshBridgeAndState]);

  // Poll QR code automatically while WhatsApp is running and not yet connected
  useEffect(() => {
    const activeWindow = waPollingUntil > Date.now();
    if (!activeWindow && !waStatus.bridgeRunning && waStatus.state !== 'qr' && waStatus.state !== 'connecting') return;
    if (waStatus.connected) return;
    const timer = setInterval(async () => {
      try {
        const next = await api.getWhatsAppStatus();
        setWaStatus(next);
        if (next.pairingCode) {
          setWaPairingCode(next.pairingCode);
        }
      } catch {
        // ignore poll failure
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [waStatus.bridgeRunning, waStatus.state, waStatus.connected, waPollingUntil]);

  const lastHandledWaEventIdRef = useRef<string | null>(null);
  const lastFeedTsRef = useRef<number>(Date.now());

  const refreshWhatsAppMessagesSlice = useCallback(async () => {
    if (!hostStatus.online) return;
    try {
      const r = await api.getWhatsAppMessages({ limit: 100, includeFromMe: true });
      const waList = r.messages || [];
      setMessages((prev) => {
        const nonWa = prev.filter((m) => m.channel !== 'whatsapp');
        const analysisMap = new Map(prev.filter((m) => m.mediaAnalysis).map((m) => [m.id, m.mediaAnalysis]));
        const merged = [
          ...waList.map((m) => ({
            ...m,
            mediaAnalysis: analysisMap.get(m.id) || m.mediaAnalysis,
          })),
          ...nonWa,
        ];
        merged.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        return merged;
      });
    } catch {
      // ignore transient poll error
    }
  }, [hostStatus.online]);

  useEffect(() => {
    if (!latestWaEvent || lastHandledWaEventIdRef.current === latestWaEvent.id) return;
    lastHandledWaEventIdRef.current = latestWaEvent.id;
    lastFeedTsRef.current = Math.max(lastFeedTsRef.current, latestWaEvent.timestamp || Date.now());
    setWaRealtimeEvents((prev) =>
      [latestWaEvent, ...prev.filter((e) => e.id !== latestWaEvent.id)].slice(0, 25)
    );
    if (latestWaEvent.type === 'auto_replied') {
      setWaLastAutoReplyError(undefined);
      setNotice({
        type: 'ok',
        text: `Auto-resposta enviada para ${latestWaEvent.sender}: "${latestWaEvent.replyText || ''}"`,
      });
    } else if (latestWaEvent.type === 'auto_reply_error') {
      const errText = latestWaEvent.error || 'Falha desconhecida ao responder automaticamente.';
      setWaLastAutoReplyError(errText);
      setNotice({
        type: 'err',
        text: `Falha na auto-resposta (${latestWaEvent.sender}): ${errText}`,
      });
    }
    void refreshWhatsAppMessagesSlice();
    void refreshBridgeAndState();
  }, [latestWaEvent, refreshBridgeAndState, refreshWhatsAppMessagesSlice]);

  // Keep inbox & rule state synchronized every 6s when WhatsApp is connected
  useEffect(() => {
    if (!hostStatus.online || !waStatus.connected) return;
    const timer = setInterval(async () => {
      try {
        const feed = await api.getWhatsAppRealtimeFeed(lastFeedTsRef.current, false);
        if (typeof feed.lastCheckedAt === 'number' && feed.lastCheckedAt > 0) {
          setWaLastCheckAt(feed.lastCheckedAt);
        }
        setWaLastAutoReplyError(feed.lastAutoReplyError);
        if (Array.isArray(feed.rules) && feed.rules.length > 0) {
          const ruleMap = new Map(feed.rules.map((r) => [r.id, r]));
          setWaRulesDraft((prev) =>
            prev.map((localRule) => {
              const srv = ruleMap.get(localRule.id);
              if (!srv) return localRule;
              return {
                ...localRule,
                resolvedName: srv.resolvedName,
                resolvedPhone: srv.resolvedPhone,
                resolvedJid: srv.resolvedJid,
                lastTriggeredAt: srv.lastTriggeredAt,
                lastReplyPreview: srv.lastReplyPreview,
                lastError: srv.lastError,
                repliedCount: srv.repliedCount,
              };
            })
          );
        }
        if (feed.events && feed.events.length > 0) {
          const newest = feed.events[0];
          lastFeedTsRef.current = Math.max(lastFeedTsRef.current, newest.timestamp || Date.now());
          setWaRealtimeEvents((prev) => {
            const seen = new Set(feed.events.map((e) => e.id));
            return [...feed.events, ...prev.filter((e) => !seen.has(e.id))].slice(0, 25);
          });
          if (lastHandledWaEventIdRef.current !== newest.id) {
            lastHandledWaEventIdRef.current = newest.id;
            await refreshWhatsAppMessagesSlice();
            await refreshBridgeAndState();
          }
        }
      } catch {
        // ignore poll failure
      }
    }, 6000);
    return () => clearInterval(timer);
  }, [hostStatus.online, waStatus.connected, refreshBridgeAndState, refreshWhatsAppMessagesSlice]);

  const handleSyncAllMessages = useCallback(async (): Promise<ConnectorMessage[]> => {
    setSyncingAll(true);
    setNotice(null);
    const collected: ConnectorMessage[] = [];
    const errors: string[] = [];

    const tasks: Array<Promise<void>> = [];

    if (getGmailAccessToken()) {
      tasks.push(
        api
          .getGmailMessages()
          .then((r) => {
            collected.push(...(r.messages || []));
          })
          .catch((e) => {
            errors.push(`Gmail: ${e instanceof Error ? e.message : 'erro'}`);
          })
      );
      tasks.push(
        api
          .getWorkspaceOverview()
          .then((r) => {
            setWorkspaceOverview(r.overview);
          })
          .catch(() => {
            // optional Workspace overview
          })
      );
    }

    if (hostStatus.online) {
      tasks.push(
        api
          .getWhatsAppMessages({ limit: 100, includeFromMe: true })
          .then((r) => {
            collected.push(...(r.messages || []));
            if (r.autoReplied?.length) {
              setNotice({
                type: 'ok',
                text: `Regra automática do WhatsApp respondeu ${r.autoReplied.length} mensagem(ns).`,
              });
            }
          })
          .catch(() => {
            // WhatsApp bridge may simply be stopped
          })
      );
      tasks.push(
        api
          .getTelegramMessages({ limit: 40 })
          .then((r) => {
            collected.push(...(r.messages || []));
          })
          .catch(() => {
            // Telegram bridge may simply be stopped
          })
      );
    }

    tasks.push(
      api
        .getCustomConnectorMessages()
        .then((r) => {
          collected.push(...(r.messages || []));
          if (r.customConnectors) setCustomConnectors(r.customConnectors);
        })
        .catch(() => {
          // ignore
        })
    );

    await Promise.all(tasks);
    collected.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    // Preserve previous mediaAnalysis results if message already analyzed in session
    setMessages((prev) => {
      const analysisMap = new Map(prev.filter((m) => m.mediaAnalysis).map((m) => [m.id, m.mediaAnalysis]));
      return collected.map((m) => ({
        ...m,
        mediaAnalysis: analysisMap.get(m.id) || m.mediaAnalysis,
      }));
    });
    if (collected.length > 0 && !selectedMsgId) {
      setSelectedMsgId(collected[0].id);
    }
    if (errors.length > 0) {
      setNotice({ type: 'err', text: errors.join(' | ') });
    }
    setSyncingAll(false);
    return collected;
  }, [hostStatus.online, selectedMsgId]);

  const handleGmailSignIn = async () => {
    setGmailAuthLoading(true);
    setGmailAuthDiagnostic(null);
    setNotice(null);
    try {
      const res = await signInWithGoogleForGmail();
      setGmailUser(res.user);
      setGmailConnected(true);
      setNotice({
        type: 'ok',
        text: `Google Workspace conectado (${res.user.email || 'conta Google'}). Gmail, Agenda, Drive, Tarefas e Contatos liberados.`,
      });
      await handleSyncAllMessages();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao conectar conta Google Workspace.';
      const isRedirect = msg.startsWith('Redirecionando');
      if (!isRedirect) {
        setGmailAuthDiagnostic(msg);
      }
      setNotice({
        type: isRedirect ? 'ok' : 'err',
        text: msg,
      });
    } finally {
      setGmailAuthLoading(false);
    }
  };

  const handleGmailLogout = async () => {
    await logoutGmail();
    setGmailUser(null);
    setGmailConnected(false);
    setGmailAuthDiagnostic(null);
    setWorkspaceOverview(null);
    setMessages((prev) => prev.filter((m) => m.channel !== 'gmail'));
    setNotice({ type: 'ok', text: 'Sessão do Google Workspace desconectada e token removido da memória.' });
  };

  const handleGenerateSummary = async () => {
    if (!hasNvidiaKey) {
      setNotice({ type: 'err', text: 'Configure sua chave NVIDIA NIM na aba Hospedeiro.' });
      return;
    }
    setSummarizing(true);
    setNotice(null);
    try {
      const activeMessages = messages.length > 0 ? messages : await handleSyncAllMessages();
      const res = await api.summarizeConnectors({
        messages: activeMessages,
        model: selectedModel,
      });
      setAiSummary(res.summary);
      setPendingApprovals(res.pendingApprovals || []);
      setNotice({
        type: 'ok',
        text: 'Resumo consolidado gerado com IA e sugestões adicionadas à Fila de Aprovação.',
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao gerar resumo.',
      });
    } finally {
      setSummarizing(false);
    }
  };

  const handleSendConnectorChat = async (presetText?: string) => {
    const rawText = (presetText ?? chatInput).trim();
    const usedAttachments = presetText ? [] : pendingAttachments;
    if ((!rawText && usedAttachments.length === 0) || chatBusy) return;
    if (!hasNvidiaKey) {
      setNotice({ type: 'err', text: 'Configure sua chave NVIDIA NIM na aba Hospedeiro.' });
      return;
    }

    const content = rawText || 'Analise este anexo e explique o que você vê.';
    const hasImages = usedAttachments.some((a) => a.kind === 'image');

    const userMsg: ConnectorChatMessage = {
      id: `cchat-${Date.now()}-u`,
      role: 'user',
      content,
      timestamp: Date.now(),
      ...(usedAttachments.length > 0 ? { attachments: usedAttachments } : {}),
    };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    if (!presetText) {
      setChatInput('');
      setPendingAttachments([]);
      setAttError(null);
    }
    setChatBusy(true);
    setAnalyzingImages(hasImages);
    setNotice(null);

    try {
      const res = await api.chatConnectors({
        messages: toApiChatMessages(nextHistory as unknown as ChatMessage[], 16),
        model: selectedModel,
        cachedMessages: messages,
      });
      const aiMsg: ConnectorChatMessage = {
        id: `cchat-${Date.now()}-a`,
        role: 'assistant',
        content: res.reply,
        timestamp: Date.now(),
        model: res.model,
        toolsUsed: res.toolsUsed || [],
        createdDraftsCount: res.createdDraftsCount || 0,
        ...(Array.isArray(res.attachments) && res.attachments.length > 0
          ? { attachments: res.attachments }
          : {}),
      };
      setChatMessages((prev) => [...prev, aiMsg]);
      if (voice.voiceEnabled && aiMsg.content && lastSpokenChatIdRef.current !== aiMsg.id) {
        lastSpokenChatIdRef.current = aiMsg.id;
        voice.speakMessage(aiMsg.id, aiMsg.content);
      }
      if (Array.isArray(res.pendingApprovals)) {
        setPendingApprovals(res.pendingApprovals);
      }
      if (
        res.toolsUsed?.some(
          (t) => t.name === 'configurar_regra_whatsapp_auto' || t.name === 'enviar_whatsapp_direto'
        )
      ) {
        void refreshBridgeAndState();
        void refreshWhatsAppMessagesSlice();
      }
      setTimeout(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao conversar com a IA dos Conectores.',
      });
    } finally {
      setChatBusy(false);
      setAnalyzingImages(false);
    }
  };

  const sendConnectorChatRef = useRef(handleSendConnectorChat);
  sendConnectorChatRef.current = handleSendConnectorChat;
  const handledDispatchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingDispatch || handledDispatchIdRef.current === pendingDispatch.id) return;
    handledDispatchIdRef.current = pendingDispatch.id;
    onConsumeDispatch?.(pendingDispatch.id);

    const orderText = `[Ordem do Painel] ${pendingDispatch.instruction}`;
    if (pendingDispatch.autoExecute) {
      void sendConnectorChatRef.current(orderText);
    } else {
      setChatInput(orderText);
    }
  }, [pendingDispatch, onConsumeDispatch]);

  const handleAnalyzeMedia = async (msg: ConnectorMessage) => {
    if (
      !msg.mediaBase64 ||
      (msg.mediaType !== 'image' &&
        msg.mediaType !== 'audio' &&
        msg.mediaType !== 'video' &&
        msg.mediaType !== 'document')
    ) {
      return;
    }
    setAnalyzingMediaId(msg.id);
    setNotice(null);
    try {
      const res = await api.analyzeConnectorMedia({
        mediaType: msg.mediaType,
        mediaBase64: msg.mediaBase64,
        mediaMime: msg.mediaMime,
        caption: msg.body,
        fileName: msg.mediaFileName,
      });
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, mediaAnalysis: res.analysis } : m))
      );
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao analisar mídia.',
      });
    } finally {
      setAnalyzingMediaId(null);
    }
  };

  const handleDraftReply = async (msg: ConnectorMessage) => {
    if (!hasNvidiaKey) {
      setNotice({ type: 'err', text: 'Configure sua chave NVIDIA NIM na aba Hospedeiro.' });
      return;
    }
    setDraftingMsgId(msg.id);
    setNotice(null);
    try {
      const res = await api.draftConnectorReply({
        message: msg,
        instruction: replyInstruction.trim() || undefined,
        model: selectedModel,
      });
      setPendingApprovals(res.pendingApprovals || []);
      setReplyInstruction('');
      setSubTab('approvals');
      setNotice({
        type: 'ok',
        text: `Rascunho de resposta para ${msg.sender} criado na Fila de Aprovação.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao gerar resposta.',
      });
    } finally {
      setDraftingMsgId(null);
    }
  };

  const openConfirmModal = (action: PendingConfirmAction) => {
    setConfirmBodyEdit(action.bodyText);
    setConfirmAction(action);
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setConfirmSubmitting(true);
    try {
      await confirmAction.onConfirm(confirmBodyEdit);
      setConfirmAction(null);
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao enviar.',
      });
    } finally {
      setConfirmSubmitting(false);
    }
  };

  const handleApproveDraftClick = (draft: PendingApprovalDraft) => {
    const currentText = draftEdits[draft.id] ?? draft.draftText;
    openConfirmModal({
      title: `Confirmar envio pelo ${CHANNEL_LABELS[draft.channel]}`,
      channelLabel: CHANNEL_LABELS[draft.channel],
      recipient: `${draft.targetLabel} (${draft.targetAddress})`,
      subject: draft.subject,
      bodyText: currentText,
      confirmLabel: 'Confirmar e Enviar',
      onConfirm: async (editedBody) => {
        if (draft.channel === 'gmail') {
          await api.sendGmailMessage({
            to: draft.targetAddress,
            subject: draft.subject || 'Re: Mensagem',
            body: editedBody,
            threadId: draft.threadId,
            inReplyTo: draft.inReplyTo,
            approvalId: draft.id,
          });
        } else if (draft.channel === 'whatsapp') {
          await api.sendWhatsAppMessage({
            to: draft.targetAddress,
            text: editedBody,
            approvalId: draft.id,
          });
        } else if (draft.channel === 'telegram') {
          await api.sendTelegramMessage({
            target: draft.threadId || draft.targetAddress,
            text: editedBody,
            approvalId: draft.id,
          });
        }
        const st = await api.getConnectorsState();
        setPendingApprovals(st.pendingApprovals || []);
        setNotice({ type: 'ok', text: `Resposta enviada para ${draft.targetLabel}.` });
      },
    });
  };

  const handleRejectDraft = async (id: string) => {
    try {
      const res = await api.rejectApprovalDraft(id);
      setPendingApprovals(res.pendingApprovals || []);
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Falha ao descartar.' });
    }
  };

  // WhatsApp Host Controls
  const handleRefreshWhatsAppStatus = async () => {
    setWaBusy(true);
    try {
      const next = await api.getWhatsAppStatus();
      setWaStatus(next);
      if (next.pairingCode) setWaPairingCode(next.pairingCode);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao atualizar WhatsApp.';
      setWaStatus((prev) => ({ ...prev, state: 'error', lastError: msg }));
      setNotice({ type: 'err', text: msg });
    } finally {
      setWaBusy(false);
    }
  };

  const handleInstallWhatsApp = async (resetAuth = false) => {
    setWaBusy(true);
    setWaPairingCode('');
    setNotice(null);
    try {
      const res = await api.installWhatsAppBridge({ resetAuth });
      setWaStatus(res.status);
      if (res.status.pairingCode) {
        setWaPairingCode(res.status.pairingCode);
      }
      setWaPollingUntil(Date.now() + 60_000);
      setNotice({
        type: 'ok',
        text: res.status.qrCodeDataUrl
          ? 'QR Code do WhatsApp pronto para leitura.'
          : resetAuth
            ? 'Sessão antiga limpa e bridge atualizada no hospedeiro. Aguardando novo QR Code...'
            : 'Bridge iniciada/atualizada no hospedeiro. Buscando QR Code automaticamente...',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao iniciar WhatsApp.';
      setWaStatus((prev) => ({ ...prev, state: 'error', lastError: msg }));
      setNotice({ type: 'err', text: msg });
    } finally {
      setWaBusy(false);
    }
  };

  const handleRequestWhatsAppPairingCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waPairingPhone.trim()) return;
    setWaPairBusy(true);
    setNotice(null);
    try {
      const res = await api.requestWhatsAppPairingCode(waPairingPhone.trim());
      setWaPairingCode(res.code);
      setWaPollingUntil(Date.now() + 60_000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao gerar código de pareamento.';
      setWaStatus((prev) => ({ ...prev, lastError: msg }));
      setNotice({ type: 'err', text: msg });
    } finally {
      setWaPairBusy(false);
    }
  };

  const handleToggleWhatsAppMode = async (mode: 'approval' | 'auto_rules') => {
    setWaModeDraft(mode);
    setWaBusy(true);
    try {
      const res = await api.saveWhatsAppRules({
        approvalMode: mode,
        rules: waRulesDraft,
      });
      setWaRulesDraft(res.rules || []);
      setWaStatus((prev) => ({
        ...prev,
        approvalMode: res.approvalMode,
        rules: res.rules,
      }));
      setNotice({
        type: 'ok',
        text:
          mode === 'auto_rules'
            ? 'Modo Automático em tempo real (6s) ativado no servidor.'
            : 'Modo Aprovação Manual ativado.',
      });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Falha ao alternar modo.' });
    } finally {
      setWaBusy(false);
    }
  };

  const handleSaveWhatsAppRules = async () => {
    setWaBusy(true);
    try {
      const res = await api.saveWhatsAppRules({
        approvalMode: waModeDraft,
        rules: waRulesDraft,
      });
      setWaRulesDraft(res.rules || []);
      setWaStatus((prev) => ({
        ...prev,
        approvalMode: res.approvalMode,
        rules: res.rules,
      }));
      setNotice({ type: 'ok', text: 'Regras e modo de resposta do WhatsApp salvos e contatos vinculados.' });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Falha ao salvar regras.' });
    } finally {
      setWaBusy(false);
    }
  };

  const handleTestWhatsAppRules = async () => {
    if (testingWaRules) return;
    setTestingWaRules(true);
    setNotice(null);
    try {
      const res = await api.testWhatsAppAutoRules();
      setWaRulesDraft(res.rules || []);
      setWaRealtimeEvents(res.realtimeEvents || []);
      setWaLastCheckAt(Date.now());
      const firstErr = res.errors[0];
      setWaLastAutoReplyError(firstErr?.error);
      setWaStatus((prev) => ({
        ...prev,
        approvalMode: res.approvalMode,
        rules: res.rules,
        lastAutoReplyError: firstErr?.error,
        realtimeEvents: res.realtimeEvents,
      }));
      void refreshWhatsAppMessagesSlice();
      if (res.autoReplied.length > 0) {
        setNotice({
          type: 'ok',
          text: `Verifiquei ${res.checkedMessages} msg(s) · ${res.autoReplied.length} auto-resposta(s) enviada(s): "${res.autoReplied[0].sender}: ${res.autoReplied[0].reply}"`,
        });
      } else if (firstErr) {
        setNotice({
          type: 'err',
          text: `Erro ao tentar auto-responder (${firstErr.sender}): ${firstErr.error}`,
        });
      } else {
        setNotice({
          type: 'ok',
          text: `Verifiquei ${res.checkedMessages} msg(s) recente(s). Nenhuma mensagem pendente sem resposta correspondeu às ${res.activeRulesCount} regra(s) ativa(s).`,
        });
      }
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao verificar regras do WhatsApp.',
      });
    } finally {
      setTestingWaRules(false);
    }
  };

  const handleAddWhatsAppRule = () => {
    setWaRulesDraft((prev) => [
      ...prev,
      {
        id: `rule-${Date.now().toString(36)}`,
        name: 'Nova Regra',
        enabled: true,
        contactFilter: '',
        keywordFilter: '',
        instruction: 'Responda educadamente que estou em reunião e retorno logo.',
      },
    ]);
  };

  // Telegram Personal Host Controls
  const handleInstallTelegram = async () => {
    setTgBusy(true);
    setNotice(null);
    try {
      const res = await api.installTelegramBridge();
      setTgStatus(res.status);
      setNotice({ type: 'ok', text: 'Bridge Telegram Pessoal (Telethon) iniciada no hospedeiro.' });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao iniciar Telegram.' });
    } finally {
      setTgBusy(false);
    }
  };

  const handleStartTelegramAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setTgBusy(true);
    setNotice(null);
    try {
      const res = await api.startTelegramAuth({
        apiId: tgApiId.trim(),
        apiHash: tgApiHash.trim(),
        phone: tgPhone.trim(),
      });
      const st = await api.getTelegramStatus();
      setTgStatus(st);
      if (res.connected) {
        setNotice({ type: 'ok', text: 'Conta pessoal do Telegram conectada.' });
      } else {
        setNotice({ type: 'ok', text: 'Código de verificação enviado para o seu aplicativo Telegram.' });
      }
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao enviar código.' });
    } finally {
      setTgBusy(false);
    }
  };

  const handleVerifyTelegramAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setTgBusy(true);
    setNotice(null);
    try {
      const res = await api.verifyTelegramAuth({
        code: tgCode.trim() || undefined,
        password: tgPassword.trim() || undefined,
      });
      const st = await api.getTelegramStatus();
      setTgStatus(st);
      if (res.connected) {
        setTgCode('');
        setTgPassword('');
        setNotice({ type: 'ok', text: 'Telegram pessoal autenticado com sucesso.' });
      } else if (res.state === 'awaiting_password') {
        setNotice({ type: 'ok', text: 'Sua conta exige senha de verificação em duas etapas (2FA).' });
      }
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Código ou senha inválida.' });
    } finally {
      setTgBusy(false);
    }
  };

  // Custom Connectors handlers
  const selectCatalogPreset = (preset: ConnectorPreset) => {
    setNewConnKind(preset.kind);
    if (!newConnName.trim() || CONNECTOR_CATALOG.some((p) => p.defaultName === newConnName.trim())) {
      setNewConnName(preset.defaultName);
    }
    setNewConnSendSummaries(preset.supportsSend);
    setNewConnPullEnabled(preset.supportsPull);
  };

  const handleAddCustomConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newConnName.trim()) return;
    if (newConnKind === 'imap_smtp') {
      if (!imapHost.trim() || !imapEmail.trim() || !imapPassword.trim()) {
        setNotice({ type: 'err', text: 'Preencha servidor IMAP, e-mail e senha de aplicativo.' });
        return;
      }
    } else if (!newConnUrl.trim()) {
      return;
    }

    setNotice(null);
    try {
      const res = await api.saveCustomConnector({
        name: newConnName.trim(),
        kind: newConnKind,
        url:
          newConnKind === 'imap_smtp'
            ? `imaps://${imapHost.trim()}:${Number(imapPort || 993)}`
            : newConnUrl.trim(),
        authHeader: newConnKind === 'imap_smtp' ? undefined : newConnAuth.trim() || undefined,
        meta:
          newConnKind === 'imap_smtp'
            ? {
                imapHost: imapHost.trim(),
                imapPort: String(Number(imapPort || 993)),
                email: imapEmail.trim(),
                password: imapPassword.trim(),
              }
            : undefined,
        enabled: true,
        sendSummaries: newConnKind === 'imap_smtp' ? false : newConnSendSummaries,
        pullEnabled: newConnKind === 'imap_smtp' ? true : newConnPullEnabled,
      });
      setCustomConnectors(res.customConnectors);
      setNewConnName('');
      setNewConnUrl('');
      setNewConnAuth('');
      setImapEmail('');
      setImapPassword('');
      setNotice({ type: 'ok', text: `Conector "${res.connector.name}" adicionado ao catálogo ativo.` });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Configuração inválida.' });
    }
  };

  const handleDeleteCustomConnector = async (id: string) => {
    const res = await api.deleteCustomConnector(id);
    setCustomConnectors(res.customConnectors);
  };

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return messages.filter((m) => {
      if (channelFilter !== 'all' && m.channel !== channelFilter) return false;
      if (!q) return true;
      return (
        m.sender.toLowerCase().includes(q) ||
        (m.subject || '').toLowerCase().includes(q) ||
        m.body.toLowerCase().includes(q)
      );
    });
  }, [messages, channelFilter, searchQuery]);

  const activeMessage = useMemo(
    () => filteredMessages.find((m) => m.id === selectedMsgId) || filteredMessages[0] || null,
    [filteredMessages, selectedMsgId]
  );

  const pendingCount = useMemo(
    () => pendingApprovals.filter((a) => a.status === 'pending').length,
    [pendingApprovals]
  );

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-semibold text-slate-50">
            Central de Conectores & Resumo IA
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Gmail, WhatsApp (Hospedeiro Termux), Telegram Pessoal e Serviços Externos unificados com aprovação humana
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleSyncAllMessages}
            disabled={syncingAll}
            className="min-h-[42px] px-4 py-2 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:bg-emerald-500/10 text-xs font-medium text-slate-200 flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${syncingAll ? 'animate-spin' : ''}`} />
            <span>{syncingAll ? 'Sincronizando...' : 'Atualizar Tudo'}</span>
          </button>

          <button
            type="button"
            onClick={handleGenerateSummary}
            disabled={summarizing || !hasNvidiaKey}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {summarizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{summarizing ? 'Resumindo...' : 'Gerar Resumo IA'}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            notice.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-slate-400 hover:text-slate-200">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}


      {/* 4-Channel Live Status Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-mono text-emerald-400/80">CH_01 // WORKSPACE</p>
            <p className="text-sm font-semibold text-slate-100 truncate mt-0.5">
              {gmailConnected ? gmailUser?.email || 'Conectado' : 'Não conectado'}
            </p>
            <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">
              {gmailConnected
                ? workspaceOverview
                  ? `Gmail · ${workspaceOverview.calendarEvents.length} ev · ${workspaceOverview.tasks.length} tasks`
                  : 'Gmail, Agenda, Drive, Tarefas'
                : 'Requer Login Google'}
            </p>
          </div>
          <Mail className={`w-5 h-5 shrink-0 ${gmailConnected ? 'text-emerald-400' : 'text-slate-500'}`} />
        </div>

        <div className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-mono text-emerald-400/80">CH_02 // WHATSAPP</p>
            <p className="text-sm font-semibold text-slate-100 truncate mt-0.5">
              {waStatus.connected
                ? waStatus.phoneNumber || 'Conectado'
                : waStatus.state === 'qr'
                  ? 'Aguardando QR Code'
                  : hostStatus.online
                    ? waStatus.bridgeInstalled
                      ? 'Bridge parada'
                      : 'Pronto p/ instalar'
                    : 'Host offline'}
            </p>
            <p className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
              {waStatus.approvalMode === 'auto_rules' ? 'AUTO_RULES' : 'APROVACAO'}
              {waStatus.connected &&
              (waStatus.chatCount || waStatus.groupCount || waStatus.historyCount)
                ? ` · ${waStatus.groupCount ?? 0}g · ${waStatus.chatCount || 0}c · ${waStatus.historyCount || 0}m`
                : ''}
            </p>
          </div>
          <MessageSquare
            className={`w-5 h-5 shrink-0 ${waStatus.connected ? 'text-emerald-400' : 'text-slate-500'}`}
          />
        </div>

        <div className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-mono text-emerald-400/80">CH_03 // TELEGRAM</p>
            <p className="text-sm font-semibold text-slate-100 truncate mt-0.5">
              {tgStatus.connected
                ? tgStatus.accountName || tgStatus.username || 'Conectado'
                : hostStatus.online
                  ? tgStatus.bridgeRunning
                    ? 'Aguardando login'
                    : 'Pronto p/ instalar'
                  : 'Host offline'}
            </p>
            <p className="text-[11px] font-mono text-slate-500 mt-0.5">
              {tgStatus.connected ? 'SESSION_ACTIVE' : 'Telethon Termux'}
            </p>
          </div>
          <Send className={`w-5 h-5 shrink-0 ${tgStatus.connected ? 'text-emerald-400' : 'text-slate-500'}`} />
        </div>

        <div className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-mono text-emerald-400/80">CH_04 // GITHUB &amp; PLUGINS</p>
            <p className="text-sm font-semibold text-slate-100 font-mono tabular-nums mt-0.5 truncate">
              {githubOAuth.status?.connected && githubOAuth.status.user
                ? `@${githubOAuth.status.user.login}`
                : `${customConnectors.filter((c) => c.enabled).length} ATIVOS`}
            </p>
            <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">
              {githubOAuth.status?.connected
                ? 'GitHub Pop-up Ativo · Acesso Total'
                : 'Discord, Slack, GitHub, IMAP, n8n'}
            </p>
          </div>
          {githubOAuth.status?.connected ? (
            <GitBranch className="w-5 h-5 shrink-0 text-emerald-400" />
          ) : (
            <Webhook className="w-5 h-5 shrink-0 text-emerald-400/80" />
          )}
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#080D12] border border-emerald-500/20 w-fit max-w-full">
        <button
          type="button"
          onClick={() => setSubTab('inbox')}
          className={`px-3.5 py-2 rounded-md text-xs font-mono font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'inbox'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
              : 'text-slate-400 hover:text-emerald-200 border border-transparent'
          }`}
        >
          <Inbox className="w-3.5 h-3.5" />
          <span>Resumo &amp; Caixa ({messages.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('approvals')}
          className={`px-3.5 py-2 rounded-md text-xs font-mono font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'approvals'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
              : 'text-slate-400 hover:text-emerald-200 border border-transparent'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Aprovação ({pendingCount})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('oauth_hub')}
          className={`px-3.5 py-2 rounded-md text-xs font-mono font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'oauth_hub'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
              : 'text-slate-400 hover:text-emerald-200 border border-transparent'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>1-Clique &amp; Google</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('setup')}
          className={`px-3.5 py-2 rounded-md text-xs font-mono font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'setup'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
              : 'text-slate-400 hover:text-emerald-200 border border-transparent'
          }`}
        >
          <Settings2 className="w-3.5 h-3.5" />
          <span>Configurar</span>
        </button>
      </div>

      {/* SUB-TAB: 1-CLICK OAUTH & GOOGLE WORKSPACE HUB */}
      {subTab === 'oauth_hub' && <ConnectorsHubPanel />}

      {/* SUB-TAB 1: SUMMARY & UNIFIED INBOX */}
      {subTab === 'inbox' && (
        <div className="space-y-6">
          {/* AI Summary Panel */}
          <section className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-emerald-500/15">
              <div className="flex items-center gap-2.5">
                <Bot className="w-5 h-5 text-emerald-400 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">Resumo Executivo da IA</h2>
                  <p className="text-xs text-slate-400">
                    Projeto ativo: {projectMemory?.activeProjectName || 'A30 Command'}
                    {aiSummary ? ` · Atualizado ${new Date(aiSummary.generatedAt).toLocaleTimeString('pt-BR')}` : ''}
                  </p>
                </div>
              </div>

              {aiSummary && (
                <div className="flex flex-wrap items-center gap-2">
                  <SpeakMessageButton
                    isSpeaking={voice.speakingId === `summary-${aiSummary.generatedAt}`}
                    onClick={() =>
                      voice.speakMessage(`summary-${aiSummary.generatedAt}`, aiSummary.summaryText)
                    }
                    label="Ouvir Resumo"
                  />
                  {tgStatus.connected && (
                    <button
                      type="button"
                      onClick={() =>
                        openConfirmModal({
                          title: 'Enviar Resumo para o Seu Telegram',
                          channelLabel: 'Telegram (Mensagens Salvas)',
                          recipient: 'Mensagens Salvas (me)',
                          bodyText: aiSummary.summaryText,
                          confirmLabel: 'Enviar para Telegram',
                          onConfirm: async (edited) => {
                            await api.sendTelegramMessage({ target: 'me', text: edited });
                            setNotice({ type: 'ok', text: 'Resumo enviado para suas Mensagens Salvas no Telegram.' });
                          },
                        })
                      }
                      className="px-3 py-1.5 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Send className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Mandar no Telegram</span>
                    </button>
                  )}

                  {waStatus.connected && (
                    <div className="flex flex-wrap items-center gap-1.5 max-w-full min-w-0">
                      <input
                        type="text"
                        value={summaryWaTarget}
                        onChange={(e) => setSummaryWaTarget(e.target.value)}
                        placeholder={waStatus.phoneNumber || '5511999999999'}
                        className="w-36 min-w-0 px-2.5 py-1.5 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const target = summaryWaTarget.trim() || waStatus.phoneNumber || '';
                          if (!target) {
                            setNotice({ type: 'err', text: 'Informe um número WhatsApp para enviar o resumo.' });
                            return;
                          }
                          openConfirmModal({
                            title: 'Enviar Resumo pelo WhatsApp',
                            channelLabel: 'WhatsApp Pessoal',
                            recipient: target,
                            bodyText: aiSummary.summaryText,
                            confirmLabel: 'Enviar no WhatsApp',
                            onConfirm: async (edited) => {
                              await api.sendWhatsAppMessage({ to: target, text: edited });
                              setNotice({ type: 'ok', text: `Resumo enviado no WhatsApp para ${target}.` });
                            },
                          });
                        }}
                        className="px-3 py-1.5 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Mandar no WhatsApp</span>
                      </button>
                    </div>
                  )}

                  {customConnectors.some((c) => c.enabled && c.sendSummaries) && (
                    <button
                      type="button"
                      onClick={() =>
                        openConfirmModal({
                          title: 'Disparar Resumo para Serviços Externos',
                          channelLabel: 'Webhooks / Discord / Slack',
                          recipient: customConnectors
                            .filter((c) => c.enabled && c.sendSummaries)
                            .map((c) => c.name)
                            .join(', '),
                          bodyText: aiSummary.summaryText,
                          confirmLabel: 'Disparar Agora',
                          onConfirm: async (edited) => {
                            const r = await api.dispatchCustomConnector({
                              title: 'Resumo Executivo A30',
                              text: edited,
                            });
                            const okCount = r.results.filter((x) => x.ok).length;
                            setNotice({
                              type: 'ok',
                              text: `Resumo enviado para ${okCount}/${r.results.length} serviços externos.`,
                            });
                          },
                        })
                      }
                      className="px-3 py-1.5 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Webhook className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Enviar p/ Webhooks</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {aiSummary ? (
              <div className="space-y-4">
                <div className="text-xs sm:text-sm text-slate-200 whitespace-pre-wrap leading-relaxed bg-[#05080C] border border-emerald-500/15 rounded-lg p-4">
                  {aiSummary.summaryText}
                </div>

                {aiSummary.priorities.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-slate-400">Prioridades Identificadas</p>
                    <div className="divide-y divide-emerald-500/15 border border-emerald-500/15 rounded-lg bg-[#05080C]">
                      {aiSummary.priorities.map((p, idx) => (
                        <div key={`${p.title}-${idx}`} className="px-4 py-2.5 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-100">{p.title}</p>
                            <p className="text-xs text-slate-400 mt-0.5">{p.detail}</p>
                          </div>
                          <span
                            className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                              p.urgency === 'alta'
                                ? 'text-rose-400'
                                : p.urgency === 'media'
                                  ? 'text-amber-400'
                                  : 'text-slate-400'
                            }`}
                          >
                            {CHANNEL_LABELS[p.channel]} · {p.urgency}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-400 py-1">
                Conecte um ou mais canais na aba <button type="button" onClick={() => setSubTab('setup')} className="text-emerald-400 underline underline-offset-4">Configurar Conectores</button>, clique em <strong className="text-slate-200">Atualizar Tudo</strong> ou <strong className="text-slate-200">Gerar Resumo IA</strong>, ou pergunte diretamente no chat abaixo.
              </div>
            )}

            {/* Interactive AI Chat over all connected channels & social history */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!isDragging) setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`pt-4 border-t border-emerald-500/15 space-y-3 rounded-xl transition-colors ${
                isDragging ? 'ring-1 ring-emerald-400/60 bg-emerald-500/5 p-2' : ''
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <h3 className="text-xs sm:text-sm font-mono font-semibold text-emerald-100">
                      CONNECTORS_AI // GMAIL · WHATSAPP · TELEGRAM · REDES
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Consulte qualquer e-mail, mensagem, comprovante, print ou arquivo conectado.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 self-start sm:self-auto">
                  <VoiceToggleButton
                    voiceEnabled={voice.voiceEnabled}
                    onToggle={voice.toggleVoiceEnabled}
                  />
                  {chatMessages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setChatMessages([])}
                      className="text-[11px] font-mono text-slate-400 hover:text-emerald-200 px-2 py-1"
                    >
                      [LIMPAR]
                    </button>
                  )}
                </div>
              </div>

              {chatMessages.length > 0 && (
                <div className="rounded-xl border border-emerald-500/20 bg-[#05080C] p-3.5 space-y-3 max-h-[420px] overflow-y-auto">
                  {chatMessages.map((msg) => {
                    const timeStr = new Date(msg.timestamp).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    return (
                      <div
                        key={msg.id}
                        className={`rounded-lg px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed border-l-2 ${
                          msg.role === 'user'
                            ? 'bg-emerald-500/10 border border-emerald-500/25 border-l-emerald-400 text-emerald-50 ml-4 sm:ml-10'
                            : 'bg-[#080D12]/95 border border-emerald-500/15 border-l-emerald-500/50 text-slate-200 mr-2 sm:mr-6'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5 font-mono text-[10px]">
                          <span className={msg.role === 'user' ? 'text-emerald-300' : 'text-slate-400'}>
                            {msg.role === 'user' ? `VOCÊ // ${timeStr}` : `A30_CONNECT // ${timeStr}`}
                          </span>
                          {msg.role === 'assistant' && Boolean(msg.content) && (
                            <SpeakMessageButton
                              isSpeaking={voice.speakingId === msg.id}
                              onClick={() =>
                                voice.speakMessage(
                                  msg.id,
                                  extractNextStepSuggestions(msg.content).cleanText
                                )
                              }
                            />
                          )}
                        </div>
                        <div className="whitespace-pre-wrap break-words">
                          {msg.role === 'assistant'
                            ? extractNextStepSuggestions(msg.content).cleanText
                            : msg.content}
                        </div>

                        <MessageAttachmentsList attachments={msg.attachments} />

                        {msg.role === 'assistant' && msg.toolsUsed && msg.toolsUsed.length > 0 && (
                          <div className="mt-2 pt-2 border-t border-emerald-500/15 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-emerald-300/90">
                            {msg.toolsUsed.map((t, i) => (
                              <span key={`${t.name}-${i}`} className="flex items-center gap-1">
                                <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                                <span>{t.summary}</span>
                              </span>
                            ))}
                          </div>
                        )}

                        {msg.role === 'assistant' && Boolean(msg.createdDraftsCount) && (
                          <button
                            type="button"
                            onClick={() => setSubTab('approvals')}
                            className="mt-2 text-[11px] font-mono font-medium text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Rascunho criado — Abrir Aprovação ({pendingCount})</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {chatBusy && (
                    <div className="flex items-center gap-2 text-xs font-mono text-emerald-400 py-1">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>
                        {analyzingImages
                          ? 'Analisando imagem/arquivo com Visão IA...'
                          : 'Consultando Gmail, WhatsApp, Telegram e redes...'}
                      </span>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendConnectorChat();
                }}
                className="p-3 rounded-xl border border-emerald-500/20 bg-[#05080C] space-y-2"
              >
                {isDragging && (
                  <div className="px-3 py-2 rounded-lg border border-dashed border-emerald-400/60 bg-emerald-500/10 text-[11px] font-mono text-emerald-200 text-center">
                    Solte fotos, prints ou arquivos para analisar junto aos conectores...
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
                    contextLabel="Conectores"
                    placement="top"
                    align="left"
                    disabled={chatBusy || !hasNvidiaKey}
                    suggestions={(() => {
                      const lastAssistant = [...chatMessages]
                        .reverse()
                        .find((m) => m.role === 'assistant' && m.content);
                      if (lastAssistant) {
                        const parsed = extractNextStepSuggestions(lastAssistant.content);
                        if (parsed.suggestions.length > 0) return parsed.suggestions;
                      }
                      const list: string[] = [];
                      const pendingDrafts = pendingApprovals.filter((a) => a.status === 'pending').length;
                      if (pendingDrafts > 0) {
                        list.push(
                          `Listar os ${pendingDrafts} rascunhos aguardando aprovação e sugerir prioridade`
                        );
                      }
                      if (waStatus.connected) {
                        list.push('Leia todas as minhas mensagens e grupos recentes do WhatsApp');
                      }
                      if (gmailConnected) {
                        list.push('Verificar e-mails não lidos, boletos ou prazos urgentes no Gmail');
                      }
                      if (tgStatus.connected) {
                        list.push('Ler as mensagens mais recentes do Telegram pessoal');
                      }
                      if (customConnectors.some((c) => c.enabled)) {
                        list.push('O que chegou nos outros serviços e integrações conectados?');
                      }
                      list.push('Tem alguma cobrança, boleto, PIX ou prazo urgente nas redes?');
                      if (list.length === 1) {
                        list.unshift(
                          'Diagnosticar quais canais (Gmail, WhatsApp, Telegram, IMAP) estão prontos para conectar'
                        );
                      }
                      return list.slice(0, 4);
                    })()}
                    onSelectPrompt={(q) => void handleSendConnectorChat(q)}
                  />
                  <span className="font-mono text-[10px] text-emerald-400/70 hidden sm:inline">
                    channels://query
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2 min-w-0">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onPaste={handlePaste}
                    disabled={chatBusy}
                    placeholder="Pergunte algo, cole um print (Ctrl+V) ou anexe comprovantes e arquivos..."
                    className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 rounded-lg border border-emerald-500/25 bg-[#080D12] text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <AttachFileButton
                      onFilesSelected={(files) => void handleAddFiles(files)}
                      disabled={chatBusy}
                      isProcessing={attProcessing}
                    />
                    <MicSendButton
                      isRecording={voice.isRecording}
                      isTranscribing={voice.isTranscribing}
                      disabled={chatBusy || !hasNvidiaKey}
                      onClick={() => voice.toggleRecording((spoken) => void handleSendConnectorChat(spoken))}
                    />
                    <button
                      type="submit"
                      disabled={chatBusy || (!chatInput.trim() && pendingAttachments.length === 0) || !hasNvidiaKey}
                      className="flex-1 sm:flex-initial min-h-[44px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-mono font-semibold text-white flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50 shadow-[0_0_14px_rgba(16,185,129,0.22)]"
                    >
                      {chatBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      <span>PERGUNTAR</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </section>

          {gmailConnected && (
            <section className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-emerald-500/15">
                <div className="flex items-center gap-2.5">
                  <Calendar className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">
                      Google Workspace Conectado (Agenda, Drive, Tarefas &amp; Contatos)
                    </h2>
                    <p className="text-xs text-slate-400">
                      {gmailUser?.email || 'Conta Google ativa'} · Ações de criação sempre passam por confirmação
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void loadWorkspaceOverview()}
                  disabled={workspaceLoading}
                  className="px-3 py-1.5 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs text-slate-200 flex items-center gap-1.5 self-start sm:self-auto"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${workspaceLoading ? 'animate-spin' : ''}`} />
                  <span>Atualizar Workspace</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="min-w-0 rounded-xl border border-emerald-500/15 bg-[#05080C] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                    <span className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-emerald-400" />
                      Agenda
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {workspaceOverview?.calendarEvents.length ?? 0}
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto text-[11px]">
                    {workspaceOverview?.calendarEvents.slice(0, 4).map((ev) => (
                      <div key={ev.id} className="truncate text-slate-300">
                        • {ev.summary}
                      </div>
                    )) || <p className="text-slate-500">Clique em Atualizar Workspace</p>}
                    {workspaceOverview && workspaceOverview.calendarEvents.length === 0 && (
                      <p className="text-slate-500">Nenhum evento próximo.</p>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-emerald-500/15 bg-[#05080C] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                    <span className="flex items-center gap-1.5">
                      <FolderOpen className="w-3.5 h-3.5 text-emerald-400" />
                      Google Drive
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {workspaceOverview?.driveFiles.length ?? 0}
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto text-[11px]">
                    {workspaceOverview?.driveFiles.slice(0, 4).map((f) => (
                      <div key={f.id} className="flex items-center justify-between gap-2 text-slate-300">
                        <span className="truncate">{f.name}</span>
                        {f.webViewLink && (
                          <a
                            href={f.webViewLink}
                            target="_blank"
                            rel="noreferrer"
                            className="text-emerald-400 hover:text-emerald-300 shrink-0"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    )) || <p className="text-slate-500">Arquivos recentes do Drive</p>}
                    {workspaceOverview && workspaceOverview.driveFiles.length === 0 && (
                      <p className="text-slate-500">Nenhum arquivo recente listado.</p>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-emerald-500/15 bg-[#05080C] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                    <span className="flex items-center gap-1.5">
                      <ListTodo className="w-3.5 h-3.5 text-emerald-400" />
                      Google Tarefas
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {workspaceOverview?.tasks.length ?? 0}
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto text-[11px]">
                    {workspaceOverview?.tasks.slice(0, 4).map((t) => (
                      <div key={t.id} className="truncate text-slate-300">
                        {t.status === 'completed' ? '✓' : '○'} {t.title}
                      </div>
                    )) || <p className="text-slate-500">Lista de tarefas Google</p>}
                    {workspaceOverview && workspaceOverview.tasks.length === 0 && (
                      <p className="text-slate-500">Nenhuma tarefa cadastrada.</p>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-emerald-500/15 bg-[#05080C] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                    <span className="flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-emerald-400" />
                      Contatos
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {workspaceOverview?.contacts.length ?? 0}
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto text-[11px]">
                    {workspaceOverview?.contacts.slice(0, 4).map((c) => (
                      <div key={c.resourceName} className="truncate text-slate-300">
                        {c.name} {c.email ? `· ${c.email}` : c.phone ? `· ${c.phone}` : ''}
                      </div>
                    )) || <p className="text-slate-500">Contatos sincronizados</p>}
                    {workspaceOverview && workspaceOverview.contacts.length === 0 && (
                      <p className="text-slate-500">Nenhum contato retornado.</p>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Unified Inbox + Message Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Message List */}
            <section className="lg:col-span-5 min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 overflow-hidden">
              <div className="p-4 border-b border-emerald-500/15 space-y-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['all', 'gmail', 'whatsapp', 'telegram', 'custom'] as const).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setChannelFilter(ch)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        channelFilter === ch
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                          : 'text-slate-400 hover:text-slate-200 border border-emerald-500/15 bg-[#05080C]'
                      }`}
                    >
                      {ch === 'all' ? 'Todos' : CHANNEL_LABELS[ch]}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtrar por remetente, assunto ou texto..."
                  className="w-full px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>

              {filteredMessages.length === 0 ? (
                <div className="p-8 text-center space-y-3">
                  <Inbox className="w-8 h-8 text-slate-600 mx-auto" />
                  <p className="text-xs text-slate-400">
                    Nenhuma mensagem carregada nesta visualização.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSubTab('setup')}
                    className="px-3.5 py-2 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs font-medium text-slate-200"
                  >
                    Configurar Conectores
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-emerald-500/15 max-h-[540px] overflow-y-auto">
                  {filteredMessages.map((msg) => {
                    const selected = activeMessage?.id === msg.id;
                    return (
                      <button
                        key={msg.id}
                        type="button"
                        onClick={() => setSelectedMsgId(msg.id)}
                        className={`w-full text-left px-4 py-3 transition-colors ${
                          selected ? 'bg-emerald-500/10' : 'hover:bg-emerald-500/5'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                          <span className="truncate font-medium text-emerald-400">
                            {msg.isGroup && msg.groupSubject
                              ? `WhatsApp · ${msg.groupSubject}`
                              : CHANNEL_LABELS[msg.channel]}
                            {msg.fromMe ? ' · Enviada' : msg.unread ? ' · Não lida' : ''}
                            {msg.mediaType && msg.mediaType !== 'none' ? ` · ${msg.mediaType}` : ''}
                          </span>
                          <span className="tabular-nums shrink-0">
                            {msg.timestamp ? new Date(msg.timestamp).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-slate-100 truncate mt-1">{msg.sender}</p>
                        {msg.subject && (
                          <p className="text-xs text-slate-300 truncate">{msg.subject}</p>
                        )}
                        <p className="text-xs text-slate-400 truncate mt-0.5">{msg.preview}</p>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Message Inspector */}
            <section className="lg:col-span-7 min-w-0 overflow-hidden rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-5 space-y-4">
              {activeMessage ? (
                <>
                  <div className="pb-3 border-b border-emerald-500/15 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-slate-400">
                        {activeMessage.sourceLabel || CHANNEL_LABELS[activeMessage.channel]}
                        {activeMessage.senderAddress ? ` · ${activeMessage.senderAddress}` : ''}
                      </p>
                      <h3 className="text-base font-semibold text-slate-50 mt-0.5">
                        {activeMessage.subject || activeMessage.sender}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        De: <span className="text-slate-200">{activeMessage.sender}</span>
                      </p>
                    </div>
                  </div>

                  {/* Attached Image or Audio Preview */}
                  {activeMessage.mediaType === 'image' && activeMessage.mediaBase64 && (
                    <div className="space-y-2">
                      <img
                        src={`data:${activeMessage.mediaMime || 'image/jpeg'};base64,${activeMessage.mediaBase64}`}
                        alt="Mídia recebida"
                        referrerPolicy="no-referrer"
                        className="max-h-72 max-w-full rounded-lg border border-emerald-500/20 object-contain bg-[#04070A]"
                      />
                    </div>
                  )}

                  {activeMessage.mediaType === 'audio' && activeMessage.mediaBase64 && (
                    <div className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C] flex items-center gap-3">
                      <Mic className="w-4 h-4 text-emerald-400 shrink-0" />
                      <audio
                        controls
                        className="w-full h-8"
                        src={`data:${activeMessage.mediaMime || 'audio/ogg'};base64,${activeMessage.mediaBase64}`}
                      />
                    </div>
                  )}

                  {activeMessage.mediaType === 'video' && activeMessage.mediaBase64 && (
                    <div className="rounded-lg overflow-hidden border border-emerald-500/20 bg-[#05080C]">
                      <video
                        controls
                        className="max-h-72 w-full object-contain bg-black"
                        src={`data:${activeMessage.mediaMime || 'video/mp4'};base64,${activeMessage.mediaBase64}`}
                      />
                    </div>
                  )}

                  {activeMessage.mediaType === 'document' && activeMessage.mediaBase64 && (
                    <div className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C] flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span className="text-xs text-slate-200 truncate">
                          {activeMessage.mediaFileName || 'Documento recebido'}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {activeMessage.mediaMime || 'application/pdf'}
                      </span>
                    </div>
                  )}

                  {activeMessage.mediaBase64 &&
                    (activeMessage.mediaType === 'image' ||
                      activeMessage.mediaType === 'audio' ||
                      activeMessage.mediaType === 'video' ||
                      activeMessage.mediaType === 'document') && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleAnalyzeMedia(activeMessage)}
                          disabled={analyzingMediaId === activeMessage.id}
                          className="px-3.5 py-2 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs font-medium text-slate-200 flex items-center gap-2"
                        >
                          {analyzingMediaId === activeMessage.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : activeMessage.mediaType === 'image' ? (
                            <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                          ) : activeMessage.mediaType === 'audio' ? (
                            <Mic className="w-3.5 h-3.5 text-emerald-400" />
                          ) : activeMessage.mediaType === 'video' ? (
                            <Video className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 text-emerald-400" />
                          )}
                          <span>
                            {activeMessage.mediaType === 'image'
                              ? 'Ler Foto / Comprovante com IA'
                              : activeMessage.mediaType === 'audio'
                                ? 'Transcrever Áudio com Gemini'
                                : activeMessage.mediaType === 'video'
                                  ? 'Analisar Vídeo com IA'
                                  : 'Ler Documento / PDF com IA'}
                          </span>
                        </button>
                      </div>
                    )}

                  {activeMessage.mediaAnalysis && (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1">
                      <p className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5">
                        <Eye className="w-3.5 h-3.5" />
                        <span>Análise / Transcrição da Mídia</span>
                      </p>
                      <p className="text-xs text-slate-100 whitespace-pre-wrap">{activeMessage.mediaAnalysis}</p>
                    </div>
                  )}

                  {activeMessage.replyingTo && (
                    <div className="rounded-lg border-l-2 border-emerald-500/70 bg-[#04070A] px-3 py-2 text-xs text-slate-400">
                      <span className="text-[11px] font-medium text-emerald-400 block mb-0.5">
                        Em resposta a:
                      </span>
                      <span className="line-clamp-2">{activeMessage.replyingTo}</span>
                    </div>
                  )}

                  <div className="rounded-lg border border-emerald-500/15 bg-[#05080C] p-4 text-xs sm:text-sm text-slate-200 whitespace-pre-wrap leading-relaxed max-h-72 overflow-y-auto">
                    {activeMessage.body}
                  </div>

                  {activeMessage.channel !== 'custom' && (
                    <div className="pt-2 border-t border-emerald-500/15 space-y-3">
                      <label className="block text-xs font-medium text-slate-300">
                        Instrução opcional para a IA responder como você
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={replyInstruction}
                          onChange={(e) => setReplyInstruction(e.target.value)}
                          placeholder="Ex: Confirme o recebimento e diga que envio amanhã às 10h"
                          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                        />
                        <button
                          type="button"
                          onClick={() => handleDraftReply(activeMessage)}
                          disabled={draftingMsgId === activeMessage.id || !hasNvidiaKey}
                          className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          {draftingMsgId === activeMessage.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Sparkles className="w-4 h-4" />
                          )}
                          <span>Gerar Resposta (Aprovar)</span>
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="py-12 text-center text-xs text-slate-400">
                  Selecione uma mensagem à esquerda para ler o conteúdo completo, analisar fotos/áudios ou preparar uma resposta com aprovação.
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: APPROVAL QUEUE */}
      {subTab === 'approvals' && (
        <section className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-emerald-500/15">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Fila de Aprovação Humana (Gmail, WhatsApp e Telegram)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Nenhuma mensagem é enviada sem sua revisão e confirmação explícita (exceto regras automáticas ativadas no WhatsApp).
              </p>
            </div>
          </div>

          {pendingApprovals.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-xs text-slate-400">
                Nenhum rascunho pendente no momento. Gere um resumo ou clique em "Gerar Resposta" em qualquer mensagem.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {pendingApprovals.map((draft) => {
                const value = draftEdits[draft.id] ?? draft.draftText;
                return (
                  <div
                    key={draft.id}
                    className="rounded-lg border border-emerald-500/15 bg-[#05080C] p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold text-emerald-400">
                          {CHANNEL_LABELS[draft.channel]}
                        </span>
                        <span className="text-slate-500 mx-1.5">·</span>
                        <span className="font-medium text-slate-100">{draft.targetLabel}</span>
                        <span className="text-slate-500 ml-1.5">({draft.targetAddress})</span>
                        {draft.subject && (
                          <p className="text-xs text-slate-300 mt-0.5">Assunto: {draft.subject}</p>
                        )}
                      </div>

                      <span
                        className={`text-xs font-medium ${
                          draft.status === 'sent'
                            ? 'text-emerald-400'
                            : draft.status === 'rejected'
                              ? 'text-slate-500'
                              : 'text-amber-400'
                        }`}
                      >
                        {draft.status === 'pending'
                          ? 'Aguardando aprovação'
                          : draft.status === 'sent'
                            ? 'Enviada'
                            : 'Descartada'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-400 truncate">
                      Em resposta a: "{draft.originalPreview}"
                    </p>

                    <textarea
                      rows={3}
                      value={value}
                      disabled={draft.status !== 'pending'}
                      onChange={(e) =>
                        setDraftEdits((prev) => ({ ...prev, [draft.id]: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 disabled:opacity-60 focus:outline-none focus:border-emerald-400"
                    />

                    {draft.status === 'pending' && (
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleRejectDraft(draft.id)}
                          className="px-3 py-1.5 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:bg-emerald-500/10 text-xs text-slate-300"
                        >
                          Descartar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApproveDraftClick(draft)}
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1.5"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Revisar e Enviar</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 3: SETUP & CONNECTORS */}
      {subTab === 'setup' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* 1. GOOGLE WORKSPACE (GMAIL, AGENDA, DRIVE, TAREFAS, CONTATOS) */}
          <section className="min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-emerald-500/15">
              <div className="flex items-center gap-2.5">
                <Mail className="w-5 h-5 text-emerald-400" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Google Workspace (Gmail, Agenda, Drive, Tarefas &amp; Contatos)
                  </h2>
                  <p className="text-xs text-slate-400">
                    OAuth seguro com confirmação explícita antes de enviar e-mails ou criar eventos/tarefas
                  </p>
                </div>
              </div>
              <span className={`text-xs font-medium ${gmailConnected ? 'text-emerald-400' : 'text-slate-400'}`}>
                {gmailConnected ? 'Conectado' : 'Desconectado'}
              </span>
            </div>

            {gmailConnected ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-emerald-500/15 bg-[#05080C] p-3 text-xs text-slate-300 space-y-1">
                  <p>
                    Conta conectada: <strong className="text-slate-100">{gmailUser?.email || 'Google User'}</strong>
                  </p>
                  <p className="text-slate-400">
                    Token mantido apenas em memória durante a sessão atual. Escopos ativos: Gmail, Calendar, Drive, Tasks e Contacts.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSyncAllMessages}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                  >
                    Sincronizar Gmail &amp; Workspace
                  </button>
                  <button
                    type="button"
                    onClick={handleGmailSignIn}
                    disabled={gmailAuthLoading}
                    className="px-3.5 py-2 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs text-slate-200"
                  >
                    Reconectar / Trocar Conta
                  </button>
                  <button
                    type="button"
                    onClick={handleGmailLogout}
                    className="px-3.5 py-2 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs text-slate-300 flex items-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Desconectar</span>
                  </button>
                </div>

                {/* Quick Confirmed Actions for Calendar & Tasks */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-emerald-500/15">
                  <div className="rounded-xl border border-emerald-500/15 bg-[#05080C] p-3 space-y-2">
                    <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Novo Evento (Google Agenda)</span>
                    </p>
                    <input
                      type="text"
                      value={calSummary}
                      onChange={(e) => setCalSummary(e.target.value)}
                      placeholder="Título do evento (ex: Prova / Reunião)"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="datetime-local"
                        value={calStart}
                        onChange={(e) => setCalStart(e.target.value)}
                        className="px-2 py-1.5 rounded-lg border border-emerald-500/20 bg-[#04070A] text-[11px] text-slate-100 focus:outline-none focus:border-emerald-400"
                      />
                      <input
                        type="text"
                        value={calLocation}
                        onChange={(e) => setCalLocation(e.target.value)}
                        placeholder="Local / Link"
                        className="px-2 py-1.5 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!calSummary.trim() || !calStart}
                      onClick={() => {
                        const startDate = new Date(calStart);
                        if (Number.isNaN(startDate.getTime())) return;
                        const endDate = new Date(startDate.getTime() + 60 * 60 * 1000);
                        openConfirmModal({
                          title: 'Confirmar Criação na Google Agenda',
                          channelLabel: 'Google Calendar',
                          recipient: gmailUser?.email || 'Minha Agenda',
                          subject: calSummary.trim(),
                          bodyText: `Evento: ${calSummary.trim()}\nInício: ${startDate.toLocaleString('pt-BR')}\nLocal: ${calLocation.trim() || '(não informado)'}`,
                          confirmLabel: 'Criar Evento na Agenda',
                          onConfirm: async (editedNotes) => {
                            await api.createWorkspaceCalendarEvent({
                              summary: calSummary.trim(),
                              startIso: startDate.toISOString(),
                              endIso: endDate.toISOString(),
                              location: calLocation.trim() || undefined,
                              description: editedNotes,
                            });
                            setCalSummary('');
                            setCalLocation('');
                            void loadWorkspaceOverview();
                            setNotice({ type: 'ok', text: 'Evento adicionado à sua Google Agenda.' });
                          },
                        });
                      }}
                      className="w-full py-1.5 rounded-lg bg-emerald-600/20 border border-emerald-500/40 hover:bg-emerald-600/30 text-xs font-medium text-emerald-200 disabled:opacity-40"
                    >
                      Revisar e Agendar
                    </button>
                  </div>

                  <div className="rounded-xl border border-emerald-500/15 bg-[#05080C] p-3 space-y-2">
                    <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                      <ListTodo className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Nova Tarefa (Google Tasks)</span>
                    </p>
                    <input
                      type="text"
                      value={taskTitle}
                      onChange={(e) => setTaskTitle(e.target.value)}
                      placeholder="Ex: Entregar trabalho da faculdade"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                    <input
                      type="date"
                      value={taskDue}
                      onChange={(e) => setTaskDue(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                    <button
                      type="button"
                      disabled={!taskTitle.trim()}
                      onClick={() => {
                        openConfirmModal({
                          title: 'Confirmar Criação no Google Tarefas',
                          channelLabel: 'Google Tasks',
                          recipient: gmailUser?.email || 'Minhas Tarefas',
                          subject: taskTitle.trim(),
                          bodyText: `Tarefa: ${taskTitle.trim()}${taskDue ? `\nPrazo: ${taskDue}` : ''}`,
                          confirmLabel: 'Criar Tarefa',
                          onConfirm: async (editedNotes) => {
                            await api.createWorkspaceTask({
                              title: taskTitle.trim(),
                              dueIso: taskDue ? `${taskDue}T12:00:00.000Z` : undefined,
                              notes: editedNotes,
                            });
                            setTaskTitle('');
                            setTaskDue('');
                            void loadWorkspaceOverview();
                            setNotice({ type: 'ok', text: 'Tarefa criada no Google Tasks.' });
                          },
                        });
                      }}
                      className="w-full py-1.5 rounded-lg bg-emerald-600/20 border border-emerald-500/40 hover:bg-emerald-600/30 text-xs font-medium text-emerald-200 disabled:opacity-40"
                    >
                      Revisar e Salvar Tarefa
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-400">
                  Entre com sua conta Google para liberar leitura e envio (com aprovação) no Gmail, além de Google Agenda, Drive, Tarefas e Contatos.
                </p>

                {gmailAuthDiagnostic && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 space-y-1">
                    <p className="font-semibold">Diagnóstico da última tentativa de login Google:</p>
                    <p>{gmailAuthDiagnostic}</p>
                    <p className="text-[11px] text-rose-300/80">
                      Domínio atual: <span className="font-mono">{typeof window !== 'undefined' ? window.location.hostname : ''}</span>
                    </p>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleGmailSignIn}
                  disabled={gmailAuthLoading}
                  className="inline-flex items-center gap-3 px-4 py-2.5 rounded-xl bg-white text-slate-900 hover:bg-slate-100 text-xs font-semibold transition-colors shadow-sm disabled:opacity-60"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                  <span>{gmailAuthLoading ? 'Conectando...' : 'Conectar Google Workspace (Gmail + Agenda + Drive)'}</span>
                </button>
                <p className="text-[11px] text-slate-500">
                  Se o pop-up for bloqueado no celular ou iframe, o app redireciona automaticamente pelo fluxo seguro do Google.
                </p>
              </div>
            )}
          </section>

          {/* 2. WHATSAPP TERMUX BRIDGE + RULES */}
          <section className="min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-emerald-500/15">
              <div className="flex items-center gap-2.5">
                <MessageSquare className="w-5 h-5 text-emerald-400" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">WhatsApp Pessoal (Bridge no Termux)</h2>
                  <p className="text-xs text-slate-400">Texto, fotos, áudios · Modo Aprovação + Regras</p>
                </div>
              </div>
              <span className={`text-xs font-medium ${waStatus.connected ? 'text-emerald-400' : 'text-slate-400'}`}>
                {waStatus.connected ? 'Conectado' : waStatus.state}
              </span>
            </div>

            {!hostStatus.online ? (
              <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 flex items-center justify-between gap-2">
                <span>Conecte o celular hospedeiro primeiro para iniciar a bridge do WhatsApp.</span>
                <button
                  type="button"
                  onClick={() => onNavigateTab('host')}
                  className="px-2.5 py-1 rounded bg-amber-500/20 text-amber-200 font-medium whitespace-nowrap"
                >
                  Ir p/ Host
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleInstallWhatsApp(false)}
                    disabled={waBusy}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {waBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <QrCode className="w-3.5 h-3.5" />}
                    <span>
                      {waStatus.bridgeRunning ? 'Atualizar / Reiniciar Bridge' : 'Instalar & Iniciar Bridge'}
                    </span>
                  </button>

                  {!waStatus.connected && (waStatus.bridgeInstalled || waStatus.bridgeRunning || waStatus.state === 'error') && (
                    <button
                      type="button"
                      onClick={() => void handleInstallWhatsApp(true)}
                      disabled={waBusy}
                      className="px-3 py-2 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-medium text-amber-200 disabled:opacity-50"
                    >
                      Limpar Sessão &amp; Novo QR
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleRefreshWhatsAppStatus}
                    disabled={waBusy}
                    className="px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs text-slate-200 flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${waBusy ? 'animate-spin' : ''}`} />
                    <span>Atualizar QR</span>
                  </button>

                  {waStatus.bridgeRunning && (
                    <button
                      type="button"
                      onClick={() => api.stopWhatsAppBridge().then(refreshBridgeAndState)}
                      className="px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs text-slate-300"
                    >
                      Parar Bridge
                    </button>
                  )}

                  {waStatus.connected && (
                    <button
                      type="button"
                      onClick={() => api.logoutWhatsAppBridge().then(refreshBridgeAndState)}
                      className="px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200"
                    >
                      Desvincular Sessão
                    </button>
                  )}
                </div>

                {!waStatus.connected && waStatus.qrCodeDataUrl && (
                  <div className="rounded-lg border border-emerald-500/20 bg-white p-4 w-fit mx-auto text-center space-y-2">
                    <img
                      src={waStatus.qrCodeDataUrl}
                      alt="QR Code WhatsApp"
                      className="w-52 h-52 mx-auto"
                    />
                    <p className="text-[11px] font-medium text-slate-700">
                      Abra WhatsApp &gt; Aparelhos Conectados &gt; Conectar Aparelho
                    </p>
                    <p className="text-[10px] text-slate-500">
                      Escaneie assim que aparecer (atualiza a cada 45s). Se o celular recusar o QR, use o código de 8 dígitos abaixo.
                    </p>
                  </div>
                )}

                {!waStatus.connected && !waStatus.qrCodeDataUrl && waStatus.bridgeRunning && (
                  <div className="rounded-lg border border-emerald-500/15 bg-[#05080C] p-3 text-xs text-slate-300 flex items-center gap-2">
                    <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />
                    <span>
                      Bridge ativa no Termux, aguardando geração do QR Code. Se demorar mais de 20s, clique em &quot;Limpar Sessão &amp; Novo QR&quot;.
                    </span>
                  </div>
                )}

                {!waStatus.connected && waStatus.bridgeRunning && (
                  <form
                    onSubmit={handleRequestWhatsAppPairingCode}
                    className="rounded-lg border border-emerald-500/15 bg-[#05080C] p-3 space-y-2"
                  >
                    <p className="text-[11px] font-medium text-slate-300">
                      Ou conecte sem câmera (Código de 8 dígitos no seu WhatsApp):
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={waPairingPhone}
                        onChange={(e) => setWaPairingPhone(e.target.value)}
                        placeholder="DDI + DDD + Número (ex: 5511999999999)"
                        className="flex-1 px-3 py-1.5 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                      />
                      <button
                        type="submit"
                        disabled={waPairBusy || !waPairingPhone.trim()}
                        className="px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/20 hover:bg-emerald-600/30 text-xs font-medium text-emerald-200 whitespace-nowrap disabled:opacity-50"
                      >
                        {waPairBusy ? 'Gerando...' : 'Gerar Código'}
                      </button>
                    </div>
                    {(waPairingCode || waStatus.pairingCode) && (
                      <div className="rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-center">
                        <p className="text-[11px] text-emerald-200">
                          No WhatsApp: Aparelhos Conectados &gt; Conectar aparelho &gt; Conectar com número de telefone:
                        </p>
                        <p className="text-lg font-mono font-bold tracking-widest text-white mt-1">
                          {waPairingCode || waStatus.pairingCode}
                        </p>
                      </div>
                    )}
                  </form>
                )}

                {!waStatus.connected && waStatus.bridgeLog && (
                  <details
                    open={waStatus.state === 'error'}
                    className="rounded-lg border border-emerald-500/15 bg-[#04070A] p-3 text-[11px] text-slate-400"
                  >
                    <summary className="cursor-pointer font-medium text-slate-300">
                      Ver log da bridge WhatsApp no hospedeiro
                    </summary>
                    <pre className="mt-2 whitespace-pre-wrap font-mono text-[10px] text-slate-400 max-h-36 overflow-y-auto">
                      {waStatus.bridgeLog}
                    </pre>
                  </details>
                )}

                {waStatus.bridgeOutdated && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-amber-200 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>
                        Bridge WhatsApp desatualizada ({waStatus.bridgeVersion || 'legada'}). Atualize para v2.4.0 para capturar áudio, vídeo, fotos, figurinhas e documentos em tempo real.
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={waBusy}
                      onClick={() => void handleInstallWhatsApp(false)}
                      className="px-2.5 py-1 rounded bg-amber-500/25 hover:bg-amber-500/35 text-xs font-semibold text-amber-100 whitespace-nowrap disabled:opacity-50"
                    >
                      Atualizar Bridge Agora
                    </button>
                  </div>
                )}

                {waStatus.lastError && (
                  <p className="text-xs text-rose-300">{waStatus.lastError}</p>
                )}

                {/* Response Mode & Rules */}
                <div className="pt-3 border-t border-emerald-500/15 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-xs font-semibold text-slate-200">Modo de Resposta</span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {waModeDraft === 'auto_rules'
                          ? `Monitoramento Tempo Real (6s) ATIVO · ${waRulesDraft.filter((r) => r.enabled).length} regra(s)`
                          : 'Aguarda revisão humana antes de responder'}
                        {waLastCheckAt > 0
                          ? ` · Última checagem: ${new Date(waLastCheckAt).toLocaleTimeString('pt-BR')}`
                          : ''}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#04070A] border border-emerald-500/20 max-w-full">
                      <button
                        type="button"
                        disabled={waBusy}
                        onClick={() => void handleToggleWhatsAppMode('approval')}
                        className={`px-2.5 py-1 rounded text-xs font-medium ${
                          waModeDraft === 'approval' ? 'bg-emerald-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        Aprovação
                      </button>
                      <button
                        type="button"
                        disabled={waBusy}
                        onClick={() => void handleToggleWhatsAppMode('auto_rules')}
                        className={`px-2.5 py-1 rounded text-xs font-medium ${
                          waModeDraft === 'auto_rules' ? 'bg-amber-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        Automático p/ Regra
                      </button>
                    </div>
                  </div>

                  {(waLastAutoReplyError || waStatus.lastAutoReplyError) && (
                    <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                      <span>
                        Último erro na auto-resposta: {waLastAutoReplyError || waStatus.lastAutoReplyError}
                      </span>
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-slate-400">Regras de Resposta Automática</span>
                      <div className="flex items-center gap-2">
                        {waStatus.connected && (
                          <button
                            type="button"
                            onClick={() => void handleTestWhatsAppRules()}
                            disabled={testingWaRules || waBusy}
                            className="px-2.5 py-1 rounded-md border border-amber-500/35 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-medium text-amber-200 flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {testingWaRules ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Zap className="w-3 h-3" />
                            )}
                            <span>Verificar &amp; Responder Pendentes Agora</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleAddWhatsAppRule}
                          className="text-xs text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Nova Regra</span>
                        </button>
                      </div>
                    </div>

                    {waRulesDraft.map((rule, idx) => (
                      <div key={rule.id} className="rounded-lg border border-emerald-500/15 bg-[#05080C] p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <input
                            type="text"
                            value={rule.name}
                            onChange={(e) =>
                              setWaRulesDraft((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                              )
                            }
                            placeholder="Nome da regra"
                            className="flex-1 px-2.5 py-1 rounded border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                          />
                          <label className="flex items-center gap-1.5 text-xs text-slate-300">
                            <input
                              type="checkbox"
                              checked={rule.enabled}
                              onChange={(e) =>
                                setWaRulesDraft((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, enabled: e.target.checked } : r))
                                )
                              }
                            />
                            Ativa
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setWaRulesDraft((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={rule.contactFilter}
                            onChange={(e) =>
                              setWaRulesDraft((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, contactFilter: e.target.value } : r))
                              )
                            }
                            placeholder="Contato/Número (ou * p/ todos)"
                            className="px-2.5 py-1.5 rounded border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                          />
                          <input
                            type="text"
                            value={rule.keywordFilter}
                            onChange={(e) =>
                              setWaRulesDraft((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, keywordFilter: e.target.value } : r))
                              )
                            }
                            placeholder="Palavras-chave (opcional — deixe vazio p/ qualquer msg)"
                            className="px-2.5 py-1.5 rounded border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                          />
                        </div>
                        <input
                          type="text"
                          value={rule.instruction}
                          onChange={(e) =>
                            setWaRulesDraft((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, instruction: e.target.value } : r))
                            )
                          }
                          placeholder="Como a IA deve responder como você..."
                          className="w-full px-2.5 py-1.5 rounded border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                        />
                        {(rule.resolvedPhone || rule.resolvedName || rule.repliedCount || rule.lastTriggeredAt || rule.lastError) && (
                          <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono border-t border-emerald-500/10">
                            <span className={rule.resolvedPhone ? 'text-emerald-300' : 'text-slate-400'}>
                              {rule.resolvedPhone
                                ? `Vinculado: ${rule.resolvedName || rule.contactFilter} (+${rule.resolvedPhone})`
                                : rule.contactFilter && rule.contactFilter !== '*'
                                  ? `Contato "${rule.contactFilter}" sem número vinculado ainda`
                                  : 'Escopo: todos os contatos'}
                            </span>
                            <span className="text-slate-400">
                              {typeof rule.repliedCount === 'number' && rule.repliedCount > 0
                                ? `${rule.repliedCount} resp. enviada(s)`
                                : '0 enviadas'}
                              {rule.lastTriggeredAt
                                ? ` · Última: ${new Date(rule.lastTriggeredAt).toLocaleTimeString('pt-BR')}`
                                : ''}
                            </span>
                            {rule.lastReplyPreview && (
                              <span className="w-full text-emerald-200/80 truncate">
                                Última resposta: &quot;{rule.lastReplyPreview}&quot;
                              </span>
                            )}
                            {rule.lastError && (
                              <span className="w-full text-rose-300">
                                Erro: {rule.lastError}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={handleSaveWhatsAppRules}
                      disabled={waBusy}
                      className="w-full py-2 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs font-medium text-slate-100"
                    >
                      Salvar Modo &amp; Regras WhatsApp
                    </button>

                    {waRealtimeEvents.length > 0 && (
                      <div className="rounded-lg border border-emerald-500/15 bg-[#04070A] p-3 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
                          <span>Atividade em Tempo Real (Auto-Respostas &amp; Eventos)</span>
                          <span className="text-[10px] font-mono text-slate-500">
                            {waRealtimeEvents.length} evento(s)
                          </span>
                        </div>
                        <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                          {waRealtimeEvents.slice(0, 12).map((ev) => (
                            <div
                              key={ev.id}
                              className={`text-[11px] rounded px-2 py-1 border ${
                                ev.type === 'auto_replied'
                                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
                                  : ev.type === 'auto_reply_error'
                                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                                    : 'border-slate-700/60 bg-slate-900/60 text-slate-300'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 font-mono text-[10px] opacity-80">
                                <span>
                                  {ev.type === 'auto_replied'
                                    ? `AUTO-RESPOSTA (${ev.ruleName || 'regra'})`
                                    : ev.type === 'auto_reply_error'
                                      ? `ERRO (${ev.ruleName || 'regra'})`
                                      : 'NOVA RECEBIDA'}
                                  {' · '}
                                  {ev.sender}
                                </span>
                                <span>{new Date(ev.timestamp).toLocaleTimeString('pt-BR')}</span>
                              </div>
                              <p className="truncate">Msg: &quot;{ev.preview}&quot;</p>
                              {ev.replyText && (
                                <p className="truncate text-emerald-300">Resp: &quot;{ev.replyText}&quot;</p>
                              )}
                              {ev.error && <p className="text-rose-300">Detalhe: {ev.error}</p>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 3. TELEGRAM PERSONAL ACCOUNT (TELETHON) */}
          <section className="min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-emerald-500/15">
              <div className="flex items-center gap-2.5">
                <Send className="w-5 h-5 text-emerald-400" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">Telegram Pessoal (Telethon)</h2>
                  <p className="text-xs text-slate-400">Lê conversas pessoais, grupos, canais e envia resumos</p>
                </div>
              </div>
              <span className={`text-xs font-medium ${tgStatus.connected ? 'text-emerald-400' : 'text-slate-400'}`}>
                {tgStatus.connected ? 'Conectado' : tgStatus.state}
              </span>
            </div>

            {!hostStatus.online ? (
              <p className="text-xs text-amber-300">
                Conecte o celular hospedeiro para instalar e autenticar sua conta pessoal do Telegram.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleInstallTelegram}
                    disabled={tgBusy}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {tgBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                    <span>
                      {tgStatus.bridgeRunning ? 'Reiniciar Bridge Telegram' : 'Instalar & Iniciar Bridge'}
                    </span>
                  </button>

                  {tgStatus.connected && (
                    <button
                      type="button"
                      onClick={() => api.logoutTelegram().then(refreshBridgeAndState)}
                      className="px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200"
                    >
                      Desconectar Conta
                    </button>
                  )}
                </div>

                {tgStatus.connected ? (
                  <div className="rounded-lg border border-emerald-500/15 bg-[#05080C] p-3 text-xs text-slate-300 space-y-1">
                    <p>
                      Conta: <strong className="text-slate-100">{tgStatus.accountName || 'Usuário'}</strong>
                      {tgStatus.username ? ` (@${tgStatus.username})` : ''}
                    </p>
                    <p className="text-slate-400">Telefone: {tgStatus.phoneMasked || 'autenticado'}</p>
                  </div>
                ) : tgStatus.bridgeRunning ? (
                  <div className="space-y-3">
                    {tgStatus.state !== 'awaiting_code' && tgStatus.state !== 'awaiting_password' ? (
                      <form onSubmit={handleStartTelegramAuth} className="space-y-2.5">
                        <p className="text-[11px] text-slate-400">
                          Obtenha seu <strong className="text-slate-200">API ID</strong> e{' '}
                          <strong className="text-slate-200">API Hash</strong> em <span className="font-mono">my.telegram.org</span>.
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={tgApiId}
                            onChange={(e) => setTgApiId(e.target.value)}
                            placeholder="API ID (ex: 12345678)"
                            required
                            className="px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                          />
                          <input
                            type="password"
                            value={tgApiHash}
                            onChange={(e) => setTgApiHash(e.target.value)}
                            placeholder="API Hash"
                            required
                            className="px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                          />
                        </div>
                        <input
                          type="text"
                          value={tgPhone}
                          onChange={(e) => setTgPhone(e.target.value)}
                          placeholder="Telefone com DDI (ex: +5511999999999)"
                          required
                          className="w-full px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                        />
                        <button
                          type="submit"
                          disabled={tgBusy}
                          className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                        >
                          Solicitar Código no Telegram
                        </button>
                      </form>
                    ) : (
                      <form onSubmit={handleVerifyTelegramAuth} className="space-y-2.5">
                        {tgStatus.state === 'awaiting_code' && (
                          <input
                            type="text"
                            value={tgCode}
                            onChange={(e) => setTgCode(e.target.value)}
                            placeholder="Código de 5 dígitos recebido no Telegram"
                            required
                            className="w-full px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                          />
                        )}
                        <input
                          type="password"
                          value={tgPassword}
                          onChange={(e) => setTgPassword(e.target.value)}
                          placeholder={
                            tgStatus.state === 'awaiting_password'
                              ? 'Senha 2FA da conta Telegram'
                              : 'Senha 2FA (apenas se sua conta tiver)'
                          }
                          required={tgStatus.state === 'awaiting_password'}
                          className="w-full px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                        />
                        <button
                          type="submit"
                          disabled={tgBusy}
                          className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                        >
                          Confirmar Autenticação
                        </button>
                      </form>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    Clique em "Instalar & Iniciar Bridge" acima para preparar o conector Telethon no Termux.
                  </p>
                )}

                {tgStatus.lastError && <p className="text-xs text-rose-300">{tgStatus.lastError}</p>}
              </div>
            )}
          </section>

          {/* 3B. GITHUB OAUTH (POP-UP IGUAL AO GMAIL + ACESSO TOTAL NO PAINEL INICIAL) */}
          <section className="min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-5 space-y-4 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-emerald-500/15">
              <div className="flex items-center gap-2.5">
                <GitBranch className="w-5 h-5 text-emerald-400" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    GitHub OAuth (Pop-up no Navegador · Repositórios, Pastas &amp; Arquivos)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Autorize sua conta GitHub pelo pop-up oficial para dar acesso total no Painel Inicial e na IA
                  </p>
                </div>
              </div>
              <span
                className={`text-xs font-medium ${
                  githubOAuth.status?.connected ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                {githubOAuth.status?.connected ? 'Conectado' : 'Desconectado'}
              </span>
            </div>

            {githubOAuth.status?.connected && githubOAuth.status.user ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  {githubOAuth.status.user.avatarUrl && (
                    <img
                      src={githubOAuth.status.user.avatarUrl}
                      alt={githubOAuth.status.user.login}
                      className="w-9 h-9 rounded-full border border-emerald-500/40 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-100 truncate">
                      {githubOAuth.status.user.name} (@{githubOAuth.status.user.login})
                    </p>
                    <p className="text-[11px] text-emerald-300/90 truncate">
                      Acesso total liberado no Painel Inicial (ver repos, criar pastas, editar/mover/apagar arquivos)
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onNavigateTab('dashboard')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white"
                  >
                    Abrir no Painel Inicial
                  </button>
                  <button
                    type="button"
                    onClick={() => void githubOAuth.disconnect()}
                    disabled={githubOAuth.loading}
                    className="px-3 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs text-rose-200 disabled:opacity-50"
                  >
                    Desconectar
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {githubOAuth.status && !githubOAuth.status.configured && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1">
                    <p className="font-semibold">Configure os secrets do GitHub antes de conectar:</p>
                    <p>
                      Adicione <span className="font-mono">GITHUB_CLIENT_ID</span> e{' '}
                      <span className="font-mono">GITHUB_CLIENT_SECRET</span> em{' '}
                      <strong>Settings &gt; Secrets</strong> com callback{' '}
                      <span className="font-mono break-all">
                        {typeof window !== 'undefined'
                          ? `${window.location.origin}/auth/callback`
                          : githubOAuth.status.redirectUri}
                      </span>
                      .
                    </p>
                  </div>
                )}

                {githubOAuth.error && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 space-y-1.5">
                    <p>{githubOAuth.error}</p>
                    {githubOAuth.fallbackAuthUrl && (
                      <a
                        href={githubOAuth.fallbackAuthUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-slate-900 font-semibold"
                      >
                        Abrir Autorização do GitHub
                      </a>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void githubOAuth.connect()}
                    disabled={githubOAuth.connecting}
                    className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-white text-slate-900 hover:bg-slate-100 text-xs font-semibold transition-colors shadow-sm disabled:opacity-60"
                  >
                    <GitBranch className="w-4 h-4 shrink-0 text-slate-900" />
                    <span>
                      {githubOAuth.connecting ? 'Aguardando GitHub...' : 'Conectar com GitHub (Pop-up)'}
                    </span>
                  </button>
                  <span className="text-[11px] font-mono text-slate-500 break-all">
                    Callback:{' '}
                    {typeof window !== 'undefined'
                      ? `${window.location.origin}/auth/callback`
                      : githubOAuth.status?.redirectUri || '/auth/callback'}
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* 4. CATÁLOGO COMPLETO DE CONECTORES & SERVIÇOS */}
          <section className="min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-5 space-y-4 lg:col-span-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-emerald-500/15">
              <div className="flex items-center gap-2.5">
                <Globe className="w-5 h-5 text-emerald-400" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Catálogo Completo de Conectores &amp; Integrações
                  </h2>
                  <p className="text-xs text-slate-400">
                    Escolha o serviço para pré-configurar: Discord, Slack, Teams, GitHub, Notion, Trello, n8n, Zapier, E-mail IMAP (Outlook/Faculdade), REST API ou RSS
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 rounded-lg self-start sm:self-auto">
                {CONNECTOR_CATALOG.length} integrações disponíveis
              </span>
            </div>

            {/* Interactive Preset Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2">
              {CONNECTOR_CATALOG.map((preset) => {
                const active = newConnKind === preset.kind;
                return (
                  <button
                    key={preset.kind}
                    type="button"
                    onClick={() => selectCatalogPreset(preset)}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      active
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-100 shadow-sm'
                        : 'border-emerald-500/15 bg-[#05080C] hover:border-emerald-500/35 hover:bg-emerald-500/5 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold truncate">{preset.label}</span>
                      {preset.kind === 'github' ? (
                        <GitBranch className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : preset.kind === 'rss' ? (
                        <Rss className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : preset.kind === 'imap_smtp' ? (
                        <MailPlus className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : preset.kind === 'n8n' || preset.kind === 'zapier' ? (
                        <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <Webhook className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400 mt-1 truncate">{preset.shortDesc}</p>
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleAddCustomConnector} className="space-y-3 pt-2 border-t border-emerald-500/15">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={newConnName}
                  onChange={(e) => setNewConnName(e.target.value)}
                  placeholder="Nome do conector (ex: Discord Trabalho, Outlook Faculdade)"
                  required
                  className="px-3 py-2 rounded-xl border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                />
                <select
                  value={newConnKind}
                  onChange={(e) => setNewConnKind(e.target.value as CustomConnectorKind)}
                  className="w-full min-w-0 px-3 py-2 rounded-xl border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                >
                  {CONNECTOR_CATALOG.map((p) => (
                    <option key={p.kind} value={p.kind}>
                      {p.label} — {p.shortDesc}
                    </option>
                  ))}
                </select>
              </div>

              {newConnKind === 'imap_smtp' ? (
                <div className="space-y-2.5 rounded-xl border border-emerald-500/15 bg-[#05080C] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-300">
                      E-mail Universal via IMAP (executado no celular Termux)
                    </span>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setImapHost('imap.office365.com');
                          setImapPort('993');
                        }}
                        className="px-2 py-0.5 rounded border border-emerald-500/20 bg-[#080D12] hover:bg-emerald-500/10 text-slate-300 hover:text-white"
                      >
                        Outlook / Faculdade
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setImapHost('imap.mail.yahoo.com');
                          setImapPort('993');
                        }}
                        className="px-2 py-0.5 rounded border border-emerald-500/20 bg-[#080D12] hover:bg-emerald-500/10 text-slate-300 hover:text-white"
                      >
                        Yahoo
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setImapHost('imap.mail.me.com');
                          setImapPort('993');
                        }}
                        className="px-2 py-0.5 rounded border border-emerald-500/20 bg-[#080D12] hover:bg-emerald-500/10 text-slate-300 hover:text-white"
                      >
                        iCloud
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={imapHost}
                      onChange={(e) => setImapHost(e.target.value)}
                      placeholder="Servidor IMAP (ex: imap.office365.com)"
                      required
                      className="sm:col-span-2 px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                    <input
                      type="text"
                      value={imapPort}
                      onChange={(e) => setImapPort(e.target.value)}
                      placeholder="Porta (993)"
                      className="px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="email"
                      value={imapEmail}
                      onChange={(e) => setImapEmail(e.target.value)}
                      placeholder="Seu e-mail completo"
                      required
                      className="px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                    <input
                      type="password"
                      value={imapPassword}
                      onChange={(e) => setImapPassword(e.target.value)}
                      placeholder="Senha de aplicativo / senha IMAP"
                      required
                      className="px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="url"
                    value={newConnUrl}
                    onChange={(e) => setNewConnUrl(e.target.value)}
                    placeholder={
                      CONNECTOR_CATALOG.find((p) => p.kind === newConnKind)?.urlPlaceholder || 'https://...'
                    }
                    required
                    className="px-3 py-2 rounded-xl border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                  />
                  <input
                    type="password"
                    value={newConnAuth}
                    onChange={(e) => setNewConnAuth(e.target.value)}
                    placeholder="Token / Header Authorization opcional (ex: Bearer ...)"
                    className="px-3 py-2 rounded-xl border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                  />
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                {newConnKind !== 'imap_smtp' ? (
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={newConnSendSummaries}
                        onChange={(e) => setNewConnSendSummaries(e.target.checked)}
                      />
                      Receber Resumo IA (Disparo)
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={newConnPullEnabled}
                        onChange={(e) => setNewConnPullEnabled(e.target.checked)}
                      />
                      Puxar itens para Caixa Unificada
                    </label>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-400">
                    Sincroniza os últimos e-mails direto na Caixa Unificada pelo hospedeiro Termux.
                  </span>
                )}

                <button
                  type="submit"
                  className="sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center justify-center gap-1.5 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar Conector</span>
                </button>
              </div>
            </form>

            {customConnectors.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2">
                {customConnectors.map((conn) => (
                  <div
                    key={conn.id}
                    className="px-3.5 py-3 rounded-xl border border-emerald-500/15 bg-[#05080C] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-semibold text-slate-100 truncate">{conn.name}</p>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-[10px] font-medium text-emerald-300 uppercase">
                          {conn.kind}
                        </span>
                        {conn.hasAuthHeader && (
                          <span className="text-[10px] text-slate-400">· Token protegido</span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">
                        {conn.meta?.email
                          ? `${conn.meta.email} (${conn.meta.imapHost || 'IMAP'})`
                          : conn.url}
                      </p>
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        {conn.sendSummaries ? 'Recebe resumos · ' : ''}
                        {conn.pullEnabled ? 'Sincroniza mensagens' : 'Apenas envio'}
                        {conn.lastError ? ` · Erro: ${conn.lastError}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomConnector(conn.id)}
                      className="text-slate-500 hover:text-rose-400 p-1.5 shrink-0"
                      title="Remover conector"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* MANDATORY EXPLICIT CONFIRMATION MODAL FOR EXTERNAL SENDS */}
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-emerald-500/30 bg-[#080D12] p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-emerald-500/15">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">{confirmAction.title}</h3>
                  <p className="text-xs text-slate-400">
                    {confirmAction.channelLabel} · Destinatário: {confirmAction.recipient}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {confirmAction.subject && (
              <div className="text-xs text-slate-300">
                <span className="text-slate-400">Assunto:</span> {confirmAction.subject}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-slate-400" />
                <span>Revise a mensagem exata antes de enviar:</span>
              </label>
              <textarea
                rows={6}
                value={confirmBodyEdit}
                onChange={(e) => setConfirmBodyEdit(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#04070A] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                disabled={confirmSubmitting}
                className="px-4 py-2 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-xs font-medium text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={executeConfirmedAction}
                disabled={confirmSubmitting || !confirmBodyEdit.trim()}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-2 disabled:opacity-50"
              >
                {confirmSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{confirmSubmitting ? 'Enviando...' : confirmAction.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
