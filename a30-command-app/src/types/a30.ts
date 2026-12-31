export type WorkspaceTab = 'dashboard' | 'browser' | 'code' | 'skills' | 'connectors' | 'host' | 'videocall' | 'architecture' | 'upgrades' | 'policygate';

export type CodeLanguage =
  | 'auto'
  | 'python'
  | 'bash'
  | 'typescript'
  | 'javascript'
  | 'html'
  | 'css'
  | 'go'
  | 'sql'
  | 'json';

export interface A30Skill {
  id: string;
  name: string;
  title: string;
  description: string;
  category: string;
  language: Exclude<CodeLanguage, 'auto'>;
  scriptPath: string;
  commandTemplate: string;
  dependencies: string[];
  requiresRoot: boolean;
  code: string;
  createdBy: 'user' | 'ai';
  lastRunOutput?: string;
  lastRunAt?: number;
  validationMeta?: {
    verifiedAt: number;
    verifiedScope: 'host_sandbox' | 'local_static';
    attemptsUsed: number;
    phaseReached: 'fast_local' | 'web_research';
    checksSummary: string[];
    status: 'verified' | 'unverified';
  };
  createdAt: number;
  updatedAt: number;
}

export interface A30ProjectDecision {
  id: string;
  tab: WorkspaceTab;
  summary: string;
  timestamp: number;
}

export interface A30ProjectMemory {
  activeProjectId: string;
  activeProjectName: string;
  projectGoal: string;
  architectureSummary: string;
  decisions: A30ProjectDecision[];
  codeSnapshot: {
    filePath: string;
    language: string;
    lastRunOutput?: string;
    linkedFiles: string[];
  };
  browserSnapshot: {
    lastUrl: string;
    lastTitle: string;
  };
  savedProjects: Array<{
    id: string;
    name: string;
    goal: string;
    architectureSummary: string;
    updatedAt: number;
  }>;
  updatedAt: number;
}

export type ConnectorChannel = 'gmail' | 'whatsapp' | 'telegram' | 'custom';

export interface ConnectorMessage {
  id: string;
  channel: ConnectorChannel;
  externalId: string;
  threadId?: string;
  sender: string;
  senderAddress?: string;
  subject?: string;
  preview: string;
  body: string;
  timestamp: number;
  receivedAt?: number;
  unread: boolean;
  fromMe?: boolean;
  mediaType?: 'none' | 'image' | 'audio' | 'video' | 'document';
  mediaMime?: string;
  mediaBase64?: string;
  mediaFileName?: string;
  mediaAnalysis?: string;
  rawHeaders?: {
    messageId?: string;
    references?: string;
    inReplyTo?: string;
  };
  sourceLabel?: string;
  isGroup?: boolean;
  groupSubject?: string;
  chatName?: string;
  replyingTo?: string;
}

export interface WhatsAppAutoRule {
  id: string;
  name: string;
  enabled: boolean;
  contactFilter: string;
  keywordFilter: string;
  instruction: string;
  resolvedName?: string;
  resolvedPhone?: string;
  resolvedJid?: string;
  lastTriggeredAt?: number;
  lastReplyPreview?: string;
  lastError?: string;
  repliedCount?: number;
}

export interface WhatsAppRealtimeEvent {
  id: string;
  type: 'incoming' | 'auto_replied' | 'auto_reply_error';
  externalId: string;
  threadId: string;
  sender: string;
  preview: string;
  replyText?: string;
  ruleName?: string;
  error?: string;
  timestamp: number;
}

export interface WhatsAppConnectorStatus {
  bridgeInstalled: boolean;
  bridgeRunning: boolean;
  connected: boolean;
  state: 'uninstalled' | 'stopped' | 'qr' | 'connecting' | 'connected' | 'error';
  bridgeVersion?: string;
  bridgeOutdated?: boolean;
  qrCodeDataUrl?: string;
  pairingCode?: string;
  phoneNumber?: string;
  pushName?: string;
  approvalMode: 'approval' | 'auto_rules';
  rules: WhatsAppAutoRule[];
  autoReplyActive?: boolean;
  activeRulesCount?: number;
  lastWatcherCheckAt?: number;
  lastAutoReplyError?: string;
  realtimeEvents?: WhatsAppRealtimeEvent[];
  chatCount?: number;
  groupCount?: number;
  contactCount?: number;
  historyCount?: number;
  lastError?: string;
  bridgeLog?: string;
}

