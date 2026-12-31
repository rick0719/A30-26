import type {
  A30InteractionLogEntry,
  A30ProjectDecision,
  A30ProjectMemory,
  A30Skill,
  AgentScope,
  BrowserFrame,
  BrowserStudyExtract,
  BrowserViewMode,
  ChatAttachment,
  ChatMessage,
  CodeSessionRecord,
  CodeTerminalEntry,
  ConnectorAiSummary,
  ConnectorChatToolTrace,
  ConnectorMessage,
  ContactDossierRecord,
  CriticalErrorLessonRecord,
  CriticalErrorSeverity,
  CustomConnectorRecord,
  DashboardMemoryState,
  EpisodicMemoryHit,
  FileBackupSnapshot,
  GeminiLiveVoiceOption,
  GithubBranchItem,
  GithubCommitItem,
  GithubFileContent,
  GithubOAuthStatus,
  GithubRepoItem,
  GithubTreeEntry,
  GoogleWorkspaceOverview,
  HostBatchKillResponse,
  HostProcessListResponse,
  HostStatus,
  HostTelegramConfigStatus,
  HostTelemetry,
  MemoryFactCategory,
  MemoryFactRecord,
  NvidiaCacheStats,
  PendingApprovalDraft,
  ScheduledTaskAction,
  ScheduledTaskRecord,
  ScheduledTaskTrigger,
  SchedulerAlertEvent,
  ServerFullContextReport,
  SessionStatus,
  Signal9AutopsyResponse,
  Signal9ShieldResponse,
  SmartNavigateResult,
  TabDispatchOrder,
  TelegramConnectorStatus,
  TorBrowserStatus,
  UnifiedMemorySnapshot,
  WhatsAppAutoRule,
  WhatsAppConnectorStatus,
  WhatsAppRealtimeEvent,
} from '../types/a30';
import type { HostLogDiagnosisReport } from './hostDiagnosis';
import type {
  ExecutionErrorDetection,
  HostLogSandboxHealProposal,
  SelfHealingProposal,
  StagedHealPipelineResult,
  StagedProgressEvent,
} from './selfHealing';
import { getGmailAccessToken } from './gmailAuth';

export interface CodeGraphPreview {
  ok: boolean;
  nodes: Array<{ id: string; label: string; file: string; location: string; community: number | string | null; callable: boolean }>;
  edges: Array<{ source: string; target: string; relation: string; confidence: string }>;
  totalNodes: number;
  totalEdges: number;
  truncated: boolean;
}

export interface SelfHealReport {
  detected: boolean;
  healedAutomatically: boolean;
  appliedActions: string[];
  installedDeps: string[];
  targetFilePath?: string;
  patchedCode?: string;
  initialOutput?: string;
  proposal?: SelfHealingProposal | null;
}

let inMemorySessionToken = '';
const sessionTokenListeners = new Set<(token: string) => void>();

