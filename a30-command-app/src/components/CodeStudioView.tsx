import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SuperAgentInlineDrawer } from './SuperAgentInlineDrawer';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileCode,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  Globe,
  Layers,
  Link2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Square,
  Target,
  Terminal,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { api, type SelfHealReport } from '../lib/api';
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
  type A30Skill,
  type ChatAttachment,
  type ChatMessage,
  type CodeBuffer,
  type CodeLanguage,
  type CodeSessionRecord,
  type HostStatus,
  type TabDispatchOrder,
  type ToolTraceStep,
  type WorkspaceTab,
} from '../types/a30';

interface CodeStudioViewProps {
  hostStatus: HostStatus;
  hasNvidiaKey: boolean;
  selectedModel: string;
  onSelectModel: (model: string) => void;
  gambiarraModels: Array<{ id: string; providerID: string; name: string }>;
  skills: A30Skill[];
  sessions: CodeSessionRecord[];
  activeSessionId: string;
  onSessionsChange: React.Dispatch<React.SetStateAction<CodeSessionRecord[]>>;
  onSelectSession: (sessionId: string) => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
  pendingDispatch?: TabDispatchOrder | null;
  onConsumeDispatch?: (id: string) => void;
}

const TEMPLATES = [
  'PÃ¡gina Web / App HTML + CSS + JS',
  'Plugin Python A30',
  'Script Bash Root',
  'AutomaÃ§Ã£o Web (Playwright / Selenium)',
  'ServiÃ§o Node.js / TypeScript',
  'UtilitÃ¡rio Alta Performance (Go)',
  'Esquema / Query SQLite',
  'UtilitÃ¡rio Livre',
];

function buildDynamicNextSteps(params: {
  sessionName: string;
  workspaceRoot: string;
  codeBuffer: CodeBuffer;
  chatMessages: ChatMessage[];
  hostFiles: Array<{ tipo: 'dir' | 'file'; caminho: string; relativo: string }>;
  previewServerUrl?: string;
}): string[] {
  const { sessionName, workspaceRoot, codeBuffer, chatMessages, hostFiles, previewServerUrl } = params;
  const lastAssistant = [...chatMessages].reverse().find((m) => m.role === 'assistant');

  if (lastAssistant) {
    const { suggestions } = extractNextStepSuggestions(lastAssistant.content);
    if (suggestions.length > 0) {
      return suggestions;
    }
  }

  const dynamic: string[] = [];
  if (codeBuffer.lastRunError) {
    dynamic.push('Corrigir o erro da Ãºltima execuÃ§Ã£o e testar novamente');
  }

  const htmlFile = hostFiles.find((f) => f.tipo === 'file' && /\.html?$/i.test(f.caminho));
  const isEditingHtml = codeBuffer.language === 'html' || /\.html?$/i.test(codeBuffer.filePath);

  if (htmlFile && codeBuffer.filePath !== htmlFile.caminho) {
    dynamic.push(`Abrir ${htmlFile.relativo} no editor e atualizar o Preview Web`);
  }

  if (isEditingHtml || htmlFile) {
    if (!previewServerUrl) {
      dynamic.push('Criar um servidor local para testar a pÃ¡gina no Navegador IA');
    } else {
      dynamic.push('Extrair dados estruturados (tÃ­tulos, preÃ§os e links) desta pÃ¡gina');
    }
    dynamic.push('Melhorar o layout responsivo e adicionar novas seÃ§Ãµes neste HTML');
  }

  if (chatMessages.length === 0) {
    return [
      `Crie um painel web completo (HTML/CSS/JS) na pasta ${workspaceRoot}`,
      `Pesquise APIs e boas prÃ¡ticas na web para o projeto ${sessionName}`,
      'Organize o projeto em subpastas e crie o arquivo principal com testes',
    ];
  }

  if (!isEditingHtml && !htmlFile) {
    dynamic.push('Executar e validar o cÃ³digo atual no Termux');
    dynamic.push('Criar subpastas e modularizar este projeto em arquivos separados');
  }

  dynamic.push('Pesquisar melhorias na web/GitHub e evoluir o cÃ³digo atual');
  return [...new Set(dynamic)].slice(0, 4);
}

function slugifySessionFile(name: string): string {
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return clean || 'projeto_a30';
}

function resolveSessionWorkspaceRoot(sess: CodeSessionRecord): string {
  if (sess.workspaceRoot && sess.workspaceRoot.trim()) {
    return sess.workspaceRoot.trim();
  }
  return `~/agente_a30/workspaces/${slugifySessionFile(sess.name)}`;
}

function detectLangFromPath(caminho: string): CodeBuffer['language'] {
  const lower = caminho.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.sh')) return 'bash';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'typescript';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.go')) return 'go';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.json')) return 'json';
  return 'python';
}

function normalizeValidCodeLanguage(raw: string, fallback: CodeBuffer['language']): CodeBuffer['language'] {
  const valid: Array<CodeBuffer['language']> = [
    'python',
    'bash',
    'typescript',
    'javascript',
    'html',
    'css',
    'go',
    'sql',
    'json',
  ];
  return valid.includes(raw as CodeBuffer['language']) ? (raw as CodeBuffer['language']) : fallback;
}