export interface TelegramConnectorStatus {
  bridgeInstalled: boolean;
  bridgeRunning: boolean;
  connected: boolean;
  state:
    | 'uninstalled'
    | 'stopped'
    | 'needs_config'
    | 'awaiting_code'
    | 'awaiting_password'
    | 'connected'
    | 'error';
  accountName?: string;
  username?: string;
  phoneMasked?: string;
  hasApiConfig: boolean;
  lastError?: string;
}

export type CustomConnectorKind =
  | 'webhook'
  | 'discord'
  | 'slack'
  | 'teams'
  | 'github'
  | 'notion'
  | 'trello'
  | 'n8n'
  | 'zapier'
  | 'rest_pull'
  | 'rss'
  | 'imap_smtp';

export interface CustomConnectorRecord {
  id: string;
  name: string;
  kind: CustomConnectorKind;
  url: string;
  authHeader?: string;
  hasAuthHeader?: boolean;
  meta?: Record<string, string>;
  enabled: boolean;
  sendSummaries: boolean;
  pullEnabled: boolean;
  lastSyncedAt?: number;
  lastError?: string;
}

export interface GoogleWorkspaceOverview {
  calendarEvents: Array<{
    id: string;
    summary: string;
    start: string;
    end?: string;
    location?: string;
    htmlLink?: string;
  }>;
  driveFiles: Array<{
    id: string;
    name: string;
    mimeType: string;
    modifiedTime?: string;
    webViewLink?: string;
  }>;
  tasks: Array<{
    id: string;
    title: string;
    due?: string;
    status: string;
    notes?: string;
  }>;
  contacts: Array<{
    resourceName: string;
    name: string;
    email?: string;
    phone?: string;
  }>;
  errors?: Partial<Record<'calendar' | 'drive' | 'tasks' | 'contacts', string>>;
}

export interface PendingApprovalDraft {
  id: string;
  channel: 'gmail' | 'whatsapp' | 'telegram';
  targetLabel: string;
  targetAddress: string;
  subject?: string;
  threadId?: string;
  inReplyTo?: string;
  originalPreview: string;
  draftText: string;
  status: 'pending' | 'sent' | 'rejected' | 'error';
  error?: string;
  createdAt: number;
}

export interface ConnectorPriorityItem {
  urgency: 'alta' | 'media' | 'baixa';
  channel: ConnectorChannel;
  title: string;
  detail: string;
  messageId?: string;
}

export interface ConnectorAiSummary {
  generatedAt: number;
  summaryText: string;
  priorities: ConnectorPriorityItem[];
  counts: {
    gmail: number;
    whatsapp: number;
    telegram: number;
    custom: number;
    pendingApprovals: number;
  };
}

export interface ConnectorChatToolTrace {
  name: string;
  summary: string;
}

export interface ConnectorChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  model?: string;
  attachments?: ChatAttachment[];
  toolsUsed?: ConnectorChatToolTrace[];
  createdDraftsCount?: number;
}

export interface RealtimeBridgeStatus {
  clientWsConnected: boolean;
  hostWsConnected: boolean;
  hostEngine: string;
  streamingBrowser: boolean;
  lastFrameAt?: number;
}

export interface SessionStatus {
  authenticated: boolean;
  sessionTokenPresent: boolean;
  hostConfigured: boolean;
  hostUrlMasked: string;
  hasHostToken: boolean;
  hasNvidiaKey: boolean;
  hasCoarenaKey?: boolean;
  hasGeminiKey?: boolean;
  envNvidiaConfigured: boolean;
  envCoarenaConfigured?: boolean;
  envHostConfigured: boolean;
  vncUrl: string;
  torMode?: boolean;
}

export interface HostStatus {
  online: boolean;
  versao?: string;
  engine?: string;
  websocket?: boolean;
  chroot?: boolean;
  v24Features?: boolean;
  runtimes?: Record<string, boolean | string>;
  hostProfile?: HostEnvironmentProfile;
  telegramConfigured?: boolean;
  latencyMs?: number;
  error?: string;
}