export function setSessionToken(token: string) {
  if (inMemorySessionToken === token) return;
  inMemorySessionToken = token;
  for (const listener of sessionTokenListeners) {
    try {
      listener(token);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function getSessionToken(): string {
  return inMemorySessionToken;
}

export function subscribeSessionToken(listener: (token: string) => void): () => void {
  sessionTokenListeners.add(listener);
  return () => {
    sessionTokenListeners.delete(listener);
  };
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'A30Command',
    ...extra,
  };
  if (inMemorySessionToken) {
    headers['Authorization'] = `Bearer ${inMemorySessionToken}`;
  }
  return headers;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: authHeaders(options?.headers as Record<string, string> | undefined),
  });
  const raw = await res.text();
  let data: (T & { error?: string }) | null = null;
  if (raw) {
    try {
      data = JSON.parse(raw) as T & { error?: string };
    } catch {
      const looksHtml = /^\s*</.test(raw);
      if (looksHtml) {
        throw new Error(
          `O servidor retornou HTML em vez de JSON (HTTP ${res.status} em ${url}). Isso costuma ocorrer por timeout do proxy (>30s) ou servidor reiniciando — tente novamente.`
        );
      }
      throw new Error(
        `Resposta inválida do servidor (HTTP ${res.status}): ${raw.slice(0, 180)}`
      );
    }
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Erro HTTP ${res.status}`) as Error & {
      status?: number;
      data?: unknown;
    };
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return (data ?? ({} as T));
}

async function readNdjsonStream<T extends Record<string, unknown>>(
  url: string,
  payload: unknown,
  onEvent: (event: T) => void,
  signal?: AbortSignal
): Promise<void> {
  const resp = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(),
    body: JSON.stringify(payload),
    signal,
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    let errMsg = `Erro HTTP ${resp.status}`;
    try {
      const errData = JSON.parse(errText) as { error?: string };
      if (errData?.error) errMsg = errData.error;
    } catch {
      if (/^\s*</.test(errText)) {
        errMsg = `O servidor retornou HTML (HTTP ${resp.status}) em vez de JSON.`;
      } else if (errText.trim()) {
        errMsg = `${errMsg}: ${errText.slice(0, 160)}`;
      }
    }
    throw new Error(errMsg);
  }

  if (!resp.body) {
    throw new Error('Stream NDJSON indisponível.');
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchLine = (rawLine: string) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed) as T;
      onEvent(parsed);
    } catch {
      // ignore malformed NDJSON chunk
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      if (buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          dispatchLine(line);
        }
      }
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      dispatchLine(line);
    }
  }
}

export function getWsUrl(): string {
  if (typeof window === 'undefined' || !inMemorySessionToken) return '';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/a30?session=${encodeURIComponent(inMemorySessionToken)}`;
}

export const api = {
  getPolicyGateConfig: () =>
    requestJson<{ ok: boolean; config: Record<string, unknown>; updatedAt?: number }>('/api/policy-gate/config'),

  savePolicyGateConfig: (config: Record<string, unknown>) =>
    requestJson<{ ok: boolean; config: Record<string, unknown>; updatedAt: number }>('/api/policy-gate/config', {
      method: 'PUT',
      body: JSON.stringify({ config }),
    }),

  resetPolicyGateConfig: () =>
    requestJson<{ ok: boolean; config: Record<string, unknown> }>('/api/policy-gate/config/reset', {
      method: 'POST',
      body: JSON.stringify({}),
    }),


  getSessionStatus: async () => {
    const res = await requestJson<SessionStatus & { sessionToken?: string }>('/api/session/status');
    if (res.sessionToken) {
      setSessionToken(res.sessionToken);
    }
    return res as SessionStatus;
  },

  configureSession: async (payload: {
    hostUrl?: string;
    hostToken?: string;
    nvidiaApiKey?: string;
    coarenaApiKey?: string;
    vncUrl?: string;
  }) => {
    const res = await requestJson<{ sessionToken: string; status: SessionStatus }>(
      '/api/session/configure',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    if (res.sessionToken) {
      setSessionToken(res.sessionToken);
    }
    return res.status;
  },

  clearSession: async () => {
    await requestJson('/api/session/clear', { method: 'POST' });
    setSessionToken('');
  },

  getHostStatus: () => requestJson<HostStatus>('/api/host/status'),

  getCodeGraphStatus: () => requestJson<{
    ok: boolean; ready: boolean; graphExists?: boolean; reportExists?: boolean;
    graphBytes?: number; updatedAt?: string | null; nodeCount?: number | null;
    edgeCount?: number | null; mode?: string; readOnlyQueries?: boolean;
  }>('/api/code-graph/status'),

  getCodeGraphPreview: (limit = 140) =>
    requestJson<CodeGraphPreview>(`/api/code-graph/preview?limit=${encodeURIComponent(String(limit))}`),

  queryCodeGraph: (question: string) =>
    requestJson<{ ok: boolean; answer: string }>('/api/code-graph/query', {
      method: 'POST', body: JSON.stringify({ question }),
    }),

  getCodeGraphImpact: (target: string) =>
    requestJson<{ ok: boolean; target: string; impact: string }>('/api/code-graph/impact', {
      method: 'POST', body: JSON.stringify({ target }),
    }),

  getCodeGraphCycles: () => requestJson<{ ok: boolean; cycles: string }>('/api/code-graph/cycles'),

  getHostTelemetry: () =>
    requestJson<{ status: string; telemetria: HostTelemetry }>('/api/host/telemetria'),

  executeHostCommand: (
    comando: string,
    modo: 'normal' | 'root' | 'async',
    options?: {
      autoHeal?: boolean;
      context?: {
        projectGoal?: string;
        filePath?: string;
        code?: string;
        language?: string;
        model?: string;
      };
    }
  ) =>
    requestJson<{
      status?: string;
      saida?: string;
      job_id?: string;
      selfHealReport?: SelfHealReport;
    }>('/api/host/executar', {
      method: 'POST',
      body: JSON.stringify({
        comando,
        modo,
        ...(options?.autoHeal !== undefined ? { autoHeal: options.autoHeal } : {}),
        ...(options?.context ? { context: options.context } : {}),
      }),
    }),

  getCodeSessions: () =>
    requestJson<{
      sessions: CodeSessionRecord[];
      activeSessionId: string;
      syncedFromHost: boolean;
    }>('/api/code/sessions'),

  saveCodeSessions: (sessions: CodeSessionRecord[], activeSessionId: string) =>
    requestJson<{
      ok: boolean;
      sessions: CodeSessionRecord[];
      activeSessionId: string;
      syncedToHost: boolean;
    }>('/api/code/sessions', {
      method: 'POST',
      body: JSON.stringify({ sessions, activeSessionId }),
    }),

  runCodeOnHost: (payload: {
    filePath: string;
    language: string;
    content: string;
    projectGoal?: string;
    linkedFiles?: Array<{ path: string; content: string }>;
    terminalHistory?: CodeTerminalEntry[];
    model?: string;
    autoHeal?: boolean;
  }) =>
    requestJson<{
      output: string;
      initialOutput?: string;
      hasError: boolean;
      autoHealed: boolean;
      appliedActions: string[];
      installedDeps: string[];
      patchedCode?: string;
      targetFilePath?: string;
      proposal?: SelfHealingProposal | null;
    }>('/api/code/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getJobStatus: (job_id: string) =>
    requestJson<{
      status?: string;
      job_status?: string;
      saida?: string;
      exit_code?: number;
      tentativas?: number;
    }>('/api/host/job', {
      method: 'POST',
      body: JSON.stringify({ job_id }),
    }),

  listHostJobs: (status = '', limite = 30) =>
    requestJson<{
      status?: string;
      total?: number;
      jobs?: Array<{
        id: string;
        comando: string;
        tipo?: 'normal' | 'root';
        status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
        saida?: string;
        created_at?: number;
        started_at?: number;
        finished_at?: number;
        exit_code?: number;
        tentativas?: number;
      }>;
    }>(`/api/host/jobs?status=${encodeURIComponent(status)}&limite=${limite}`),

  cancelHostJob: (job_id: string) =>
    requestJson<{ status?: string; saida?: string; job_id?: string }>('/api/host/jobs/cancelar', {
      method: 'POST',
      body: JSON.stringify({ job_id }),
    }),

  retryHostJob: (job_id: string) =>
    requestJson<{ status?: string; job_id?: string; saida?: string }>('/api/host/jobs/repetir', {
      method: 'POST',
      body: JSON.stringify({ job_id }),
    }),

  cleanHostJobs: (dias = 7) =>
    requestJson<{ status?: string; removidos?: number }>(`/api/host/jobs/limpar?dias=${dias}`, {
      method: 'POST',
      body: '{}',
    }),

  listHostFiles: (caminho = '~/agente_a30', max_profundidade = 2) =>
    requestJson<{
      itens?: Array<{ tipo: 'dir' | 'file'; caminho: string; relativo: string }>;
      fallbackSaida?: string;
    }>('/api/host/estrutura', {
      method: 'POST',
      body: JSON.stringify({ caminho, max_profundidade }),
    }),

  readHostFile: (caminho: string) =>
    requestJson<{ status?: string; conteudo?: string; saida?: string }>('/api/host/arquivo/ler', {
      method: 'POST',
      body: JSON.stringify({ caminho }),
    }),

  writeHostFile: (caminho: string, conteudo: string) =>
    requestJson<{ status?: string; saida?: string }>('/api/host/arquivo/escrever', {
      method: 'POST',
      body: JSON.stringify({ caminho, conteudo }),
    }),

  writeHostFileBase64: (caminho: string, base64: string) =>
    requestJson<{ status?: string; saida?: string }>('/api/host/arquivo/base64', {
      method: 'POST',
      body: JSON.stringify({ caminho, base64 }),
    }),

  readAndroidScreen: () =>
    requestJson<{
      status?: string;
      conteudo?: Array<{ texto: string; classe: string; clickable: string; x: number; y: number }>;
      saida?: string;
    }>('/api/host/tela/ler', { method: 'POST', body: '{}' }),

  interactAndroidScreen: (payload: {
    acao: 'tap' | 'swipe' | 'texto' | 'keyevent' | 'abrir_app' | 'url';
    x?: number;
    y?: number;
    texto?: string;
    codigo?: number;
    duracao?: number;
  }) =>
    requestJson<{ status?: string; saida?: string }>('/api/host/tela/interagir', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  controlVnc: (action: 'start' | 'stop') =>
    requestJson<{ status?: string; saida?: string }>(`/api/host/vnc/${action}`, {
      method: 'POST',
      body: '{}',
    }),

  controlChroot: (action: 'start' | 'stop' | 'run') =>
    requestJson<{ status?: string; ativo?: boolean; saida?: string }>(`/api/host/chroot/${action}`, {
      method: 'POST',
      body: '{}',
    }),

  upgradeHostScript: () =>
    requestJson<{
      ok: boolean;
      restarted?: boolean;
      migratedTelegram?: boolean;
      files?: string[];
      message: string;
    }>('/api/host/upgrade', {
      method: 'POST',
      body: '{}',
    }),

  installShieldedStackScript: () =>
    requestJson<{ ok: boolean; message: string }>('/api/host/stack-script', {
      method: 'POST',
      body: '{}',
    }),

  getHostTelegramConfig: () =>
    requestJson<HostTelegramConfigStatus>('/api/host/telegram-config'),

  saveHostTelegramConfig: (payload: {
    botToken?: string;
    chatId?: string;
    tunnelsDefault?: '1' | '2';
    testSend?: boolean;
  }) =>
    requestJson<HostTelegramConfigStatus>('/api/host/telegram-config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSignal9Status: () => requestJson<Signal9AutopsyResponse>('/api/host/signal9/status'),

  applySignal9Shield: (limparRam = true) =>
    requestJson<Signal9ShieldResponse>('/api/host/signal9/blindar', {
      method: 'POST',
      body: JSON.stringify({ limparRam }),
    }),

  deployAppToHost: (payload?: {
    targetDir?: string;
    restartWebApp?: boolean;
    forceNpmInstall?: boolean;
    port?: number | 'auto';
  }) =>
    requestJson<{
      ok: boolean;
      targetDir: string;
      zipBytes: number;
      chunksSent: number;
      npmInstalled: boolean;
      restartedWebApp: boolean;
      activePort?: number;
      servingMode?: string;
      hasDist?: boolean;
      output: string;
      message: string;
    }>('/api/host/deploy-app', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  getHostProcesses: (limite = 80) =>
    requestJson<HostProcessListResponse>(`/api/host/processos?limite=${limite}`),

  killHostProcess: (payload: {
    pid: number;
    packageName?: string;
    signal?: 'KILL' | 'TERM';
    allowProtected?: boolean;
  }) =>
    requestJson<{
      status: string;
      saida: string;
      ram_total_mb?: number;
      ram_disponivel_mb?: number;
      ram_usada_pct?: number;
    }>('/api/host/processos/kill', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  killHostProcessesBatch: (payload: {
    targets: Array<{ pid: number; packageName?: string }>;
    signal?: 'KILL' | 'TERM';
  }) =>
    requestJson<HostBatchKillResponse>('/api/host/processos/kill-batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  setHostLeanMode: (modo: 'limpar_seguro' | 'pausar_gms' | 'restaurar_gms') =>
    requestJson<import('../types/a30').HostModoEnxutoResponse>('/api/host/processos/modo-enxuto', {
      method: 'POST',
      body: JSON.stringify({ modo }),
    }),

  getHostDiagnosis: () =>
    requestJson<{
      ok: boolean;
      report: HostLogDiagnosisReport;
      logTail?: string;
      hostFetchError?: string;
    }>('/api/host/diagnosis'),

  analyzeHostLog: (payload: { rawLog?: string; lastHttpError?: string; endpoint?: string }) =>
    requestJson<{
      ok: boolean;
      report: HostLogDiagnosisReport;
      logTail?: string;
      hostFetchError?: string;
    }>('/api/host/diagnosis', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  sandboxHealHostLog: (payload: {
    rawLog?: string;
    targetFilePath?: string;
    model?: string;
  }) =>
    requestJson<{
      ok: boolean;
      proposal: HostLogSandboxHealProposal;
    }>('/api/host/diagnosis/sandbox-heal', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  applyHostSandboxHeal: (payload: {
    targetFilePath: string;
    proposedCode: string;
    backupPath?: string;
    restartAfter?: boolean;
  }) =>
    requestJson<{
      ok: boolean;
      targetFilePath: string;
      backupPath: string;
      restarted: boolean;
      message: string;
    }>('/api/host/diagnosis/apply-heal', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  rotateHostServerLog: () =>
    requestJson<{
      ok: boolean;
      output: string;
    }>('/api/host/diagnosis/rotate-log', {
      method: 'POST',
      body: '{}',
    }),

  getHostBrowserFrame: (
    url?: string,
    torMode?: boolean,
    profile?: { profileId?: string; profileMode?: 'isolated' | 'shared' }
  ) =>
    requestJson<{
      frame?: BrowserFrame;
      upgradeRequired?: boolean;
      status?: string;
      saida?: string;
      error?: string;
    }>(
      '/api/host/browser/frame',
      {
        method: 'POST',
        body: JSON.stringify({
          ...(url ? { url } : {}),
          ...(torMode ? { torMode: true } : {}),
          ...(profile?.profileId ? { profileId: profile.profileId } : {}),
          ...(profile?.profileMode ? { profileMode: profile.profileMode } : {}),
        }),
      }
    ),

  sendHostBrowserAction: (payload: {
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
      | 'switch_profile'
      | 'extract_study'
      | 'execute'
      | 'back'
      | 'forward'
      | 'reload'
      | 'observe';
    url?: string;
    seletor?: string;
    x?: number;
    y?: number;
    texto?: string;
    submit?: boolean;
    deltaY?: number;
    codigo?: string;
    script?: string;
    largura?: number;
    altura?: number;
    indice?: number;
    torMode?: boolean;
    profileId?: string;
    profileMode?: 'isolated' | 'shared';
  }) =>
    requestJson<{
      frame?: BrowserFrame;
      pdf?: string;
      resultado?: unknown;
      upgradeRequired?: boolean;
      saida?: string;
      error?: string;
    }>('/api/host/browser/action', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetHostBrowser: (
    torMode?: boolean,
    profile?: { profileId?: string; profileMode?: 'isolated' | 'shared' }
  ) =>
    requestJson<{ status?: string; saida?: string; frame?: BrowserFrame }>('/api/host/browser/reset', {
      method: 'POST',
      body: JSON.stringify({
        ...(torMode ? { torMode: true } : {}),
        ...(profile?.profileId ? { profileId: profile.profileId } : {}),
        ...(profile?.profileMode ? { profileMode: profile.profileMode } : {}),
      }),
    }),

  getTorBrowserStatus: () => requestJson<TorBrowserStatus>('/api/host/browser/tor/status'),

  toggleTorBrowser: (enabled: boolean, startUrl?: string) =>
    requestJson<{ status: TorBrowserStatus; frame?: BrowserFrame; error?: string }>(
      '/api/host/browser/tor/toggle',
      {
        method: 'POST',
        body: JSON.stringify({ enabled, ...(startUrl ? { startUrl } : {}) }),
      }
    ),

  newTorIdentity: () =>
    requestJson<{ ok: boolean; torIp?: string; isTorConfirmed?: boolean }>('/api/host/browser/tor/new-identity', {
      method: 'POST',
      body: '{}',
    }),

  inspectPublicWeb: (url: string) =>
    requestJson<{ frame: BrowserFrame }>('/api/web/inspect', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  extractBrowserStudy: (payload: {
    profileId?: string;
    profileMode?: 'isolated' | 'shared';
    torMode?: boolean;
  }) =>
    requestJson<{ ok: boolean; study?: BrowserStudyExtract; error?: string }>(
      '/api/host/browser/study/extract',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  extractStudyPdfText: (payload: {
    url: string;
    profileId?: string;
    profileMode?: 'isolated' | 'shared';
  }) =>
    requestJson<{ ok: boolean; title?: string; text?: string; pages?: number; error?: string }>(
      '/api/host/browser/study/pdf-text',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  transcribeStudyVideo: (payload: { videoUrl: string; title?: string }) =>
    requestJson<{
      ok: boolean;
      transcript?: string;
      source?: string;
      note?: string;
      error?: string;
    }>('/api/host/browser/study/transcribe-video', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  smartNavigateBrowser: (payload: {
    query: string;
    model?: string;
    torMode?: boolean;
    hybridFallback?: boolean;
    viewMode?: BrowserViewMode;
    profileId?: string;
    profileMode?: 'isolated' | 'shared';
    currentUrl?: string;
    currentTitle?: string;
    currentTextSnippet?: string;
    currentElements?: Array<{
      index: number;
      tag: string;
      text: string;
      href?: string;
      selector: string;
    }>;
    conversationGoal?: string;
    recentMessages?: Array<{ role: string; content: string }>;
  }) =>
    requestJson<SmartNavigateResult>('/api/browser/smart-navigate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateCode: (payload: {
    prompt: string;
    language: string;
    template: string;
    filePath: string;
    projectGoal: string;
    currentCode: string;
    linkedFiles?: Array<{ path: string; content: string }>;
    history?: Array<{ role: string; text: string; language?: string }>;
    terminalHistory?: CodeTerminalEntry[];
    hostFilesList?: string[];
    hostRuntimes?: Record<string, boolean | string>;
    errorOutput?: string;
    model: string;
    bypassCache?: boolean;
  }) =>
    requestJson<{
      code: string;
      explanation: string;
      chosenLanguage: string;
      suggestedPath: string;
      architectureNotes?: string;
      model: string;
      cacheHit?: boolean;
    }>('/api/ai/codegen', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getProjectMemory: () => requestJson<{ memory: A30ProjectMemory }>('/api/project-memory'),

  updateProjectMemory: (patch: {
    activeProjectName?: string;
    projectGoal?: string;
    architectureSummary?: string;
    codeSnapshot?: Partial<A30ProjectMemory['codeSnapshot']>;
    browserSnapshot?: Partial<A30ProjectMemory['browserSnapshot']>;
    addDecision?: { tab: A30ProjectDecision['tab']; summary: string };
    createProject?: { name: string; goal?: string; architectureSummary?: string };
    switchProjectId?: string;
  }) =>
    requestJson<{ memory: A30ProjectMemory }>('/api/project-memory', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),

  getUnifiedMemory: () =>
    requestJson<{ snapshot: UnifiedMemorySnapshot }>('/api/memory/unified'),

  searchUnifiedMemory: (q: string, tab?: string, limit = 15) => {
    const params = new URLSearchParams();
    params.set('q', q);
    if (tab && tab !== 'all') params.set('tab', tab);
    params.set('limit', String(limit));
    return requestJson<{
      facts: MemoryFactRecord[];
      criticalErrors: CriticalErrorLessonRecord[];
      contacts: ContactDossierRecord[];
      episodic: EpisodicMemoryHit[];
    }>(`/api/memory/search?${params.toString()}`);
  },

  upsertMemoryFact: (payload: {
    id?: string;
    category: MemoryFactCategory;
    subject: string;
    content: string;
    importance?: 1 | 2 | 3;
    sourceTab?: string;
  }) =>
    requestJson<{ ok: boolean; fact: MemoryFactRecord; snapshot: UnifiedMemorySnapshot }>(
      '/api/memory/facts',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  deleteMemoryFact: (id: string) =>
    requestJson<{ ok: boolean; snapshot: UnifiedMemorySnapshot }>(
      `/api/memory/facts/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  saveCriticalErrorLesson: (payload: {
    id?: string;
    sourceTab?: CriticalErrorLessonRecord['sourceTab'];
    toolName?: string;
    errorSummary: string;
    wrongAssumption?: string;
    rootCause?: string;
    preventionRule: string;
    severity?: CriticalErrorSeverity;
    resolved?: boolean;
  }) =>
    requestJson<{
      ok: boolean;
      errorRecord: CriticalErrorLessonRecord;
      snapshot: UnifiedMemorySnapshot;
    }>('/api/memory/errors', {
      method: 'POST',
      body: JSON.stringify({ action: 'upsert', ...payload }),
    }),

  toggleCriticalErrorResolved: (id: string, resolved: boolean) =>
    requestJson<{
      ok: boolean;
      errorRecord: CriticalErrorLessonRecord;
      snapshot: UnifiedMemorySnapshot;
    }>('/api/memory/errors', {
      method: 'POST',
      body: JSON.stringify({ action: 'toggle_resolve', id, resolved }),
    }),

  deleteCriticalErrorLesson: (id: string) =>
    requestJson<{ ok: boolean; snapshot: UnifiedMemorySnapshot }>(
      `/api/memory/errors/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  upsertContactDossier: (payload: {
    id?: string;
    channel: 'whatsapp' | 'telegram' | 'gmail' | 'other';
    contactKey?: string;
    displayName: string;
    roleOrRelation?: string;
    notes?: string;
    pendingItems?: string;
    preferredTone?: string;
  }) =>
    requestJson<{
      ok: boolean;
      contact: ContactDossierRecord;
      snapshot: UnifiedMemorySnapshot;
    }>('/api/memory/contacts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteContactDossier: (id: string) =>
    requestJson<{ ok: boolean; snapshot: UnifiedMemorySnapshot }>(
      `/api/memory/contacts/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getServerFullContext: () => {
    const gmailToken = getGmailAccessToken();
    return requestJson<{ report: ServerFullContextReport }>('/api/server/full-context', {
      headers: gmailToken ? { 'X-Gmail-Access-Token': gmailToken } : undefined,
    });
  },

  getFileBackups: (file?: string) =>
    requestJson<{ backups: FileBackupSnapshot[] }>(
      `/api/host/backups${file ? `?file=${encodeURIComponent(file)}` : ''}`
    ),

  restoreFileBackup: (payload: { id?: string; filePath?: string }) =>
    requestJson<{
      ok: boolean;
      output: string;
      snapshot?: FileBackupSnapshot;
      backups: FileBackupSnapshot[];
    }>('/api/host/backups/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getScheduler: () =>
    requestJson<{ tasks: ScheduledTaskRecord[]; alerts: SchedulerAlertEvent[] }>('/api/scheduler'),

  saveScheduledTask: (payload: {
    id?: string;
    name: string;
    enabled?: boolean;
    trigger: ScheduledTaskTrigger;
    intervalMinutes?: number;
    dailyTime?: string;
    action: ScheduledTaskAction;
    payload?: string;
    notifyWhatsAppTarget?: string;
  }) =>
    requestJson<{ ok: boolean; task: ScheduledTaskRecord; tasks: ScheduledTaskRecord[] }>(
      '/api/scheduler',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  toggleScheduledTask: (id: string, enabled: boolean) =>
    requestJson<{ ok: boolean; task: ScheduledTaskRecord; tasks: ScheduledTaskRecord[] }>(
      `/api/scheduler/${encodeURIComponent(id)}/toggle`,
      {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      }
    ),

  runScheduledTaskNow: (id: string) =>
    requestJson<{
      ok: boolean;
      task: ScheduledTaskRecord;
      tasks: ScheduledTaskRecord[];
      alerts: SchedulerAlertEvent[];
    }>(`/api/scheduler/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      body: '{}',
    }),

  deleteScheduledTask: (id: string) =>
    requestJson<{ ok: boolean; tasks: ScheduledTaskRecord[] }>(
      `/api/scheduler/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getDashboardMemory: () =>
    requestJson<{ memory: DashboardMemoryState; syncedFromHost: boolean }>('/api/dashboard/memory'),

  saveDashboardMemory: (payload: {
    messages: ChatMessage[];
    rollingSummary?: string;
    suggestions?: string[];
    updatedAt?: number;
  }) =>
    requestJson<{ ok: boolean; memory: DashboardMemoryState; syncedToHost: boolean }>(
      '/api/dashboard/memory',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  clearDashboardMemory: () =>
    requestJson<{ ok: boolean; memory: DashboardMemoryState }>('/api/dashboard/memory/clear', {
      method: 'POST',
      body: '{}',
    }),

  getSkills: () =>
    requestJson<{ skills: A30Skill[]; syncedFromHost: boolean }>('/api/skills'),

  saveSkill: (
    skill: Partial<A30Skill> & {
      name: string;
      skipExecTest?: boolean;
      testArgs?: string;
      model?: string;
    }
  ) =>
    requestJson<{
      skill: A30Skill;
      skills: A30Skill[];
      validationResult?: StagedHealPipelineResult;
    }>('/api/skills/save', {
      method: 'POST',
      body: JSON.stringify(skill),
    }),

  deleteSkill: (idOrName: string) =>
    requestJson<{ skills: A30Skill[] }>('/api/skills/delete', {
      method: 'POST',
      body: JSON.stringify({ id: idOrName, name: idOrName }),
    }),

  runSkill: (idOrName: string, args?: string, model?: string) =>
    requestJson<{
      output: string;
      skill: A30Skill;
      skills: A30Skill[];
      healingProposal?: SelfHealingProposal | null;
    }>('/api/skills/run', {
      method: 'POST',
      body: JSON.stringify({ id: idOrName, name: idOrName, args, ...(model ? { model } : {}) }),
    }),

  analyzeSkillSelfHeal: (payload: {
    id?: string;
    name?: string;
    rawOutput?: string;
    model?: string;
  }) =>
    requestJson<{
      detected: boolean;
      detection: ExecutionErrorDetection;
      proposal: SelfHealingProposal | null;
    }>('/api/skills/self-heal/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  applySkillSelfHeal: (payload: {
    id?: string;
    name?: string;
    proposedCode: string;
    dependencies?: string[];
    installDependencies?: boolean;
    reRun?: boolean;
    runArgs?: string;
  }) =>
    requestJson<{
      skill: A30Skill;
      skills: A30Skill[];
      runOutput?: string;
      depsInstallOutput?: string;
    }>('/api/skills/self-heal/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  streamSkillSelfHeal: async (
    payload: {
      id?: string;
      name?: string;
      testArgs?: string;
      model?: string;
      draftCode?: string;
      draftLanguage?: A30Skill['language'];
    },
    handlers: {
      onProgress?: (ev: StagedProgressEvent & { skillName?: string }) => void;
      onDone?: (ev: {
        approved: boolean;
        blocked: boolean;
        skill: A30Skill;
        skills: A30Skill[];
        validationResult: StagedHealPipelineResult;
      }) => void;
      onError?: (error: string) => void;
    },
    signal?: AbortSignal
  ) => {
    let finished = false;
    await readNdjsonStream<Record<string, unknown>>(
      '/api/skills/self-heal/stream',
      payload,
      (ev) => {
        if (ev.type === 'progress') {
          handlers.onProgress?.(ev as unknown as StagedProgressEvent & { skillName?: string });
        } else if (ev.type === 'done') {
          finished = true;
          handlers.onDone?.(
            ev as unknown as {
              approved: boolean;
              blocked: boolean;
              skill: A30Skill;
              skills: A30Skill[];
              validationResult: StagedHealPipelineResult;
            }
          );
        } else if (ev.type === 'error') {
          finished = true;
          handlers.onError?.(String(ev.error || 'Erro desconhecido no pipeline de Sandbox.'));
        }
      },
      signal
    );
    if (!finished) {
      handlers.onError?.('O stream de validação em Sandbox encerrou antes da conclusão.');
    }
  },

  streamSkillsBatchAudit: async (
    payload: { model?: string; includeAll?: boolean },
    handlers: {
      onAuditStart?: (ev: { totalTargets: number; targetNames: string[] }) => void;
      onSkillStart?: (ev: {
        index: number;
        total: number;
        skillName: string;
        skillTitle: string;
      }) => void;
      onProgress?: (ev: StagedProgressEvent & { skillName: string }) => void;
      onSkillResult?: (ev: {
        name: string;
        title: string;
        approved: boolean;
        attemptsUsed: number;
        phaseReached: string;
        diagnosis: string;
        validationResult?: StagedHealPipelineResult;
      }) => void;
      onDone?: (ev: {
        skills: A30Skill[];
        summary: Array<{
          name: string;
          title: string;
          approved: boolean;
          attemptsUsed: number;
          phaseReached: string;
          diagnosis: string;
        }>;
        healedCount: number;
        blockedCount: number;
      }) => void;
      onError?: (error: string) => void;
    },
    signal?: AbortSignal
  ) => {
    let finished = false;
    await readNdjsonStream<Record<string, unknown>>(
      '/api/skills/self-heal/batch-audit',
      payload,
      (ev) => {
        if (ev.type === 'audit_start') {
          handlers.onAuditStart?.(
            ev as unknown as { totalTargets: number; targetNames: string[] }
          );
        } else if (ev.type === 'skill_start') {
          handlers.onSkillStart?.(
            ev as unknown as {
              index: number;
              total: number;
              skillName: string;
              skillTitle: string;
            }
          );
        } else if (ev.type === 'progress') {
          handlers.onProgress?.(ev as unknown as StagedProgressEvent & { skillName: string });
        } else if (ev.type === 'skill_result') {
          handlers.onSkillResult?.(
            ev as unknown as {
              name: string;
              title: string;
              approved: boolean;
              attemptsUsed: number;
              phaseReached: string;
              diagnosis: string;
              validationResult?: StagedHealPipelineResult;
            }
          );
        } else if (ev.type === 'done') {
          finished = true;
          handlers.onDone?.(
            ev as unknown as {
              skills: A30Skill[];
              summary: Array<{
                name: string;
                title: string;
                approved: boolean;
                attemptsUsed: number;
                phaseReached: string;
                diagnosis: string;
              }>;
              healedCount: number;
              blockedCount: number;
            }
          );
        } else if (ev.type === 'error') {
          finished = true;
          handlers.onError?.(String(ev.error || 'Falha na auditoria em lote.'));
        }
      },
      signal
    );
    if (!finished) {
      handlers.onError?.('A auditoria em lote encerrou inesperadamente.');
    }
  },

  architectSkill: (payload: {
    goal: string;
    searchWebFirst?: boolean;
    model: string;
    bypassCache?: boolean;
  }) =>
    requestJson<{
      skill: A30Skill;
      skills: A30Skill[];
      searchFindings?: Array<{ title: string; snippet: string }>;
      architectureNotes?: string;
      cacheHit?: boolean;
      validationResult?: StagedHealPipelineResult;
    }>('/api/ai/skills/architect', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAiCacheStats: () => requestJson<{ stats: NvidiaCacheStats }>('/api/ai/cache'),

  clearAiCache: () =>
    requestJson<{ ok: boolean; stats: NvidiaCacheStats }>('/api/ai/cache/clear', {
      method: 'POST',
      body: '{}',
    }),

  getAiLogs: (tab = 'all', limit = 60) =>
    requestJson<{ logs: A30InteractionLogEntry[] }>(
      `/api/ai/logs?tab=${encodeURIComponent(tab)}&limit=${limit}`
    ),

  clearAiLogs: () =>
    requestJson<{ ok: boolean; logs: A30InteractionLogEntry[] }>('/api/ai/logs/clear', {
      method: 'POST',
      body: '{}',
    }),

  getConnectorsState: () =>
    requestJson<{
      whatsappApprovalMode: 'approval' | 'auto_rules';
      whatsappRules: WhatsAppAutoRule[];
      customConnectors: CustomConnectorRecord[];
      pendingApprovals: PendingApprovalDraft[];
      lastSummary: ConnectorAiSummary | null;
    }>('/api/connectors/state'),

  getWorkspaceOverview: () => {
    const token = getGmailAccessToken();
    return requestJson<{ overview: GoogleWorkspaceOverview }>('/api/connectors/workspace/overview', {
      headers: token ? { 'X-Gmail-Access-Token': token } : undefined,
    });
  },

  createWorkspaceCalendarEvent: (payload: {
    summary: string;
    startIso: string;
    endIso?: string;
    description?: string;
    location?: string;
  }) => {
    const token = getGmailAccessToken();
    return requestJson<{ ok: boolean; event: { id: string; htmlLink?: string } }>(
      '/api/connectors/workspace/calendar/create',
      {
        method: 'POST',
        headers: token ? { 'X-Gmail-Access-Token': token } : undefined,
        body: JSON.stringify(payload),
      }
    );
  },

  createWorkspaceTask: (payload: { title: string; notes?: string; dueIso?: string }) => {
    const token = getGmailAccessToken();
    return requestJson<{ ok: boolean; task: { id: string; title: string } }>(
      '/api/connectors/workspace/tasks/create',
      {
        method: 'POST',
        headers: token ? { 'X-Gmail-Access-Token': token } : undefined,
        body: JSON.stringify(payload),
      }
    );
  },

  getGmailMessages: () => {
    const token = getGmailAccessToken();
    return requestJson<{ messages: ConnectorMessage[] }>('/api/connectors/gmail/messages', {
      headers: token ? { 'X-Gmail-Access-Token': token } : undefined,
    });
  },

  sendGmailMessage: (payload: {
    to: string;
    subject: string;
    body: string;
    threadId?: string;
    inReplyTo?: string;
    references?: string;
    approvalId?: string;
  }) => {
    const token = getGmailAccessToken();
    return requestJson<{ ok: boolean; id: string; threadId?: string }>('/api/connectors/gmail/send', {
      method: 'POST',
      headers: token ? { 'X-Gmail-Access-Token': token } : undefined,
      body: JSON.stringify(payload),
    });
  },

  getWhatsAppStatus: () => requestJson<WhatsAppConnectorStatus>('/api/connectors/whatsapp/status'),

  installWhatsAppBridge: (opts?: { resetAuth?: boolean }) =>
    requestJson<{ ok: boolean; installLog: string; status: WhatsAppConnectorStatus }>(
      '/api/connectors/whatsapp/install',
      { method: 'POST', body: JSON.stringify({ resetAuth: Boolean(opts?.resetAuth) }) }
    ),

  requestWhatsAppPairingCode: (phone: string) =>
    requestJson<{ ok: boolean; code: string }>('/api/connectors/whatsapp/pairing-code', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    }),

  stopWhatsAppBridge: () =>
    requestJson<{ ok: boolean }>('/api/connectors/whatsapp/stop', { method: 'POST', body: '{}' }),

  logoutWhatsAppBridge: () =>
    requestJson<{ ok: boolean; status?: WhatsAppConnectorStatus }>(
      '/api/connectors/whatsapp/logout',
      { method: 'POST', body: '{}' }
    ),

  callWhatsAppViaRoot: (payload: {
    contato: string;
    tipo: 'video' | 'voz';
    confirmarAutomaticamente?: boolean;
  }) =>
    requestJson<{
      ok: boolean;
      chamadaIniciada?: boolean;
      confirmadoNaTela?: boolean;
      tipo?: 'video' | 'voz';
      contatoResolvido?: string;
      numero?: string;
      etapasExecutadas?: string[];
      observacao?: string;
      error?: string;
    }>('/api/connectors/whatsapp/call-root', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  hangupWhatsAppViaRoot: () =>
    requestJson<{ ok: boolean; method: string; saida?: string; error?: string }>(
      '/api/connectors/whatsapp/hangup-root',
      { method: 'POST', body: '{}' }
    ),

  getAndroidScreenFrame: () =>
    requestJson<{
      ok: boolean;
      mime: string;
      base64: string;
      width: number;
      height: number;
      capturedAt: number;
      error?: string;
    }>('/api/host/android-screen'),

  tapAndroidScreen: (payload: { normX: number; normY: number; width?: number; height?: number }) =>
    requestJson<{ ok: boolean; x?: number; y?: number; saida?: string; error?: string }>(
      '/api/host/android-tap',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  getWhatsAppChats: (search = '') =>
    requestJson<{
      chats: Array<{
        jid: string;
        name: string;
        isGroup?: boolean;
        groupSize?: number;
        myRole?: string;
        unreadCount: number;
        lastTimestamp: number;
        lastMessagePreview: string;
        storedMessages?: number;
      }>;
    }>(`/api/connectors/whatsapp/chats?search=${encodeURIComponent(search)}`),

  getWhatsAppGroups: (params?: { search?: string; refresh?: boolean; includeParticipants?: boolean; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.search) q.set('search', params.search);
    if (params?.refresh) q.set('refresh', '1');
    if (params?.includeParticipants) q.set('includeParticipants', '1');
    if (params?.limit) q.set('limit', String(params.limit));
    return requestJson<{
      groups: Array<{
        jid: string;
        subject: string;
        desc?: string;
        size: number;
        announce?: boolean;
        restrict?: boolean;
        isCommunity?: boolean;
        myRole: string;
        unreadCount?: number;
        storedMessages?: number;
        lastTimestamp?: number;
        lastMessagePreview?: string;
        participants?: Array<{ jid: string; name: string; admin: string | null }>;
      }>;
      total: number;
      bridgeUpdateRecommended?: boolean;
    }>(`/api/connectors/whatsapp/groups?${q.toString()}`);
  },

  getWhatsAppContacts: (search = '', limit = 80) =>
    requestJson<{
      contacts: Array<{
        jid: string;
        lid?: string;
        name: string;
        phone: string;
        hasSavedName: boolean;
      }>;
      total: number;
      bridgeUpdateRecommended?: boolean;
    }>(`/api/connectors/whatsapp/contacts?search=${encodeURIComponent(search)}&limit=${limit}`),

  getWhatsAppMessages: (params?: { limit?: number; includeFromMe?: boolean; jid?: string; query?: string }) => {
    const q = new URLSearchParams();
    q.set('limit', String(params?.limit ?? 80));
    q.set('includeFromMe', params?.includeFromMe === false ? '0' : '1');
    if (params?.jid) q.set('jid', params.jid);
    if (params?.query) q.set('query', params.query);
    return requestJson<{
      messages: ConnectorMessage[];
      autoReplied: Array<{ sender: string; reply: string }>;
      totalStored?: number;
    }>(`/api/connectors/whatsapp/messages?${q.toString()}`);
  },

  sendWhatsAppMessage: (payload: { to: string; text: string; approvalId?: string }) =>
    requestJson<{ ok: boolean; id?: string }>('/api/connectors/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveWhatsAppRules: (payload: {
    approvalMode: 'approval' | 'auto_rules';
    rules: WhatsAppAutoRule[];
  }) =>
    requestJson<{ approvalMode: 'approval' | 'auto_rules'; rules: WhatsAppAutoRule[] }>(
      '/api/connectors/whatsapp/rules',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  getWhatsAppRealtimeFeed: (since = 0, poll = false) =>
    requestJson<{
      events: WhatsAppRealtimeEvent[];
      whatsappApprovalMode: 'approval' | 'auto_rules';
      activeRulesCount: number;
      lastCheckedAt: number;
      lastAutoReplyError?: string;
      rules?: WhatsAppAutoRule[];
    }>(`/api/connectors/whatsapp/realtime-feed?since=${since}&poll=${poll ? '1' : '0'}`),

  testWhatsAppAutoRules: () =>
    requestJson<{
      ok: boolean;
      approvalMode: 'approval' | 'auto_rules';
      activeRulesCount: number;
      checkedMessages: number;
      autoReplied: Array<{ sender: string; reply: string; ruleName: string }>;
      errors: Array<{ ruleName: string; sender: string; error: string }>;
      rules: WhatsAppAutoRule[];
      realtimeEvents: WhatsAppRealtimeEvent[];
    }>('/api/connectors/whatsapp/test-rules', {
      method: 'POST',
      body: '{}',
    }),

  getTelegramStatus: () => requestJson<TelegramConnectorStatus>('/api/connectors/telegram/status'),

  installTelegramBridge: () =>
    requestJson<{ ok: boolean; installLog: string; status: TelegramConnectorStatus }>(
      '/api/connectors/telegram/install',
      { method: 'POST', body: '{}' }
    ),

  startTelegramAuth: (payload: { apiId: string; apiHash: string; phone: string }) =>
    requestJson<{ state: string; connected: boolean }>('/api/connectors/telegram/auth/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyTelegramAuth: (payload: { code?: string; password?: string }) =>
    requestJson<{ state: string; connected: boolean; accountName?: string; username?: string }>(
      '/api/connectors/telegram/auth/verify',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  getTelegramDialogs: (search = '') =>
    requestJson<{
      dialogs: Array<{
        id: string;
        name: string;
        username?: string;
        type: 'user' | 'group' | 'channel';
        unreadCount: number;
        lastMessage: string;
        timestamp: number;
      }>;
    }>(`/api/connectors/telegram/dialogs?search=${encodeURIComponent(search)}`),

  getTelegramMessages: (params?: { target?: string; query?: string; limit?: number }) => {
    const q = new URLSearchParams();
    q.set('limit', String(params?.limit ?? 35));
    if (params?.target) q.set('target', params.target);
    if (params?.query) q.set('query', params.query);
    return requestJson<{ messages: ConnectorMessage[] }>(`/api/connectors/telegram/messages?${q.toString()}`);
  },

  sendTelegramMessage: (payload: {
    target: string;
    text: string;
    replyTo?: string;
    approvalId?: string;
  }) =>
    requestJson<{ ok: boolean; id?: number }>('/api/connectors/telegram/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logoutTelegram: () =>
    requestJson<{ ok: boolean }>('/api/connectors/telegram/logout', { method: 'POST', body: '{}' }),

  saveCustomConnector: (payload: Partial<CustomConnectorRecord>) =>
    requestJson<{ connector: CustomConnectorRecord; customConnectors: CustomConnectorRecord[] }>(
      '/api/connectors/custom/save',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  deleteCustomConnector: (id: string) =>
    requestJson<{ customConnectors: CustomConnectorRecord[] }>('/api/connectors/custom/delete', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),

  getCustomConnectorMessages: () =>
    requestJson<{ messages: ConnectorMessage[]; customConnectors: CustomConnectorRecord[] }>(
      '/api/connectors/custom/messages'
    ),

  dispatchCustomConnector: (payload: { connectorId?: string; title?: string; text: string }) =>
    requestJson<{ results: Array<{ id: string; name: string; ok: boolean; error?: string }> }>(
      '/api/connectors/custom/dispatch',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  analyzeConnectorMedia: (payload: {
    mediaType: 'image' | 'audio' | 'video' | 'document';
    mediaBase64: string;
    mediaMime?: string;
    caption?: string;
    fileName?: string;
  }) =>
    requestJson<{ analysis: string; installedEngine?: boolean; kind: 'vision' | 'audio' | 'document' }>(
      '/api/connectors/analyze-media',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  summarizeConnectors: (payload: { messages: ConnectorMessage[]; model: string }) =>
    requestJson<{ summary: ConnectorAiSummary; pendingApprovals: PendingApprovalDraft[] }>(
      '/api/connectors/summarize',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  draftConnectorReply: (payload: {
    message: ConnectorMessage;
    instruction?: string;
    model: string;
  }) =>
    requestJson<{ draft: PendingApprovalDraft; pendingApprovals: PendingApprovalDraft[] }>(
      '/api/connectors/draft-reply',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  rejectApprovalDraft: (id: string) =>
    requestJson<{ pendingApprovals: PendingApprovalDraft[] }>('/api/connectors/approvals/reject', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),

  parseAttachment: (payload: {
    name: string;
    mime: string;
    size: number;
    base64: string;
  }) =>
    requestJson<{
      ok: boolean;
      attachment: ChatAttachment;
    }>('/api/ai/parse-attachment', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  chatConnectors: (payload: {
    messages: Array<{ role: 'user' | 'assistant'; content: string; attachments?: ChatAttachment[] }>;
    model: string;
    cachedMessages?: ConnectorMessage[];
  }) => {
    const token = getGmailAccessToken();
    const slimCached = (payload.cachedMessages || []).slice(0, 60).map(({ mediaBase64: _drop, ...rest }) => rest);
    return requestJson<{
      reply: string;
      model: string;
      toolsUsed: ConnectorChatToolTrace[];
      createdDraftsCount: number;
      pendingApprovals: PendingApprovalDraft[];
      attachments?: ChatAttachment[];
    }>('/api/connectors/chat', {
      method: 'POST',
      headers: token ? { 'X-Gmail-Access-Token': token } : undefined,
      body: JSON.stringify({
        messages: payload.messages,
        model: payload.model,
        cachedMessages: slimCached,
      }),
    });
  },

  streamAgentChat: async (
    payload: {
      messages: Array<{ role: string; content: string; attachments?: ChatAttachment[] }>;
      model: string;
      autoTools: boolean;
      agentScope?: AgentScope;
      bypassCache?: boolean;
      systemContext: Record<string, unknown>;
    },
    handlers: {
      onStatus?: (data: { phase: string; model: string; cacheHit?: boolean; detail?: string }) => void;
      onToken?: (data: { delta: string; model?: string }) => void;
      onToolCall?: (data: { id: string; name: string; args: Record<string, unknown> }) => void;
      onToolResult?: (data: { id: string; name: string; output: string }) => void;
      onBrowserFrame?: (frame: BrowserFrame) => void;
      onSkillUpdated?: () => void;
      onWorkspaceFile?: (data: { path: string; content: string; language: string }) => void;
      onWorkspaceTree?: () => void;
      onTabDispatch?: (order: TabDispatchOrder) => void;
      onAssistantAttachments?: (attachments: ChatAttachment[]) => void;
      onMessage?: (data: { content: string; model: string; cacheHit?: boolean; attachments?: ChatAttachment[] }) => void;
      onError?: (error: string) => void;
    },
    signal?: AbortSignal
  ) => {
    const gmailToken = getGmailAccessToken();
    const resp = await fetch('/api/ai/agent', {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders(gmailToken ? { 'X-Gmail-Access-Token': gmailToken } : undefined),
      body: JSON.stringify(payload),
      signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      let errMsg = `Erro HTTP ${resp.status}`;
      try {
        const errData = JSON.parse(errText) as { error?: string };
        if (errData?.error) errMsg = errData.error;
      } catch {
        if (/^\s*</.test(errText)) {
          errMsg = `O servidor retornou HTML (HTTP ${resp.status}) em vez de JSON.`;
        } else if (errText.trim()) {
          errMsg = `${errMsg}: ${errText.slice(0, 160)}`;
        }
      }
      throw new Error(errMsg);
    }

    if (!resp.body) {
      throw new Error('Stream indisponível.');
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let currentEvent = 'message';
    let receivedTerminalEvent = false;
    const pendingTabDispatches: TabDispatchOrder[] = [];

    const processLine = (rawLine: string) => {
      const line = rawLine.replace(/\r$/, '');
      if (line.startsWith('event: ')) {
        currentEvent = line.slice(7).trim();
      } else if (line.startsWith('data: ')) {
        const raw = line.slice(6).trim();
        if (!raw) return;
        try {
          const parsed = JSON.parse(raw);
          if (currentEvent === 'status') handlers.onStatus?.(parsed);
          else if (currentEvent === 'token') handlers.onToken?.(parsed);
          else if (currentEvent === 'tool_call') handlers.onToolCall?.(parsed);
          else if (currentEvent === 'tool_result') handlers.onToolResult?.(parsed);
          else if (currentEvent === 'browser_frame') handlers.onBrowserFrame?.(parsed);
          else if (currentEvent === 'skill_updated') handlers.onSkillUpdated?.();
          else if (currentEvent === 'workspace_file') handlers.onWorkspaceFile?.(parsed);
          else if (currentEvent === 'workspace_tree') handlers.onWorkspaceTree?.();
          else if (currentEvent === 'tab_dispatch') pendingTabDispatches.push(parsed as TabDispatchOrder);
          else if (currentEvent === 'done') receivedTerminalEvent = true;
          else if (currentEvent === 'assistant_attachments') {
            if (Array.isArray(parsed?.attachments)) {
              handlers.onAssistantAttachments?.(parsed.attachments as ChatAttachment[]);
            }
          }
          else if (currentEvent === 'message') {
            receivedTerminalEvent = true;
            handlers.onMessage?.(parsed);
          } else if (currentEvent === 'error') {
            receivedTerminalEvent = true;
            handlers.onError?.(parsed.error || 'Erro desconhecido');
          }
        } catch {
          // ignore malformed chunk
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        if (buffer.trim()) {
          for (const line of buffer.split(/\r?\n/)) {
            processLine(line);
          }
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        processLine(line);
      }
    }

    // Apply navigation only after the response stream ends; changing tabs mid-stream unmounts Dashboard and aborts SSE.
    for (const order of pendingTabDispatches) handlers.onTabDispatch?.(order);
    if (!receivedTerminalEvent) {
      handlers.onError?.('A conexão com o agente encerrou antes de concluir a resposta. Tente novamente.');
    }
  },

  getGeminiLiveVoices: () =>
    requestJson<{ voices: GeminiLiveVoiceOption[]; hasGeminiKey: boolean }>(
      '/api/gemini-live/voices'
    ),

  getGithubAuthUrl: () => requestJson<{ url: string }>('/api/auth/github/url'),

  getGithubStatus: () => requestJson<GithubOAuthStatus>('/api/github/status'),

  logoutGithub: () => requestJson<{ ok: boolean }>('/api/github/logout', { method: 'POST' }),

  listGithubRepos: (q?: string) =>
    requestJson<{ ok: boolean; repos: GithubRepoItem[] }>(
      `/api/github/repos${q ? `?q=${encodeURIComponent(q)}` : ''}`
    ),

  createGithubRepo: (payload: {
    name: string;
    description?: string;
    private?: boolean;
    autoInit?: boolean;
  }) =>
    requestJson<{ ok: boolean; repo: GithubRepoItem }>('/api/github/repos', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listGithubTree: (params: {
    owner: string;
    repo: string;
    path?: string;
    branch?: string;
    recursive?: boolean;
  }) => {
    const qs = new URLSearchParams({
      owner: params.owner,
      repo: params.repo,
      ...(params.path ? { path: params.path } : {}),
      ...(params.branch ? { branch: params.branch } : {}),
      ...(params.recursive ? { recursive: '1' } : {}),
    });
    return requestJson<{
      ok: boolean;
      branch: string;
      path: string;
      entries: GithubTreeEntry[];
      truncated: boolean;
    }>(`/api/github/tree?${qs.toString()}`);
  },

  readGithubFile: (params: { owner: string; repo: string; path: string; branch?: string }) => {
    const qs = new URLSearchParams({
      owner: params.owner,
      repo: params.repo,
      path: params.path,
      ...(params.branch ? { branch: params.branch } : {}),
    });
    return requestJson<{ ok: boolean; file: GithubFileContent }>(`/api/github/file?${qs.toString()}`);
  },

  writeGithubFile: (payload: {
    owner: string;
    repo: string;
    path: string;
    content: string;
    message?: string;
    branch?: string;
    sha?: string;
  }) =>
    requestJson<{
      ok: boolean;
      path: string;
      branch: string;
      sha: string;
      commitSha: string;
      htmlUrl: string;
    }>('/api/github/file', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  createGithubDirectory: (payload: {
    owner: string;
    repo: string;
    dirPath: string;
    branch?: string;
    message?: string;
    fileName?: string;
    initialContent?: string;
  }) =>
    requestJson<{
      ok: boolean;
      dirPath: string;
      filePath: string;
      branch: string;
      commitSha: string;
    }>('/api/github/directory', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  renameGithubPath: (payload: {
    owner: string;
    repo: string;
    fromPath: string;
    toPath: string;
    branch?: string;
    message?: string;
  }) =>
    requestJson<{
      ok: boolean;
      fromPath: string;
      toPath: string;
      branch: string;
      movedCount: number;
      commitSha: string;
    }>('/api/github/rename', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteGithubPath: (payload: {
    owner: string;
    repo: string;
    path: string;
    branch?: string;
    message?: string;
  }) =>
    requestJson<{
      ok: boolean;
      path: string;
      branch: string;
      deletedCount: number;
      commitSha: string;
    }>('/api/github/path', {
      method: 'DELETE',
      body: JSON.stringify(payload),
    }),

  listGithubBranches: (owner: string, repo: string) =>
    requestJson<{ ok: boolean; branches: GithubBranchItem[] }>(
      `/api/github/branches?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`
    ),

  createGithubBranch: (payload: {
    owner: string;
    repo: string;
    newBranch: string;
    fromBranch?: string;
  }) =>
    requestJson<{ ok: boolean; branch: { name: string; sha: string } }>('/api/github/branches', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getOpenCodeStatus: (a30SessionId?: string, projectName?: string) => {
    const qs = new URLSearchParams();
    if (a30SessionId) qs.set('sessionId', a30SessionId);
    if (projectName) qs.set('projectName', projectName);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      ok: boolean;
      uiAccessToken?: string;
      uiPort?: number;
      status: {
        available: boolean;
        transport?: 'local' | 'remote-gambiarra';
        version?: string;
        workspaceRoot: string;
        providers?: Array<{ id: string; name: string; models: string[] }>;
        agents?: Array<{ name: string; description?: string; mode?: string }>;
        error?: string;
      };
    }>(`/api/opencode/status${suffix}`);
  },

  listOpenCodeFiles: (a30SessionId: string, projectName: string, directory: string, depth = 4) =>
    requestJson<{ itens: Array<{ tipo: 'dir' | 'file'; caminho: string; relativo: string }>; root: string }>(
      '/api/opencode/workspace/list',
      {
        method: 'POST',
        body: JSON.stringify({ a30SessionId, projectName, directory, depth }),
      }
    ),

  readOpenCodeFile: (a30SessionId: string, projectName: string, filePath: string) =>
    requestJson<{ conteudo: string; caminho: string }>('/api/opencode/workspace/read', {
      method: 'POST',
      body: JSON.stringify({ a30SessionId, projectName, filePath }),
    }),

  writeOpenCodeFile: (a30SessionId: string, projectName: string, filePath: string, content: string) =>
    requestJson<{ caminho: string; bytes: number }>('/api/opencode/workspace/write', {
      method: 'POST',
      body: JSON.stringify({ a30SessionId, projectName, filePath, content }),
    }),

  createOpenCodeDirectory: (a30SessionId: string, projectName: string, directory: string) =>
    requestJson<{ caminho: string }>('/api/opencode/workspace/mkdir', {
      method: 'POST',
      body: JSON.stringify({ a30SessionId, projectName, directory }),
    }),

  getOpenCodeWorkspaceStats: (a30SessionId: string, projectName: string, subPath?: string) =>
    requestJson<{
      folders: number;
      files: number;
      lines: number;
      bytes: number;
      topLanguage: string;
      exact: boolean;
      root: string;
    }>('/api/opencode/workspace/stats', {
      method: 'POST',
      body: JSON.stringify({ a30SessionId, projectName, ...(subPath ? { subPath } : {}) }),
    }),

  runOpenCodePrompt: (payload: {
    a30SessionId?: string;
    prompt: string;
    agent?: 'build' | 'plan';
    async?: boolean;
    projectName?: string;
    language?: string;
    currentFile?: string;
    currentCode?: string;
    projectGoal?: string;
    model?: string;
    workspaceRoot?: string;
    workspaceTree?: string[];
  }) =>
    requestJson<{
      ok: boolean;
      async?: boolean;
      result: {
        sessionId: string;
        text?: string;
        workspaceRoot: string;
        model?: string;
        agent?: 'build' | 'plan';
        startedAt?: number;
        baselineCount?: number;
        transport?: 'local' | 'remote-gambiarra';
        graphify?: {
          ready: boolean;
          mode: 'cli' | 'fallback';
          root: string;
          nodeCount: number;
          edgeCount: number;
          projectCount: number;
          projects: string[];
          updatedAt: number;
        } | null;
        toolSteps?: Array<{
          name: string;
          status: 'completed' | 'error' | 'running';
          args: Record<string, unknown>;
          outputSummary?: string;
          timestamp: number;
        }>;
      };
    }>('/api/opencode/prompt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  pollOpenCodeSession: (sessionId: string, sinceTimestamp = 0, baselineCount?: number) => {
    const params = new URLSearchParams({ since: String(Math.floor(sinceTimestamp)) });
    if (typeof baselineCount === 'number' && Number.isFinite(baselineCount) && baselineCount >= 0) {
      params.set('baseline', String(Math.floor(baselineCount)));
    }
    return requestJson<{
      ok: boolean;
      status: {
        sessionId: string;
        workspaceRoot: string;
        done: boolean;
        waitingForModel?: boolean;
        text: string;
        finish?: string;
        degradedResponse?: boolean;
        sessionError?: string;
        toolSteps: Array<{
          name: string;
          status: 'completed' | 'error' | 'running';
          args: Record<string, unknown>;
          outputSummary?: string;
          timestamp: number;
        }>;
      };
    }>(`/api/opencode/session/${encodeURIComponent(sessionId)}?${params.toString()}`);
  },

  buildOpenCodeGraphify: (workspaceRoot: string, force = false) =>
    requestJson<{
      ok: boolean;
      graphify: {
        ready: boolean;
        mode: 'cli' | 'fallback';
        root: string;
        nodeCount: number;
        edgeCount: number;
        projectCount: number;
        projects: string[];
        reportMarkdown: string;
        updatedAt: number;
      };
    }>('/api/opencode/graphify', {
      method: 'POST',
      body: JSON.stringify({ workspaceRoot, force }),
    }),

  getGambiarraStatus: () =>
    requestJson<{
      ok: boolean;
      status: {
        available: boolean;
        transport?: 'local' | 'remote';
        version?: string;
        modelCount: number;
        agentCount: number;
        skillCount: number;
        integrationCount: number;
        mcpServerCount: number;
        error?: string;
      };
    }>('/api/gambiarra/status'),

  getGambiarraAgents: () =>
    requestJson<{
      ok: boolean;
      agents: Array<{
        id: string;
        name: string;
        description: string;
        mode: string;
        hidden: boolean;
        readOnly?: boolean;
        supportsWrite?: boolean;
      }>;
    }>('/api/gambiarra/agents'),

  getGambiarraModels: () =>
    requestJson<{
      ok: boolean;
      models: Array<{
        id: string;
        providerID: string;
        name: string;
        enabled: boolean;
        status: string;
        capabilities: Record<string, unknown>;
      }>;
    }>('/api/gambiarra/models'),

  runGambiarraPrompt: (payload: { text: string; model?: string; title?: string; agent?: string; scope?: string }) =>
    requestJson<{
      ok: boolean;
      result: { sessionId: string; model?: string; agent?: string; transport?: 'local' | 'remote'; text: string; finish?: string };
    }>('/api/gambiarra/prompt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listGithubCommits: (owner: string, repo: string, branch?: string) =>
    requestJson<{ ok: boolean; commits: GithubCommitItem[] }>(
      `/api/github/commits?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}${
        branch ? `&branch=${encodeURIComponent(branch)}` : ''
      }`
    ),
};