function assembleHtmlPreviewDoc(
  htmlContent: string,
  activeFilePath: string,
  fileCache: Record<string, string>
): string {
  if (!htmlContent.trim()) {
    return '<!DOCTYPE html><html lang="pt-BR"><body style="background:#05080c;color:#94a3b8;font-family:system-ui,sans-serif;padding:24px;text-align:center;"><h3>Nenhum arquivo HTML aberto</h3><p>PeÃ§a ao Engenheiro IA para criar uma pÃ¡gina HTML ou abra um arquivo .html para visualizar aqui.</p></body></html>';
  }

  const baseDir = activeFilePath.includes('/')
    ? activeFilePath.slice(0, activeFilePath.lastIndexOf('/'))
    : '~/agente_a30';

  const resolveSiblingContent = (ref: string): string | undefined => {
    const cleanRef = ref.replace(/^\.\//, '').split('?')[0].split('#')[0].trim();
    if (!cleanRef || /^https?:\/\//i.test(cleanRef) || cleanRef.startsWith('//')) return undefined;
    const directCandidate = `${baseDir}/${cleanRef}`;
    if (fileCache[directCandidate] !== undefined) return fileCache[directCandidate];
    const fileName = cleanRef.split('/').pop() || cleanRef;
    for (const [k, v] of Object.entries(fileCache)) {
      if (k === ref || k.endsWith(`/${cleanRef}`) || k.endsWith(`/${fileName}`)) {
        return v;
      }
    }
    return undefined;
  };

  let assembled = htmlContent.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (fullTag, href: string) => {
      const css = resolveSiblingContent(href);
      return css !== undefined ? `<style data-inlined-from="${href}">\n${css}\n</style>` : fullTag;
    }
  );

  assembled = assembled.replace(
    /<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    (fullTag, src: string) => {
      const js = resolveSiblingContent(src);
      return js !== undefined ? `<script data-inlined-from="${src}">\n${js}\n</script>` : fullTag;
    }
  );

  return assembled;
}

export function createEmptyCodeSession(
  name: string,
  defaultModel = 'nvidia/nemotron-3.5-lightning-30b-a3b'
): CodeSessionRecord {
  const now = Date.now();
  const slug = slugifySessionFile(name);
  const workspaceRoot = `~/agente_a30/workspaces/${slug}`;
  return {
    id: crypto.randomUUID(),
    name: name.trim() || 'Nova SessÃ£o',
    workspaceRoot,
    template: TEMPLATES[0],
    requestedLang: 'auto',
    model: defaultModel,
    autoHealEnabled: true,
    codeBuffer: {
      filePath: `${workspaceRoot}/main.py`,
      language: 'python',
      content: `#!/usr/bin/env python3\n# -*- coding: utf-8 -*-\n"""\nWorkspace: ${name.trim() || 'Nova SessÃ£o'}\n"""\n\ndef executar():\n    print("Workspace ${name.trim() || 'Nova SessÃ£o'} pronto no hospedeiro A30.")\n\nif __name__ == "__main__":\n    executar()\n`,
      projectGoal: '',
      linkedFiles: [],
      history: [],
    },
    terminalLog: [],
    chatMessages: [],
    explanation: '',
    createdAt: now,
    updatedAt: now,
  };
}

export const CodeStudioView: React.FC<CodeStudioViewProps> = ({
  hostStatus,
  hasNvidiaKey,
  selectedModel,
  onSelectModel,
  gambiarraModels,
  skills,
  sessions,
  activeSessionId,
  onSessionsChange,
  onSelectSession,
  onNavigateTab,
  pendingDispatch,
  onConsumeDispatch,
}) => {
  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId]
  );

  const sessionWorkspaceRoot = useMemo(
    () => resolveSessionWorkspaceRoot(activeSession),
    [activeSession]
  );

  const codeBuffer = activeSession.codeBuffer;
  const terminalLog = activeSession.terminalLog;
  const chatMessages = activeSession.chatMessages || [];
  const template = activeSession.template || TEMPLATES[0];
  const requestedLang = 'auto';
  const model = selectedModel;
  const explanation = activeSession.explanation || '';
  const autoHealEnabled = activeSession.autoHealEnabled !== false;

  const [prompt, setPrompt] = useState('');
  const [bypassCache, setBypassCache] = useState(false);
  const [lastCacheHit, setLastCacheHit] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [chatStreaming, setChatStreaming] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveStreamingText, setLiveStreamingText] = useState('');
  const [liveToolSteps, setLiveToolSteps] = useState<ToolTraceStep[]>([]);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [statusMessage, setStatusMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [codeEngine, setCodeEngine] = useState<'a30' | 'opencode'>('opencode');
  const [openCodeWorkspace, setOpenCodeWorkspace] = useState('');
  const [openCodeUiUrl, setOpenCodeUiUrl] = useState('');
  const [openCodeModelCount, setOpenCodeModelCount] = useState(0);
  const editorDiskContentRef = useRef<{ sessionId: string; path: string; content: string } | null>(null);
  const activeWorkspaceRoot = codeEngine === 'opencode' && openCodeWorkspace ? openCodeWorkspace : sessionWorkspaceRoot;

  // Open the official OpenCode UI automatically when entering Code Studio.
  useEffect(() => {
    let cancelled = false;
    void api.getOpenCodeStatus(activeSession.id, activeSession.name).then((response) => {
      if (cancelled) return;
      setOpenCodeWorkspace(response.status.workspaceRoot);
      setOpenCodeUiUrl(window.location.protocol + '//' + window.location.hostname + ':' + response.uiPort + '/?directory=' + encodeURIComponent(response.status.workspaceRoot) + '&token=' + encodeURIComponent(response.uiAccessToken));
      const modelCount = (response.status.providers || []).reduce((total, provider) => total + provider.models.length, 0);
      setOpenCodeModelCount(modelCount);
      setStatusMessage(modelCount > 0
        ? `OpenCode conectado: ${modelCount} modelos disponÃ­veis.`
        : 'Painel OpenCode carregado. Para gerar cÃ³digo, configure um provedor em OpenCode Auth.');
    }).catch((error) => {
      if (!cancelled) setStatusMessage(`OpenCode indisponÃ­vel: ${(error as Error).message}`);
    });
    return () => { cancelled = true; };
  }, [activeSession.id, activeSession.name]);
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
          setAttError(res.errors.join(' Â· '));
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

  // Session management UI
  const [showNewSessionForm, setShowNewSessionForm] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Skills drawer UI
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [skillFilter, setSkillFilter] = useState('');

  // Auto-heal feedback banner
  const [lastHealNotice, setLastHealNotice] = useState<{
    healed: boolean;
    actions: string[];
    installedDeps: string[];
    diagnosis?: string;
    patchedCode?: string;
    targetFilePath?: string;
  } | null>(null);

  // Console / Terminal / Preview tabs
  const [consoleTab, setConsoleTab] = useState<'terminal' | 'output' | 'preview'>('terminal');
  const [cmdInput, setCmdInput] = useState('');
  const [cmdMode, setCmdMode] = useState<'normal' | 'root' | 'async'>('normal');
  const [cmdRunning, setCmdRunning] = useState(false);

  // Workspace file browser & quick file/folder creation
  const [browsePath, setBrowsePath] = useState(sessionWorkspaceRoot);
  const [hostFiles, setHostFiles] = useState<
    Array<{ tipo: 'dir' | 'file'; caminho: string; relativo: string }>
  >(activeSession.workspaceFiles || []);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [showNewItemForm, setShowNewItemForm] = useState<'file' | 'folder' | null>(null);
  const [newItemPath, setNewItemPath] = useState('');

  // Preview cache isolated per session ID & Termux HTTP server state
  const [sessionFileCaches, setSessionFileCaches] = useState<
    Record<string, Record<string, string>>
  >({});
  const [previewPort, setPreviewPort] = useState(String(activeSession.previewServerPort || 8090));
  const [startingServer, setStartingServer] = useState(false);
  const [previewRefreshNonce, setPreviewRefreshNonce] = useState(0);

  const fileContentCache = useMemo(
    () => sessionFileCaches[activeSession.id] || {},
    [sessionFileCaches, activeSession.id]
  );

  const setSessionFileEntry = useCallback((sessionId: string, path: string, content: string) => {
    setSessionFileCaches((prev) => ({
      ...prev,
      [sessionId]: {
        ...(prev[sessionId] || {}),
        [path]: content,
      },
    }));
  }, []);

  const voice = useVoiceChat();
  const chatAbortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const lastSpokenChatIdRef = useRef('');

  const updateActiveSession = useCallback(
    (updater: (prev: CodeSessionRecord) => CodeSessionRecord) => {
      const targetId = activeSession.id;
      onSessionsChange((prev) =>
        prev.map((s) => (s.id === targetId ? { ...updater(s), updatedAt: Date.now() } : s))
      );
    },
    [activeSession.id, onSessionsChange]
  );

  const updateCodeBuffer = useCallback(
    (next: CodeBuffer | ((prev: CodeBuffer) => CodeBuffer)) => {
      updateActiveSession((s) => ({
        ...s,
        codeBuffer: typeof next === 'function' ? next(s.codeBuffer) : next,
      }));
    },
    [updateActiveSession]
  );

  const handleLoadFiles = useCallback(
    async (overridePath?: string) => {
      if (codeEngine !== 'opencode' && !hostStatus.online) return;
      const targetSessionId = activeSession.id;
      const targetPath = (overridePath || browsePath || activeWorkspaceRoot).trim();
      setLoadingFiles(true);
      try {
        const res = codeEngine === 'opencode'
          ? await api.listOpenCodeFiles(activeSession.id, activeSession.name, targetPath, 10)
          : await api.listHostFiles(targetPath, 4);
        if (Array.isArray(res.itens)) {
          setHostFiles(res.itens);
          onSessionsChange((prev) =>
            prev.map((s) =>
              s.id === targetSessionId ? { ...s, workspaceFiles: res.itens, updatedAt: Date.now() } : s
            )
          );
        } else if ('fallbackSaida' in res && res.fallbackSaida) {
          setStatusMessage(res.fallbackSaida);
        }
      } catch (err) {
        setStatusMessage(`Erro ao listar arquivos: ${(err as Error).message}`);
      } finally {
        setLoadingFiles(false);
      }
    },
    [activeSession.id, activeSession.name, activeWorkspaceRoot, browsePath, codeEngine, hostStatus.online, onSessionsChange]
  );

  // Sync browsePath, isolate preview cache and load files when switching sessions
  useEffect(() => {
    setLastHealNotice(null);
    setStatusMessage('');
    setBrowsePath(activeWorkspaceRoot);
    const sessionFiles = activeSession.workspaceFiles || [];
    setHostFiles(sessionFiles);
    setPreviewPort(String(activeSession.previewServerPort || 8090));
    setPreviewRefreshNonce((n) => n + 1);

    const hasHtmlInNewSession =
      activeSession.codeBuffer.language === 'html' ||
      /\.html?$/i.test(activeSession.codeBuffer.filePath) ||
      sessionFiles.some((f) => f.tipo === 'file' && /\.html?$/i.test(f.caminho)) ||
      activeSession.codeBuffer.linkedFiles.some((f) => /\.html?$/i.test(f.path));

    if (!hasHtmlInNewSession) {
      setConsoleTab((prevTab) => (prevTab === 'preview' ? 'terminal' : prevTab));
    }

    if (codeEngine === 'opencode' || hostStatus.online) {
      void handleLoadFiles(activeWorkspaceRoot);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSession.id, activeWorkspaceRoot, codeEngine, hostStatus.online]);

  // Sincroniza o Explorer e o arquivo aberto com alteraÃ§Ãµes feitas pelo OpenCode.
  useEffect(() => {
    if (codeEngine !== 'opencode' || !openCodeWorkspace) return;
    let stopped = false;
    const refresh = async () => {
      if (stopped) return;
      try {
        await handleLoadFiles();
        const currentPath = codeBuffer.filePath;
        if (!currentPath || !currentPath.toLowerCase().startsWith(openCodeWorkspace.toLowerCase())) return;
        const disk = await api.readOpenCodeFile(activeSession.id, activeSession.name, currentPath);
        if (stopped) return;
        const baseline = editorDiskContentRef.current;
        if (baseline && baseline.sessionId === activeSession.id && baseline.path === currentPath && codeBuffer.content === baseline.content && disk.conteudo !== baseline.content) {
          editorDiskContentRef.current = { sessionId: activeSession.id, path: currentPath, content: disk.conteudo };
          updateCodeBuffer((prev) => ({ ...prev, content: disk.conteudo }));
          setSessionFileEntry(activeSession.id, currentPath, disk.conteudo);
          setPreviewRefreshNonce((n) => n + 1);
          setStatusMessage('Arquivo atualizado no editor apÃ³s alteraÃ§Ã£o feita pelo OpenCode.');
        }
      } catch {
        // O OpenCode pode estar criando, renomeando ou removendo arquivos neste instante.
      }
    };
    const timer = window.setInterval(() => { void refresh(); }, 2200);
    void refresh();
    return () => { stopped = true; window.clearInterval(timer); };
  }, [codeEngine, openCodeWorkspace, activeSession.id, activeSession.name, activeWorkspaceRoot, codeBuffer.filePath, codeBuffer.content, handleLoadFiles, updateCodeBuffer, setSessionFileEntry]);

  // Keep current session file cache updated with active editor and linked files
  useEffect(() => {
    const sid = activeSession.id;
    setSessionFileCaches((prev) => {
      const current = prev[sid] || {};
      const nextForSession: Record<string, string> = {
        ...current,
        [codeBuffer.filePath]: codeBuffer.content,
      };
      for (const lf of codeBuffer.linkedFiles) {
        nextForSession[lf.path] = lf.content;
      }
      return {
        ...prev,
        [sid]: nextForSession,
      };
    });
  }, [activeSession.id, codeBuffer.filePath, codeBuffer.content, codeBuffer.linkedFiles]);

  // Scroll chat smoothly on new messages or tool steps
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [chatMessages.length, liveToolSteps.length, liveStatus]);

  // Auto-speak latest assistant reply when voice mode is enabled
  useEffect(() => {
    if (chatStreaming || !voice.voiceEnabled || chatMessages.length === 0) return;
    const last = chatMessages[chatMessages.length - 1];
    if (last?.role === 'assistant' && last.id !== lastSpokenChatIdRef.current) {
      lastSpokenChatIdRef.current = last.id;
      voice.speakMessage(last.id, extractNextStepSuggestions(last.content).cleanText);
    }
  }, [chatMessages, chatStreaming, voice]);

  const filteredSkills = useMemo(() => {
    const q = skillFilter.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (sk) =>
        sk.name.toLowerCase().includes(q) ||
        sk.title.toLowerCase().includes(q) ||
        sk.description.toLowerCase().includes(q) ||
        sk.category.toLowerCase().includes(q)
    );
  }, [skills, skillFilter]);

  const htmlPreviewSource = useMemo(() => {
    if (codeBuffer.language === 'html' || /\.html?$/i.test(codeBuffer.filePath)) {
      return { path: codeBuffer.filePath, content: codeBuffer.content };
    }
    // Check ONLY HTML files that belong to the active session's workspace or linked files
    const sessionHtmlItem = hostFiles.find(
      (f) => f.tipo === 'file' && /\.html?$/i.test(f.caminho)
    );
    if (sessionHtmlItem) {
      const content =
        fileContentCache[sessionHtmlItem.caminho] ??
        codeBuffer.linkedFiles.find((lf) => lf.path === sessionHtmlItem.caminho)?.content ??
        '';
      return { path: sessionHtmlItem.caminho, content };
    }
    const linkedHtml = codeBuffer.linkedFiles.find((lf) => /\.html?$/i.test(lf.path));
    if (linkedHtml) {
      return {
        path: linkedHtml.path,
        content: fileContentCache[linkedHtml.path] ?? linkedHtml.content,
      };
    }
    return null;
  }, [codeBuffer.filePath, codeBuffer.language, codeBuffer.content, codeBuffer.linkedFiles, hostFiles, fileContentCache]);

  const assembledPreviewHtml = useMemo(() => {
    if (!htmlPreviewSource) {
      return assembleHtmlPreviewDoc('', codeBuffer.filePath, fileContentCache);
    }
    return assembleHtmlPreviewDoc(
      htmlPreviewSource.content,
      htmlPreviewSource.path,
      fileContentCache
    );
  }, [htmlPreviewSource, codeBuffer.filePath, fileContentCache]);

  const hasAnyHtmlInWorkspace = Boolean(
    htmlPreviewSource || hostFiles.some((f) => f.tipo === 'file' && /\.html?$/i.test(f.caminho))
  );

  const dynamicNextSteps = useMemo(
    () =>
      buildDynamicNextSteps({
        sessionName: activeSession.name,
        workspaceRoot: activeWorkspaceRoot,
        codeBuffer,
        chatMessages,
        hostFiles,
        previewServerUrl: activeSession.previewServerUrl,
      }),
    [
      activeSession.name,
      activeSession.previewServerUrl,
      sessionWorkspaceRoot,
      codeBuffer,
      chatMessages,
      hostFiles,
    ]
  );

  const hydratePreviewAssets = useCallback(async () => {
    const targetSessionId = activeSession.id;
    const candidates = hostFiles
      .filter(
        (f) =>
          f.tipo === 'file' &&
          /\.(html?|css|js|mjs)$/i.test(f.caminho) &&
          f.caminho !== codeBuffer.filePath
      )
      .slice(0, 14);

    if (candidates.length === 0) {
      setPreviewRefreshNonce((n) => n + 1);
      return;
    }

    const updates: Record<string, string> = {};
    await Promise.all(
      candidates.map(async (item) => {
        try {
          const res = codeEngine === 'opencode'
            ? await api.readOpenCodeFile(activeSession.id, activeSession.name, item.caminho)
            : hostStatus.online
              ? await api.readHostFile(item.caminho)
              : null;
          if (res && typeof res.conteudo === 'string') {
            updates[item.caminho] = res.conteudo;
          }
        } catch {
          // Ignore arquivos removidos ou ainda sendo gravados durante a geraÃ§Ã£o.
        }
      })
    );
    if (Object.keys(updates).length > 0) {
      setSessionFileCaches((prev) => ({
        ...prev,
        [targetSessionId]: {
          ...(prev[targetSessionId] || {}),
          ...updates,
        },
      }));
    }
    setPreviewRefreshNonce((n) => n + 1);
  }, [activeSession.id, activeSession.name, codeEngine, hostFiles, hostStatus.online, codeBuffer.filePath]);

  const handleOpenPreview = async () => {
    setConsoleTab('preview');
    await hydratePreviewAssets();
  };

  const handleStartLocalWebServer = async () => {
    if (!hostStatus.online || startingServer) return;
    const numericPort = Math.min(65535, Math.max(1024, Number(previewPort) || 8090));
    setPreviewPort(String(numericPort));
    setStartingServer(true);
    try {
      const expandedDir = sessionWorkspaceRoot.startsWith('~/')
        ? `$HOME/${sessionWorkspaceRoot.slice(2)}`
        : sessionWorkspaceRoot;
      const pyLaunch = `python3 -c 'import os,subprocess,sys; d=os.path.expanduser("${sessionWorkspaceRoot.replace(/"/g, '')}"); os.makedirs(d, exist_ok=True)' && pkill -f "http.server ${numericPort}" 2>/dev/null || true; python3 -m http.server ${numericPort} --bind 127.0.0.1 --directory "${expandedDir}"`;
      const res = await api.executeHostCommand(pyLaunch, 'async');
      const localUrl = `http://127.0.0.1:${numericPort}/`;
      updateActiveSession((s) => ({
        ...s,
        previewServerUrl: localUrl,
        previewServerPort: numericPort,
      }));
      setStatusMessage(
        `Servidor Web do workspace iniciado no Termux (${localUrl})${res.job_id ? ` Â· Job ${res.job_id}` : ''}.`
      );
    } catch (err) {
      setStatusMessage(`Erro ao iniciar servidor web: ${(err as Error).message}`);
    } finally {
      setStartingServer(false);
    }
  };

  const handleOpenPreviewInBrowserTab = async () => {
    const port = Math.min(65535, Math.max(1024, Number(previewPort) || 8090));
    const url = activeSession.previewServerUrl || `http://127.0.0.1:${port}/`;
    if (hostStatus.online) {
      try {
        await api.sendHostBrowserAction({ acao: 'goto', url });
      } catch {
        // navigate even if immediate goto fails
      }
    }
    onNavigateTab('browser');
  };

  const handleCreateSession = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newSessionName.trim();
    if (!cleanName) return;
    const created = createEmptyCodeSession(cleanName, model);
    onSessionsChange((prev) => [created, ...prev]);
    onSelectSession(created.id);
    setNewSessionName('');
    setShowNewSessionForm(false);
    setStatusMessage(`SessÃ£o "${created.name}" criada com workspace em ${created.workspaceRoot}.`);
  };

  const handleCommitRename = (sessionId: string) => {
    const clean = renameDraft.trim();
    if (clean) {
      onSessionsChange((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, name: clean, updatedAt: Date.now() } : s))
      );
    }
    setRenamingSessionId(null);
    setRenameDraft('');
  };

  const handleDeleteSession = (sessionId: string) => {
    if (sessions.length <= 1) return;
    const remaining = sessions.filter((s) => s.id !== sessionId);
    onSessionsChange(remaining);
    if (activeSession.id === sessionId && remaining[0]) {
      onSelectSession(remaining[0].id);
    }
    setConfirmDeleteId(null);
  };

  const handleUseSkillInPrompt = (sk: A30Skill) => {
    const snippet = `Use a skill "${sk.name}" (${sk.scriptPath}) â€” ${sk.description}`;
    setPrompt((prev) => (prev.trim() ? `${prev.trim()}\n${snippet}` : snippet));
    if (sk.code && !codeBuffer.linkedFiles.some((f) => f.path === sk.scriptPath)) {
      updateCodeBuffer((prev) => ({
        ...prev,
        linkedFiles: [...prev.linkedFiles.slice(-5), { path: sk.scriptPath, content: sk.code }],
      }));
    }
    setStatusMessage(`Skill "${sk.name}" adicionada ao chat e fixada na sessÃ£o.`);
  };

  const handleOpenSkillInEditor = (sk: A30Skill) => {
    updateActiveSession((s) => ({
      ...s,
      requestedLang: sk.language,
      codeBuffer: {
        ...s.codeBuffer,
        filePath: sk.scriptPath,
        language: sk.language,
        content: sk.code,
        projectGoal: s.codeBuffer.projectGoal || sk.description,
      },
    }));
    setStatusMessage(`Skill "${sk.name}" aberta na sessÃ£o "${activeSession.name}".`);
  };

  const handleOpenFile = async (caminho: string) => {
    const targetSessionId = activeSession.id;
    try {
      const res = codeEngine === 'opencode'
        ? await api.readOpenCodeFile(activeSession.id, activeSession.name, caminho)
        : await api.readHostFile(caminho);
      if (res.conteudo !== undefined) {
        const lang = detectLangFromPath(caminho);
        const content = res.conteudo ?? '';
        editorDiskContentRef.current = { sessionId: targetSessionId, path: caminho, content };
        setSessionFileEntry(targetSessionId, caminho, content);
        onSessionsChange((prev) =>
          prev.map((s) =>
            s.id === targetSessionId
              ? {
                  ...s,
                  requestedLang: lang,
                  codeBuffer: {
                    ...s.codeBuffer,
                    filePath: caminho,
                    language: lang,
                    content,
                  },
                  updatedAt: Date.now(),
                }
              : s
          )
        );
        setStatusMessage(`Arquivo aberto no editor: ${caminho}`);
        if (lang === 'html') {
          setConsoleTab('preview');
          setPreviewRefreshNonce((n) => n + 1);
          void hydratePreviewAssets();
        }
      } else {
        setStatusMessage(('saida' in res ? res.saida : undefined) || 'NÃ£o foi possÃ­vel ler o arquivo.');
      }
    } catch (err) {
      setStatusMessage(`Erro: ${(err as Error).message}`);
    }
  };

  const handlePinContextFile = async (caminho: string) => {
    if (codeBuffer.linkedFiles.some((f) => f.path === caminho)) {
      setStatusMessage(`Arquivo jÃ¡ vinculado ao contexto: ${caminho}`);
      return;
    }
    const targetSessionId = activeSession.id;
    try {
      const res = codeEngine === 'opencode'
        ? await api.readOpenCodeFile(activeSession.id, activeSession.name, caminho)
        : await api.readHostFile(caminho);
      if (res.conteudo !== undefined) {
        const content = res.conteudo ?? '';
        setSessionFileEntry(targetSessionId, caminho, content);
        updateCodeBuffer((prev) => ({
          ...prev,
          linkedFiles: [...prev.linkedFiles.slice(-5), { path: caminho, content }],
        }));
        setStatusMessage(`Arquivo fixado na memÃ³ria da sessÃ£o: ${caminho}`);
      }
    } catch (err) {
      setStatusMessage(`Erro ao vincular contexto: ${(err as Error).message}`);
    }
  };

  const handleRemoveLinkedFile = (pathToRemove: string) => {
    updateCodeBuffer((prev) => ({
      ...prev,
      linkedFiles: prev.linkedFiles.filter((f) => f.path !== pathToRemove),
    }));
  };

  const handleCreateWorkspaceItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawRel = newItemPath.trim().replace(/^\/+/, '');
    if (!rawRel) return;
    const base = browsePath.replace(/\/+$/, '') || activeWorkspaceRoot;
    const fullPath = rawRel.startsWith('~/') ? rawRel : `${base}/${rawRel}`;

    if (showNewItemForm === 'folder') {
      try {
        if (codeEngine === 'opencode') {
          await api.createOpenCodeDirectory(activeSession.id, activeSession.name, fullPath);
        } else if (hostStatus.online) {
          const expanded = fullPath.startsWith('~/') ? '$HOME/' + fullPath.slice(2) : fullPath;
          await api.executeHostCommand('mkdir -p "' + expanded + '"', 'normal');
        } else {
          throw new Error('Conecte o hospedeiro para criar pastas no workspace A30.');
        }
        await handleLoadFiles(base);
        setStatusMessage('Pasta criada: ' + fullPath);
      } catch (err) {
        setStatusMessage('Erro ao criar pasta: ' + (err as Error).message);
      }
    } else if (showNewItemForm === 'file') {
      const lang = detectLangFromPath(fullPath);
      const starter =
        lang === 'html'
          ? '<!DOCTYPE html>\n<html lang="pt-BR">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>Projeto A30</title>\n</head>\n<body>\n  <h1>Novo Projeto</h1>\n</body>\n</html>\n'
          : '';
      if (codeEngine === 'opencode' || hostStatus.online) {
        try {
          if (codeEngine === 'opencode') {
            await api.writeOpenCodeFile(activeSession.id, activeSession.name, fullPath, starter);
          } else {
            await api.writeHostFile(fullPath, starter);
          }
          await handleLoadFiles(base);
        } catch (err) {
          setStatusMessage(`Erro ao criar arquivo: ${(err as Error).message}`);
        }
      }
      updateActiveSession((s) => ({
        ...s,
        requestedLang: lang,
        codeBuffer: {
          ...s.codeBuffer,
          filePath: fullPath,
          language: lang,
          content: starter,
        },
      }));
      setStatusMessage(`Arquivo criado e aberto: ${fullPath}`);
    }
    setNewItemPath('');
    setShowNewItemForm(null);
  };

  // Primary Interactive Senior Software Engineer Chat (creates folders/files, searches web, edits directly!)
  const handleSendChat = async (overrideText?: string) => {
    const rawText = (overrideText ?? prompt).trim();
    const usedAttachments = overrideText ? [] : pendingAttachments;
    if ((!rawText && usedAttachments.length === 0) || chatStreaming) return;
    const cleanText = rawText || 'Analise este anexo e explique o que vocÃª vÃª.';

    if (!overrideText) setPrompt('');
    if (!overrideText && usedAttachments.length > 0) {
      setPendingAttachments([]);
    }
    setAttError(null);
    setStatusMessage('');
    setLastHealNotice(null);

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: cleanText,
      timestamp: Date.now(),
      ...(usedAttachments.length > 0 ? { attachments: usedAttachments } : {}),
    };

    const nextHistory = [...chatMessages, userMsg].slice(-30);
    updateActiveSession((s) => ({
      ...s,
      chatMessages: nextHistory,
      codeBuffer: {
        ...s.codeBuffer,
        projectGoal: s.codeBuffer.projectGoal.trim() || cleanText.slice(0, 180),
      },
    }));

    setChatStreaming(true);
    setLiveStatus(
      usedAttachments.some((a) => a.kind === 'image')
        ? 'Analisando imagem/print com VisÃ£o IA...'
        : 'Analisando projeto com Engenheiro SÃªnior...'
    );
    setLiveStreamingText('');
    setLiveToolSteps([]);

    const controller = new AbortController();
    chatAbortRef.current = controller;
    let currentTools: ToolTraceStep[] = [];
    let generatedAtts: ChatAttachment[] = [];

    try {
      if (codeEngine === 'opencode') {
        if (openCodeModelCount === 0) {
          throw new Error('Nenhum provedor/modelo estÃ¡ configurado no OpenCode. Execute opencode auth login no PowerShell e depois selecione OPENCODE novamente.');
        }
        if (usedAttachments.length > 0) {
          throw new Error('O envio de anexos diretamente ao OpenCode ainda nÃ£o estÃ¡ habilitado. Use texto ou vincule o arquivo ao workspace primeiro.');
        }
        setLiveStatus('Iniciando OpenCode e preparando o workspace...');
        const result = await api.runOpenCodePrompt({
          a30SessionId: activeSession.id,
          prompt: cleanText,
          projectName: activeSession.name,
          language: codeEngine === 'opencode' ? 'auto' : requestedLang,
          currentFile: codeBuffer.filePath,
          currentCode: codeBuffer.content,
          projectGoal: codeBuffer.projectGoal,
        });
        setOpenCodeWorkspace(result.result.workspaceRoot);
        const assistantMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: `${result.result.text}\n\nWorkspace OpenCode: ${result.result.workspaceRoot}`,
          timestamp: Date.now(),
          model: result.result.model || 'OpenCode',
        };
        updateActiveSession((s) => ({
          ...s,
          explanation: assistantMsg.content.slice(0, 260),
          chatMessages: [...(s.chatMessages || nextHistory), assistantMsg].slice(-30),
        }));
        setStatusMessage(`OpenCode concluiu a tarefa. Workspace: ${result.result.workspaceRoot}`);
        return;
      }
      await api.streamAgentChat(
        {
          messages: toApiChatMessages(nextHistory, 16),
          model,
          autoTools: true,
          agentScope: 'code',
          bypassCache,
          systemContext: {
            code: {
              sessionName: activeSession.name,
              workspaceRoot: activeWorkspaceRoot,
              workspaceTree: hostFiles.map((f) => `${f.tipo === 'dir' ? '[DIR]' : '[FILE]'} ${f.caminho}`),
              filePath: codeBuffer.filePath,
              language: codeBuffer.language,
              requestedLang,
              template,
              projectGoal: codeBuffer.projectGoal || cleanText,
              content: codeBuffer.content,
              linkedFiles: codeBuffer.linkedFiles.map((f) => f.path),
              lastRunOutput: codeBuffer.lastRunOutput,
            },
            codeTerminal: terminalLog.slice(-6),
          },
        },
        {
          onStatus: (st) => {
            if (st.phase === 'analyzing_image') {
              setLiveStatus(`Lendo imagem/print com VisÃ£o IA (${st.detail || 'NIM'})...`);
            } else if (st.phase === 'cache_hit') {
              setLiveStatus('Cache Local NVIDIA');
              setLastCacheHit(true);
            } else if (st.phase === 'tool') {
              setLiveStatus('Executando ferramentas no workspace e web...');
            } else {
              setLiveStreamingText('');
              setLiveStatus('Engenheiro SÃªnior estruturando resposta...');
            }
          },
          onToken: (tk) => {
            if (!tk?.delta) return;
            setLiveStatus(tk.model ? `Respondendo (${tk.model})...` : 'Respondendo ao vivo...');
            setLiveStreamingText((prev) => `${prev}${tk.delta}`);
          },
          onToolCall: (tc) => {
            const step: ToolTraceStep = {
              id: tc.id,
              name: tc.name,
              args: tc.args || {},
              status: 'running',
              timestamp: Date.now(),
            };
            currentTools = [...currentTools, step];
            setLiveToolSteps(currentTools);
            setLiveStatus(`Executando ${tc.name}...`);
          },
          onToolResult: (tr) => {
            const failed = /\[EXIT\s+[1-9]\d*\]|erro ao|falha/i.test(tr.output || '');
            currentTools = currentTools.map((st) =>
              st.id === tr.id
                ? { ...st, output: tr.output, status: failed ? 'error' : 'completed' }
                : st
            );
            setLiveToolSteps(currentTools);
          },
          onWorkspaceFile: (fileEvt) => {
            const resolvedLang = normalizeValidCodeLanguage(
              fileEvt.language,
              detectLangFromPath(fileEvt.path)
            );
            setSessionFileEntry(activeSession.id, fileEvt.path, fileEvt.content);
            setPreviewRefreshNonce((n) => n + 1);
            updateActiveSession((s) => {
              const existingLinked = s.codeBuffer.linkedFiles.filter(
                (lf) => lf.path !== fileEvt.path && lf.path !== s.codeBuffer.filePath
              );
              const prevFileEntry =
                s.codeBuffer.filePath &&
                s.codeBuffer.filePath !== fileEvt.path &&
                s.codeBuffer.content.trim()
                  ? [{ path: s.codeBuffer.filePath, content: s.codeBuffer.content }]
                  : [];

              return {
                ...s,
                codeBuffer: {
                  ...s.codeBuffer,
                  filePath: fileEvt.path,
                  language: resolvedLang,
                  content: fileEvt.content,
                  linkedFiles: [...existingLinked, ...prevFileEntry].slice(-6),
                },
              };
            });
            setStatusMessage(`Arquivo atualizado pelo Engenheiro IA: ${fileEvt.path}`);
            if (resolvedLang === 'html') {
              setConsoleTab('preview');
            }
          },
          onWorkspaceTree: () => {
            if (hostStatus.online) {
              void handleLoadFiles(activeWorkspaceRoot);
            }
          },
          onAssistantAttachments: (atts) => {
            if (Array.isArray(atts) && atts.length > 0) {
              generatedAtts = [...generatedAtts, ...atts];
            }
          },
          onMessage: (msg) => {
            setLastCacheHit(Boolean(msg.cacheHit));
            const finalAtts =
              Array.isArray(msg.attachments) && msg.attachments.length > 0
                ? msg.attachments
                : generatedAtts;
            const assistantMsg: ChatMessage = {
              id: crypto.randomUUID(),
              role: 'assistant',
              content: msg.content,
              timestamp: Date.now(),
              model: msg.model,
              cacheHit: msg.cacheHit,
              toolSteps: currentTools.length > 0 ? currentTools : undefined,
              ...(finalAtts.length > 0 ? { attachments: finalAtts } : {}),
            };
            updateActiveSession((s) => ({
              ...s,
              explanation: msg.content.slice(0, 260),
              chatMessages: [...(s.chatMessages || nextHistory), assistantMsg].slice(-30),
            }));
          },
          onError: (errText) => {
            const errMsg: ChatMessage = {
              id: crypto.randomUUID(),
              role: 'assistant',
              content: `Erro: ${errText}`,
              timestamp: Date.now(),
              toolSteps: currentTools.length > 0 ? currentTools : undefined,
            };
            updateActiveSession((s) => ({
              ...s,
              chatMessages: [...(s.chatMessages || nextHistory), errMsg].slice(-30),
            }));
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const errMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: `Falha na conexÃ£o com o Engenheiro IA: ${(err as Error).message}`,
          timestamp: Date.now(),
          toolSteps: currentTools.length > 0 ? currentTools : undefined,
        };
        updateActiveSession((s) => ({
          ...s,
          chatMessages: [...(s.chatMessages || nextHistory), errMsg].slice(-30),
        }));
      }
    } finally {
      chatAbortRef.current = null;
      setChatStreaming(false);
      setLiveStatus('');
      setLiveStreamingText('');
      setLiveToolSteps([]);
      if (hostStatus.online && codeEngine !== 'opencode') {
        void handleLoadFiles(activeWorkspaceRoot);
      }
    }
  };

  const sendChatRef = useRef(handleSendChat);
  sendChatRef.current = handleSendChat;
  const handledDispatchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingDispatch || handledDispatchIdRef.current === pendingDispatch.id) return;
    handledDispatchIdRef.current = pendingDispatch.id;
    onConsumeDispatch?.(pendingDispatch.id);

    if (pendingDispatch.codeFilePath || pendingDispatch.codeLanguage) {
      updateActiveSession((s) => ({
        ...s,
        requestedLang: pendingDispatch.codeLanguage || s.requestedLang,
        codeBuffer: {
          ...s.codeBuffer,
          filePath: pendingDispatch.codeFilePath || s.codeBuffer.filePath,
          language:
            pendingDispatch.codeLanguage && pendingDispatch.codeLanguage !== 'auto'
              ? pendingDispatch.codeLanguage
              : s.codeBuffer.language,
        },
      }));
    }

    const orderText = `[Ordem do Painel] ${pendingDispatch.instruction}`;
    if (pendingDispatch.autoExecute) {
      void sendChatRef.current(orderText);
    } else {
      setPrompt(orderText);
    }
  }, [pendingDispatch, onConsumeDispatch, updateActiveSession]);

  // Single-shot fast codegen directly in editor (uses repaired /api/ai/codegen)
  const handleQuickCodegen = async (isAutoHeal = false, promptOverride?: string) => {
    const cleanPrompt = (promptOverride ?? prompt).trim();
    if ((!cleanPrompt && !isAutoHeal) || generating || chatStreaming) return;
    setGenerating(true);
    setStatusMessage('');

    const effectiveGoal =
      codeBuffer.projectGoal.trim() ||
      cleanPrompt ||
      `Projeto da sessÃ£o ${activeSession.name}`;
    const userInstruction = isAutoHeal
      ? `Auto-Cura do erro em ${codeBuffer.filePath}`
      : cleanPrompt;

    try {
      if (codeEngine === 'opencode') {
        if (openCodeModelCount === 0) {
          throw new Error('Nenhum provedor/modelo estÃ¡ configurado no OpenCode. Execute opencode auth login no PowerShell e depois selecione OPENCODE novamente.');
        }
        const result = await api.runOpenCodePrompt({
          a30SessionId: activeSession.id,
          prompt: userInstruction,
          projectName: activeSession.name,
          language: requestedLang,
          currentFile: codeBuffer.filePath,
          currentCode: codeBuffer.content,
          projectGoal: effectiveGoal,
        });
        setOpenCodeWorkspace(result.result.workspaceRoot);
        const assistantMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: `${result.result.text}\n\nWorkspace OpenCode: ${result.result.workspaceRoot}`,
          timestamp: Date.now(),
          model: result.result.model || 'OpenCode',
        };
        updateActiveSession((s) => ({
          ...s,
          explanation: assistantMsg.content.slice(0, 260),
          chatMessages: [...(s.chatMessages || []), assistantMsg].slice(-30),
        }));
        setStatusMessage(`OpenCode trabalhou no workspace: ${result.result.workspaceRoot}`);
        if (!isAutoHeal) setPrompt('');
        return;
      }
      const res = await api.generateCode({
        prompt: userInstruction,
        language: requestedLang,
        template,
        filePath: codeBuffer.filePath,
        projectGoal: effectiveGoal,
        currentCode: codeBuffer.content,
        linkedFiles: codeBuffer.linkedFiles,
        history: codeBuffer.history.map((h) => ({
          role: h.role,
          text: h.text,
          language: h.language,
        })),
        terminalHistory: terminalLog.slice(-8),
        hostFilesList: hostFiles.map((f) => f.caminho),
        hostRuntimes: hostStatus.runtimes,
        errorOutput: isAutoHeal ? codeBuffer.lastRunOutput : undefined,
        model,
        bypassCache,
      });

      const resolvedLang = normalizeValidCodeLanguage(res.chosenLanguage, codeBuffer.language);
      const nextPath = res.suggestedPath || codeBuffer.filePath;
      setSessionFileEntry(activeSession.id, nextPath, res.code);
      setPreviewRefreshNonce((n) => n + 1);

      const nextHistory = [
        ...codeBuffer.history,
        {
          id: crypto.randomUUID(),
          role: 'user' as const,
          text: userInstruction,
          timestamp: Date.now(),
        },
        {
          id: crypto.randomUUID(),
          role: 'assistant' as const,
          text: res.explanation || 'CÃ³digo gerado no editor.',
          language: resolvedLang,
          timestamp: Date.now(),
        },
      ].slice(-16);

      updateActiveSession((s) => ({
        ...s,
        explanation: res.explanation,
        codeBuffer: {
          ...s.codeBuffer,
          projectGoal: effectiveGoal,
          language: resolvedLang,
          filePath: nextPath,
          content: res.code,
          architectureNotes: res.architectureNotes || s.codeBuffer.architectureNotes,
          history: nextHistory,
        },
      }));

      setLastCacheHit(Boolean(res.cacheHit));
      setLastHealNotice(null);
      if (!isAutoHeal) setPrompt('');
      if (resolvedLang === 'html') {
        setConsoleTab('preview');
      }
      setStatusMessage(`CÃ³digo gerado no editor (${resolvedLang}): ${nextPath}`);
    } catch (err) {
      setStatusMessage(`Falha na geraÃ§Ã£o rÃ¡pida: ${(err as Error).message}`);
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveToHost = async () => {
    if ((codeEngine !== 'opencode' && !hostStatus.online) || saving) return;
    setSaving(true);
    try {
      const res = codeEngine === 'opencode'
        ? await api.writeOpenCodeFile(activeSession.id, activeSession.name, codeBuffer.filePath, codeBuffer.content)
        : await api.writeHostFile(codeBuffer.filePath, codeBuffer.content);
      editorDiskContentRef.current = { sessionId: activeSession.id, path: codeBuffer.filePath, content: codeBuffer.content };
      setSessionFileEntry(activeSession.id, codeBuffer.filePath, codeBuffer.content);
      setPreviewRefreshNonce((n) => n + 1);
      setStatusMessage(('saida' in res ? res.saida : undefined) || ('Salvo em ' + codeBuffer.filePath));
      await handleLoadFiles();
    } catch (err) {
      setStatusMessage(`Erro ao salvar: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleRunOnHost = async () => {
    if (!hostStatus.online || running) return;
    setRunning(true);
    setLastHealNotice(null);
    setStatusMessage(
      autoHealEnabled
        ? 'Salvando, executando e monitorando com A30SelfHealingEngine...'
        : 'Salvando e executando no hospedeiro...'
    );
    try {
      const res = await api.runCodeOnHost({
        filePath: codeBuffer.filePath,
        language: codeBuffer.language,
        content: codeBuffer.content,
        projectGoal: codeBuffer.projectGoal,
        linkedFiles: codeBuffer.linkedFiles,
        terminalHistory: terminalLog.slice(-8),
        model,
        autoHeal: autoHealEnabled,
      });

      updateActiveSession((s) => {
        const nextHistory = res.autoHealed
          ? [
              ...s.codeBuffer.history,
              {
                id: crypto.randomUUID(),
                role: 'assistant' as const,
                text: `Auto-Cura aplicada: ${res.appliedActions.join(' Â· ') || 'patch automÃ¡tico'}`,
                language: s.codeBuffer.language,
                timestamp: Date.now(),
              },
            ].slice(-16)
          : s.codeBuffer.history;

        return {
          ...s,
          codeBuffer: {
            ...s.codeBuffer,
            content: res.autoHealed && res.patchedCode ? res.patchedCode : s.codeBuffer.content,
            filePath:
              res.autoHealed && res.targetFilePath ? res.targetFilePath : s.codeBuffer.filePath,
            history: nextHistory,
            lastRunOutput: res.output,
            lastRunError: res.hasError,
            lastRunAt: Date.now(),
          },
        };
      });

      if (res.autoHealed || res.proposal) {
        setLastHealNotice({
          healed: res.autoHealed,
          actions: res.appliedActions || [],
          installedDeps: res.installedDeps || [],
          diagnosis: res.proposal?.diagnosis,
          patchedCode: res.patchedCode,
          targetFilePath: res.targetFilePath,
        });
      }

      setConsoleTab(codeBuffer.language === 'html' && !res.hasError ? 'preview' : 'output');
      setStatusMessage(
        res.autoHealed
          ? res.hasError
            ? 'Auto-Cura aplicada no cÃ³digo/dependÃªncias, mas ainda restou aviso na saÃ­da.'
            : 'Erro interceptado e corrigido automaticamente pela A30SelfHealingEngine.'
          : res.hasError
            ? 'ExecuÃ§Ã£o retornou erro.'
            : 'Executado com sucesso.'
      );
    } catch (err) {
      updateCodeBuffer((prev) => ({
        ...prev,
        lastRunOutput: (err as Error).message,
        lastRunError: true,
        lastRunAt: Date.now(),
      }));
      setConsoleTab('output');
      setStatusMessage(`Erro ao executar: ${(err as Error).message}`);
    } finally {
      setRunning(false);
    }
  };

  const applyTerminalHealReport = (report: SelfHealReport) => {
    setLastHealNotice({
      healed: report.healedAutomatically,
      actions: report.appliedActions || [],
      installedDeps: report.installedDeps || [],
      diagnosis: report.proposal?.diagnosis,
      patchedCode: report.patchedCode,
      targetFilePath: report.targetFilePath,
    });
    if (
      report.healedAutomatically &&
      report.patchedCode &&
      report.targetFilePath &&
      (report.targetFilePath === codeBuffer.filePath ||
        codeBuffer.filePath.endsWith(report.targetFilePath.split('/').pop() || '__'))
    ) {
      updateCodeBuffer((prev) => ({
        ...prev,
        content: report.patchedCode || prev.content,
      }));
    }
  };

  const handleRunTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = cmdInput.trim();
    if (!cmd || cmdRunning) return;
    setCmdRunning(true);
    try {
      const res = await api.executeHostCommand(cmd, cmdMode, {
        autoHeal: autoHealEnabled && cmdMode !== 'async',
        context: {
          projectGoal: codeBuffer.projectGoal,
          filePath: codeBuffer.filePath,
          code: codeBuffer.content,
          language: codeBuffer.language,
          model,
        },
      });

      let outputText =
        res.saida || (res.job_id ? `Job em background enfileirado: ${res.job_id}` : 'ConcluÃ­do sem saÃ­da.');

      if (res.selfHealReport?.detected) {
        applyTerminalHealReport(res.selfHealReport);
        if (res.selfHealReport.healedAutomatically) {
          const summaryLines = [
            `[A30SelfHealingEngine] Falha interceptada e corrigida automaticamente:`,
            ...(res.selfHealReport.appliedActions || []).map((a) => ` â€¢ ${a}`),
            '--- SaÃ­da apÃ³s correÃ§Ã£o ---',
            outputText,
          ];
          outputText = summaryLines.join('\n');
        }
      }

      updateActiveSession((s) => ({
        ...s,
        terminalLog: [
          ...s.terminalLog,
          {
            cmd,
            mode: cmdMode,
            output: outputText,
            ts: Date.now(),
          },
        ].slice(-30),
      }));
      setCmdInput('');
    } catch (err) {
      updateActiveSession((s) => ({
        ...s,
        terminalLog: [
          ...s.terminalLog,
          {
            cmd,
            mode: cmdMode,
            output: `Erro: ${err instanceof Error ? err.message : String(err)}`,
            ts: Date.now(),
          },
        ].slice(-30),
      }));
    } finally {
      setCmdRunning(false);
    }
  };

  const handleApplySuggestedPatch = () => {
    if (!lastHealNotice?.patchedCode) return;
    updateCodeBuffer((prev) => ({
      ...prev,
      content: lastHealNotice.patchedCode || prev.content,
      lastRunError: false,
    }));
    setStatusMessage('Patch sugerido pela A30SelfHealingEngine aplicado no editor.');
    setLastHealNotice(null);
  };

  const handleResetProjectContext = () => {
    updateActiveSession((s) => ({
      ...s,
      explanation: '',
      chatMessages: [],
      codeBuffer: {
        ...s.codeBuffer,
        projectGoal: '',
        linkedFiles: [],
        history: [],
        architectureNotes: undefined,
        lastRunOutput: undefined,
        lastRunError: false,
      },
    }));
    setLastHealNotice(null);
    setStatusMessage(`Chat e contexto da sessÃ£o "${activeSession.name}" limpos.`);
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(codeBuffer.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const fileName = codeBuffer.filePath.split('/').pop() || 'script.py';
    const blob = new Blob([codeBuffer.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const lineCount = Math.max(1, codeBuffer.content.split('\n').length);

  return (
    <div className="space-y-4 min-w-0 max-w-full">
      <SuperAgentInlineDrawer mode="code" />
      {/* Isolated Code Studio Sessions Bar */}
      <section
        aria-label="SessÃµes de Projeto do Workspace"
        className="p-3.5 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 space-y-3 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-xs font-mono font-semibold text-emerald-100 uppercase tracking-wider">
                SYS // WORKSPACES ({sessions.length})
              </h2>
              <p className="text-[11px] font-mono text-slate-400 truncate">
                ROOT: <span className="text-emerald-300/80">{activeWorkspaceRoot}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSkillsOpen((v) => !v)}
              className={`min-h-[36px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                skillsOpen
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-[#05080C] border-emerald-500/20 text-slate-200 hover:border-emerald-400/40'
              }`}
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Skills ({skills.length})</span>
              {skillsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setShowNewSessionForm((v) => !v)}
              className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nova SessÃ£o</span>
            </button>
          </div>
        </div>

        {showNewSessionForm && (
          <form
            onSubmit={handleCreateSession}
            className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-[#05080C] border border-emerald-500/20"
          >
            <input
              type="text"
              value={newSessionName}
              onChange={(e) => setNewSessionName(e.target.value)}
              placeholder="Nome do projeto/sessÃ£o (ex: PreÃ§o Bitcoin, Painel Login, Monitoramento...)"
              autoFocus
              className="flex-1 min-w-0 w-full sm:w-auto min-h-[38px] px-3 rounded-md bg-[#080D12] border border-emerald-500/25 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
            <button
              type="submit"
              disabled={!newSessionName.trim()}
              className="min-h-[38px] px-3.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
            >
              Criar Workspace
            </button>
            <button
              type="button"
              onClick={() => {
                setShowNewSessionForm(false);
                setNewSessionName('');
              }}
              className="min-h-[38px] px-3 rounded-md border border-emerald-500/20 bg-[#080D12] text-xs text-slate-300 hover:border-emerald-400/40"
            >
              Cancelar
            </button>
          </form>
        )}

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {sessions.map((sess) => {
            const isActive = sess.id === activeSession.id;
            const isRenaming = renamingSessionId === sess.id;
            const isConfirmDelete = confirmDeleteId === sess.id;

            return (
              <div
                key={sess.id}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs transition-colors shrink-0 ${
                  isActive
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                    : 'bg-[#05080C] border-emerald-500/15 text-slate-300 hover:border-emerald-500/35'
                }`}
              >
                {isRenaming ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCommitRename(sess.id);
                        if (e.key === 'Escape') setRenamingSessionId(null);
                      }}
                      autoFocus
                      className="w-32 px-2 py-0.5 rounded bg-[#080D12] border border-emerald-500/30 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                    <button
                      type="button"
                      onClick={() => handleCommitRename(sess.id)}
                      className="text-emerald-400 hover:text-emerald-300"
                      title="Salvar nome"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSession(sess.id);
                      setConfirmDeleteId(null);
                    }}
                    className="flex items-center gap-2 text-left min-h-[28px]"
                  >
                    <span className="font-medium max-w-[160px] truncate">{sess.name}</span>
                    <span className="px-1.5 py-0.5 rounded bg-[#080D12] border border-emerald-500/20 font-mono text-[10px] text-slate-400">
                      {sess.codeBuffer.language}
                    </span>
                  </button>
                )}

                {isActive && !isRenaming && (
                  <button
                    type="button"
                    title="Renomear sessÃ£o"
                    onClick={() => {
                      setRenamingSessionId(sess.id);
                      setRenameDraft(sess.name);
                    }}
                    className="p-1 text-slate-400 hover:text-slate-100"
                  >
                    <Edit3 className="w-3 h-3" />
                  </button>
                )}

                {sessions.length > 1 && !isRenaming && (
                  isConfirmDelete ? (
                    <div className="flex items-center gap-1 ml-1">
                      <button
                        type="button"
                        onClick={() => handleDeleteSession(sess.id)}
                        className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-semibold"
                      >
                        Excluir
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="p-0.5 text-slate-400 hover:text-slate-200"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      title="Remover sessÃ£o"
                      onClick={() => setConfirmDeleteId(sess.id)}
                      className="p-1 text-slate-500 hover:text-red-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )
                )}
              </div>
            );
          })}
        </div>

        {/* Collapsible Full Skills Catalog Drawer */}
        {skillsOpen && (
          <div className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-300">
                CatÃ¡logo completo de Skills sincronizadas com o Engenheiro IA:
              </span>
              <input
                type="text"
                value={skillFilter}
                onChange={(e) => setSkillFilter(e.target.value)}
                placeholder="Filtrar skill por nome ou comando..."
                className="w-full sm:w-64 min-h-[34px] px-2.5 rounded-md bg-[#080D12] border border-emerald-500/25 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
            </div>

            {filteredSkills.length === 0 ? (
              <p className="text-xs text-slate-500 py-3 text-center">
                Nenhuma skill encontrada para "{skillFilter}".
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
                {filteredSkills.map((sk) => (
                  <div
                    key={sk.id}
                    className="p-2.5 rounded-lg border border-emerald-500/15 bg-[#080D12] flex flex-col justify-between gap-2"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {sk.title}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#05080C] border border-emerald-500/20 font-mono text-[10px] text-emerald-300 shrink-0">
                          {sk.language}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-slate-400 truncate">
                        {sk.name} Â· {sk.scriptPath}
                      </div>
                      <p className="text-[11px] text-slate-400 line-clamp-2">{sk.description}</p>
                    </div>

                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => handleUseSkillInPrompt(sk)}
                        className="flex-1 min-h-[30px] px-2 rounded bg-emerald-500/15 border border-emerald-500/30 hover:bg-emerald-500/25 text-[11px] font-medium text-emerald-300"
                      >
                        Usar no Chat
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenSkillInEditor(sk)}
                        className="min-h-[30px] px-2 rounded border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/40 text-[11px] text-slate-200"
                      >
                        Abrir
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Senior Software Engineer Interactive Workspace Chat */}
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
        className={`p-3 sm:p-4 rounded-xl border transition-colors bg-[#080D12]/95 space-y-3.5 shadow-[0_0_24px_rgba(0,0,0,0.65)] min-w-0 max-w-full overflow-hidden ${
          isDragging ? 'border-emerald-400 ring-2 ring-emerald-500/30' : 'border-emerald-500/20'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] font-mono uppercase tracking-[0.22em] text-emerald-400/80 mb-0.5">
              DEV_CORE // ENGENHARIA AUTÃ”NOMA
            </div>
            <h1 className="text-lg sm:text-xl font-display font-semibold text-slate-50 flex items-center gap-2">
              <Bot className="w-5 h-5 text-emerald-400 shrink-0" />
              <span className="break-words">Engenheiro de Software SÃªnior Â· {activeSession.name}</span>
            </h1>
            <p className="text-xs font-mono text-slate-400 mt-0.5 break-all">
              {codeEngine === 'opencode' ? `OpenCode Â· workspace ${openCodeWorkspace || 'serÃ¡ criado automaticamente'}` : `Workspace em ${activeWorkspaceRoot} Â· ${skills.length}_SKILLS Â· ediÃ§Ã£o multi-arquivo`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <select
              aria-label="Template de projeto"
              value={template}
              onChange={(e) =>
                updateActiveSession((s) => ({ ...s, template: e.target.value }))
              }
              className="min-h-[38px] max-w-full min-w-0 px-2.5 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-200 focus:outline-none focus:border-emerald-400"
            >
              {TEMPLATES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 rounded-lg border border-emerald-500/20 bg-[#05080C] p-1">
              <button type="button" onClick={() => { setCodeEngine('a30'); setStatusMessage('Motor A30 ativado. GambiarraFree e os modelos do A30 continuam disponÃ­veis.'); }} className={`min-h-[30px] px-2.5 rounded-md text-[10px] font-mono ${codeEngine === 'a30' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-slate-200'}`}>A30</button>
              <button type="button" onClick={async () => { setCodeEngine('opencode'); setStatusMessage('Conectando ao OpenCode...'); try { const response = await api.getOpenCodeStatus(activeSession.id, activeSession.name); setOpenCodeWorkspace(response.status.workspaceRoot); setOpenCodeUiUrl(`${window.location.protocol}//${window.location.hostname}:${response.uiPort}/?directory=${encodeURIComponent(response.status.workspaceRoot)}&token=${encodeURIComponent(response.uiAccessToken)}`); const modelCount = (response.status.providers || []).reduce((total, provider) => total + provider.models.length, 0); setOpenCodeModelCount(modelCount); setStatusMessage(modelCount > 0 ? `OpenCode conectado Â· ${modelCount} modelos disponÃ­veis Â· workspace criado sob demanda.` : 'OpenCode iniciou, mas ainda nÃ£o hÃ¡ provedores/modelos configurados. Configure uma conta com: opencode auth login'); } catch (error) { setStatusMessage(`OpenCode indisponÃ­vel: ${(error as Error).message}`); }} } className={`min-h-[30px] px-2.5 rounded-md text-[10px] font-mono ${codeEngine === 'opencode' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'}`}>OPENCODE</button>
            </div>

            {codeEngine === 'a30' ? <select
              aria-label="Modelo Gambiarra para engenharia"
              value={model}
              onChange={(e) => onSelectModel(e.target.value)}
              className="min-h-[38px] w-full sm:w-auto max-w-full min-w-0 px-2.5 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-200 focus:outline-none focus:border-emerald-400"
            >
              {gambiarraModels.map((m) => (
                <option key={`${m.providerID}/${m.id}`} value={`gambiarra::${m.providerID}/${m.id}`}>
                  {m.name} Â· {m.providerID}
                </option>
              ))}
            </select> : <span className="px-2 text-[10px] font-mono text-sky-300">{openCodeModelCount > 0 ? `${openCodeModelCount} MODELOS OPENCODE` : 'SEM MODELOS Â· AUTH LOGIN'}</span>}

            <button
              type="button"
              onClick={() =>
                updateActiveSession((s) => ({
                  ...s,
                  autoHealEnabled: s.autoHealEnabled === false,
                }))
              }
              className={`min-h-[38px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                autoHealEnabled
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-[#05080C] border-emerald-500/20 text-slate-400'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{autoHealEnabled ? 'Auto-Cura: Auto' : 'Auto-Cura: Off'}</span>
            </button>

            <button
              type="button"
              onClick={() => setBypassCache((v) => !v)}
              className={`min-h-[38px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                !bypassCache
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                  : 'bg-[#05080C] border-emerald-500/20 text-slate-400'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{bypassCache ? 'Cache: Ignorar' : 'Cache: Auto'}</span>
            </button>

            <VoiceToggleButton
              voiceEnabled={voice.voiceEnabled}
              onToggle={voice.toggleVoiceEnabled}
            />
          </div>
        </div>

        {codeEngine === 'opencode' && (
          <div className="rounded-xl overflow-hidden border border-sky-500/30 bg-[#070B12] shadow-[0_0_28px_rgba(14,165,233,0.10)]">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-sky-500/20 bg-[#0A111B]">
              <div className="flex items-center gap-2 text-xs text-sky-200">
                <Code2 className="w-4 h-4" />
                <span className="font-mono tracking-wide">OPENCODE // PAINEL VISUAL OFICIAL</span>
                <span className="text-slate-500">?</span>
                <span className="text-slate-400">Sess?es, arquivos, diff e ferramentas</span>
              </div>
              {openCodeUiUrl && (
                <a href={openCodeUiUrl} target="_blank" rel="noreferrer" className="text-[11px] text-sky-300 hover:text-sky-100 underline underline-offset-4">
                  Abrir em nova aba
                </a>
              )}
            </div>
            {openCodeUiUrl ? (
              <iframe
                title="Painel visual oficial do OpenCode"
                src={openCodeUiUrl}
                className="block w-full h-[min(78vh,900px)] min-h-[620px] bg-[#070B12]"
                allow="clipboard-read; clipboard-write"
              />
            ) : (
              <div className="min-h-[240px] flex items-center justify-center text-sm text-slate-400">
                Conecte o motor OpenCode para carregar o painel visual.
              </div>
            )}
          </div>
        )}

        {/* Pinned Project Goal & Linked Context Files */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-7 min-w-0 flex items-center gap-2 px-3 py-2 rounded-lg bg-[#05080C] border border-emerald-500/20 focus-within:border-emerald-400">
            <Target className="w-4 h-4 text-emerald-400 shrink-0" />
            <input
              type="text"
              value={codeBuffer.projectGoal}
              onChange={(e) =>
                updateCodeBuffer((prev) => ({ ...prev, projectGoal: e.target.value }))
              }
              placeholder={`Objetivo do projeto "${activeSession.name}" (ex: painel web para preÃ§o do Bitcoin em tempo real)...`}
              className="w-full min-w-0 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
          </div>

          <div className="lg:col-span-5 min-w-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs">
            <div className="flex items-center gap-1.5 text-slate-400 truncate">
              <Link2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {codeBuffer.linkedFiles.length > 0
                  ? `${codeBuffer.linkedFiles.length} arquivo(s) na memÃ³ria da sessÃ£o`
                  : 'Nenhum arquivo de referÃªncia fixado'}
              </span>
            </div>
            {(chatMessages.length > 0 || codeBuffer.history.length > 0 || codeBuffer.projectGoal || codeBuffer.linkedFiles.length > 0) && (
              <button
                type="button"
                onClick={handleResetProjectContext}
                className="text-slate-400 hover:text-slate-200 flex items-center gap-1 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpar Chat</span>
              </button>
            )}
          </div>
        </div>

        {codeBuffer.linkedFiles.length > 0 && (
          <div className="flex flex-wrap gap-2 text-xs">
            {codeBuffer.linkedFiles.map((lf) => (
              <span
                key={lf.path}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#05080C] border border-emerald-500/20 font-mono text-[11px] text-slate-300"
              >
                <button
                  type="button"
                  onClick={() => void handleOpenFile(lf.path)}
                  className="truncate max-w-[220px] hover:text-emerald-300"
                  title={`Abrir ${lf.path}`}
                >
                  {lf.path}
                </button>
                <button
                  type="button"
                  aria-label={`Remover ${lf.path}`}
                  onClick={() => handleRemoveLinkedFile(lf.path)}
                  className="text-slate-500 hover:text-red-400"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        {!hasNvidiaKey && (
          <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-200 flex items-center justify-between gap-2">
            <span>Configure sua chave NVIDIA API na aba Hospedeiro para usar o Engenheiro IA.</span>
            <button
              type="button"
              onClick={() => onNavigateTab('host')}
              className="px-3 py-1.5 rounded bg-amber-500 text-slate-950 font-semibold shrink-0"
            >
              Configurar
            </button>
          </div>
        )}

        {/* Interactive Chat Conversation History */}
        <div className="rounded-xl border border-emerald-500/20 bg-[#05080C] flex flex-col">
          <div className="p-3.5 max-h-[300px] min-h-[140px] overflow-y-auto space-y-3">
            {chatMessages.length === 0 && !chatStreaming ? (
              <div className="py-2">
                <p className="text-xs text-slate-400 leading-relaxed">
                  Converse como faria com um engenheiro sÃªnior em portuguÃªs. Posso planejar a arquitetura com vocÃª, pesquisar APIs/fÃ³runs/GitHub na web, criar subpastas em <span className="font-mono text-emerald-300">{activeWorkspaceRoot}</span> ou usar <span className="font-mono text-emerald-300">&gt;_ SugestÃµes</span> acima da barra.
                </p>
              </div>
            ) : (
              chatMessages.map((msg) => {
                const displayContent =
                  msg.role === 'assistant'
                    ? extractNextStepSuggestions(msg.content).cleanText
                    : msg.content;
                const timeStr = new Date(msg.timestamp).toLocaleTimeString('pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                });
                return (
                  <div
                    key={msg.id}
                    className={`rounded-lg px-3.5 py-2.5 text-xs leading-relaxed border-l-2 ${
                      msg.role === 'user'
                        ? 'bg-emerald-500/10 border border-emerald-500/25 border-l-emerald-400 text-emerald-50 ml-4 sm:ml-10'
                        : 'bg-[#080D12]/95 border border-emerald-500/15 border-l-emerald-500/50 text-slate-200 mr-2 sm:mr-6'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5 font-mono text-[10px]">
                      <span className={msg.role === 'user' ? 'text-emerald-300' : 'text-slate-400'}>
                        {msg.role === 'user'
                          ? `VOCÃŠ // ${timeStr}`
                          : `A30_DEV // ${(msg.model || 'NIM').split('/').pop()} Â· ${timeStr}`}
                      </span>
                      <div className="flex items-center gap-2">
                        {msg.role === 'assistant' && msg.cacheHit && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[9px] text-emerald-300">
                            CACHE
                          </span>
                        )}
                        {msg.role === 'assistant' && Boolean(displayContent) && (
                          <SpeakMessageButton
                            isSpeaking={voice.speakingId === msg.id}
                            onClick={() => voice.speakMessage(msg.id, displayContent)}
                          />
                        )}
                      </div>
                    </div>

                    <div className="whitespace-pre-wrap break-words">{displayContent}</div>
                    <MessageAttachmentsList attachments={msg.attachments} />

                    {msg.toolSteps && msg.toolSteps.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-emerald-500/15 space-y-1">
                        {msg.toolSteps.map((step) => {
                          const open = Boolean(expandedTools[step.id]);
                          return (
                            <div
                              key={step.id}
                              className="rounded-md bg-[#05080C] border border-emerald-500/20 text-[11px]"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedTools((prev) => ({
                                    ...prev,
                                    [step.id]: !prev[step.id],
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left"
                              >
                                <span className="font-mono text-emerald-300 truncate">
                                  [EXEC] {step.name}
                                  {typeof step.args?.caminho === 'string'
                                    ? ` (${step.args.caminho})`
                                    : typeof step.args?.query === 'string'
                                      ? ` ("${step.args.query}")`
                                      : ''}
                                </span>
                                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                                  {step.status === 'error' ? 'err' : 'ok'}
                                </span>
                              </button>
                              {open && (
                                <pre className="px-2.5 pb-2 text-[10px] font-mono text-slate-400 whitespace-pre-wrap break-all max-h-40 overflow-auto">
                                  {step.output || JSON.stringify(step.args, null, 2)}
                                </pre>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {chatStreaming && (
              <div className="p-3 rounded-lg bg-[#080D12] border border-emerald-500/30 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2 text-emerald-300 font-mono">
                  <span className="flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>{liveStatus || 'Trabalhando no workspace...'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => chatAbortRef.current?.abort()}
                    className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 text-[11px] flex items-center gap-1"
                  >
                    <Square className="w-3 h-3" />
                    <span>PARAR</span>
                  </button>
                </div>
                {liveToolSteps.length > 0 && (
                  <div className="space-y-1">
                    {liveToolSteps.map((st) => (
                      <div
                        key={st.id}
                        className="px-2 py-1 rounded bg-[#05080C] border border-emerald-500/20 font-mono text-[11px] text-slate-300 flex items-center justify-between"
                      >
                        <span className="truncate">
                          [EXEC] {st.name}
                          {typeof st.args?.caminho === 'string'
                            ? ` â†’ ${st.args.caminho}`
                            : typeof st.args?.query === 'string'
                              ? ` â†’ "${st.args.query}"`
                              : ''}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {st.status === 'running' ? 'running...' : st.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {liveStreamingText && (
                  <div className="p-2.5 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                    {liveStreamingText}
                  </div>
                )}
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Chat & Direct Codegen Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendChat();
            }}
            className="p-3 border-t border-emerald-500/15 bg-[#05080C] rounded-b-xl space-y-2"
          >
            {isDragging && (
              <div className="px-3 py-2 rounded-lg border border-dashed border-emerald-400 bg-emerald-500/10 text-[11px] font-mono text-emerald-300 text-center">
                Solte prints, diagramas, cÃ³digo ou logs para o Engenheiro IA analisar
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
                contextLabel={activeSession.name}
                suggestions={dynamicNextSteps}
                disabled={chatStreaming || generating}
                onSelectPrompt={(stepText) => void handleSendChat(stepText)}
              />
              <span className="font-mono text-[10px] text-emerald-400/70 hidden sm:inline truncate">
                {codeBuffer.filePath}
              </span>
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <AttachFileButton
                  onFilesSelected={(files) => void handleAddFiles(files)}
                  disabled={chatStreaming || generating}
                  isProcessing={attProcessing}
                />
                <input
                  type="text"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onPaste={handlePaste}
                  placeholder="Converse com o Engenheiro IA, cole prints (Ctrl+V) ou envie arquivos de referÃªncia..."
                  className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-lg bg-[#080D12] border border-emerald-500/25 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <MicSendButton
                  isRecording={voice.isRecording}
                  isTranscribing={voice.isTranscribing}
                  disabled={chatStreaming || generating || !hasNvidiaKey}
                  onClick={() => voice.toggleRecording((spoken) => void handleSendChat(spoken))}
                />
                <button
                  type="submit"
                  disabled={chatStreaming || generating || (!prompt.trim() && pendingAttachments.length === 0)}
                  className="flex-1 sm:flex-initial min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-mono font-semibold flex items-center justify-center gap-2 whitespace-nowrap shadow-[0_0_14px_rgba(16,185,129,0.22)]"
                >
                  <Send className="w-4 h-4" />
                  <span>{chatStreaming ? 'EXEC...' : 'ENVIAR'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleQuickCodegen(false)}
                  disabled={generating || chatStreaming || !prompt.trim()}
                  title="Gera ou refina apenas o arquivo aberto no editor em 1 chamada rÃ¡pida"
                  className="min-h-[44px] px-3 rounded-lg border border-emerald-500/25 bg-[#080D12] hover:border-emerald-400/50 disabled:opacity-40 text-emerald-200 text-xs font-mono font-medium flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{generating ? 'GERANDO...' : 'NO_EDITOR'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>

        {(explanation || codeBuffer.architectureNotes) && lastCacheHit && (
          <div className="px-3 py-2 rounded-lg bg-[#05080C] border border-emerald-500/20 font-mono text-xs text-emerald-300">
            CACHE LOCAL NVIDIA ativo na Ãºltima resposta.
          </div>
        )}
      </section>

      {/* Main Split: Workspace File Tree + Editor & Preview/Console */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Host Workspace Explorer */}
        <aside className="lg:col-span-3 min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 flex flex-col max-h-[760px] divide-y divide-emerald-500/15">
          <div className="p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-emerald-400" />
                <span>Explorer do Workspace</span>
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="Novo arquivo"
                  onClick={() => {
                    setShowNewItemForm((v) => (v === 'file' ? null : 'file'));
                    setNewItemPath('');
                  }}
                  className="min-h-[32px] min-w-[32px] rounded border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-slate-300 flex items-center justify-center"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Nova pasta"
                  onClick={() => {
                    setShowNewItemForm((v) => (v === 'folder' ? null : 'folder'));
                    setNewItemPath('');
                  }}
                  className="min-h-[32px] min-w-[32px] rounded border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-slate-300 flex items-center justify-center"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleLoadFiles()}
                  disabled={(codeEngine !== 'opencode' && !hostStatus.online) || loadingFiles}
                  className="min-h-[32px] px-2 rounded border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 disabled:opacity-40 text-xs text-slate-300 flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={browsePath}
                onChange={(e) => setBrowsePath(e.target.value)}
                className="flex-1 min-w-0 min-h-[36px] px-2.5 rounded-md bg-[#05080C] border border-emerald-500/20 font-mono text-[11px] text-slate-200 focus:outline-none focus:border-emerald-400"
              />
              {browsePath !== activeWorkspaceRoot && (
                <button
                  type="button"
                  onClick={() => {
                    setBrowsePath(activeWorkspaceRoot);
                    void handleLoadFiles(activeWorkspaceRoot);
                  }}
                  className="min-h-[36px] px-2 rounded-md border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-[10px] text-emerald-300 shrink-0"
                >
                  Raiz
                </button>
              )}
            </div>

            {showNewItemForm && (
              <form onSubmit={handleCreateWorkspaceItem} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newItemPath}
                  onChange={(e) => setNewItemPath(e.target.value)}
                  placeholder={
                    showNewItemForm === 'folder'
                      ? 'Ex: src/components'
                      : 'Ex: index.html ou src/app.py'
                  }
                  autoFocus
                  className="flex-1 min-w-0 min-h-[34px] px-2 rounded bg-[#05080C] border border-emerald-500/40 font-mono text-[11px] text-slate-100 focus:outline-none focus:border-emerald-400"
                />
                <button
                  type="submit"
                  className="min-h-[34px] px-2.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                >
                  Criar
                </button>
              </form>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-emerald-500/15 min-h-[220px]">
            {hostFiles.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">
                {codeEngine === 'opencode'
                  ? 'Workspace OpenCode vazio. Os arquivos criados pelo modelo aparecerão aqui automaticamente.'
                  : hostStatus.online
                    ? 'Pasta do workspace ainda vazia. Peça ao Engenheiro IA para criar os arquivos e pastas do projeto.'
                    : 'Conecte o hospedeiro para navegar nos arquivos remotos.'}
              </div>
            ) : (
              hostFiles.map((item) => {
                const isSelected = item.caminho === codeBuffer.filePath;
                return (
                  <div
                    key={item.caminho}
                    style={{ paddingLeft: String(Math.min(Math.max(item.relativo.split('/').length - 1, 0), 8) * 12 + 10) + 'px' }}
                    className={`px-2.5 py-1.5 flex items-center justify-between gap-1.5 ${
                      isSelected ? 'bg-emerald-500/10' : 'hover:bg-emerald-500/5'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (item.tipo === 'file') {
                          void handleOpenFile(item.caminho);
                        } else {
                          setBrowsePath(item.caminho);
                          void handleLoadFiles(item.caminho);
                        }
                      }}
                      className="flex-1 min-w-0 min-h-[34px] flex items-center gap-2 text-left text-xs text-slate-300"
                    >
                      {item.tipo === 'dir' ? (
                        <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      ) : (
                        <FileCode className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )}
                      <span className="truncate font-mono text-[11px]">{item.relativo}</span>
                    </button>
                    {item.tipo === 'file' && (
                      <button
                        type="button"
                        title="Fixar arquivo no contexto do Engenheiro IA"
                        onClick={() => void handlePinContextFile(item.caminho)}
                        className="min-h-[30px] min-w-[30px] rounded border border-emerald-500/20 hover:border-emerald-500/40 text-slate-400 hover:text-emerald-300 flex items-center justify-center shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Code Editor, Preview Web & Console */}
        <section className="lg:col-span-9 min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 flex flex-col overflow-hidden">
          {/* File Path & Action Bar */}
          <div className="p-3 border-b border-emerald-500/15 bg-[#05080C] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 flex-1 min-w-0 w-full sm:w-auto">
              <Code2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <input
                type="text"
                value={codeBuffer.filePath}
                onChange={(e) =>
                  updateCodeBuffer((prev) => ({ ...prev, filePath: e.target.value }))
                }
                className="flex-1 min-w-0 min-h-[40px] px-3 rounded-lg bg-[#04070A] border border-emerald-500/20 font-mono text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
              />
              <select
                aria-label="Linguagem ativa do editor"
                value={codeBuffer.language}
                onChange={(e) =>
                  updateCodeBuffer((prev) => ({
                    ...prev,
                    language: e.target.value as CodeBuffer['language'],
                  }))
                }
                className="min-h-[40px] max-w-full min-w-0 px-2.5 rounded-lg bg-[#04070A] border border-emerald-500/20 text-xs text-slate-200 focus:outline-none focus:border-emerald-400"
              >
                <option value="html">HTML</option>
                <option value="css">CSS</option>
                <option value="python">Python</option>
                <option value="javascript">JavaScript</option>
                <option value="typescript">TypeScript</option>
                <option value="bash">Bash</option>
                <option value="go">Go</option>
                <option value="sql">SQL</option>
                <option value="json">JSON</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {hasAnyHtmlInWorkspace && (
                <button
                  type="button"
                  onClick={() => void handleOpenPreview()}
                  className={`min-h-[40px] px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${
                    consoleTab === 'preview'
                      ? 'bg-sky-500/20 border-sky-500/40 text-sky-200'
                      : 'bg-[#04070A] border-emerald-500/20 hover:bg-emerald-500/10 text-sky-300'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview HTML</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCopy}
                className="min-h-[40px] px-3 rounded-lg border border-emerald-500/20 bg-[#04070A] hover:bg-emerald-500/10 text-xs text-slate-200 flex items-center gap-1.5"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copiado' : 'Copiar'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="min-h-[40px] px-3 rounded-lg border border-emerald-500/20 bg-[#04070A] hover:bg-emerald-500/10 text-xs text-slate-200 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSaveToHost()}
                disabled={(codeEngine !== 'opencode' && !hostStatus.online) || saving}
                className="min-h-[40px] px-3 rounded-lg border border-emerald-500/20 bg-[#04070A] hover:bg-emerald-500/10 disabled:opacity-40 text-xs text-slate-200 flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Salvando...' : 'Salvar'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRunOnHost()}
                disabled={!hostStatus.online || running}
                className="min-h-[40px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{running ? 'Executando...' : 'Executar'}</span>
              </button>
            </div>
          </div>

          {statusMessage && (
            <div className="px-4 py-2 bg-[#05080C] border-b border-emerald-500/15 text-xs text-slate-300">
              {statusMessage}
            </div>
          )}

          {lastHealNotice && (
            <div
              className={`px-4 py-3 border-b text-xs space-y-1.5 ${
                lastHealNotice.healed
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    {lastHealNotice.healed
                      ? 'A30SelfHealingEngine aplicou correÃ§Ã£o automÃ¡tica no hospedeiro'
                      : 'A30SelfHealingEngine detectou falha e preparou diagnÃ³stico'}
                  </span>
                </div>
                {!lastHealNotice.healed && lastHealNotice.patchedCode && (
                  <button
                    type="button"
                    onClick={handleApplySuggestedPatch}
                    className="px-2.5 py-1 rounded bg-amber-500 text-slate-950 font-semibold text-[11px]"
                  >
                    Aplicar CorreÃ§Ã£o Sugerida
                  </button>
                )}
              </div>
              {lastHealNotice.diagnosis && (
                <p className="text-[11px] opacity-90">{lastHealNotice.diagnosis}</p>
              )}
              {lastHealNotice.installedDeps.length > 0 && (
                <div className="text-[11px] font-mono">
                  Bibliotecas instaladas: {lastHealNotice.installedDeps.join(', ')}
                </div>
              )}
              {lastHealNotice.actions.length > 0 && (
                <ul className="text-[11px] list-disc list-inside space-y-0.5 opacity-90">
                  {lastHealNotice.actions.map((act, i) => (
                    <li key={i}>{act}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Editor Area with Line Numbers */}
          <div className="flex bg-[#04070A] min-h-[320px] max-h-[420px] overflow-auto">
            <div
              aria-hidden="true"
              className="py-3 px-3 text-right font-mono text-xs leading-6 text-slate-600 select-none border-r border-emerald-500/15 bg-[#05080C]"
            >
              {Array.from({ length: lineCount }, (_, i) => (
                <div key={i}>{i + 1}</div>
              ))}
            </div>
            <textarea
              value={codeBuffer.content}
              onChange={(e) =>
                updateCodeBuffer((prev) => ({ ...prev, content: e.target.value }))
              }
              spellCheck={false}
              className="flex-1 p-3 bg-transparent font-mono text-xs leading-6 text-slate-100 focus:outline-none resize-none min-h-[320px]"
            />
          </div>

          {/* Lower Console: Terminal, Output & Option 3 Visual HTML Preview + Local Web Server */}
          <div className="border-t border-emerald-500/15 bg-[#05080C] flex flex-col">
            <div className="px-3 py-2 border-b border-emerald-500/15 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#04070A] border border-emerald-500/20 max-w-full">
                <button
                  type="button"
                  onClick={() => setConsoleTab('terminal')}
                  className={`min-h-[34px] px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    consoleTab === 'terminal'
                      ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Terminal ({terminalLog.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConsoleTab('output')}
                  className={`min-h-[34px] px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    consoleTab === 'output'
                      ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>
                    SaÃ­da
                    {codeBuffer.lastRunError ? ' (Erro)' : ''}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpenPreview()}
                  className={`min-h-[34px] px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    consoleTab === 'preview'
                      ? 'bg-sky-600/25 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5 text-sky-400" />
                  <span>Preview Web</span>
                </button>
              </div>

              {consoleTab === 'terminal' && terminalLog.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    updateActiveSession((s) => ({ ...s, terminalLog: [] }))
                  }
                  className="text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Limpar Terminal</span>
                </button>
              )}

              {consoleTab === 'output' && codeBuffer.lastRunError && (
                <button
                  type="button"
                  onClick={() => void handleQuickCodegen(true)}
                  disabled={generating}
                  className="min-h-[34px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>{generating ? 'Corrigindo...' : 'Auto-Cura com IA'}</span>
                </button>
              )}
            </div>

            {consoleTab === 'preview' ? (
              <div className="flex flex-col bg-[#04070A]">
                <div className="px-3.5 py-2.5 border-b border-emerald-500/15 flex flex-wrap items-center justify-between gap-2 text-xs bg-[#05080C]">
                  <div className="flex items-center gap-2 text-slate-300">
                    <Globe className="w-4 h-4 text-sky-400 shrink-0" />
                    <span className="font-mono truncate max-w-[260px]">
                      {htmlPreviewSource?.path || 'Nenhum arquivo .html selecionado'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void hydratePreviewAssets()}
                      className="min-h-[32px] px-2.5 rounded-md border border-emerald-500/20 bg-[#04070A] hover:bg-emerald-500/10 text-[11px] text-slate-200 flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Atualizar Preview</span>
                    </button>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        value={previewPort}
                        onChange={(e) => setPreviewPort(e.target.value)}
                        aria-label="Porta do servidor web local"
                        className="w-16 min-h-[32px] px-2 rounded-md bg-[#04070A] border border-emerald-500/20 font-mono text-[11px] text-slate-200 focus:outline-none focus:border-emerald-400"
                      />
                      <button
                        type="button"
                        onClick={() => void handleStartLocalWebServer()}
                        disabled={!hostStatus.online || startingServer}
                        className="min-h-[32px] px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Server className="w-3 h-3" />
                        <span>{startingServer ? 'Subindo...' : 'Subir Servidor'}</span>
                      </button>
                    </div>
                    {activeSession.previewServerUrl && (
                      <button
                        type="button"
                        onClick={() => void handleOpenPreviewInBrowserTab()}
                        className="min-h-[32px] px-2.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Globe className="w-3 h-3" />
                        <span>Abrir no Navegador IA</span>
                      </button>
                    )}
                  </div>
                </div>
                <iframe
                  key={`${activeSession.id}-${htmlPreviewSource?.path || 'empty'}-${previewRefreshNonce}`}
                  title={`Preview Web A30 - ${activeSession.name}`}
                  srcDoc={assembledPreviewHtml}
                  sandbox="allow-scripts allow-forms"
                  className="w-full h-[460px] bg-white"
                />
              </div>
            ) : consoleTab === 'terminal' ? (
              <div className="flex flex-col">
                <div className="p-3.5 space-y-2.5 font-mono text-xs bg-[#04070A] max-h-56 min-h-[150px] overflow-y-auto">
                  {terminalLog.length === 0 ? (
                    <div className="text-slate-500 py-5 text-center font-sans text-xs">
                      Terminal da sessÃ£o "{activeSession.name}": rode comandos no Termux, Root (su) ou Background. Se algum script falhar e Auto-Cura estiver ligada, o sistema diagnostica e corrige automaticamente.
                    </div>
                  ) : (
                    terminalLog.map((entry, idx) => (
                      <div key={idx} className="space-y-1 pb-2.5 border-b border-emerald-500/15 last:border-0">
                        <div className="flex items-center justify-between gap-2 text-emerald-400">
                          <span className="truncate">
                            [{entry.mode.toUpperCase()}] $ {entry.cmd}
                          </span>
                          <span className="text-slate-500 shrink-0 tabular-nums">
                            {new Date(entry.ts).toLocaleTimeString('pt-BR')}
                          </span>
                        </div>
                        <pre className="whitespace-pre-wrap break-words text-slate-200 leading-relaxed">
                          {entry.output}
                        </pre>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleRunTerminal} className="p-3 border-t border-emerald-500/15 space-y-2 bg-[#05080C]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['normal', 'root', 'async'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setCmdMode(m)}
                        className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                          cmdMode === m
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : 'bg-[#04070A] border-emerald-500/20 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {m === 'normal' ? 'Termux' : m === 'root' ? 'Root (su)' : 'Background'}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={cmdInput}
                      onChange={(e) => setCmdInput(e.target.value)}
                      placeholder={`ls -la ${activeWorkspaceRoot}`}
                      className="flex-1 min-w-0 min-h-[42px] px-3 py-2 rounded-lg bg-[#04070A] border border-emerald-500/25 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                    />
                    <button
                      type="submit"
                      disabled={cmdRunning || !cmdInput.trim() || !hostStatus.online}
                      className="min-h-[42px] px-3.5 rounded-lg bg-slate-100 hover:bg-white disabled:opacity-40 text-slate-950 text-xs font-semibold flex items-center gap-1.5 shrink-0"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{cmdRunning ? 'Rodando...' : 'Rodar'}</span>
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              <div className="p-3.5 min-h-[150px] max-h-60 overflow-y-auto bg-[#04070A]">
                {codeBuffer.lastRunOutput === undefined ? (
                  <p className="text-xs text-slate-500 py-5 text-center">
                    Clique em "Executar" acima para rodar o arquivo desta sessÃ£o no celular hospedeiro e visualizar a saÃ­da aqui.
                  </p>
                ) : (
                  <pre className="font-mono text-xs text-slate-200 whitespace-pre-wrap break-words">
                    {codeBuffer.lastRunOutput}
                  </pre>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