export interface HostTelegramConfigStatus {
  ok?: boolean;
  configured: boolean;
  hasToken: boolean;
  tokenMasked: string;
  chatId: string;
  tunnelsDefault: '1' | '2';
  source?: 'host' | 'env' | 'none';
  savedOnHost?: boolean;
  testSent?: boolean;
  testError?: string;
}

export interface Signal9GuardSummary {
  risco: 'nominal' | 'atencao' | 'critico';
  termux_subprocs: number;
  phantom_killer_ativo?: boolean | null;
  bateria_whitelist?: boolean | null;
  wake_lock?: boolean;
  oom_score_adj?: number | null;
  root?: boolean;
  acoes_preventivas?: number;
  alerta_resumo?: string | null;
}

export interface Signal9StateSnapshot {
  timestamp?: string;
  ts?: number;
  pid?: number;
  root?: boolean;
  risco: 'nominal' | 'atencao' | 'critico';
  riscos: string[];
  ram_total_mb?: number;
  ram_disponivel_mb?: number;
  ram_usada_pct?: number;
  termux_subprocs?: number;
  heavy_procs?: Array<{ pid: number; comm?: string; cmd?: string; rss_mb?: number }>;
  cloudflared_count?: number;
  servidor_count?: number;
  node_count?: number;
  chromium_count?: number;
  phantom_killer_ativo?: boolean | null;
  max_phantom_processes?: string | number | null;
  bateria_whitelist?: boolean | null;
  wake_lock_ativo?: boolean;
  oom_score_adj?: number | null;
  acoes_preventivas?: number;
  alerta_resumo?: string | null;
}

export interface Signal9AutopsyResponse {
  status: string;
  source?: 'live' | 'offline_cached';
  offlineHint?: string;
  cachedAt?: number;
  atual?: Signal9StateSnapshot | null;
  snapshot_anterior_queda?: Signal9StateSnapshot | null;
  evidencias_kernel?: string[];
  evidencias_logcat?: string[];
  causas_provaveis?: string[];
  saida?: string;
}

export interface Signal9ShieldResponse {
  status: string;
  acoes?: string[];
  estado?: Signal9StateSnapshot;
  saida?: string;
}

export interface Signal9AlertEvent {
  risco: 'nominal' | 'atencao' | 'critico';
  riscos: string[];
  acoes_aplicadas: string[];
  signal9_guard?: Signal9GuardSummary;
}

export interface HostEnvironmentProfile {
  osType: 'android-termux' | 'android-shell' | 'linux' | 'windows' | 'macos' | string;
  platformLabel: string;
  distroOrAndroid?: string;
  deviceBrand?: string;
  deviceModel?: string;
  arch?: string;
  cpuCores?: number;
  ramTotalMb?: number;
  isTermux?: boolean;
  hasRoot?: boolean;
  privilegeLevel?: 'root-su' | 'uid-0' | 'sudo' | 'admin' | 'user' | string;
  capabilities?: {
    rootSu?: boolean;
    sudo?: boolean;
    adb?: boolean;
    docker?: boolean;
    cloudflared?: boolean;
    tor?: boolean;
    chrome?: boolean;
    chroot?: boolean;
    wakeLock?: boolean;
  };
  symbiosis?: {
    homeDir?: string;
    baseDir?: string;
    cwd?: string;
    hostScriptPath?: string;
    pythonExe?: string;
    pythonVersion?: string;
    shellBin?: string;
    shellFlavor?: string;
    pathSep?: string;
    workspaceDir?: string;
    logFiles?: {
      server?: string;
      app?: string;
      browser?: string;
    };
    tools?: Record<string, boolean>;
  };
}

export interface HostDiskVolume {
  unidade: string;
  rotulo?: string;
  livre_gb: number;
  total_gb: number;
  usado_gb?: number;
  uso_pct?: number;
  sistema_arquivos?: string;
  tipo?: string;
}

export interface HostTelemetry {
  timestamp?: string;
  ram_total_mb?: number;
  ram_disponivel_mb?: number;
  ram_usada_pct?: number;
  temperaturas_celsius?: Record<string, number>;
  temperaturas_fonte?: string[];
  sensores_status?: string;
  bateria?: string;
  chroot_ubuntu?: string;
  disco_livre?: string;
  discos?: HostDiskVolume[];
  cpu_modelo?: string;
  cpu_uso_pct?: number;
  gpus?: string[];
  admin_elevado?: boolean;
  uptime?: string;
  carga?: number[];
  navegador?: string;
  jobs_pendentes?: number;
  jobs_rodando?: number;
  runtimes?: Record<string, boolean | string>;
  signal9_guard?: Signal9GuardSummary;
  host_profile?: HostEnvironmentProfile;
}

export interface HostProcessItem {
  pid: number;
  ppid: number;
  user: string;
  name: string;
  command: string;
  packageName?: string;
  rssMb: number;
  ramPct: number;
  cpuPct: number;
  origem: 'android' | 'termux' | 'system';
  protected: boolean;
  killSafety?: 'safe' | 'restartable' | 'protected';
  friendlyLabel?: string;
  killNote?: string;
}

export interface HostProcessListResponse {
  status: string;
  root: boolean;
  gms_pausado?: boolean;
  host_profile?: HostEnvironmentProfile;
  ram_total_mb: number;
  ram_disponivel_mb: number;
  ram_usada_pct: number;
  total_processos: number;
  processos: HostProcessItem[];
}

export interface HostBatchKillResponse {
  status: string;
  killedCount: number;
  skippedProtected: number;
  freedEstimateMb: number;
  ram_total_mb?: number;
  ram_disponivel_mb?: number;
  ram_usada_pct?: number;
  saida: string;
}

export interface HostModoEnxutoResponse {
  status: string;
  modo: 'limpar_seguro' | 'pausar_gms' | 'restaurar_gms';
  gms_pausado?: boolean;
  pacotes_afetados?: string[];
  ram_antes_mb?: number;
  ram_depois_mb?: number;
  ram_ganho_mb?: number;
  ram_usada_pct?: number;
  saida: string;
}

export interface TabDispatchOrder {
  id: string;
  targetTab: 'browser' | 'code' | 'skills' | 'connectors' | 'host';
  instruction: string;
  autoExecute: boolean;
  switchToTab: boolean;
  browserUrl?: string;
  codeFilePath?: string;
  codeLanguage?: CodeLanguage;
  summary?: string;
  createdAt: number;
}

export interface BrowserElement {
  index: number;
  tag: string;
  text: string;
  placeholder?: string;
  href?: string;
  type?: string;
  selector: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type BrowserViewMode = 'host-stream' | 'http-inspect' | 'vnc' | 'study';

export interface StudyVideoItem {
  kind: 'video' | 'iframe';
  title: string;
  src: string;
  platform: string;
  tracks: Array<{ label: string; lang: string; src: string; kind: string }>;
  transcriptText?: string;
}

export interface StudyMaterialItem {
  title: string;
  url: string;
  kind: 'pdf' | 'doc' | 'slides' | 'link';
}

export interface StudyFlashcard {
  id: string;
  front: string;
  back: string;
  mastered?: boolean;
}

export interface StudyQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  selectedIndex?: number;
}

export interface BrowserStudyExtract {
  url: string;
  title: string;
  extractedAt: number;
  wordCount: number;
  headings: string[];
  fullText: string;
  videos: StudyVideoItem[];
  captionsText: string;
  materials: StudyMaterialItem[];
  iframeCount: number;
  notes?: string;
  error?: string;
}

export interface BrowserFrame {
  url: string;
  title: string;
  imageBase64?: string;
  imageMime?: string;
  imageBytes?: number;
  textSnippet: string;
  elements: BrowserElement[];
  formFields?: Array<{
    nome: string;
    tipo: string;
    valor: string;
    placeholder: string;
    rotulo: string;
  }>;
  timestamp: number;
  viewportWidth: number;
  viewportHeight: number;
  scrollY?: number;
  docHeight?: number;
  tabsCount?: number;
  seq?: number;
  mudou?: boolean;
  engine?: string;
  mode: 'host-stream' | 'http-inspect' | 'vnc';
  torMode?: boolean;
  profileId?: string;
  profileMode?: 'isolated' | 'shared';
  upgradeRequired?: boolean;
  error?: string;
}

export interface BrowserSessionRecord {
  id: string;
  name: string;
  profileMode: 'isolated' | 'shared';
  url: string;
  viewMode: BrowserViewMode;
  torMode: boolean;
  hybridSearch: boolean;
  aiWatchMode: boolean;
  lastFrame?: BrowserFrame | null;
  smartResolution?: SmartNavigateResult | null;
  studyData?: BrowserStudyExtract | null;
  flashcards?: StudyFlashcard[];
  quizQuestions?: StudyQuizQuestion[];
  conversationGoal?: string;
  copilotMessages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface TorBrowserStatus {
  active: boolean;
  torRunning: boolean;
  torInstalled: boolean;
  bootstrapping?: boolean;
  bootstrapPct?: number;
  installing?: boolean;
  torIp?: string;
  isTorConfirmed?: boolean;
  lastError?: string;
}

export interface SmartNavigateAlternative {
  title: string;
  url: string;
  source: string;
  isOnion?: boolean;
  snippet?: string;
}

export interface SmartNavigateResult {
  query: string;
  isDirectUrl: boolean;
  targetNetwork: 'darkweb' | 'tor-clearnet' | 'normal';
  actionType?: 'navigate' | 'click';
  clickedSelector?: string;
  clickedLabel?: string;
  selectedUrl: string;
  selectedTitle: string;
  reason: string;
  usedHybridSearch: boolean;
  torActivated?: boolean;
  alternatives: SmartNavigateAlternative[];
  frame?: BrowserFrame;
  status?: TorBrowserStatus;
}

export interface BackgroundJob {
  id: string;
  comando: string;
  tipo: 'normal' | 'root';
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  saida?: string;
  exit_code?: number;
  tentativas?: number;
  duracao?: number;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

export interface ToolTraceStep {
  id: string;
  name: string;
  args: Record<string, unknown>;
  output?: string;
  status: 'running' | 'completed' | 'error';
  timestamp: number;
}

export type AttachmentKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'office'
  | 'archive'
  | 'text'
  | 'binary';

export interface ChatAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: AttachmentKind;
  mediaUrl?: string;
  downloadUrl?: string;
  previewDataUrl?: string;
  fullDataUrl?: string;
  extractedText?: string;
  summaryNote?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  model?: string;
  cacheHit?: boolean;
  isAutoObservation?: boolean;
  toolSteps?: ToolTraceStep[];
  attachments?: ChatAttachment[];
}

export interface DashboardMemoryState {
  messages: ChatMessage[];
  rollingSummary: string;
  suggestions: string[];
  updatedAt: number;
  clearedAt?: number;
  summarizedCount?: number;
}

export interface LinkedContextFile {
  path: string;
  content: string;
}

export interface CodegenHistoryEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  language?: string;
  timestamp: number;
}

export type AgentScope = 'dashboard' | 'browser' | 'code' | 'skills' | 'connectors';

export interface CodeTerminalEntry {
  cmd: string;
  mode: 'normal' | 'root' | 'async';
  output: string;
  ts: number;
}

export interface A30InteractionLogEntry {
  id: string;
  timestamp: number;
  tab: WorkspaceTab;
  actionType:
    | 'skill_created'
    | 'skill_executed'
    | 'code_generated'
    | 'agent_execution'
    | 'browser_automation'
    | 'connector_action';
  title: string;
  userPrompt: string;
  aiReasoning: string;
  toolsUsed?: Array<{
    name: string;
    args?: Record<string, unknown>;
    outputSummary?: string;
  }>;
  skillName?: string;
  scriptPath?: string;
  language?: string;
  model?: string;
  cacheHit?: boolean;
  durationMs?: number;
}

export interface NvidiaCacheEntrySummary {
  keyHash: string;
  scope: string;
  model: string;
  promptPreview: string;
  hits: number;
  savedTokens: number;
  updatedAt: number;
}

export interface NvidiaCacheStats {
  entries: number;
  hits: number;
  misses: number;
  estimatedTokensSaved: number;
  hitRatePct: number;
  recentEntries: NvidiaCacheEntrySummary[];
}

export interface CodeBuffer {
  filePath: string;
  language: Exclude<CodeLanguage, 'auto'>;
  content: string;
  projectGoal: string;
  linkedFiles: LinkedContextFile[];
  history: CodegenHistoryEntry[];
  architectureNotes?: string;
  lastRunOutput?: string;
  lastRunError?: boolean;
  lastRunAt?: number;
}

export interface CodeSessionRecord {
  id: string;
  name: string;
  workspaceRoot?: string;
  template: string;
  requestedLang: CodeLanguage;
  model: string;
  codeBuffer: CodeBuffer;
  terminalLog: CodeTerminalEntry[];
  chatMessages?: ChatMessage[];
  workspaceFiles?: Array<{ tipo: 'dir' | 'file'; caminho: string; relativo: string }>;
  previewServerUrl?: string;
  previewServerPort?: number;
  explanation?: string;
  autoHealEnabled?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface NvidiaModelOption {
  id: string;
  label: string;
  specialty: string;
}

export const NVIDIA_MODELS: NvidiaModelOption[] = [
  {
    id: 'minimaxai/minimax-m3.1-flash',
    label: 'MiniMax M3.1 Flash (Agente · 1M)',
    specialty: 'Padrão Agente/Ferramentas: tool calling rápido, Termux e automação multi-etapas',
  },
  {
    id: 'deepseek-ai/deepseek-v4.1-flash',
    label: 'DeepSeek V4.1 Flash (Chat · 1M)',
    specialty: 'Padrão Chats/Conectores: respostas velozes, 1M contexto e alta estabilidade contra 503',
  },
  {
    id: 'qwen/qwen3-coder-480b',
    label: 'Qwen3 Coder 480B (Código)',
    specialty: 'Especialista pesado em programação (padrão Estúdio de Código)',
  },
  {
    id: 'mistralai/mistral-large-4',
    label: 'Mistral Large 4 (~1T / 52B)',
    specialty: 'Alta capacidade: código, function calling e instruções longas',
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b',
    label: 'Nemotron 3 Ultra (550B / 55B)',
    specialty: 'Topo da família Nemotron 3 para arquitetura de sistemas e agentes',
  },
  {
    id: 'qwen/qwen3.5-397b-a17b',
    label: 'Qwen 3.5 (397B / 17B)',
    specialty: 'Equilíbrio entre raciocínio, português e menor fila que modelos 1T+',
  },
  {
    id: 'moonshotai/kimi-k3.1-pro',
    label: 'Kimi K3.1 Pro (~3T · 1M)',
    specialty: 'Capacidade máxima para raciocínio pesado (maior latência / fila)',
  },
  {
    id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    label: 'Nemotron 3.5 Lightning (30B / 3B)',
    specialty: 'Ultra-rápido e raramente sofre 503 (rede de segurança NIM)',
  },
  {
    id: 'poolside/laguna-xs-2.1',
    label: 'Poolside Laguna XS 2.1',
    specialty: 'Enxuto e veloz focado em código (emergência NIM)',
  },
  {
    id: 'deepseek-v4-1-flash-1017',
    label: 'DeepSeek V4.1 Flash (Coarena)',
    specialty: 'Coarena grátis: ultra-rápido (~0.5s), ótimo para roteiros, JSON e chat',
  },
  {
    id: 'gpt-6-luna',
    label: 'GPT-6 Luna (Coarena)',
    specialty: 'Coarena grátis: rápido (~0.5s), equilibrado para tarefas diárias',
  },
  {
    id: 'gpt-6-1-terra',
    label: 'GPT-6.1 Terra (Coarena)',
    specialty: 'Coarena grátis: forte raciocínio, análise e geração estruturada',
  },
  {
    id: 'gpt-6-2-sol',
    label: 'GPT-6.2 Sol (Coarena)',
    specialty: 'Coarena grátis: modelo de topo para planejamento e criação avançada',
  },
];

export type VideoCallConnectionState = 'idle' | 'connecting' | 'connected' | 'error';

export type AvatarMirrorMode = 'mirror_all' | 'ai_voice_with_head';

export interface MotionMirrorState {
  detected: boolean;
  engine: 'mediapipe' | 'optical-fallback';
  yaw: number;
  pitch: number;
  roll: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  blinkLeft: number;
  blinkRight: number;
  jawOpen: number;
  smile: number;
  browRaise: number;
  gazeX?: number;
  gazeY?: number;
  mouthPucker?: number;
  cheekSquint?: number;
  leftHandRaised: boolean;
  rightHandRaised: boolean;
  leftHandPos: { x: number; y: number } | null;
  rightHandPos: { x: number; y: number } | null;
  handGestureLabel: string | null;
  confidence: number;
}

export interface LiveTranscriptTurn {
  id: string;
  speaker: 'user' | 'ai' | 'system';
  text: string;
  timestamp: number;
}

export interface GeminiLiveVoiceOption {
  id: string;
  display_name: string;
  description?: string;
  gender?: string;
  language_code?: string;
}

export type MemoryFactCategory =
  | 'user_profile'
  | 'preference'
  | 'system'
  | 'project'
  | 'workflow';

export interface MemoryFactRecord {
  id: string;
  category: MemoryFactCategory;
  subject: string;
  content: string;
  importance: 1 | 2 | 3;
  sourceTab: WorkspaceTab | 'global';
  createdAt: number;
  updatedAt: number;
}

export type CriticalErrorSeverity = 'critical' | 'high' | 'medium';

export interface CriticalErrorLessonRecord {
  id: string;
  sourceTab: WorkspaceTab | 'connectors' | 'server' | 'videocall';
  toolName?: string;
  errorSummary: string;
  wrongAssumption?: string;
  rootCause: string;
  preventionRule: string;
  severity: CriticalErrorSeverity;
  occurrences: number;
  resolved: boolean;
  lastOccurredAt: number;
  createdAt: number;
}

export interface ContactDossierRecord {
  id: string;
  channel: 'whatsapp' | 'telegram' | 'gmail' | 'other';
  contactKey: string;
  displayName: string;
  roleOrRelation: string;
  notes: string;
  pendingItems: string;
  preferredTone: string;
  lastInteractionAt: number;
  updatedAt: number;
}

export interface EpisodicMemoryHit {
  id: string;
  tab: WorkspaceTab | 'connectors' | 'videocall';
  role: 'user' | 'assistant' | 'system';
  content: string;
  toolsUsed?: string[];
  timestamp: number;
  snippet?: string;
}

export interface UnifiedMemoryStats {
  storageEngine: 'sqlite-fts5' | 'json-index';
  totalFacts: number;
  activeCriticalErrors: number;
  resolvedCriticalErrors: number;
  totalContacts: number;
  totalEpisodicMessages: number;
  lastUpdatedAt: number;
}

export interface UnifiedMemorySnapshot {
  facts: MemoryFactRecord[];
  criticalErrors: CriticalErrorLessonRecord[];
  contacts: ContactDossierRecord[];
  stats: UnifiedMemoryStats;
}

export interface ServerFullContextReport {
  generatedAt: number;
  officialClock: string;
  serverRuntime: {
    pid: number;
    nodeVersion: string;
    platform: string;
    arch: string;
    uptimeSec: number;
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
    heapAllocatedMb?: number;
    heapLimitMb: number;
    heapUsedOfLimitPct: number;
    systemMemFreeMb?: number;
    systemMemTotalMb?: number;
    containerMemFreeMb: number;
    containerMemTotalMb: number;
    activeAuthSessions: number;
  };
  hostProfile?: HostEnvironmentProfile | null;
  hostBridge: {
    configured: boolean;
    statusProbe?: 'available' | 'unavailable' | 'not_configured';
    hostUrlMasked: string;
    online: boolean;
    latencyMs?: number;
    wsConnected: boolean;
    engine?: string;
    versao?: string;
    error?: string;
  };
  termuxTelemetry?: Record<string, unknown> | null;
  hostTelemetry?: Record<string, unknown> | null;
  dataQuality?: {
    hostStatus: 'available' | 'unavailable' | 'not_configured';
    hostTelemetry: 'available' | 'unavailable' | 'not_configured';
    hostLogs: 'available' | 'unavailable' | 'not_configured';
    skills: 'available' | 'unavailable' | 'unknown';
    connectors: 'available' | 'unavailable' | 'unknown';
    skillsError?: string;
    connectorsError?: string;
    signal9: 'live' | 'cached' | 'stale-cache' | 'unavailable';
  };
  signal9Guard: {
    currentRisk: string;
    source?: 'live' | 'cached' | 'stale-cache' | 'unavailable';
    lastKnownRisk?: string;
    cacheAgeMs?: number;
    lastKnownSubprocesses?: number | null;
    subprocesses?: number | null;
    phantomKillerActive?: boolean | null;
    batteryWhitelist?: boolean | null;
    wakeLock?: boolean;
    lastCrashCacheAt?: number;
    lastCrashCache?: Record<string, unknown> | null;
  };
  hostLogsTailErrors: string[];
  skillsSummary: {
    available?: boolean;
    total: number;
    rootCount: number;
    recentFailures: Array<{ name: string; title: string; snippet: string }>;
  };
  connectorsSummary: {
    whatsappState: string;
    whatsappRulesActive: number;
    telegramState: string;
    gmailConnected: boolean;
    pendingApprovals: number;
    customConnectors: number;
    lastAutoReplyError?: string;
  } | null;
  aiEngine: {
    geminiConfigured: boolean;
    nvidiaConfigured: boolean;
    cacheHitRatePct: number;
    cacheEntries: number;
    estimatedTokensSaved: number;
    recentAiErrors: Array<{ title: string; tab: string; timestamp: number; snippet: string }>;
  };
  memorySummary: UnifiedMemoryStats;
  unresolvedCriticalErrors: Array<{
    id: string;
    severity: CriticalErrorSeverity;
    sourceTab: string;
    errorSummary: string;
    preventionRule: string;
    occurrences: number;
  }>;
  unresolvedErrorCounts?: { total: number; critical: number; high: number; medium: number };
  healthVerdict: 'nominal' | 'attention' | 'critical';
  diagnosticHighlights: string[];
  recommendedActions: string[];
}

export interface FileBackupSnapshot {
  id: string;
  filePath: string;
  sourceTool: string;
  previousContent: string;
  newContent: string;
  bytesBefore: number;
  bytesAfter: number;
  createdAt: number;
}

export type ScheduledTaskTrigger = 'interval_minutes' | 'daily_time' | 'watchdog';

export type ScheduledTaskAction =
  | 'command'
  | 'skill'
  | 'server_audit'
  | 'workspace_digest'
  | 'watchdog_check';

export interface ScheduledTaskRecord {
  id: string;
  name: string;
  enabled: boolean;
  trigger: ScheduledTaskTrigger;
  intervalMinutes?: number;
  dailyTime?: string; // HH:MM in America/Sao_Paulo
  action: ScheduledTaskAction;
  payload: string; // shell cmd, skill name/args, or JSON threshold config
  notifyWhatsAppTarget?: string;
  lastRunAt?: number;
  nextRunAt?: number;
  lastStatus?: 'ok' | 'error' | 'alert';
  lastOutput?: string;
  runCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface SchedulerAlertEvent {
  id: string;
  taskId: string;
  taskName: string;
  severity: 'info' | 'warning' | 'critical';
  summary: string;
  timestamp: number;
}

export interface GithubOAuthUser {
  login: string;
  name: string;
  avatarUrl: string;
  htmlUrl: string;
}

export interface GithubOAuthStatus {
  connected: boolean;
  configured: boolean;
  redirectUri: string;
  user: GithubOAuthUser | null;
}

export interface GithubRepoItem {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  description: string;
  defaultBranch: string;
  htmlUrl: string;
  updatedAt: string;
  language: string;
  stargazersCount: number;
}

export interface GithubTreeEntry {
  name: string;
  path: string;
  type: 'file' | 'dir' | 'submodule' | 'symlink';
  size: number;
  sha: string;
  htmlUrl: string;
}

export interface GithubFileContent {
  name: string;
  path: string;
  branch: string;
  sha: string;
  size: number;
  content: string;
  isBinary: boolean;
  htmlUrl: string;
}

export interface GithubBranchItem {
  name: string;
  sha: string;
  protected: boolean;
}

export interface GithubCommitItem {
  sha: string;
  message: string;
  author: string;
  date: string;
  htmlUrl: string;
}



