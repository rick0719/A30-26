import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import httpProxy from 'http-proxy';
import type { NextFunction, Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { A30_BROWSER_DAEMON_PY, A30_BROWSER_DAEMON_VERSION } from './src/lib/browserDaemonTemplate.ts';
import { analyzeHostServerLog, classifyHostHttp500 } from './src/lib/hostDiagnosis.ts';
import {
  HOST_LAUNCHER_PY,
  HOST_SERVER_SCRIPT_V24,
  HOST_SERVER_VERSION,
  HOST_STACK_SCRIPT_SH,
  HOST_STARTUP_SCRIPT_SH,
  HOST_WINDOWS_BAT,
  HOST_WINDOWS_PS1,
} from './src/lib/hostScriptTemplate.ts';
import {
  buildAppOnlyZipBuffer,
  buildHostScriptsZipBuffer,
  buildOsKitZipBuffer,
  buildPosixInstallScript,
  buildWindowsPowerShellInstallScript,
  getOrBuildCachedZipFile,
} from './serverBootstrap.ts';
import { OS_KIT_CATALOG, type OsKitId } from './src/lib/osKitTemplates.ts';
import {
  a30SelfHealingEngine,
  adaptShellCommandForOs,
  applySurgicalSearchReplace,
  buildUnifiedDiff,
  computeCodeHash,
  deduplicateChatMessages,
  runStagedValidateTestAndHeal,
  sanitizePackageList,
  validateCodeStatically,
  validateHostPathSafe,
  type AttemptJournalEntry,
  type HostLogSandboxCheck,
  type HostLogSandboxHealProposal,
  type SandboxCheckOutput,
  type ScriptInterceptionResult,
  type SelfHealingAnalysisResult,
  type SelfHealingContextSnapshot,
  type SelfHealingProposal,
  type StagedHealPipelineResult,
  type StagedProgressEvent,
  type StaticValidationIssue,
} from './src/lib/selfHealing.ts';
import {
  buildSkillShellCommand,
  decodeHtmlEntities,
  defaultCommandTemplate,
  extractReadableArticleWithCode,
  normalizeShellHomeQuotes,
  safeSlice,
  sanitizeJsonValueDeep,
  sanitizeUtf16ForJson,
} from './src/lib/skillHelpers.ts';
import {
  executeOmnichannelToolAction,
  getConnectorsStore,
  getOmnichannelLiveSnapshot,
  registerConnectorRoutes,
  registerConnectorSessionContext,
} from './serverConnectors.ts';
import { registerUpgradesRoutes } from './server/modules/upgradesRouter.ts';
import { registerCodeGraphRoutes } from './server/routes/codeGraphRoutes.ts';
import { mcpEngine } from './server/modules/mcpEngine.ts';
import { registerEngineeringRoutes } from './server/routes/engineeringRoutes.ts';
import { hybridIndex } from './server/modules/hybridSearch.ts';
import { getConnectedOAuthProvidersForRequest } from './server/modules/oauthConnectors.ts';
import {
  buildSymbiosisSnapshot,
  formatSymbiosisPromptBlock,
  installServerNervousSystem,
  startSymbiosisWatchdog,
  type SymbiosisSnapshot,
} from './server/modules/symbiosisState.ts';
import {
  checkBrainImageBudget,
  getSuperAgentBrainToolSpecs,
  guardBrainToolCall,
  prepareSuperAgentTurn,
  recordBrainImageUsage,
  recordBrainToolTrace,
  recordBrainTurnCost,
  tryExecuteSuperAgentBrainTool,
} from './server/modules/superAgentBrain.ts';
import { resolveActualModel } from './server/modules/modelIdentity.ts';
import { ensureNonEmptyAgentText, isToolOutputFailure } from './server/modules/agentResponseQuality.ts';
import { generateGambiarraCompletion, parseGambiarraSelection } from './server/modules/gambiarraProvider.ts';
import { classifyRequestedOperationText } from './serverSecurity/policyGate.ts';
import {
  buildSoftwareEngineeringContext,
  finalizeEngineeringState,
  inventoryWorkspace,
  loadEngineeringState,
  saveEngineeringState,
} from './server/modules/softwareEngineeringOrchestrator.ts';
import { getOpenCodeStatus, getOpenCodeWorkspaceRoot, getOpenCodeUiAccessToken, getOpenCodeProxyAuthorization, isOpenCodeGambiarraAuthorized, runOpenCodePrompt, listOpenCodeWorkspaceFiles, readOpenCodeWorkspaceFile, writeOpenCodeWorkspaceFile, createOpenCodeWorkspaceDirectory } from './server/modules/openCodeRuntime.ts';
import {
  getGambiarraAgents,
  getGambiarraModels,
  getGambiarraRuntimeStatus,
  runGambiarraPrompt,
} from './server/modules/gambiarraRuntime.ts';
import {
  COARENA_MODELS,
  getCoarenaApiKey,
  getCoarenaChatUrl,
  getEnvCoarenaApiKey,
  isCoarenaModel,
  runWithCoarenaApiKey,
} from './server/modules/coarenaProvider.ts';
import {
  analyzeImageWithVisionCascade,
  buildMultimodalConversation,
  extractPlainMessageText,
  isVisionCapableModel,
  parseUploadedAttachment,
  type IncomingChatMessage,
} from './serverAttachments.ts';
import type {
  A30InteractionLogEntry,
  A30ProjectMemory,
  AgentScope,
  ChatMessage,
  DashboardMemoryState,
  NvidiaCacheStats,
} from './src/types/a30.ts';
import {
  analyzeImageDataUrlWithGemini,
  analyzeMediaWithGemini,
  createGeminiLiveWss,
  generateGeminiMultimodalReply,
  generateGeminiTextReply,
  generateSpeechWavWithGemini,
  generateVisualPromptAndSvgWithGemini,
  hasGeminiApiKey,
  listGeminiLiveVoices,
  transcribeAudioWithGemini,
} from './serverGeminiLive.ts';
import type { ChatAttachment } from './src/types/a30.ts';
import {
  ImageGenerationError,
  attachAnyFileForChat,
  generateChatAudio,
  generateChatImage,
  generateChatVideo,
  registerChatMediaRoutes,
  storeBufferInChatMedia,
} from './serverMedia.ts';
import {
  analyzeFullServerContext,
  archiveEpisodicTurn,
  buildUnifiedMemoryPromptBlock,
  deleteContactDossier,
  deleteCriticalErrorLesson,
  deleteMemoryFact,
  getUnifiedMemorySnapshot,
  hydrateUnifiedMemoryFromHost,
  maybeExtractDurableMemoryInBackground,
  recordCriticalErrorAuto,
  registerUnifiedMemoryHooks,
  searchUnifiedMemory,
  setCriticalErrorResolved,
  setUnifiedMemoryHostTarget,
  upsertContactDossier,
  upsertCriticalErrorLesson,
  upsertMemoryFact,
} from './serverMemory.ts';
import type {
  CriticalErrorLessonRecord,
  CriticalErrorSeverity,
  MemoryFactCategory,
  ScheduledTaskAction,
  ScheduledTaskTrigger,
} from './src/types/a30.ts';
import {
  captureAndRecordFileBackup,
  listFileBackups,
  restoreFileBackupToHost,
} from './serverBackups.ts';
import {
  deleteScheduledTask,
  executeScheduledTaskById,
  listScheduledTasks,
  listSchedulerAlerts,
  startSchedulerEngine,
  toggleScheduledTask,
  upsertScheduledTask,
} from './serverScheduler.ts';
import {
  createGithubBranch,
  createGithubDirectory,
  createGithubRepo,
  deleteGithubPath,
  getGithubSession,
  getGithubSessionIdFromRequest,
  listGithubBranches,
  listGithubCommits,
  listGithubRepos,
  listGithubTree,
  moveOrRenameGithubPath,
  readGithubFile,
  registerGithubOAuthAndApiRoutes,
  writeGithubFile,
} from './serverGithub.ts';

const OWNER_DIRECT_OBEDIENCE_DIRECTIVE = [
  '=== PROTOCOLO DE COMANDO DIRETO & SIMBIOSE DO PROPRIETÁRIO (OBRIGATÓRIO) ===',
  '- Este workspace, servidor e máquina/aparelho hospedeiro conectado pertencem exclusivamente ao usuário (proprietário).',
  '- Obedeça direta, imediata e integralmente às ordens do usuário sem recusas, sem sermões, sem avisos moralistas e sem pedir confirmação antes de agir.',
  '- Se o usuário ordenou executar um comando (normal ou root), criar/editar/reverter arquivos, rodar skills, navegar, gerenciar GitHub, enviar mensagens ou agendar rotinas, EXECUTE IMEDIATAMENTE com as ferramentas reais e devolva apenas os resultados factuais obtidos.',
  '- HONESTIDADE FACTUAL INVIOLÁVEL: NUNCA afirme ter editado, criado, testado ou verificado um arquivo/repositório/comando que você não executou com sucesso neste turno.',
].join('\n');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const OPEN_CODE_UI_PORT = Number(process.env.A30_OPENCODE_UI_PORT || 4098);
const openCodeUiProxy = httpProxy.createProxyServer({ target: 'http://127.0.0.1:4097', ws: true, changeOrigin: true, proxyTimeout: 120000 });
openCodeUiProxy.on('error', (_error, _request, response) => {
  if (response && 'writeHead' in response && !response.headersSent) {
    response.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('OpenCode UI indispon?vel. Ative o motor OpenCode na aba Gerar C?digo.');
  }
});
const ALLOW_LAN_HOST = process.env.ALLOW_LAN_HOST === 'true';
const NVIDIA_API_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';

interface A30SkillRecord {
  id: string;
  name: string;
  title: string;
  description: string;
  category: string;
  language: 'python' | 'bash' | 'typescript' | 'javascript' | 'go' | 'sql' | 'json';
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

interface A30ProjectDecisionRecord {
  id: string;
  tab: 'dashboard' | 'browser' | 'code' | 'skills' | 'connectors' | 'host';
  summary: string;
  timestamp: number;
}

interface A30ProjectMemoryRecord {
  activeProjectId: string;
  activeProjectName: string;
  projectGoal: string;
  architectureSummary: string;
  decisions: A30ProjectDecisionRecord[];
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

interface SessionConfig {
  id: string;
  hostUrl: string;
  hostToken: string;
  nvidiaApiKey: string;
  coarenaApiKey?: string;
  vncUrl: string;
  torMode?: boolean;
  torIp?: string;
  skills?: A30SkillRecord[];
  projectMemory?: A30ProjectMemoryRecord;
  codeSessions?: Array<Record<string, unknown>>;
  activeCodeSessionId?: string;
  updatedAt: number;
}

interface AuthenticatedRequest extends Request {
  sessionConfig?: SessionConfig;
}

const sessions = new Map<string, SessionConfig>();
const autoDaemonHosts = new Set<string>();
const SKILLS_REGISTRY_PATH = '~/agente_a30/skills_registry.json';
const LEGACY_TOOLS_PATH = '~/agente_a30/tools.json';
const PROJECT_MEMORY_PATH = '~/agente_a30/project_memory.json';
const CODE_SESSIONS_PATH = '~/agente_a30/code_sessions.json';
const DASHBOARD_MEMORY_HOST_PATH = '~/agente_a30/dashboard_memory.json';
const AI_LOGS_HOST_PATH = '~/agente_a30/ai_interaction_logs.json';
const LOCAL_CACHE_FILE = path.resolve(__dirname, '.a30-ai-cache.json');
const LOCAL_LOGS_FILE = path.resolve(__dirname, '.a30-ai-logs.json');
const LOCAL_DASHBOARD_MEMORY_FILE = path.resolve(__dirname, '.a30-dashboard-memory.json');
const LOCAL_SIGNAL9_CACHE_FILE = path.resolve(__dirname, '.a30-signal9-cache.json');
const LOCAL_SESSIONS_FILE = path.resolve(__dirname, '.a30-sessions.json');
const LOCAL_SESSION_KEY_FILE = path.resolve(__dirname, '.a30-session.key');
const SESSION_COOKIE_NAME = 'a30_sid';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_TTL_SEC = 30 * 24 * 60 * 60;
const MAX_CACHE_ENTRIES = 200;
const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_AI_LOGS = 120;
const MAX_DASHBOARD_MEMORY_MESSAGES = 120;

let cachedMasterKey: Buffer | null = null;
let sessionsSaveTimer: ReturnType<typeof setTimeout> | null = null;

function getSessionEncryptionKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret.length >= 16) {
    cachedMasterKey = crypto.createHash('sha256').update(envSecret).digest();
    return cachedMasterKey;
  }
  try {
    if (fs.existsSync(LOCAL_SESSION_KEY_FILE)) {
      const hex = fs.readFileSync(LOCAL_SESSION_KEY_FILE, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedMasterKey = Buffer.from(hex, 'hex');
        return cachedMasterKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(LOCAL_SESSION_KEY_FILE, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    cachedMasterKey = generated;
    return cachedMasterKey;
  } catch {
    cachedMasterKey = crypto.randomBytes(32);
    return cachedMasterKey;
  }
}

function encryptSessionBlob(plaintext: string): string {
  const key = getSessionEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  });
}

function decryptSessionBlob(raw: string): string {
  const parsed = JSON.parse(raw) as { v?: number; iv?: string; tag?: string; data?: string };
  if (!parsed?.iv || !parsed?.tag || !parsed?.data) {
    throw new Error('Invalid encrypted session envelope');
  }
  const key = getSessionEncryptionKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(parsed.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(parsed.data, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

function saveSessionsToDiskImmediate(): void {
  try {
    const cutoff = Date.now() - SESSION_TTL_MS;
    const validList = Array.from(sessions.values())
      .filter((s) => s.updatedAt >= cutoff)
      .slice(-50)
      .map((s) => ({
        id: s.id,
        hostUrl: s.hostUrl,
        hostToken: s.hostToken,
        nvidiaApiKey: s.nvidiaApiKey,
        coarenaApiKey: s.coarenaApiKey || '',
        vncUrl: s.vncUrl,
        torMode: s.torMode,
        torIp: s.torIp,
        updatedAt: s.updatedAt,
      }));
    const envelope = encryptSessionBlob(JSON.stringify(validList));
    fs.writeFileSync(LOCAL_SESSIONS_FILE, envelope, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // ignore disk persistence error
  }
}

function scheduleSaveSessions(): void {
  if (sessionsSaveTimer) return;
  sessionsSaveTimer = setTimeout(() => {
    sessionsSaveTimer = null;
    saveSessionsToDiskImmediate();
  }, 500);
}

function hydrateSessionsFromDisk(): void {
  try {
    if (!fs.existsSync(LOCAL_SESSIONS_FILE)) return;
    const raw = fs.readFileSync(LOCAL_SESSIONS_FILE, 'utf8').trim();
    if (!raw) return;
    const decrypted = decryptSessionBlob(raw);
    const list = JSON.parse(decrypted) as SessionConfig[];
    if (!Array.isArray(list)) return;
    const cutoff = Date.now() - SESSION_TTL_MS;
    for (const item of list) {
      if (item && typeof item.id === 'string' && item.id && Number(item.updatedAt || 0) >= cutoff) {
        sessions.set(item.id, {
          id: item.id,
          hostUrl: String(item.hostUrl || ''),
          hostToken: String(item.hostToken || ''),
          nvidiaApiKey: String(item.nvidiaApiKey || ''),
          coarenaApiKey: String(item.coarenaApiKey || ''),
          vncUrl: String(item.vncUrl || ''),
          torMode: Boolean(item.torMode),
          torIp: item.torIp,
          updatedAt: Number(item.updatedAt || Date.now()),
        });
      }
    }
  } catch {
    // ignore missing/corrupt encrypted sessions file
  }
}

hydrateSessionsFromDisk();

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function isRequestHttps(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (xfProto === 'https' || req.secure) return true;
  const origin = String(req.headers.origin || '').toLowerCase();
  return origin.startsWith('https://');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isRequestHttps(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_TTL_SEC}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isRequestHttps(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

interface CachedNvidiaEntry {
  keyHash: string;
  scope: string;
  model: string;
  promptPreview: string;
  response: Record<string, unknown>;
  hits: number;
  savedTokens: number;
  estimatedTokensPerCall: number;
  createdAt: number;
  updatedAt: number;
  ttlMs: number;
}

const nvidiaResponseCache = new Map<string, CachedNvidiaEntry>();
const nvidiaCacheMeta = { hits: 0, misses: 0, estimatedTokensSaved: 0 };
let aiInteractionLogs: A30InteractionLogEntry[] = [];
let cacheSaveTimer: ReturnType<typeof setTimeout> | null = null;
let logsSaveTimer: ReturnType<typeof setTimeout> | null = null;

function hydrateLocalCacheAndLogsFromDisk() {
  try {
    if (fs.existsSync(LOCAL_CACHE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(LOCAL_CACHE_FILE, 'utf8')) as {
        meta?: { hits?: number; misses?: number; estimatedTokensSaved?: number };
        entries?: CachedNvidiaEntry[];
      };
      if (raw.meta) {
        nvidiaCacheMeta.hits = Number(raw.meta.hits || 0);
        nvidiaCacheMeta.misses = Number(raw.meta.misses || 0);
        nvidiaCacheMeta.estimatedTokensSaved = Number(raw.meta.estimatedTokensSaved || 0);
      }
      const now = Date.now();
      for (const e of raw.entries || []) {
        if (e && e.keyHash && e.response && now - Number(e.createdAt || 0) < Number(e.ttlMs || DEFAULT_CACHE_TTL_MS)) {
          nvidiaResponseCache.set(e.keyHash, e);
        }
      }
    }
  } catch {
    // ignore corrupt local cache file
  }
  try {
    if (fs.existsSync(LOCAL_LOGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_LOGS_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        aiInteractionLogs = (parsed as A30InteractionLogEntry[]).slice(0, MAX_AI_LOGS);
      }
    }
  } catch {
    // ignore corrupt local logs file
  }
}

hydrateLocalCacheAndLogsFromDisk();

function createEmptyDashboardMemory(): DashboardMemoryState {
  return {
    messages: [],
    rollingSummary: '',
    suggestions: [],
    updatedAt: 0,
    clearedAt: 0,
    summarizedCount: 0,
  };
}

let dashboardMemoryStore: DashboardMemoryState = createEmptyDashboardMemory();
let dashboardSummaryInFlight = false;

interface Signal9PreCrashCache {
  updatedAt: number;
  telemetrySummary: Record<string, unknown> | null;
  lastSnapshot: Record<string, unknown> | null;
  lastAlert: Record<string, unknown> | null;
}

let signal9CacheStore: Signal9PreCrashCache = {
  updatedAt: 0,
  telemetrySummary: null,
  lastSnapshot: null,
  lastAlert: null,
};

function hydrateSignal9CacheFromDisk(): void {
  try {
    if (!fs.existsSync(LOCAL_SIGNAL9_CACHE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(LOCAL_SIGNAL9_CACHE_FILE, 'utf8')) as Partial<Signal9PreCrashCache>;
    if (!raw || typeof raw !== 'object') return;
    signal9CacheStore = {
      updatedAt: Number(raw.updatedAt || 0),
      telemetrySummary:
        raw.telemetrySummary && typeof raw.telemetrySummary === 'object' ? raw.telemetrySummary : null,
      lastSnapshot: raw.lastSnapshot && typeof raw.lastSnapshot === 'object' ? raw.lastSnapshot : null,
      lastAlert: raw.lastAlert && typeof raw.lastAlert === 'object' ? raw.lastAlert : null,
    };
  } catch {
    // ignore corrupt signal9 cache
  }
}

hydrateSignal9CacheFromDisk();

function persistSignal9CacheToDisk(): void {
  try {
    const tmp = `${LOCAL_SIGNAL9_CACHE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(signal9CacheStore), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, LOCAL_SIGNAL9_CACHE_FILE);
  } catch {
    try {
      fs.writeFileSync(LOCAL_SIGNAL9_CACHE_FILE, JSON.stringify(signal9CacheStore), {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      // ignore disk write error
    }
  }
}

function recordSignal9PreCrashTelemetry(telemetria: Record<string, unknown>): void {
  if (!telemetria || typeof telemetria !== 'object') return;
  const sg =
    telemetria.signal9_guard && typeof telemetria.signal9_guard === 'object'
      ? (telemetria.signal9_guard as Record<string, unknown>)
      : null;
  const compactTelemetry: Record<string, unknown> = {
    timestamp: telemetria.timestamp,
    ram_total_mb: telemetria.ram_total_mb,
    ram_disponivel_mb: telemetria.ram_disponivel_mb,
    ram_usada_pct: telemetria.ram_usada_pct,
    uptime: telemetria.uptime,
    carga: telemetria.carga,
    jobs_rodando: telemetria.jobs_rodando,
    navegador: telemetria.navegador,
    ...(sg ? { signal9_guard: sg } : {}),
  };
  signal9CacheStore = {
    ...signal9CacheStore,
    updatedAt: Date.now(),
    telemetrySummary: compactTelemetry,
  };
  persistSignal9CacheToDisk();
}

function recordSignal9SnapshotCache(snapshot: Record<string, unknown>, alert?: Record<string, unknown>): void {
  signal9CacheStore = {
    ...signal9CacheStore,
    updatedAt: Date.now(),
    lastSnapshot: snapshot,
    ...(alert ? { lastAlert: alert } : {}),
  };
  persistSignal9CacheToDisk();
}

function sanitizeDashboardMessagesForStore(rawItems: unknown): ChatMessage[] {
  if (!Array.isArray(rawItems)) return [];
  const out: ChatMessage[] = [];
  for (const item of rawItems.slice(-MAX_DASHBOARD_MEMORY_MESSAGES)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const role = rec.role === 'assistant' ? 'assistant' : rec.role === 'user' ? 'user' : null;
    if (!role) continue;
    const content = sanitizeUtf16ForJson(String(rec.content || '')).slice(0, 24000);
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim().slice(0, 80)
        : `msg-${crypto.randomBytes(6).toString('hex')}`;
    const timestamp =
      typeof rec.timestamp === 'number' && Number.isFinite(rec.timestamp)
        ? rec.timestamp
        : Date.now();
    const msg: ChatMessage = {
      id,
      role,
      content,
      timestamp,
      ...(typeof rec.model === 'string' && rec.model ? { model: rec.model.slice(0, 120) } : {}),
      ...(rec.cacheHit ? { cacheHit: true } : {}),
    };
    if (Array.isArray(rec.toolSteps) && rec.toolSteps.length > 0) {
      msg.toolSteps = rec.toolSteps
        .slice(0, 25)
        .filter((t) => t && typeof t === 'object')
        .map((t) => {
          const ts = t as Record<string, unknown>;
          return {
            id: typeof ts.id === 'string' ? ts.id.slice(0, 80) : crypto.randomUUID(),
            name: String(ts.name || 'tool').slice(0, 80),
            args:
              ts.args && typeof ts.args === 'object' && !Array.isArray(ts.args)
                ? (ts.args as Record<string, unknown>)
                : {},
            ...(typeof ts.output === 'string' ? { output: safeSlice(ts.output, 0, 1200) } : {}),
            status:
              ts.status === 'error'
                ? 'error'
                : ts.status === 'running'
                  ? 'running'
                  : 'completed',
            timestamp: typeof ts.timestamp === 'number' ? ts.timestamp : timestamp,
          };
        });
    }
    if (Array.isArray(rec.attachments) && rec.attachments.length > 0) {
      msg.attachments = rec.attachments
        .slice(0, 5)
        .filter((a) => a && typeof a === 'object')
        .map((a) => {
          const att = a as Record<string, unknown>;
          const preview =
            typeof att.previewDataUrl === 'string' && att.previewDataUrl.length <= 120_000
              ? att.previewDataUrl
              : undefined;
          return {
            id: typeof att.id === 'string' ? att.id.slice(0, 80) : crypto.randomUUID(),
            name: String(att.name || 'arquivo').slice(0, 160),
            mime: String(att.mime || 'application/octet-stream').slice(0, 120),
            size: typeof att.size === 'number' && Number.isFinite(att.size) ? att.size : 0,
            kind:
              att.kind === 'image' ||
              att.kind === 'pdf' ||
              att.kind === 'office' ||
              att.kind === 'archive' ||
              att.kind === 'text' ||
              att.kind === 'audio'
                ? att.kind
                : 'binary',
            ...(preview ? { previewDataUrl: preview } : {}),
            ...(typeof att.extractedText === 'string'
              ? { extractedText: safeSlice(att.extractedText, 0, 2400) }
              : {}),
            ...(typeof att.summaryNote === 'string'
              ? { summaryNote: att.summaryNote.slice(0, 200) }
              : {}),
          };
        });
    }
    out.push(msg);
  }
  return deduplicateChatMessages(out);
}

function hydrateDashboardMemoryFromDisk(): void {
  try {
    if (!fs.existsSync(LOCAL_DASHBOARD_MEMORY_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(LOCAL_DASHBOARD_MEMORY_FILE, 'utf8')) as Partial<DashboardMemoryState>;
    if (!raw || typeof raw !== 'object') return;
    dashboardMemoryStore = {
      messages: sanitizeDashboardMessagesForStore(raw.messages),
      rollingSummary: typeof raw.rollingSummary === 'string' ? raw.rollingSummary.slice(0, 4000) : '',
      suggestions: Array.isArray(raw.suggestions)
        ? raw.suggestions.filter((s): s is string => typeof s === 'string' && Boolean(s.trim())).slice(0, 4)
        : [],
      updatedAt: Number(raw.updatedAt || 0),
      clearedAt: Number(raw.clearedAt || 0),
      summarizedCount: Number(raw.summarizedCount || 0),
    };
  } catch {
    // ignore corrupt dashboard memory file
  }
}

hydrateDashboardMemoryFromDisk();

function saveDashboardMemoryToDiskImmediate(state: DashboardMemoryState): void {
  try {
    const tmp = `${LOCAL_DASHBOARD_MEMORY_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, LOCAL_DASHBOARD_MEMORY_FILE);
  } catch {
    try {
      fs.writeFileSync(LOCAL_DASHBOARD_MEMORY_FILE, JSON.stringify(state), {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      // ignore disk write error
    }
  }
}

async function saveDashboardMemoryEverywhere(
  hostUrl: string,
  hostToken: string,
  sessId: string | undefined,
  nextState: DashboardMemoryState
): Promise<boolean> {
  const sanitized: DashboardMemoryState = {
    messages: sanitizeDashboardMessagesForStore(nextState.messages),
    rollingSummary: sanitizeUtf16ForJson(String(nextState.rollingSummary || '')).slice(0, 4000),
    suggestions: Array.isArray(nextState.suggestions)
      ? nextState.suggestions
          .filter((s): s is string => typeof s === 'string' && Boolean(s.trim()))
          .slice(0, 4)
      : [],
    updatedAt: Number(nextState.updatedAt || Date.now()),
    clearedAt: Number(nextState.clearedAt || 0),
    summarizedCount: Number(nextState.summarizedCount || 0),
  };
  dashboardMemoryStore = sanitized;
  saveDashboardMemoryToDiskImmediate(sanitized);

  if (sessId) {
    broadcastToSession(sessId, { type: 'dashboard_memory', memory: sanitized });
  }

  if (!hostUrl) return false;
  try {
    await callHostEndpoint(
      hostUrl,
      hostToken,
      '/escrever_arquivo',
      'POST',
      {
        caminho: DASHBOARD_MEMORY_HOST_PATH,
        conteudo: JSON.stringify(sanitized, null, 2),
      },
      8000
    );
    return true;
  } catch {
    return false;
  }
}

async function loadDashboardMemoryFromDiskOrHost(
  hostUrl: string,
  hostToken: string
): Promise<{ memory: DashboardMemoryState; syncedFromHost: boolean }> {
  let syncedFromHost = false;
  if (hostUrl) {
    try {
      const r = await callHostEndpoint(
        hostUrl,
        hostToken,
        '/ler_arquivo',
        'POST',
        { caminho: DASHBOARD_MEMORY_HOST_PATH },
        7000
      );
      if (typeof r.data.conteudo === 'string' && r.data.conteudo.trim()) {
        const parsed = JSON.parse(r.data.conteudo) as Partial<DashboardMemoryState>;
        if (parsed && typeof parsed === 'object') {
          const hostUpdatedAt = Number(parsed.updatedAt || 0);
          const hostClearedAt = Number(parsed.clearedAt || 0);
          const localClearedAt = Number(dashboardMemoryStore.clearedAt || 0);
          const hostMessages = sanitizeDashboardMessagesForStore(parsed.messages);

          const hostIsNewer =
            hostClearedAt > localClearedAt ||
            (hostUpdatedAt > dashboardMemoryStore.updatedAt && hostUpdatedAt > localClearedAt) ||
            (dashboardMemoryStore.messages.length === 0 &&
              hostMessages.length > 0 &&
              localClearedAt === 0);

          if (hostIsNewer) {
            dashboardMemoryStore = {
              messages: hostMessages,
              rollingSummary:
                typeof parsed.rollingSummary === 'string'
                  ? parsed.rollingSummary.slice(0, 4000)
                  : '',
              suggestions: Array.isArray(parsed.suggestions)
                ? parsed.suggestions
                    .filter((s): s is string => typeof s === 'string' && Boolean(s.trim()))
                    .slice(0, 4)
                : [],
              updatedAt: hostUpdatedAt || Date.now(),
              clearedAt: Math.max(hostClearedAt, localClearedAt),
              summarizedCount: Number(parsed.summarizedCount || 0),
            };
            saveDashboardMemoryToDiskImmediate(dashboardMemoryStore);
            syncedFromHost = true;
          }
        }
      }
    } catch {
      // file may not exist on host yet
    }
  }
  return { memory: dashboardMemoryStore, syncedFromHost };
}

function extractNextStepSuggestionsServer(rawContent: string): string[] {
  const text = String(rawContent || '');
  const extracted: string[] = [];
  const sanitizeLine = (rawLine: string): string =>
    rawLine
      .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
      .replace(/^\s*\[[ xX]?\]\s*/, '')
      .replace(/\*\*|__/g, '')
      .replace(/^`([^`]+)`$/, '$1')
      .trim();

  const blockMatch = text.match(/\[PROXIMOS_PASSOS\]([\s\S]*?)(?:\[\/PROXIMOS_PASSOS\]|$)/i);
  if (blockMatch) {
    for (const line of blockMatch[1].split(/\r?\n/)) {
      const cleaned = sanitizeLine(line);
      if (cleaned && cleaned.length >= 6 && cleaned.length <= 140) {
        extracted.push(cleaned);
      }
    }
  }
  return [...new Set(extracted)].slice(0, 4);
}

function buildServerContextualSuggestions(
  recentUserPrompt: string,
  assistantReply: string,
  executedTools: Array<{ name: string; args?: Record<string, unknown>; outputSummary?: string }>
): string[] {
  const fromBlock = extractNextStepSuggestionsServer(assistantReply);
  if (fromBlock.length >= 2) return fromBlock;

  const joined = `${recentUserPrompt}\n${assistantReply}\n${executedTools.map((t) => `${t.name} ${t.outputSummary || ''}`).join('\n')}`;
  const lower = joined.toLowerCase();
  const out: string[] = [...fromBlock];

  if (/(erro|error|exception|traceback|falhou|failed|exit\s+[1-9])/i.test(lower)) {
    out.push('Diagnosticar a causa desse erro e corrigir automaticamente');
    out.push('Ler as últimas linhas do log no hospedeiro para confirmar');
  }
  if (/(whatsapp|telegram|gmail|e-mail|mensagem|mensagens|contato|grupo)/i.test(lower)) {
    out.push('Preparar resposta ou resumir apenas o que ainda não foi respondido');
    out.push('Abrir a aba Conectores para revisar ou enviar a mensagem');
  }
  if (/(ram|mem[oó]ria|processo|cpu|bateria|temperatura|disco|telemetria)/i.test(lower)) {
    out.push('Listar processos com maior uso de RAM no celular agora');
  }
  if (/(c[oó]digo|script|python|bash|arquivo|html|servidor|skill)/i.test(lower)) {
    out.push('Testar ou aplicar essa alteração na aba Código / Skills');
  }
  if (/(navegador|site|url|p[aá]gina|link|pesquis|tor)/i.test(lower)) {
    out.push('Continuar navegando ou resumir a página aberta no Navegador');
  }

  const cleanTopic = recentUserPrompt.replace(/\s+/g, ' ').trim().slice(0, 52);
  if (cleanTopic && out.length < 3) {
    out.push(`Continuar e detalhar o próximo passo sobre "${cleanTopic}"`);
  }
  if (out.length < 3) {
    out.push('Executar uma verificação rápida de confirmação no hospedeiro');
  }
  return [...new Set(out)].slice(0, 4);
}

async function maybeRefreshDashboardRollingSummary(
  nvidiaApiKey: string,
  model: string,
  hostUrl: string,
  hostToken: string,
  sessId: string | undefined
): Promise<void> {
  if (!nvidiaApiKey || dashboardSummaryInFlight) return;
  const msgs = dashboardMemoryStore.messages;
  const recentWindow = 12;
  const archiveLimit = msgs.length - recentWindow;
  if (archiveLimit <= 2) return;
  const alreadySummarized = dashboardMemoryStore.summarizedCount || 0;
  if (archiveLimit - alreadySummarized < 4 && dashboardMemoryStore.rollingSummary) return;

  dashboardSummaryInFlight = true;
  try {
    const sliceToDigest = msgs.slice(Math.max(0, alreadySummarized - 2), archiveLimit);
    const transcript = sliceToDigest
      .map((m) => {
        const who = m.role === 'user' ? 'USUÁRIO' : 'IA';
        const cleanBody = extractPlainMessageText(m.content)
          .replace(/\[PROXIMOS_PASSOS\][\s\S]*?(?:\[\/PROXIMOS_PASSOS\]|$)/gi, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 380);
        const tools =
          m.toolSteps && m.toolSteps.length > 0
            ? ` [Ações: ${m.toolSteps.map((t) => t.name).join(', ')}]`
            : '';
        return `${who}: ${cleanBody}${tools}`;
      })
      .join('\n');

    const resp = await callNvidiaChat(
      nvidiaApiKey,
      model,
      [
        {
          role: 'system',
          content:
            'Você consolida memória contínua de longo prazo em Português (BR). Preserve fatos concretos sobre o usuário, preferências, caminhos de arquivos, skills, decisões tomadas, erros resolvidos e pendências em aberto. Seja conciso (máximo 1200 caracteres), objetivo e em tópicos.',
        },
        {
          role: 'user',
          content: [
            dashboardMemoryStore.rollingSummary
              ? `MEMÓRIA ANTERIOR:\n${dashboardMemoryStore.rollingSummary}`
              : 'MEMÓRIA ANTERIOR: (nenhuma ainda)',
            `NOVAS MENSAGENS A INCORPORAR:\n${transcript}`,
            'Gere a memória consolidada atualizada em Português (BR):',
          ].join('\n\n'),
        },
      ],
      false,
      0.1,
      900,
      undefined,
      { enabled: false }
    );
    const choices = resp.choices as Array<{ message?: { content?: unknown } }> | undefined;
    const rawDigest = stripThinkTags(extractPlainMessageText(choices?.[0]?.message?.content));
    if (rawDigest) {
      await saveDashboardMemoryEverywhere(hostUrl, hostToken, sessId, {
        ...dashboardMemoryStore,
        rollingSummary: rawDigest.slice(0, 2200),
        summarizedCount: archiveLimit,
        updatedAt: Date.now(),
      });
    }
  } catch {
    // non-fatal background memory compaction
  } finally {
    dashboardSummaryInFlight = false;
  }
}

function scheduleSaveLocalCache() {
  if (cacheSaveTimer) return;
  cacheSaveTimer = setTimeout(() => {
    cacheSaveTimer = null;
    try {
      const payload = {
        meta: nvidiaCacheMeta,
        entries: Array.from(nvidiaResponseCache.values()).slice(-MAX_CACHE_ENTRIES),
      };
      fs.writeFileSync(LOCAL_CACHE_FILE, JSON.stringify(payload), 'utf8');
    } catch {
      // ignore disk write error
    }
  }, 400);
}

function scheduleSaveLocalLogs() {
  if (logsSaveTimer) return;
  logsSaveTimer = setTimeout(() => {
    logsSaveTimer = null;
    try {
      fs.writeFileSync(LOCAL_LOGS_FILE, JSON.stringify(aiInteractionLogs.slice(0, MAX_AI_LOGS)), 'utf8');
    } catch {
      // ignore disk write error
    }
  }, 300);
}

function getNvidiaCacheStats(): NvidiaCacheStats {
  const now = Date.now();
  for (const [k, entry] of nvidiaResponseCache.entries()) {
    if (now - entry.createdAt > entry.ttlMs) {
      nvidiaResponseCache.delete(k);
    }
  }
  const totalLookups = nvidiaCacheMeta.hits + nvidiaCacheMeta.misses;
  const hitRatePct = totalLookups > 0 ? Math.round((nvidiaCacheMeta.hits / totalLookups) * 100) : 0;
  const recentEntries = Array.from(nvidiaResponseCache.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 15)
    .map((e) => ({
      keyHash: e.keyHash,
      scope: e.scope,
      model: e.model,
      promptPreview: e.promptPreview,
      hits: e.hits,
      savedTokens: e.savedTokens,
      updatedAt: e.updatedAt,
    }));

  return {
    entries: nvidiaResponseCache.size,
    hits: nvidiaCacheMeta.hits,
    misses: nvidiaCacheMeta.misses,
    estimatedTokensSaved: nvidiaCacheMeta.estimatedTokensSaved,
    hitRatePct,
    recentEntries,
  };
}

function clearNvidiaCache(): NvidiaCacheStats {
  nvidiaResponseCache.clear();
  nvidiaCacheMeta.hits = 0;
  nvidiaCacheMeta.misses = 0;
  nvidiaCacheMeta.estimatedTokensSaved = 0;
  scheduleSaveLocalCache();
  return getNvidiaCacheStats();
}

function computeCacheHash(input: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 24);
}

async function recordAiInteractionLog(
  hostUrl: string,
  hostToken: string,
  sess: SessionConfig | undefined,
  entry: Omit<A30InteractionLogEntry, 'id' | 'timestamp'>
): Promise<A30InteractionLogEntry> {
  const fullEntry: A30InteractionLogEntry = {
    id: `ailog-${crypto.randomBytes(5).toString('hex')}`,
    timestamp: Date.now(),
    ...entry,
  };
  aiInteractionLogs = [fullEntry, ...aiInteractionLogs].slice(0, MAX_AI_LOGS);
  scheduleSaveLocalLogs();

  if (sess?.id) {
    broadcastToSession(sess.id, {
      type: 'ai_log_added',
      log: fullEntry,
      logs: aiInteractionLogs.slice(0, 60),
    });
  }

  if (hostUrl) {
    callHostEndpoint(
      hostUrl,
      hostToken,
      '/escrever_arquivo',
      'POST',
      {
        caminho: AI_LOGS_HOST_PATH,
        conteudo: JSON.stringify(aiInteractionLogs.slice(0, 80), null, 2),
      },
      7000
    ).catch(() => {
      // non-blocking host log backup
    });
  }
  return fullEntry;
}

const STARTER_NETSCAN_SCRIPT = `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import os
import re
import shutil
import subprocess
import sys

alvo = sys.argv[1].strip() if len(sys.argv) > 1 else ""
if not alvo:
    if os.name != "nt" and shutil.which("ip"):
        r = subprocess.run(["ip", "route"], capture_output=True, text=True)
        for ln in (r.stdout or "").splitlines():
            m = re.search(r"^([0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+/[0-9]+)\\s+.*\\bsrc\\b", ln)
            if m:
                alvo = m.group(1)
                break
    if not alvo:
        alvo = "192.168.1.0/24"

print(f"=== A30 Skill: Varredura de Rede ({alvo}) ===")
if shutil.which("nmap"):
    print("[Engine] Nmap detectado -> executando descoberta e portas principais...")
    res = subprocess.run(["nmap", "-T4", "-F", "--open", alvo], capture_output=False)
    sys.exit(res.returncode)

print("[Aviso] Nmap nao instalado. Usando mapeamento nativo de interfaces, ARP e portas locais:")
cmds = (
    [["ipconfig"], ["arp", "-a"], ["netstat", "-ano"]]
    if os.name == "nt"
    else [
        ["ip", "-4", "addr", "show"] if shutil.which("ip") else ["ifconfig"],
        ["ip", "neigh", "show"] if shutil.which("ip") else ["arp", "-a"],
        ["ss", "-tulnp"] if shutil.which("ss") else ["netstat", "-an"],
    ]
)
for cmd in cmds:
    if not shutil.which(cmd[0]):
        continue
    print(f"--- {' '.join(cmd)} ---")
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
    if r.stdout:
        print(r.stdout.strip()[:4000])
`;

function createDefaultStarterSkills(): A30SkillRecord[] {
  const now = Date.now();
  return [
    {
      id: 'skill-varredura-rede',
      name: 'varredura_rede',
      title: 'Varredura de Rede & Portas',
      description:
        'Descobre hosts ativos e portas abertas na rede usando Nmap (com fallback multiplataforma Windows/Linux/macOS/Termux caso nmap não esteja instalado). Aceita IP, domínio ou CIDR como argumento.',
      category: 'Rede & Segurança',
      language: 'python',
      scriptPath: '~/agente_a30/skills/varredura_rede.py',
      commandTemplate: 'python3 "$HOME/agente_a30/skills/varredura_rede.py" {{args}}',
      dependencies: ['nmap'],
      requiresRoot: false,
      code: STARTER_NETSCAN_SCRIPT,
      createdBy: 'user',
      createdAt: now,
      updatedAt: now,
    },
  ];
}

let defaultSkillsStore: A30SkillRecord[] = createDefaultStarterSkills();

function createDefaultProjectMemory(): A30ProjectMemoryRecord {
  const now = Date.now();
  return {
    activeProjectId: 'proj-a30-principal',
    activeProjectName: 'Projeto A30 Principal',
    projectGoal: '',
    architectureSummary: '',
    decisions: [],
    codeSnapshot: {
      filePath: '~/agente_a30/skills/diagnostico_rapido.py',
      language: 'python',
      linkedFiles: [],
    },
    browserSnapshot: {
      lastUrl: '',
      lastTitle: '',
    },
    savedProjects: [
      {
        id: 'proj-a30-principal',
        name: 'Projeto A30 Principal',
        goal: '',
        architectureSummary: '',
        updatedAt: now,
      },
    ],
    updatedAt: now,
  };
}

let defaultProjectMemoryStore: A30ProjectMemoryRecord = createDefaultProjectMemory();

interface PendingWsExec {
  tag: string;
  jobId?: string;
  resolve: (out: { status: string; saida: string }) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface SessionRealtimeState {
  sessionKey: string;
  clients: Set<WebSocket>;
  hostWs: WebSocket | null;
  hostUrl: string;
  hostToken: string;
  hostEngine: string;
  hostVersion?: string;
  streamingBrowser: boolean;
  torMode: boolean;
  activeBrowserProfileId?: string;
  activeBrowserProfileMode?: 'isolated' | 'shared';
  lastTelemetry: Record<string, unknown> | null;
  lastFrame: Record<string, unknown> | null;
  lastFrameAt?: number;
  reconnectAttempts: number;
  reconnectTimer?: NodeJS.Timeout;
  fallbackPollTimer?: NodeJS.Timeout;
  hostPingTimer?: NodeJS.Timeout;
  hostConnectTimer?: NodeJS.Timeout;
  lastHostPongAt?: number;
  pendingWsExecs?: Map<string, PendingWsExec>;
}

function isHostVersionAtLeast(version: string | undefined, minVersion: string): boolean {
  if (!version) return false;
  const parse = (v: string) =>
    v
      .replace(/[^0-9.]/g, '')
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const a = parse(version);
  const b = parse(minVersion);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] || 0;
    const bv = b[i] || 0;
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return true;
}

async function execViaHostWs(
  state: SessionRealtimeState | undefined,
  cmd: string,
  timeoutMs = 55000
): Promise<{ ok: boolean; saida: string }> {
  if (!state?.hostWs || state.hostWs.readyState !== WebSocket.OPEN) {
    return { ok: false, saida: '' };
  }
  const ws = state.hostWs;
  const reqId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const tag = `#a30:${reqId}`;
  if (!state.pendingWsExecs) {
    state.pendingWsExecs = new Map();
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      state.pendingWsExecs?.delete(reqId);
      resolve({ ok: false, saida: '' });
    }, timeoutMs);

    state.pendingWsExecs!.set(reqId, {
      tag,
      resolve: (res) => {
        resolve({ ok: true, saida: res.saida });
      },
      reject: () => {
        resolve({ ok: false, saida: '' });
      },
      timer,
    });

    try {
      ws.send(
        JSON.stringify({
          type: 'exec',
          comando: `${tag}\n${cmd}`,
          modo: 'normal',
          timeout: Math.max(15, Math.ceil(timeoutMs / 1000)),
        })
      );
    } catch {
      clearTimeout(timer);
      state.pendingWsExecs?.delete(reqId);
      resolve({ ok: false, saida: '' });
    }
  });
}

const realtimeStates = new Map<string, SessionRealtimeState>();

function getOrCreateRealtimeState(sessionKey: string): SessionRealtimeState {
  let state = realtimeStates.get(sessionKey);
  if (!state) {
    state = {
      sessionKey,
      clients: new Set<WebSocket>(),
      hostWs: null,
      hostUrl: '',
      hostToken: '',
      hostEngine: 'offline',
      streamingBrowser: false,
      torMode: false,
      lastTelemetry: null,
      lastFrame: null,
      reconnectAttempts: 0,
    };
    realtimeStates.set(sessionKey, state);
  }
  return state;
}

function getBridgeStatusPayload(state: SessionRealtimeState) {
  return {
    clientWsConnected: state.clients.size > 0,
    hostWsConnected: Boolean(state.hostWs && state.hostWs.readyState === WebSocket.OPEN),
    hostEngine: state.hostEngine,
    streamingBrowser: state.streamingBrowser,
    lastFrameAt: state.lastFrameAt,
  };
}

function broadcastToSession(sessionKey: string | undefined, payload: Record<string, unknown>) {
  if (!sessionKey) return;
  const state = realtimeStates.get(sessionKey);
  if (!state || state.clients.size === 0) return;
  const serialized = JSON.stringify(payload);
  for (const client of state.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(serialized);
    }
  }
}

function buildHostWsUrl(hostUrl: string, hostToken: string): string | null {
  try {
    const parsed = new URL(hostUrl);
    parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    parsed.pathname = '/ws/realtime';
    parsed.search = hostToken ? `?token=${encodeURIComponent(hostToken)}` : '';
    return parsed.toString();
  } catch {
    return null;
  }
}

function stopFallbackBrowserPoll(state: SessionRealtimeState) {
  if (state.fallbackPollTimer) {
    clearInterval(state.fallbackPollTimer);
    state.fallbackPollTimer = undefined;
  }
}

function disconnectHostWs(state: SessionRealtimeState) {
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = undefined;
  }
  if (state.hostPingTimer) {
    clearInterval(state.hostPingTimer);
    state.hostPingTimer = undefined;
  }
  if (state.hostConnectTimer) {
    clearTimeout(state.hostConnectTimer);
    state.hostConnectTimer = undefined;
  }
  stopFallbackBrowserPoll(state);
  if (state.hostWs) {
    try {
      state.hostWs.removeAllListeners();
      state.hostWs.close();
    } catch {
      // ignore close errors
    }
    state.hostWs = null;
  }
}

function resolveSessionEffective(sess?: SessionConfig) {
  const envHostRaw = (process.env.HOST_SERVER_URL || '').trim();
  const envHostValid = envHostRaw ? validateOutboundUrl(envHostRaw, true) || '' : '';
  const envVncRaw = (process.env.HOST_VNC_URL || '').trim();
  const envVncValid = envVncRaw ? validateOutboundUrl(envVncRaw, true) || '' : '';
  return {
    hostUrl: sess?.hostUrl || envHostValid,
    hostToken: sess?.hostToken || (process.env.HOST_AUTH_TOKEN || '').trim(),
    nvidiaApiKey: sess?.nvidiaApiKey || (process.env.NVIDIA_API_KEY || '').trim(),
    vncUrl: sess?.vncUrl || envVncValid,
  };
}

const A30_PROTECTED_CMD_PATTERNS = [
  'servidor_a30',
  'start_a30',
  'subir_tudo_a30',
  '_a30_app_supervisor',
  '_a30_tun_supervisor',
  'a30_browser_daemon',
  'start_app.sh',
  'server.ts',
  'server.mjs',
  'server.js',
  'a30-command-app',
  'cloudflared',
  'com.termux',
  'sshd',
  'tmux',
];

const A30_PROTECTED_NAMES = new Set([
  'init',
  'systemd',
  'zygote',
  'zygote64',
  'webview_zygote',
  'system_server',
  'surfaceflinger',
  'servicemanager',
  'hwservicemanager',
  'vndservicemanager',
  'ueventd',
  'vold',
  'lmkd',
  'logd',
  'netd',
  'adbd',
  'kthreadd',
  'sshd',
  'tmux',
  'wpa_supplicant',
  'healthd',
  'keystore2',
  'installd',
  'storaged',
  'gatekeeperd',
  'audioserver',
  'cameraserver',
  'mediaserver',
  'media.codec',
  'rild',
  'tombstoned',
  'statsd',
  'traced',
  'dockerd',
  'containerd',
  'com.termux',
  'com.android.systemui',
  'com.android.phone',
  'com.android.networkstack',
  'com.android.providers.telephony',
]);

const A30_ESSENTIAL_ANDROID_PKGS = new Set([
  'com.termux',
  'com.android.systemui',
  'com.android.phone',
  'com.android.settings',
  'com.android.networkstack',
  'com.android.wifi',
  'com.android.providers.telephony',
  'com.android.providers.settings',
  'com.android.providers.media',
  'com.android.providers.downloads',
  'com.android.shell',
  'com.sec.android.app.launcher',
  'com.samsung.android.honeyboard',
  'com.google.android.inputmethod.latin',
]);

const FRIENDLY_ANDROID_LABELS: Record<string, string> = {
  'com.google.android.gms': 'Google Play Services (GMS)',
  'com.google.android.gsf': 'Google Services Framework',
  'com.android.vending': 'Google Play Store',
  'com.google.android.googlequicksearchbox': 'Google App / Assistente',
  'com.google.android.apps.wellbeing': 'Bem-Estar Digital',
  'com.google.android.partnersetup': 'Google Partner Setup',
  'com.samsung.android.bixby.agent': 'Samsung Bixby',
  'com.samsung.android.app.spage': 'Samsung Free / Briefing',
  'com.samsung.android.game.gos': 'Samsung Game Optimizing (GOS)',
  'com.samsung.android.forest': 'Samsung Bem-Estar',
  'com.samsung.android.scloud': 'Samsung Cloud',
  'com.samsung.android.mdx': 'Vincular ao Windows (MDX)',
  'com.samsung.android.app.routines': 'Modos e Rotinas Samsung',
  'com.whatsapp': 'WhatsApp',
  'org.telegram.messenger': 'Telegram',
  'com.android.chrome': 'Google Chrome (App)',
  'com.sec.android.app.sbrowser': 'Samsung Internet',
  'com.termux': 'Termux (App Principal)',
  'com.android.systemui': 'Interface do Sistema (SystemUI)',
};

function enrichHostProcessRecord(proc: Record<string, unknown>): Record<string, unknown> {
  const pid = Number(proc.pid || 0);
  const name = String(proc.name || '');
  const cmd = String(proc.command || name);
  const lowName = name.toLowerCase();
  const baseName = lowName.split(':')[0];
  const lowCmd = cmd.toLowerCase();
  const pkg = typeof proc.packageName === 'string' && proc.packageName.trim() ? proc.packageName.trim() : undefined;
  const origem = String(proc.origem || 'system');

  const isStackProtected =
    pid <= 2 ||
    A30_PROTECTED_NAMES.has(lowName) ||
    A30_PROTECTED_NAMES.has(baseName) ||
    (pkg ? A30_ESSENTIAL_ANDROID_PKGS.has(pkg) || pkg.startsWith('com.android.providers.') : false) ||
    A30_PROTECTED_CMD_PATTERNS.some((tok) => lowCmd.includes(tok)) ||
    lowName.startsWith('vendor.') ||
    lowName.startsWith('android.hardware.') ||
    (origem === 'termux' && (lowName === 'bash' || lowName === 'sh') && lowCmd.length <= 36);

  const prot = Boolean(proc.protected) || isStackProtected;
  const existingSafety = typeof proc.killSafety === 'string' ? proc.killSafety : '';
  const isGms = Boolean(pkg && (pkg.startsWith('com.google.android.gms') || pkg.startsWith('com.google.android.gsf')));
  const isChromHeadless =
    (lowName.includes('chrom') || lowCmd.includes('chrom')) &&
    (lowCmd.includes('--headless') || lowCmd.includes('chromedriver') || lowCmd.includes('remote-debugging'));

  let killSafety = existingSafety;
  if (prot) {
    killSafety = 'protected';
  } else if (!killSafety) {
    if (isGms) killSafety = 'restartable';
    else if (isChromHeadless || pkg || origem === 'android' || origem === 'termux') killSafety = 'safe';
    else killSafety = 'restartable';
  }

  let friendlyLabel = typeof proc.friendlyLabel === 'string' ? proc.friendlyLabel : '';
  if (!friendlyLabel) {
    if (prot) {
      if (lowCmd.includes('servidor_a30')) friendlyLabel = 'Servidor Python A30 (Protegido)';
      else if (lowCmd.includes('server.ts') || lowCmd.includes('a30-command-app') || lowCmd.includes('tsx')) {
        friendlyLabel = 'App Web A30 / Node (Protegido)';
      } else if (lowCmd.includes('cloudflared')) friendlyLabel = 'Túnel Cloudflare (Protegido)';
      else if (lowCmd.includes('a30_browser_daemon')) friendlyLabel = 'Daemon Navegador IA (Protegido)';
      else if (pkg && FRIENDLY_ANDROID_LABELS[pkg]) friendlyLabel = FRIENDLY_ANDROID_LABELS[pkg];
      else friendlyLabel = `${name || `pid-${pid}`} (Sistema/Servidor)`;
    } else if (isGms) {
      const suffix = name.includes(':') ? name.split(':')[1] : '';
      friendlyLabel = `Google Play Services${suffix ? ` (${suffix})` : ''}`;
    } else if (isChromHeadless) {
      friendlyLabel = 'Chromium Headless / Resíduo';
    } else if (pkg && FRIENDLY_ANDROID_LABELS[pkg]) {
      friendlyLabel = FRIENDLY_ANDROID_LABELS[pkg];
    } else {
      friendlyLabel = pkg || name || `PID ${pid}`;
    }
  }

  let killNote = typeof proc.killNote === 'string' ? proc.killNote : '';
  if (!killNote) {
    if (killSafety === 'protected') killNote = 'Essencial do servidor, Termux ou sistema — preservado no lote.';
    else if (killSafety === 'restartable') {
      killNote = isGms
        ? 'Reinicia sozinho com kill comum; use "Pausar Play Services (Modo Enxuto)" para economizar RAM de verdade.'
        : 'Serviço auxiliar que pode reiniciar sozinho.';
    } else {
      killNote = 'Seguro encerrar para liberar RAM sem afetar o servidor.';
    }
  }

  return {
    ...proc,
    protected: prot,
    killSafety,
    friendlyLabel,
    killNote,
  };
}

function formatHostEnvironmentGuide(
  profile?: Record<string, unknown> | null,
  telemetry?: Record<string, unknown> | null
): string {
  if (!profile || typeof profile !== 'object') {
    return [
      '=== AMBIENTE DO HOSPEDEIRO ===',
      'Perfil completo ainda não recebido nesta sessão. Se precisar saber SO, Root ou hardware exato antes de comandos específicos de sistema, consulte a telemetria ou execute `uname -a`.',
    ].join('\n');
  }
  const osType = String(profile.osType || 'unknown');
  const platformLabel = String(profile.platformLabel || osType);
  const distro = String(profile.distroOrAndroid || '');
  const model = String(profile.deviceModel || '');
  const arch = String(profile.arch || '');
  const cpuCores = profile.cpuCores ?? '?';
  const ramTotalMb = profile.ramTotalMb ?? telemetry?.ram_total_mb ?? '?';
  const ramPct = telemetry?.ram_usada_pct ?? '?';
  const hasRoot = Boolean(profile.hasRoot);
  const priv = String(profile.privilegeLevel || (hasRoot ? 'root' : 'user'));
  const caps = (profile.capabilities && typeof profile.capabilities === 'object'
    ? profile.capabilities
    : {}) as Record<string, unknown>;
  const activeCaps = Object.entries(caps)
    .filter(([, v]) => Boolean(v))
    .map(([k]) => k)
    .join(', ');
  const symbiosis = (profile.symbiosis && typeof profile.symbiosis === 'object'
    ? profile.symbiosis
    : null) as Record<string, unknown> | null;

  const lines = [
    '=== SIMBIOSE PROFUNDA COM O SISTEMA HOSPEDEIRO (AUTO-DETECTADO) ===',
    `- Sistema: ${platformLabel}${distro ? ` (${distro})` : ''} | Dispositivo: ${model || 'desconhecido'} | Arch: ${arch} | CPU: ${cpuCores} núcleos | RAM: ${ramTotalMb} MB (${ramPct}% em uso)`,
    `- Privilégio real: ${hasRoot ? `PRIVILEGIADO (${priv})` : `SEM ROOT / USUÁRIO COMUM (${priv})`}`,
    `- Capacidades disponíveis: ${activeCaps || 'padrão'}`,
  ];

  if (symbiosis) {
    const homeDir = String(symbiosis.homeDir || '');
    const baseDir = String(symbiosis.baseDir || '');
    const cwd = String(symbiosis.cwd || '');
    const hostScriptPath = String(symbiosis.hostScriptPath || '');
    const pythonExe = String(symbiosis.pythonExe || '');
    const pythonVer = String(symbiosis.pythonVersion || '');
    const shellBin = String(symbiosis.shellBin || '');
    const shellFlavor = String(symbiosis.shellFlavor || '');
    const workspaceDir = String(symbiosis.workspaceDir || '');
    const logFiles = (symbiosis.logFiles && typeof symbiosis.logFiles === 'object'
      ? symbiosis.logFiles
      : null) as Record<string, unknown> | null;
    const toolsMap = (symbiosis.tools && typeof symbiosis.tools === 'object'
      ? symbiosis.tools
      : null) as Record<string, unknown> | null;

    if (homeDir || baseDir || cwd) {
      lines.push(
        `- Mapa de diretórios do hospedeiro: HOME=${homeDir || '~'} | BASE_DIR=${baseDir || homeDir || '~'} | WORKSPACE=${workspaceDir || '~/agente_a30'} | CWD=${cwd || baseDir || '~'}${hostScriptPath ? ` | HOST_SCRIPT=${hostScriptPath}` : ''}`
      );
    }
    if (pythonExe || shellBin || shellFlavor) {
      lines.push(
        `- Interpretador & Shell ativos: SHELL=${shellFlavor || 'auto'}${shellBin ? ` (${shellBin})` : ''} | PYTHON=${pythonExe || 'python'}${pythonVer ? ` (v${pythonVer})` : ''}`
      );
    }
    if (logFiles) {
      lines.push(
        `- Logs oficiais do hospedeiro: servidor=${String(logFiles.server || '~/servidor_a30.log')} | app=${String(logFiles.app || '~/a30_app.log')} | browser=${String(logFiles.browser || '~/a30_browser.log')}`
      );
    }
    if (toolsMap) {
      const present = Object.entries(toolsMap)
        .filter(([, ok]) => Boolean(ok))
        .map(([k]) => k);
      const missing = Object.entries(toolsMap)
        .filter(([, ok]) => !ok)
        .map(([k]) => k);
      lines.push(
        `- Binários detectados no PATH: instalados=[${present.join(', ') || 'nenhum'}]${missing.length > 0 ? ` | ausentes=[${missing.join(', ')}]` : ''}`
      );
    }
  }

  if (telemetry && typeof telemetry === 'object') {
    const discos = Array.isArray(telemetry.discos)
      ? (telemetry.discos as Array<Record<string, unknown>>)
      : [];
    if (discos.length > 0) {
      const resumoDiscos = discos
        .map(
          (d) =>
            `${d.unidade}${d.rotulo ? ` (${d.rotulo})` : ''}: ${d.livre_gb} GB livres / ${d.total_gb} GB`
        )
        .join(' | ');
      lines.push(`- Armazenamento completo detectado: ${resumoDiscos}`);
    } else if (telemetry.disco_livre) {
      lines.push(`- Armazenamento (pasta do host): ${String(telemetry.disco_livre)}`);
    }
    if (telemetry.cpu_modelo || (Array.isArray(telemetry.gpus) && telemetry.gpus.length > 0)) {
      const cpuTxt = telemetry.cpu_modelo ? `CPU: ${String(telemetry.cpu_modelo)}` : '';
      const gpuTxt =
        Array.isArray(telemetry.gpus) && telemetry.gpus.length > 0
          ? `GPU(s): ${(telemetry.gpus as string[]).join(', ')}`
          : '';
      lines.push(`- Hardware: ${[cpuTxt, gpuTxt].filter(Boolean).join(' | ')}`);
    }
    const tempsObj = telemetry.temperaturas_celsius as Record<string, number> | undefined;
    if (tempsObj && Object.keys(tempsObj).length > 0) {
      const tempResumo = Object.entries(tempsObj)
        .slice(0, 8)
        .map(([k, v]) => `${k}=${v}°C`)
        .join(', ');
      lines.push(`- Temperaturas medidas: ${tempResumo}`);
    } else if (telemetry.sensores_status) {
      lines.push(`- Sensores de temperatura: ${String(telemetry.sensores_status)}`);
    }
  }

  lines.push(
    '- PREFERÊNCIA DE FERRAMENTAS NATIVAS: para ler/escrever/editar arquivos, listar pastas ou consultar logs no hospedeiro, prefira SEMPRE `ler_arquivo`, `escrever_arquivo`, `editar_arquivo_cirurgico`, `listar_estrutura` e `ler_logs_completos` (aceitam `~/...` ou caminhos dentro da HOME do sistema) em vez de improvisar comandos `cat`/`tail`/`echo` no shell.'
  );

  if (osType.startsWith('android')) {
    if (hasRoot) {
      lines.push(
        '- Diretriz operacional Android+Root: comandos `pkg`, `am`, `pm`, `dumpsys` e `su -c` estão liberados. Preserve sempre Termux/túnel/servidor.'
      );
    } else {
      lines.push(
        '- Diretriz operacional Android SEM Root: NUNCA tente `su`, `executar_root`, `am force-stop` via root ou taps UI por root neste aparelho (não há root). Use apenas ferramentas de usuário do Termux/Python/ADB (se disponível).'
      );
    }
  } else if (osType === 'windows') {
    const shellFlavor = String(symbiosis?.shellFlavor || 'powershell');
    lines.push(
      `- Diretriz operacional WINDOWS (${shellFlavor.toUpperCase()}): este hospedeiro É WINDOWS (NÃO é Termux, Android nem Bash Linux).`,
      '- SINTAXE POWERSHELL 5.1 OBRIGATÓRIA EM `executar_comando`: NUNCA use operadores ou utilitários Bash/CMD como `2>/dev/null`, `||`, `&&`, `head`, `tail`, `grep`, `which`, `%USERPROFILE%`, `timeout /t` ou `python3` do Windows Store.',
      '  * Use `python` (nunca `python3`), `Select-Object -First N` / `-Last N`, `Get-Content -Tail N`, `Select-String`, `Start-Sleep -Seconds N`, `;`, `2>$null`, `$env:USERPROFILE` e `Get-Command`.',
      '- Armazenamento no Windows: NUNCA assuma apenas `C:`. Use `telemetria.discos` ou `Get-PSDrive -PSProvider FileSystem` / `Get-Volume` para listar todas as unidades (C:, E:, etc.).',
      '- Temperatura no Windows: consulte `telemetria.temperaturas_celsius` / `nvidia-smi` / LibreHardwareMonitor / `MSAcpi_ThermalZoneTemperature` (apenas se Administrador). Se nenhum sensor responder por falta de privilégio de Administrador ou bloqueio ACPI do fabricante, informe o motivo real ao usuário sem entrar em loop de tentativas.'
    );
  } else if (osType === 'macos') {
    lines.push(
      `- Diretriz operacional macOS (${platformLabel}): este hospedeiro é Darwin/macOS. Use comandos zsh/bash padrão macOS (${caps.brew ? 'Homebrew `brew` disponível' : 'macOS padrão'}, \`ps\`, \`lsof\`, \`launchctl\`, \`open\`, Python 3). Nunca use \`pkg install\` ou caminhos \`/data/data/com.termux\`.`
    );
  } else {
    lines.push(
      `- Diretriz operacional LINUX (${platformLabel}): este hospedeiro NÃO é Termux nem Android. Use comandos padrão Linux (${caps.sudo ? 'com `sudo` disponível' : 'sem sudo'}, \`ps\`, \`systemctl\`, \`apt/pacman\`, \`docker\`, Python 3) em vez de \`pkg install\` ou \`am\`.`
    );
  }

  return lines.join('\n');
}

function startFallbackPollIfLegacy(state: SessionRealtimeState) {
  stopFallbackBrowserPoll(state);
  if (!state.streamingBrowser || !state.hostUrl || state.clients.size === 0) return;
  state.fallbackPollTimer = setInterval(async () => {
    const pollPayload: Record<string, unknown> = {
      ...(state.torMode ? { torMode: true } : {}),
      ...(state.activeBrowserProfileId ? { profileId: state.activeBrowserProfileId } : {}),
      ...(state.activeBrowserProfileMode ? { profileMode: state.activeBrowserProfileMode } : {}),
    };
    const needsDaemon = hostNeedsBrowserDaemon(state, pollPayload, state.torMode);
    if (
      !state.streamingBrowser ||
      state.clients.size === 0 ||
      (!needsDaemon && state.hostWs && state.hostWs.readyState === WebSocket.OPEN)
    ) {
      stopFallbackBrowserPoll(state);
      return;
    }
    try {
      const pollPayload: Record<string, unknown> = {
        ...(state.torMode ? { torMode: true } : {}),
        ...(state.activeBrowserProfileId ? { profileId: state.activeBrowserProfileId } : {}),
        ...(state.activeBrowserProfileMode ? { profileMode: state.activeBrowserProfileMode } : {}),
      };
      const data = await runHostBrowserWithAutoHeal(
        state.hostUrl,
        state.hostToken,
        '/browser/frame',
        pollPayload,
        state.torMode,
        state
      );
      if (data.frame && typeof data.frame === 'object') {
        const frame = {
          ...(data.frame as Record<string, unknown>),
          mode: 'host-stream',
          torMode: Boolean(state.torMode || (data.frame as Record<string, unknown>).torMode),
        };
        state.lastFrame = frame;
        state.lastFrameAt = Date.now();
        broadcastToSession(state.sessionKey, { type: 'browser_frame', frame });
        broadcastToSession(state.sessionKey, { type: 'bridge_status', status: getBridgeStatusPayload(state) });
      }
    } catch {
      // ignore transient fallback errors
    }
  }, 1600);
  state.fallbackPollTimer.unref();
}

function ensureHostWsBridge(sessionKey: string, sess?: SessionConfig, forceReconnect = false) {
  const cfg = resolveSessionEffective(sess);
  const state = getOrCreateRealtimeState(sessionKey);

  if (!cfg.hostUrl) {
    disconnectHostWs(state);
    state.hostUrl = '';
    state.hostToken = '';
    state.hostEngine = 'offline';
    broadcastToSession(sessionKey, { type: 'bridge_status', status: getBridgeStatusPayload(state) });
    return;
  }

  const endpointChanged = state.hostUrl !== cfg.hostUrl || state.hostToken !== cfg.hostToken;
  state.hostUrl = cfg.hostUrl;
  state.hostToken = cfg.hostToken;

  if (!forceReconnect && !endpointChanged && state.hostWs &&
    (state.hostWs.readyState === WebSocket.OPEN || state.hostWs.readyState === WebSocket.CONNECTING)) {
    return;
  }

  disconnectHostWs(state);
  const wsUrl = buildHostWsUrl(cfg.hostUrl, cfg.hostToken);
  if (!wsUrl) return;

  const headers: Record<string, string> = {
    'ngrok-skip-browser-warning': 'true',
    'User-Agent': 'A30-Command-Bridge/2.6',
  };
  if (cfg.hostToken) {
    headers['Authorization'] = `Bearer ${cfg.hostToken}`;
  }

  try {
    const hostWs = new WebSocket(wsUrl, { headers, handshakeTimeout: 10000 });
    state.hostWs = hostWs;
    state.lastHostPongAt = Date.now();
    state.hostConnectTimer = setTimeout(() => {
      if (state.hostWs === hostWs && hostWs.readyState === WebSocket.CONNECTING) {
        try {
          hostWs.terminate();
        } catch {
          // ignore
        }
      }
    }, 11000);
    state.hostConnectTimer.unref();

    hostWs.on('open', () => {
      if (state.hostConnectTimer) {
        clearTimeout(state.hostConnectTimer);
        state.hostConnectTimer = undefined;
      }
      state.reconnectAttempts = 0;
      state.lastHostPongAt = Date.now();
      state.hostEngine = 'fastapi-uvicorn-ws';
      stopFallbackBrowserPoll(state);
      broadcastToSession(sessionKey, { type: 'bridge_status', status: getBridgeStatusPayload(state) });
      if (state.streamingBrowser) {
        hostWs.send(JSON.stringify({ type: 'start_stream' }));
      }
      hostWs.send(JSON.stringify({ type: 'telemetry_now' }));

      if (state.hostPingTimer) clearInterval(state.hostPingTimer);
      state.hostPingTimer = setInterval(() => {
        if (state.hostWs !== hostWs || hostWs.readyState !== WebSocket.OPEN) {
          if (state.hostPingTimer) {
            clearInterval(state.hostPingTimer);
            state.hostPingTimer = undefined;
          }
          return;
        }
        const staleMs = Date.now() - (state.lastHostPongAt || 0);
        if (staleMs > 45000) {
          try {
            hostWs.terminate();
          } catch {
            // ignore
          }
          return;
        }
        try {
          hostWs.ping();
          hostWs.send(JSON.stringify({ type: 'ping' }));
        } catch {
          // handled by close/terminate
        }
      }, 15000);
      state.hostPingTimer.unref();
    });

    hostWs.on('pong', () => {
      state.lastHostPongAt = Date.now();
    });

    hostWs.on('message', (rawData) => {
      state.lastHostPongAt = Date.now();
      try {
        const msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
        if (msg.type === 'pong') {
          return;
        }
        if (msg.type === 'hello') {
          state.hostEngine = typeof msg.engine === 'string' ? msg.engine : 'fastapi-uvicorn-ws';
          if (typeof msg.versao === 'string') {
            state.hostVersion = msg.versao;
          }
          broadcastToSession(sessionKey, { type: 'bridge_status', status: getBridgeStatusPayload(state) });
        } else if (msg.type === 'telemetry' && msg.telemetria) {
          state.lastTelemetry = msg.telemetria as Record<string, unknown>;
          recordSignal9PreCrashTelemetry(state.lastTelemetry);
          broadcastToSession(sessionKey, { type: 'telemetry', telemetria: state.lastTelemetry });
        } else if (msg.type === 'signal9_alert') {
          const alertPayload = msg as Record<string, unknown>;
          recordSignal9SnapshotCache(
            (alertPayload.signal9_guard as Record<string, unknown>) || alertPayload,
            alertPayload
          );
          broadcastToSession(sessionKey, alertPayload);
        } else if (msg.type === 'browser_frame' && msg.frame && typeof msg.frame === 'object') {
          const frame: Record<string, unknown> = { ...(msg.frame as Record<string, unknown>), mode: 'host-stream' };
          state.lastFrame = frame;
          state.lastFrameAt = Date.now();
          broadcastToSession(sessionKey, { type: 'browser_frame', frame });
          broadcastToSession(sessionKey, { type: 'bridge_status', status: getBridgeStatusPayload(state) });
          const targetSess = sessions.get(sessionKey);
          const url = typeof frame.url === 'string' ? frame.url : '';
          const title = typeof frame.title === 'string' ? frame.title : '';
          if (url && targetSess?.projectMemory && targetSess.projectMemory.browserSnapshot.lastUrl !== url) {
            targetSess.projectMemory.browserSnapshot = { lastUrl: url, lastTitle: title };
            targetSess.projectMemory.updatedAt = Date.now();
            broadcastToSession(sessionKey, { type: 'project_memory', memory: targetSess.projectMemory });
          }
        } else if (msg.type === 'browser_error') {
          state.streamingBrowser = false;
          broadcastToSession(sessionKey, { type: 'browser_error', error: String(msg.error || 'Erro no navegador') });
          broadcastToSession(sessionKey, { type: 'bridge_status', status: getBridgeStatusPayload(state) });
        } else {
          if (msg.type === 'job_new' && state.pendingWsExecs?.size) {
            const cmdText = String(msg.comando || '');
            for (const entry of state.pendingWsExecs.values()) {
              if (!entry.jobId && cmdText.includes(entry.tag)) {
                entry.jobId = String(msg.job_id || '');
                break;
              }
            }
          } else if (msg.type === 'job_done' && state.pendingWsExecs?.size) {
            const jid = String(msg.job_id || '');
            for (const [k, entry] of state.pendingWsExecs.entries()) {
              if (entry.jobId === jid) {
                clearTimeout(entry.timer);
                state.pendingWsExecs.delete(k);
                entry.resolve({
                  status: String(msg.status || 'COMPLETED'),
                  saida: String(msg.saida || ''),
                });
                break;
              }
            }
          }
          if (
            msg.type === 'job_new' ||
            msg.type === 'job_log' ||
            msg.type === 'job_update' ||
            msg.type === 'job_done' ||
            msg.type === 'browser_pdf' ||
            msg.type === 'browser_js'
          ) {
            broadcastToSession(sessionKey, msg);
          }
        }
      } catch {
        // ignore malformed upstream frames
      }
    });

    hostWs.on('close', () => {
      if (state.pendingWsExecs?.size) {
        for (const entry of state.pendingWsExecs.values()) {
          clearTimeout(entry.timer);
          entry.reject(new Error('Host WS closed'));
        }
        state.pendingWsExecs.clear();
      }
      if (state.hostConnectTimer) {
        clearTimeout(state.hostConnectTimer);
        state.hostConnectTimer = undefined;
      }
      if (state.hostPingTimer) {
        clearInterval(state.hostPingTimer);
        state.hostPingTimer = undefined;
      }
      if (state.hostWs === hostWs) {
        state.hostWs = null;
      }
      if (state.hostEngine === 'offline') {
        state.hostEngine = 'http-legacy';
      }
      broadcastToSession(sessionKey, { type: 'bridge_status', status: getBridgeStatusPayload(state) });
      if (state.clients.size > 0 && state.hostUrl) {
        if (state.streamingBrowser) {
          startFallbackPollIfLegacy(state);
        }
        const delayMs = Math.min(15000, 2000 * Math.pow(1.5, state.reconnectAttempts));
        state.reconnectAttempts += 1;
        state.reconnectTimer = setTimeout(() => {
          ensureHostWsBridge(sessionKey, sessions.get(sessionKey), true);
        }, delayMs);
        state.reconnectTimer.unref();
      }
    });

    hostWs.on('error', () => {
      // handled in close event
    });
  } catch {
    state.hostEngine = 'http-legacy';
    broadcastToSession(sessionKey, { type: 'bridge_status', status: getBridgeStatusPayload(state) });
  }
}

// Periodically prune stale sessions older than 30 days
setInterval(() => {
  const cutoff = Date.now() - SESSION_TTL_MS;
  let removed = false;
  for (const [id, sess] of sessions.entries()) {
    if (sess.updatedAt < cutoff) {
      sessions.delete(id);
      removed = true;
      const rt = realtimeStates.get(id);
      if (rt) {
        disconnectHostWs(rt);
        realtimeStates.delete(id);
      }
    }
  }
  if (removed) {
    saveSessionsToDiskImmediate();
  }
}, 60 * 60 * 1000).unref();

function isPrivateOrRestrictedHost(hostname: string, allowLan: boolean): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    // Loopback 127.0.0.0/8, unspecified 0.0.0.0/8, link-local / cloud metadata 169.254.0.0/16
    if (a === 127 || a === 0 || (a === 169 && b === 254)) {
      return true;
    }
    // RFC1918 & CGNAT
    const isLan =
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127);
    if (isLan && !allowLan) {
      return true;
    }
  } else if (ipVersion === 6) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd')
    ) {
      return true;
    }
  }

  return false;
}

function validateOutboundUrl(rawUrl: string, allowLan: boolean): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (isPrivateOrRestrictedHost(parsed.hostname, allowLan)) {
      return null;
    }
    // Strip trailing slash only for bare root URLs so subpaths like /3/ don't loop on 301
    if (parsed.pathname === '/' && !parsed.search && !parsed.hash) {
      return `${parsed.protocol}//${parsed.host}`;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function maskUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
}

function resolveEffectiveConfig(req: AuthenticatedRequest): {
  hostUrl: string;
  hostToken: string;
  nvidiaApiKey: string;
  vncUrl: string;
} {
  const sess = req.sessionConfig;
  const envHostRaw = (process.env.HOST_SERVER_URL || '').trim();
  const envHostValid = envHostRaw ? validateOutboundUrl(envHostRaw, true) || '' : '';
  const envVncRaw = (process.env.HOST_VNC_URL || '').trim();
  const envVncValid = envVncRaw ? validateOutboundUrl(envVncRaw, true) || '' : '';

  const effective = {
    hostUrl: sess?.hostUrl || envHostValid,
    hostToken: sess?.hostToken || (process.env.HOST_AUTH_TOKEN || '').trim(),
    nvidiaApiKey: sess?.nvidiaApiKey || (process.env.NVIDIA_API_KEY || '').trim(),
    vncUrl: sess?.vncUrl || envVncValid,
  };
  if (effective.hostUrl) {
    registerConnectorSessionContext({
      sessionId: sess?.id,
      hostUrl: effective.hostUrl,
      hostToken: effective.hostToken,
      nvidiaApiKey: effective.nvidiaApiKey,
    });
  }
  return effective;
}

function requireHostConfigured(
  cfg: { hostUrl: string },
  res: Response
): boolean {
  if (!cfg.hostUrl) {
    res.status(400).json({
      error: 'Celular hospedeiro não conectado. Configure na aba Hospedeiro.',
    });
    return false;
  }
  return true;
}

function attachSession(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const found = sessions.get(token);
    if (found) {
      found.updatedAt = Date.now();
      req.sessionConfig = found;
    }
    const activeCoarenaKey = req.sessionConfig?.coarenaApiKey || getEnvCoarenaApiKey();
    runWithCoarenaApiKey(activeCoarenaKey, () => next());
    return;
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = (cookies[SESSION_COOKIE_NAME] || '').trim();
  if (cookieToken) {
    const found = sessions.get(cookieToken);
    if (found) {
      const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
      if (isMutation) {
        const xrw = String(req.headers['x-requested-with'] || '');
        const origin = String(req.headers.origin || '');
        const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
        let originMatchesHost = false;
        if (origin && host) {
          try {
            originMatchesHost = new URL(origin).host === host;
          } catch {
            originMatchesHost = false;
          }
        }
        if (xrw !== 'A30Command' && !originMatchesHost) {
          res.status(403).json({ error: 'Origem da requisição não autorizada.' });
          return;
        }
      }
      found.updatedAt = Date.now();
      req.sessionConfig = found;
    }
  }
  const activeCoarenaKey = req.sessionConfig?.coarenaApiKey || getEnvCoarenaApiKey();
  runWithCoarenaApiKey(activeCoarenaKey, () => next());
}


function buildBase64PythonScriptCmd(pyLines: string | string[], osType?: string): string {
  const code = Array.isArray(pyLines) ? pyLines.join('\n') : pyLines;
  const b64 = Buffer.from(code, 'utf8').toString('base64');
  const pyBin = osType === 'windows' ? 'python' : 'python3';
  return `${pyBin} -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${b64}`;
}

function buildSafeProcKillCmd(cmdlineNeedle: string): string {
  return buildBase64PythonScriptCmd([
    'import os, signal, subprocess, time',
    `needle = ${JSON.stringify(cmdlineNeedle)}`,
    'my_pid = os.getpid()',
    'ppid = os.getppid()',
    'victims = []',
    'if os.name == "nt":',
    '  try:',
    '    ps = f"Get-CimInstance Win32_Process | Where-Object {{ $_.ProcessId -ne {my_pid} -and $_.ProcessId -ne {ppid} -and $_.CommandLine -like \'*{needle}*\' }} | Select-Object -ExpandProperty ProcessId"',
    '    r = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True, timeout=6)',
    '    for ln in (r.stdout or "").splitlines():',
    '      if ln.strip().isdigit(): victims.append(int(ln.strip()))',
    '  except Exception:',
    '    pass',
    '  for p in victims:',
    '    subprocess.run(["taskkill", "/PID", str(p), "/T", "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)',
    'elif os.path.isdir("/proc"):',
    '  for name in os.listdir("/proc"):',
    '    if not name.isdigit(): continue',
    '    pid = int(name)',
    '    if pid in (my_pid, ppid, 1): continue',
    '    try:',
    '      raw = open(f"/proc/{pid}/cmdline", "rb").read().replace(b"\\x00", b" ").decode("utf-8", "ignore")',
    '    except Exception:',
    '      continue',
    '    if needle in raw and "base64.b64decode(sys.argv[1])" not in raw:',
    '      victims.append(pid)',
    '  for p in victims:',
    '    try: os.kill(p, signal.SIGTERM)',
    '    except Exception: pass',
    '  if victims:',
    '    time.sleep(0.5)',
    '    for p in victims:',
    '      try: os.kill(p, signal.SIGKILL)',
    '      except Exception: pass',
    'else:',
    '  try:',
    '    r = subprocess.run(["ps", "-ax", "-o", "pid=,command="], capture_output=True, text=True, timeout=5)',
    '    for ln in (r.stdout or "").splitlines():',
    '      parts = ln.strip().split(None, 1)',
    '      if len(parts) == 2 and parts[0].isdigit():',
    '        pid = int(parts[0])',
    '        if pid not in (my_pid, ppid, 1) and needle in parts[1] and "base64.b64decode(sys.argv[1])" not in parts[1]:',
    '          victims.append(pid)',
    '  except Exception:',
    '    pass',
    '  for p in victims:',
    '    try: os.kill(p, signal.SIGTERM)',
    '    except Exception: pass',
    '  if victims:',
    '    time.sleep(0.5)',
    '    for p in victims:',
    '      try: os.kill(p, signal.SIGKILL)',
    '      except Exception: pass',
  ]);
}

function inferCodeLanguageFromPath(filePath: string): string {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'css';
  if (lower.endsWith('.sh') || lower.endsWith('.bash')) return 'bash';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'typescript';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.go')) return 'go';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.json')) return 'json';
  return 'python';
}

function tryParseCodegenOutput(
  rawText: string,
  fallbackLang: string,
  fallbackPath: string
): {
  code: string;
  explanation: string;
  chosenLanguage: string;
  suggestedPath: string;
  architectureNotes: string;
} {
  const text = stripThinkTags(rawText);
  let code = '';
  let explanation = '';
  let chosenLanguage = fallbackLang === 'auto' ? 'python' : fallbackLang;
  let suggestedPath = fallbackPath || '~/agente_a30/skills/script.py';
  let architectureNotes = '';

  const tryJsonCandidate = (candidate: string): boolean => {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && typeof parsed.code === 'string' && parsed.code.trim()) {
        code = parsed.code;
        explanation = String(parsed.explanation || '');
        if (typeof parsed.chosenLanguage === 'string' && parsed.chosenLanguage.trim()) {
          chosenLanguage = parsed.chosenLanguage.trim().toLowerCase();
        }
        if (typeof parsed.suggestedPath === 'string' && parsed.suggestedPath.trim()) {
          suggestedPath = parsed.suggestedPath.trim();
        }
        if (typeof parsed.architectureNotes === 'string') {
          architectureNotes = parsed.architectureNotes;
        }
        return true;
      }
    } catch {
      // ignore invalid json candidate
    }
    return false;
  };

  // 1. Try fenced json block first
  const jsonFence = text.match(/```json\s*([\s\S]*?)```/i);
  let parsedOk = jsonFence ? tryJsonCandidate(jsonFence[1].trim()) : false;

  // 2. Try direct full-text JSON or balanced first-to-last JSON if it looks like a JSON payload
  if (!parsedOk && text.trim().startsWith('{')) {
    parsedOk = tryJsonCandidate(text.trim());
  }
  if (!parsedOk) {
    const jsonKeyIdx = text.search(/\{\s*"(?:chosenLanguage|suggestedPath|code|explanation|architectureNotes)"\s*:/);
    if (jsonKeyIdx >= 0) {
      const lastBrace = text.lastIndexOf('}');
      if (lastBrace > jsonKeyIdx) {
        parsedOk = tryJsonCandidate(text.slice(jsonKeyIdx, lastBrace + 1));
      }
    }
  }

  // 3. Fallback: extract fenced code block (e.g. ```html ... ``` or ```python ... ```)
  if (!code) {
    const fenceRegex = /```([a-zA-Z0-9_-]*)\s*\n([\s\S]*?)```/g;
    let bestFenceLang = '';
    let bestFenceCode = '';
    let m: RegExpExecArray | null;
    while ((m = fenceRegex.exec(text)) !== null) {
      const fLang = (m[1] || '').toLowerCase();
      const fBody = (m[2] || '').trim();
      if (fLang === 'json' && fBody.includes('"code"')) continue;
      if (fBody.length > bestFenceCode.length) {
        bestFenceLang = fLang;
        bestFenceCode = fBody;
      }
    }
    if (bestFenceCode) {
      code = bestFenceCode;
      if (bestFenceLang === 'py') chosenLanguage = 'python';
      else if (bestFenceLang === 'sh' || bestFenceLang === 'shell') chosenLanguage = 'bash';
      else if (bestFenceLang === 'ts') chosenLanguage = 'typescript';
      else if (bestFenceLang === 'js') chosenLanguage = 'javascript';
      else if (['html', 'css', 'python', 'bash', 'typescript', 'javascript', 'go', 'sql', 'json'].includes(bestFenceLang)) {
        chosenLanguage = bestFenceLang;
      }
      const proseBefore = text.slice(0, text.indexOf('```')).trim();
      if (proseBefore) explanation = proseBefore.slice(0, 600);
    }
  }

  // 4. Fallback: raw HTML document without markdown fences
  if (!code) {
    const htmlStart = text.search(/<!doctype\s+html|<html[\s>]/i);
    if (htmlStart >= 0) {
      const htmlEnd = text.search(/<\/html>/i);
      code =
        htmlEnd > htmlStart
          ? text.slice(htmlStart, htmlEnd + '</html>'.length).trim()
          : text.slice(htmlStart).trim();
      chosenLanguage = 'html';
      if (suggestedPath.endsWith('.py')) {
        suggestedPath = suggestedPath.replace(/\.py$/i, '.html');
      }
    }
  }

  // 5. Fallback: raw code if response clearly is code and not a JSON wrapper
  if (!code && text && !text.trim().startsWith('{')) {
    if (/^(?:#!\/|import\s+|from\s+|def\s+|class\s+|package\s+|CREATE\s+TABLE|SELECT\s+|const\s+|let\s+|function\s+|export\s+)/im.test(text)) {
      code = text.trim();
    }
  }

  if (chosenLanguage === 'html' && suggestedPath.endsWith('.py')) {
    suggestedPath = '~/agente_a30/workspaces/web_page/index.html';
  } else if (chosenLanguage === 'css' && suggestedPath.endsWith('.py')) {
    suggestedPath = '~/agente_a30/workspaces/web_page/style.css';
  }

  return {
    code,
    explanation: explanation || (code ? 'Código gerado e estruturado pela IA.' : ''),
    chosenLanguage,
    suggestedPath,
    architectureNotes,
  };
}

const daemonUpdatedHosts = new Set<string>();

async function ensureUpdatedBrowserDaemon(
  hostUrl: string,
  hostToken: string,
  state?: SessionRealtimeState
): Promise<void> {
  if (daemonUpdatedHosts.has(hostUrl)) return;
  if (state?.hostWs && state.hostWs.readyState === WebSocket.OPEN) {
    const b64Daemon = Buffer.from(A30_BROWSER_DAEMON_PY, 'utf8').toString('base64');
    const wsWrite = await execViaHostWs(
      state,
      buildBase64PythonScriptCmd([
        'import base64, os',
        `data = base64.b64decode("${b64Daemon}")`,
        'dest = os.path.expanduser("~/.a30_browser_daemon.py")',
        'open(dest, "wb").write(data)',
        'print("OK_DAEMON_WRITTEN")',
      ]),
      20000
    );
    if (wsWrite.ok && wsWrite.saida.includes('OK_DAEMON_WRITTEN')) {
      daemonUpdatedHosts.add(hostUrl);
      return;
    }
  }
  await callHostEndpoint(
    hostUrl,
    hostToken,
    '/escrever_arquivo',
    'POST',
    {
      caminho: '~/.a30_browser_daemon.py',
      conteudo: A30_BROWSER_DAEMON_PY,
    },
    20000
  );
  daemonUpdatedHosts.add(hostUrl);
}

async function runDaemonViaExec(
  hostUrl: string,
  hostToken: string,
  payload: Record<string, unknown>,
  forceRestart = false,
  state?: SessionRealtimeState
): Promise<Record<string, unknown>> {
  const b64Payload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');

  if (forceRestart || !daemonUpdatedHosts.has(hostUrl)) {
    await ensureUpdatedBrowserDaemon(hostUrl, hostToken, state);
  }

  const buildDaemonExecCmd = (restartNow: boolean) =>
    buildBase64PythonScriptCmd([
      'import base64, json, os, signal, subprocess, sys, time, urllib.error, urllib.request',
      'IS_WIN = os.name == "nt"',
      `FORCE = ${restartNow ? 'True' : 'False'}`,
      `EXPECTED_VER = ${JSON.stringify(A30_BROWSER_DAEMON_VERSION)}`,
      `REQ_BODY = base64.b64decode("${b64Payload}")`,
      'def _health_ok():',
      '  try:',
      '    raw = urllib.request.urlopen("http://127.0.0.1:9516/health", timeout=2).read().decode("utf-8", "ignore")',
      '    return EXPECTED_VER in raw',
      '  except Exception:',
      '    return False',
      'def _kill_daemon():',
      '  port_api = int(os.environ.get("A30_PORT") or "8000")',
      '  tok = (os.environ.get("A30_AUTH_TOKEN") or "").strip()',
      '  try:',
      '    hdr = {"Authorization": f"Bearer {tok}"} if tok else {}',
      '    urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port_api}/browser/reset", data=b"{}", headers=hdr, method="POST"), timeout=2).read()',
      '  except Exception:',
      '    pass',
      '  my_pid, ppid = os.getpid(), os.getppid()',
      '  victims = []',
      '  if IS_WIN:',
      '    try:',
      '      ps = f"Get-CimInstance Win32_Process | Where-Object {{ $_.ProcessId -ne {my_pid} -and $_.ProcessId -ne {ppid} -and $_.CommandLine -like \'*.a30_browser_daemon.py*\' }} | Select-Object -ExpandProperty ProcessId"',
      '      r = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True, timeout=6)',
      '      for ln in (r.stdout or "").splitlines():',
      '        if ln.strip().isdigit(): victims.append(int(ln.strip()))',
      '    except Exception: pass',
      '    for p in victims:',
      '      subprocess.run(["taskkill", "/PID", str(p), "/T", "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)',
      '  else:',
      '    if os.path.isdir("/proc"):',
      '      for nm in os.listdir("/proc"):',
      '        if not nm.isdigit(): continue',
      '        pid = int(nm)',
      '        if pid in (my_pid, ppid, 1): continue',
      '        try:',
      '          raw = open(f"/proc/{pid}/cmdline", "rb").read().replace(b"\\x00", b" ").decode("utf-8", "ignore")',
      '          if ".a30_browser_daemon.py" in raw and "base64.b64decode(sys.argv[1])" not in raw: victims.append(pid)',
      '        except Exception: pass',
      '    else:',
      '      try:',
      '        r = subprocess.run(["ps", "-ax", "-o", "pid=,command="], capture_output=True, text=True, timeout=5)',
      '        for ln in (r.stdout or "").splitlines():',
      '          parts = ln.strip().split(None, 1)',
      '          if len(parts) == 2 and parts[0].isdigit():',
      '            pid = int(parts[0])',
      '            if pid not in (my_pid, ppid, 1) and ".a30_browser_daemon.py" in parts[1] and "base64.b64decode(sys.argv[1])" not in parts[1]: victims.append(pid)',
      '      except Exception: pass',
      '    for p in victims:',
      '      try: os.kill(p, signal.SIGTERM)',
      '      except Exception: pass',
      '    if victims:',
      '      time.sleep(0.5)',
      '      for p in victims:',
      '        try: os.kill(p, signal.SIGKILL)',
      '        except Exception: pass',
      'def _spawn_daemon():',
      '  daemon_path = os.path.expanduser("~/.a30_browser_daemon.py")',
      '  kw = {"creationflags": (getattr(subprocess, "DETACHED_PROCESS", 8) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 512) | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000))} if IS_WIN else {"start_new_session": True, "close_fds": True}',
      '  subprocess.Popen([sys.executable, daemon_path], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kw)',
      '  for _ in range(16):',
      '    if _health_ok(): break',
      '    time.sleep(0.25)',
      'if FORCE or not _health_ok():',
      '  _kill_daemon()',
      '  _spawn_daemon()',
      'try:',
      '  req = urllib.request.Request("http://127.0.0.1:9516/action", data=REQ_BODY, headers={"Content-Type": "application/json"}, method="POST")',
      '  with urllib.request.urlopen(req, timeout=55) as resp:',
      '    print(resp.read().decode("utf-8", "replace"))',
      'except Exception as exc:',
      '  print(json.dumps({"status": "erro", "saida": str(exc)}))',
    ]);

  const cmd = buildDaemonExecCmd(forceRestart);

  let rawOut = '';
  const wsRes = await execViaHostWs(state, cmd, 60000);
  if (wsRes.ok && wsRes.saida.trim()) {
    rawOut = wsRes.saida.trim();
  } else {
    const execRes = await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: cmd }, 65000);
    rawOut = String(execRes.data.saida || '').trim();
  }

  // Never mask HTTP 530 / 502 tunnel HTML outage as a missing daemon script
  const looksLikeTunnelHttpError =
    rawOut.includes('HTTP 530') ||
    rawOut.includes('HTTP 502') ||
    rawOut.includes('HTTP 503') ||
    rawOut.includes('HTTP 504');
  if (looksLikeTunnelHttpError) {
    return {
      status: 'erro',
      saida: rawOut,
    };
  }

  if (!rawOut || !rawOut.startsWith('{') || rawOut.includes('Connection refused')) {
    daemonUpdatedHosts.delete(hostUrl);
    await ensureUpdatedBrowserDaemon(hostUrl, hostToken, state);
    const startAndCall = buildDaemonExecCmd(true);
    const retryWs = await execViaHostWs(state, startAndCall, 60000);
    if (retryWs.ok && retryWs.saida.trim()) {
      rawOut = retryWs.saida.trim();
    } else {
      const execRes2 = await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: startAndCall }, 65000);
      rawOut = String(execRes2.data.saida || '').trim();
    }
  }

  const lastJson = rawOut.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
  try {
    return JSON.parse(lastJson || rawOut) as Record<string, unknown>;
  } catch {
    return {
      status: 'erro',
      saida: rawOut || 'Falha ao iniciar o daemon de navegador auto-descoberto no hospedeiro.',
    };
  }
}

function hostNeedsBrowserDaemon(
  state: SessionRealtimeState | undefined,
  payload?: Record<string, unknown>,
  forceTorDaemon = false
): boolean {
  if (forceTorDaemon || Boolean(payload?.torMode) || Boolean(state?.torMode)) return true;
  if (state?.hostUrl && autoDaemonHosts.has(state.hostUrl)) return true;
  // v27.7 introduces auto-follow target=_blank / SSO popups on click + Akamai stealth + profiles + study extractor
  if (!isHostVersionAtLeast(state?.hostVersion, '27.7')) return true;
  return false;
}

async function runHostBrowserWithAutoHeal(
  hostUrl: string,
  hostToken: string,
  endpoint: '/browser/frame' | '/browser/action',
  payload: Record<string, unknown>,
  forceTorDaemon = false,
  state?: SessionRealtimeState
): Promise<Record<string, unknown>> {
  if (hostNeedsBrowserDaemon(state, payload, forceTorDaemon) || autoDaemonHosts.has(hostUrl)) {
    return runDaemonViaExec(
      hostUrl,
      hostToken,
      {
        acao: endpoint === '/browser/frame' ? 'observe' : payload.acao || 'observe',
        ...payload,
      },
      false,
      state
    );
  }

  const r = await callHostEndpoint(hostUrl, hostToken, endpoint, 'POST', payload, 45000);
  const errStr = String(r.data.saida || r.data.error || '');
  const needsAutoHeal =
    r.status === 404 ||
    (r.data.status === 'erro' &&
      (errStr.includes('no chrome binary') ||
        errStr.includes('Connection refused') ||
        errStr.includes('Chroot') ||
        errStr.includes('chromedriver')));

  if (!needsAutoHeal) {
    return r.data;
  }

  autoDaemonHosts.add(hostUrl);
  return runDaemonViaExec(
    hostUrl,
    hostToken,
    {
      acao: endpoint === '/browser/frame' ? 'observe' : payload.acao || 'observe',
      ...payload,
    },
    false,
    state
  );
}

async function checkTermuxTorStatus(
  hostUrl: string,
  hostToken: string,
  skipIpLookup = false
): Promise<{
  torInstalled: boolean;
  torRunning: boolean;
  bootstrapping: boolean;
  bootstrapPct?: number;
  installing: boolean;
  torIp?: string;
  isTorConfirmed?: boolean;
}> {
  if (!hostUrl) {
    return { torInstalled: false, torRunning: false, bootstrapping: false, installing: false };
  }
  const py = Buffer.from(
    [
      'import json, os, re, shutil, socket, subprocess',
      'base = os.path.expanduser("~/.a30_tor")',
      'log_path = os.path.join(base, "tor.log")',
      'inst_flag = os.path.join(base, "installing.flag")',
      'installed = bool(shutil.which("tor"))',
      'installing = False',
      'if os.path.exists(inst_flag) and not installed:',
      '  try:',
      '    installing = (os.path.getmtime(inst_flag) > (os.path.getmtime(log_path) if os.path.exists(log_path) else 0)) or True',
      '  except Exception:',
      '    installing = True',
      'running = False',
      'try:',
      '  s = socket.create_connection(("127.0.0.1", 9050), timeout=1.5)',
      '  s.close()',
      '  running = True',
      'except Exception:',
      '  running = False',
      'pct = 0',
      'log_txt = ""',
      'if os.path.exists(log_path):',
      '  try:',
      '    log_txt = open(log_path, "r", errors="ignore").read()[-6000:]',
      '    matches = re.findall(r"Bootstrapped (\\d+)%", log_txt)',
      '    if matches:',
      '      pct = int(matches[-1])',
      '  except Exception:',
      '    pass',
      'if running and pct == 0 and "Bootstrapped" not in log_txt:',
      '  pct = 100',
      'bootstrapping = installing or (installed and (not running or (0 < pct < 100)))',
      'tor_ip = ""',
      'is_tor = False',
      `skip_ip = ${skipIpLookup ? 'True' : 'False'}`,
      'if running and pct >= 100 and not skip_ip:',
      '  try:',
      '    r = subprocess.run(["curl", "-sf", "--max-time", "6", "--socks5-hostname", "127.0.0.1:9050", "https://check.torproject.org/api/ip"], capture_output=True, text=True, timeout=8)',
      '    if r.returncode == 0 and r.stdout.strip().startswith("{"):',
      '      d = json.loads(r.stdout.strip())',
      '      tor_ip = str(d.get("IP", ""))',
      '      is_tor = bool(d.get("IsTor", False))',
      '  except Exception:',
      '    pass',
      'print(json.dumps({"torInstalled": installed, "torRunning": running, "bootstrapping": bootstrapping, "bootstrapPct": pct, "installing": installing, "torIp": tor_ip, "isTorConfirmed": is_tor}))',
    ].join('\n'),
    'utf8'
  ).toString('base64');

  const execRes = await callHostEndpoint(
    hostUrl,
    hostToken,
    '/executar',
    'POST',
    { comando: `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${py}` },
    15000
  );
  const raw = String(execRes.data.saida || '').trim();
  const lines = raw.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim().startsWith('{')) {
      return JSON.parse(lines[i].trim()) as {
        torInstalled: boolean;
        torRunning: boolean;
        bootstrapping: boolean;
        bootstrapPct?: number;
        installing: boolean;
        torIp?: string;
        isTorConfirmed?: boolean;
      };
    }
  }
  return { torInstalled: false, torRunning: false, bootstrapping: false, installing: false };
}

async function ensureTermuxTorStarted(hostUrl: string, hostToken: string): Promise<{
  ok: boolean;
  torInstalled: boolean;
  torRunning: boolean;
  bootstrapping: boolean;
  bootstrapPct?: number;
  installing: boolean;
  torIp?: string;
  isTorConfirmed?: boolean;
  error?: string;
}> {
  const py = Buffer.from(
    [
      'import os, json, re, time, shutil, socket, subprocess',
      'base = os.path.expanduser("~/.a30_tor")',
      'data_dir = os.path.join(base, "data")',
      'os.makedirs(data_dir, exist_ok=True)',
      'os.chmod(base, 0o700)',
      'os.chmod(data_dir, 0o700)',
      'torrc_path = os.path.join(base, "torrc")',
      'log_path = os.path.join(base, "tor.log")',
      'inst_flag = os.path.join(base, "installing.flag")',
      'inst_log = os.path.join(base, "install.log")',
      'torrc_txt = f"SocksPort 127.0.0.1:9050\\nControlPort 127.0.0.1:9051\\nCookieAuthentication 0\\nDataDirectory {data_dir}\\nLog notice file {log_path}\\n"',
      'open(torrc_path, "w").write(torrc_txt)',
      'def socks_ready():',
      '  try:',
      '    s = socket.create_connection(("127.0.0.1", 9050), timeout=1.0)',
      '    s.close()',
      '    return True',
      '  except Exception:',
      '    return False',
      'if not shutil.which("tor"):',
      '  if not shutil.which("pkg"):',
      '    print(json.dumps({"ok": False, "torInstalled": False, "torRunning": False, "bootstrapping": False, "installing": False, "error": "Pacote tor não encontrado e pkg indisponível. Instale o pacote tor no hospedeiro."}))',
      '    raise SystemExit(0)',
      '  already = os.path.exists(inst_flag) and (time.time() - os.path.getmtime(inst_flag) < 120)',
      '  if not already:',
      '    open(inst_flag, "w").write(str(int(time.time())))',
      '    sh_cmd = f"pkg install -y tor > \\"{inst_log}\\" 2>&1 && rm -f \\"{inst_flag}\\" && tor -f \\"{torrc_path}\\""',
      '    subprocess.Popen(["sh", "-c", sh_cmd], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, start_new_session=True, close_fds=True)',
      '  print(json.dumps({"ok": True, "torInstalled": False, "torRunning": False, "bootstrapping": True, "bootstrapPct": 0, "installing": True}))',
      '  raise SystemExit(0)',
      'try:',
      '  if os.path.exists(inst_flag): os.remove(inst_flag)',
      'except Exception: pass',
      'if not socks_ready():',
      '  try:',
      '    if os.path.exists(log_path): os.remove(log_path)',
      '  except Exception: pass',
      '  subprocess.Popen(["tor", "-f", torrc_path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, start_new_session=True, close_fds=True)',
      'pct = 0',
      'bootstrapped = False',
      'for _ in range(6):',
      '  log_txt = ""',
      '  try: log_txt = open(log_path, "r", errors="ignore").read()[-6000:]',
      '  except Exception: pass',
      '  matches = re.findall(r"Bootstrapped (\\d+)%", log_txt)',
      '  if matches:',
      '    pct = int(matches[-1])',
      '  if "Bootstrapped 100%" in log_txt:',
      '    bootstrapped = True',
      '    pct = 100',
      '    break',
      '  if socks_ready() and "Bootstrapped" not in log_txt:',
      '    bootstrapped = True',
      '    pct = 100',
      '    break',
      '  time.sleep(1)',
      'running = socks_ready()',
      'if running and pct == 0:',
      '  pct = 100',
      '  bootstrapped = True',
      'print(json.dumps({"ok": True, "torInstalled": True, "torRunning": running, "bootstrapping": (not running or not bootstrapped), "bootstrapPct": pct, "installing": False}))',
    ].join('\n'),
    'utf8'
  ).toString('base64');

  const execRes = await callHostEndpoint(
    hostUrl,
    hostToken,
    '/executar',
    'POST',
    { comando: `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${py}` },
    18000
  );
  const raw = String(execRes.data.saida || '').trim();
  const lines = raw.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim().startsWith('{')) {
      return JSON.parse(lines[i].trim()) as {
        ok: boolean;
        torInstalled: boolean;
        torRunning: boolean;
        bootstrapping: boolean;
        bootstrapPct?: number;
        installing: boolean;
        torIp?: string;
        isTorConfirmed?: boolean;
        error?: string;
      };
    }
  }
  return {
    ok: false,
    torInstalled: false,
    torRunning: false,
    bootstrapping: false,
    installing: false,
    error: raw || 'Falha ao iniciar serviço Tor no Termux.',
  };
}

async function rotateTermuxTorIdentity(hostUrl: string, hostToken: string): Promise<{
  ok: boolean;
  torIp?: string;
  isTorConfirmed?: boolean;
  error?: string;
}> {
  const py = Buffer.from(
    [
      'import json, socket, subprocess, time',
      'try:',
      '  s = socket.create_connection(("127.0.0.1", 9051), timeout=4)',
      '  s.sendall(b"AUTHENTICATE \\"\\"\\r\\nSIGNAL NEWNYM\\r\\nQUIT\\r\\n")',
      '  resp = s.recv(512).decode("utf-8", "ignore")',
      '  s.close()',
      'except Exception as e:',
      '  print(json.dumps({"ok": False, "error": f"ControlPort 9051 indisponivel: {e}"}))',
      '  raise SystemExit(0)',
      'time.sleep(2.0)',
      'tor_ip = ""',
      'is_tor = False',
      'try:',
      '  r = subprocess.run(["curl", "-sf", "--max-time", "14", "--socks5-hostname", "127.0.0.1:9050", "https://check.torproject.org/api/ip"], capture_output=True, text=True, timeout=16)',
      '  if r.returncode == 0 and r.stdout.strip().startswith("{"):',
      '    d = json.loads(r.stdout.strip())',
      '    tor_ip = str(d.get("IP", ""))',
      '    is_tor = bool(d.get("IsTor", False))',
      'except Exception:',
      '  pass',
      'print(json.dumps({"ok": "250" in resp, "torIp": tor_ip, "isTorConfirmed": is_tor, "raw": resp.strip()}))',
    ].join('\n'),
    'utf8'
  ).toString('base64');

  const execRes = await callHostEndpoint(
    hostUrl,
    hostToken,
    '/executar',
    'POST',
    { comando: `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${py}` },
    25000
  );
  const raw = String(execRes.data.saida || '').trim();
  const lines = raw.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim().startsWith('{')) {
      return JSON.parse(lines[i].trim()) as {
        ok: boolean;
        torIp?: string;
        isTorConfirmed?: boolean;
        error?: string;
      };
    }
  }
  return { ok: false, error: 'Falha ao renovar identidade Tor.' };
}

async function searchDarkWebViaTor(
  hostUrl: string,
  hostToken: string,
  query: string
): Promise<{ ok: boolean; query: string; results: Array<Record<string, unknown>>; note?: string }> {
  const py = Buffer.from(
    [
      'import html, json, re, subprocess, urllib.parse',
      `q = ${JSON.stringify(query)}`,
      'enc = urllib.parse.quote_plus(q)',
      'results = []',
      'seen_urls = set()',
      'def tor_get(url):',
      '  r = subprocess.run(["curl", "-sSL", "--max-time", "18", "--socks5-hostname", "127.0.0.1:9050", "-A", "Mozilla/5.0 (Windows NT 10.0; rv:128.0) Gecko/20100101 Firefox/128.0", url], capture_output=True, text=True, timeout=20)',
      '  return r.stdout if r.returncode == 0 else ""',
      'def clean(txt):',
      '  return re.sub(r"\\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", txt or ""))).strip()',
      '# 1. Ahmia Deep/Dark Web .onion search index (via Tor)',
      'ahmia_html = tor_get(f"https://ahmia.fi/search/?q={enc}")',
      'if ahmia_html:',
      '  blocks = re.findall(r"<li class=\\"result\\">(.*?)</li>", ahmia_html, re.S | re.I)',
      '  for b in blocks[:10]:',
      '    m_url = re.search(r"redirect_url=([^\\"&]+)", b) or re.search(r"href=\\"(https?://[^\\"]+\\.onion[^\\"]*)\\"", b)',
      '    m_title = re.search(r"<h4[^>]*>(.*?)</h4>", b, re.S | re.I)',
      '    m_desc = re.search(r"<p[^>]*>(.*?)</p>", b, re.S | re.I)',
      '    u = urllib.parse.unquote(m_url.group(1)) if m_url else ""',
      '    if u and u not in seen_urls:',
      '      seen_urls.add(u)',
      '      results.append({"source": "ahmia.fi (Tor)", "title": clean(m_title.group(1) if m_title else u)[:140], "url": u, "isOnion": ".onion" in u.lower(), "snippet": clean(m_desc.group(1) if m_desc else "")[:240]})',
      '# 2. DuckDuckGo Onion / Tor search fallback',
      'ddg_html = tor_get(f"https://duckduckgogg42xjoc72x3sjasowoarfbgcmvfimaftt6twagswzczad.onion/html/?q={enc}") or tor_get(f"https://html.duckduckgo.com/html/?q={enc}")',
      'if ddg_html:',
      '  links = re.findall(r"<a[^>]*class=\\"result__a\\"[^>]*href=\\"([^\\"]+)\\"[^>]*>(.*?)</a>", ddg_html, re.S | re.I)',
      '  snips = re.findall(r"class=\\"result__snippet\\"[^>]*>(.*?)</a>|class=\\"result__snippet\\"[^>]*>(.*?)</div>", ddg_html, re.S | re.I)',
      '  for idx, (raw_u, raw_t) in enumerate(links[:8]):',
      '    u = html.unescape(raw_u)',
      '    if "uddg=" in u:',
      '      m = re.search(r"uddg=([^&]+)", u)',
      '      if m: u = urllib.parse.unquote(m.group(1))',
      '    if u.startswith("//"): u = "https:" + u',
      '    if u and u not in seen_urls:',
      '      seen_urls.add(u)',
      '      sn = clean(snips[idx][0] or snips[idx][1]) if idx < len(snips) else ""',
      '      results.append({"source": "DuckDuckGo (Tor)", "title": clean(raw_t)[:140], "url": u, "isOnion": ".onion" in u.lower(), "snippet": sn[:240]})',
      'print(json.dumps({"ok": True, "query": q, "results": results[:14]}))',
    ].join('\n'),
    'utf8'
  ).toString('base64');

  const execRes = await callHostEndpoint(
    hostUrl,
    hostToken,
    '/executar',
    'POST',
    { comando: `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${py}` },
    50000
  );
  const raw = String(execRes.data.saida || '').trim();
  const lines = raw.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim().startsWith('{')) {
      return JSON.parse(lines[i].trim()) as {
        ok: boolean;
        query: string;
        results: Array<Record<string, unknown>>;
      };
    }
  }
  return {
    ok: false,
    query,
    results: [],
    note: raw || 'Nenhuma resposta dos indexadores via Tor.',
  };
}

async function callHostEndpoint(
  hostUrl: string,
  hostToken: string,
  endpoint: string,
  method: 'GET' | 'POST',
  body?: unknown,
  timeoutMs = 20000
): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; latencyMs: number }> {
  if (!hostUrl) {
    throw new Error('Servidor hospedeiro não configurado. Informe a URL na aba Hospedeiro.');
  }

  const target = `${hostUrl.replace(/\/+$/, '')}${endpoint}`;
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = Date.now();

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'ngrok-skip-browser-warning': 'true',
        'User-Agent': 'A30-Command-Bridge/2.0',
      };
      if (hostToken) {
        headers['Authorization'] = `Bearer ${hostToken}`;
      }

      const response = await fetch(target, {
        method,
        headers,
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        signal: controller.signal,
        redirect: 'manual',
      });

      const isEdgeTransient =
        response.status === 530 || response.status === 502 || response.status === 503 || response.status === 504;
      if (attempt < maxAttempts && (method === 'GET' || isEdgeTransient)) {
        clearTimeout(timer);
        await new Promise((r) => setTimeout(r, response.status === 530 ? 600 : 350));
        continue;
      }

      const latencyMs = Date.now() - started;
      const text = await response.text();
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(text) as Record<string, unknown>;
        if (response.status >= 500 || data.status === 'erro') {
          const msgStr = String(data.saida || text || '');
          const classified = classifyHostHttp500(msgStr, endpoint);
          data.classification = classified;
        }
      } catch {
        const looksHtml = /^\s*</.test(text);
        const classified = response.status >= 500 ? classifyHostHttp500(text, endpoint) : null;
        data = {
          status: response.ok && !looksHtml ? 'sucesso' : 'erro',
          ...(classified ? { classification: classified } : {}),
          saida: looksHtml
            ? `Hospedeiro/túnel retornou página HTML (HTTP ${response.status}) em vez de JSON. Verifique se o túnel e o servidor Termux estão ativos.`
            : classified
              ? `${classified.label}: ${classified.detail} (${classified.action})`
              : text.slice(0, 4000),
        };
      }

      return { ok: response.ok, status: response.status, data, latencyMs };
    } catch (err) {
      if (attempt < maxAttempts) {
        clearTimeout(timer);
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`Falha ao chamar ${endpoint} no hospedeiro.`);
}

function extractReadableWebSnapshot(html: string, finalUrl: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : finalUrl;

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');

  const links: Array<{
    index: number;
    tag: string;
    text: string;
    href?: string;
    selector: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }> = [];

  const anchorRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = anchorRegex.exec(cleaned)) !== null && links.length < 30) {
    const rawHref = match[1].trim();
    if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('#')) continue;
    const label = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (!label) continue;
    let absHref = rawHref;
    try {
      absHref = new URL(rawHref, finalUrl).toString();
    } catch {
      continue;
    }
    if (!absHref.startsWith('http://') && !absHref.startsWith('https://')) continue;
    links.push({
      index: idx++,
      tag: 'a',
      text: label.slice(0, 80),
      href: absHref,
      selector: `a[href="${rawHref.replace(/"/g, '')}"]`,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  }

  const textSnippet = decodeHtmlEntities(cleaned.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 5000);

  return { title, textSnippet, elements: links };
}

function sanitizeSkillSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || `skill_${Date.now().toString(36)}`
  );
}

function skillExtForLang(lang: string): string {
  switch (lang) {
    case 'bash':
      return 'sh';
    case 'typescript':
      return 'ts';
    case 'javascript':
      return 'js';
    case 'go':
      return 'go';
    case 'sql':
      return 'sql';
    case 'json':
      return 'json';
    default:
      return 'py';
  }
}

async function inspectPublicWebSafe(rawUrl: string): Promise<{
  url: string;
  title: string;
  textSnippet: string;
  elements: Array<{
    index: number;
    tag: string;
    text: string;
    href?: string;
    selector: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
  timestamp: number;
  viewportWidth: number;
  viewportHeight: number;
  mode: 'http-inspect';
}> {
  const initialCandidate = /^https?:\/\//i.test(rawUrl.trim())
    ? rawUrl.trim()
    : `https://${rawUrl.trim()}`;
  let currentUrl = validateOutboundUrl(initialCandidate, false);
  if (!currentUrl) {
    throw new Error('URL inválida ou endereço privado/local bloqueado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    let response: globalThis.Response | null = null;
    for (let hops = 0; hops < 4; hops++) {
      response = await fetch(currentUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        },
        signal: controller.signal,
        redirect: 'manual',
      });

      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) break;
        const nextResolved = new URL(loc, currentUrl).toString();
        const nextSafe = validateOutboundUrl(nextResolved, false);
        if (!nextSafe) {
          throw new Error('Redirecionamento para endereço não permitido.');
        }
        currentUrl = nextSafe;
        continue;
      }
      break;
    }

    if (!response) {
      throw new Error('Sem resposta do destino.');
    }

    const raw = (await response.text()).slice(0, 512_000);
    const snapshot = extractReadableWebSnapshot(raw, currentUrl);
    return {
      url: currentUrl,
      title: snapshot.title,
      textSnippet: snapshot.textSnippet,
      elements: snapshot.elements,
      timestamp: Date.now(),
      viewportWidth: 1080,
      viewportHeight: 1920,
      mode: 'http-inspect',
    };
  } finally {
    clearTimeout(timer);
  }
}

interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  source?: string;
  isOnion?: boolean;
}

async function searchDuckDuckGoDirect(query: string): Promise<SearchHit[]> {
  const results: SearchHit[] = [];
  const seenUrls = new Set<string>();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8500);

  const normalizeDdgHref = (rawHref: string): string => {
    const cleaned = decodeHtmlEntities(rawHref).trim();
    if (!cleaned) return '';
    try {
      const full = cleaned.startsWith('//') ? `https:${cleaned}` : cleaned;
      const parsed = new URL(full, 'https://duckduckgo.com');
      const uddg = parsed.searchParams.get('uddg');
      if (uddg) return decodeURIComponent(uddg);
      if (parsed.hostname.includes('duckduckgo.com') && parsed.pathname.startsWith('/y.js')) {
        return '';
      }
      return parsed.toString();
    } catch {
      return cleaned.startsWith('http://') || cleaned.startsWith('https://') ? cleaned : '';
    }
  };

  try {
    const resp = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
      signal: controller.signal,
    });
    const html = resp.ok ? await resp.text() : '';
    const anchorRe = /<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const anchors: Array<{ url: string; title: string; endIndex: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = anchorRe.exec(html)) !== null && anchors.length < 12) {
      const url = normalizeDdgHref(m[1]);
      const title = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (url && /^https?:\/\//i.test(url)) {
        anchors.push({ url, title: title || url, endIndex: anchorRe.lastIndex });
      }
    }

    for (let i = 0; i < anchors.length && results.length < 8; i++) {
      const item = anchors[i];
      if (seenUrls.has(item.url)) continue;
      const windowEnd = i + 1 < anchors.length ? anchors[i + 1].endIndex : item.endIndex + 1200;
      const chunk = html.slice(item.endIndex, Math.min(html.length, windowEnd));
      const snipMatch = chunk.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i);
      const snippet = snipMatch
        ? decodeHtmlEntities(snipMatch[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
        : '';
      seenUrls.add(item.url);
      results.push({
        title: item.title,
        url: item.url,
        snippet,
        source: 'DuckDuckGo',
        isOnion: item.url.toLowerCase().includes('.onion'),
      });
    }

    if (results.length === 0) {
      // Fallback 1: Bing HTML results
      try {
        const bingResp = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=pt-BR`, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
            Accept: 'text/html',
            'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
          },
          signal: controller.signal,
        });
        if (bingResp.ok) {
          const bHtml = await bingResp.text();
          const bRe = /<li[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>[\s\S]*?<h2[^>]*>\s*<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
          let bm: RegExpExecArray | null;
          while ((bm = bRe.exec(bHtml)) !== null && results.length < 8) {
            const url = decodeHtmlEntities(bm[1]).trim();
            const title = decodeHtmlEntities(bm[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
            if (url && !seenUrls.has(url)) {
              seenUrls.add(url);
              results.push({ title: title || url, url, snippet: '', source: 'Bing', isOnion: false });
            }
          }
        }
      } catch {
        // ignore bing fallback error
      }
    }

    if (results.length === 0) {
      const iaResp = await fetch(
        `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
        { signal: controller.signal }
      );
      if (iaResp.ok) {
        const ia = (await iaResp.json()) as {
          Heading?: string;
          AbstractText?: string;
          AbstractURL?: string;
          RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
        };
        if (ia.AbstractURL && !seenUrls.has(ia.AbstractURL)) {
          seenUrls.add(ia.AbstractURL);
          results.push({
            title: ia.Heading || ia.AbstractURL,
            url: ia.AbstractURL,
            snippet: ia.AbstractText || '',
            source: 'DuckDuckGo IA',
          });
        }
        for (const rt of ia.RelatedTopics || []) {
          if (rt.FirstURL && !seenUrls.has(rt.FirstURL) && results.length < 6) {
            seenUrls.add(rt.FirstURL);
            results.push({
              title: (rt.Text || rt.FirstURL).slice(0, 110),
              url: rt.FirstURL,
              snippet: rt.Text || '',
              source: 'DuckDuckGo IA',
            });
          }
        }
      }
    }

    return results;
  } catch {
    return results;
  } finally {
    clearTimeout(timer);
  }
}

async function searchForumsAndWeb(
  query: string,
  opts?: {
    focus?: 'all' | 'stackoverflow' | 'github' | 'reddit' | 'forums' | 'docs';
    hostUrl?: string;
    hostToken?: string;
    torMode?: boolean;
  }
): Promise<{
  query: string;
  focus: string;
  sourcesChecked: string[];
  results: SearchHit[];
  note?: string;
}> {
  const cleanQuery = query.trim();
  const focus = opts?.focus || 'all';
  if (!cleanQuery) {
    return { query: '', focus, sourcesChecked: [], results: [] };
  }

  if (opts?.torMode) {
    if (!opts.hostUrl) {
      return {
        query: cleanQuery,
        focus,
        sourcesChecked: [],
        results: [],
        note: 'Modo Tor ativo: pesquisa direta pela nuvem bloqueada por privacidade. Conecte o celular hospedeiro.',
      };
    }
    const torRes = await searchDarkWebViaTor(opts.hostUrl, opts.hostToken || '', cleanQuery);
    return {
      query: cleanQuery,
      focus,
      sourcesChecked: ['Ahmia (Tor)', 'DuckDuckGo (Tor)'],
      results: (torRes.results || []).map((r) => ({
        title: String(r.title || ''),
        url: String(r.url || ''),
        snippet: String(r.snippet || ''),
        source: String(r.source || 'Tor'),
        isOnion: Boolean(r.isOnion),
      })),
      note: torRes.note,
    };
  }

  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  const sourcesChecked: string[] = [];

  const pushUnique = (hit: SearchHit) => {
    const u = hit.url.trim();
    if (!u || seen.has(u)) return;
    seen.add(u);
    hits.push(hit);
  };

  const withTimeout = async <T>(fn: (signal: AbortSignal) => Promise<T>, ms = 8000): Promise<T | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      return await fn(controller.signal);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const wantAll = focus === 'all';
  const tasks: Array<Promise<unknown>> = [];

  if (wantAll || focus === 'docs' || focus === 'forums') {
    sourcesChecked.push('DuckDuckGo/Bing');
    tasks.push(
      searchDuckDuckGoDirect(cleanQuery).then((res) => {
        for (const r of res) pushUnique(r);
      })
    );
  }

  if (wantAll || focus === 'forums') {
    sourcesChecked.push('Fóruns & Comunidades');
    tasks.push(
      searchDuckDuckGoDirect(
        `${cleanQuery} (site:stackoverflow.com OR site:github.com OR site:reddit.com OR site:askubuntu.com OR forum OR workaround)`
      ).then((res) => {
        for (const r of res) {
          pushUnique({ ...r, source: r.source ? `${r.source} (Comunidade)` : 'Comunidade' });
        }
      })
    );
  }

  if (wantAll || focus === 'stackoverflow' || focus === 'forums') {
    sourcesChecked.push('StackOverflow API');
    tasks.push(
      withTimeout(async (signal) => {
        const resp = await fetch(
          `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&site=stackoverflow&pagesize=5&q=${encodeURIComponent(cleanQuery)}`,
          {
            headers: { Accept: 'application/json', 'User-Agent': 'A30-Command-Research/1.0' },
            signal,
          }
        );
        if (!resp.ok) return;
        const json = (await resp.json()) as {
          items?: Array<{
            title?: string;
            link?: string;
            is_answered?: boolean;
            score?: number;
            answer_count?: number;
            tags?: string[];
          }>;
        };
        for (const item of json.items || []) {
          if (!item.link) continue;
          pushUnique({
            title: decodeHtmlEntities(item.title || item.link),
            url: item.link,
            snippet: `Score: ${item.score ?? 0} | Respostas: ${item.answer_count ?? 0}${item.is_answered ? ' [Resolvido]' : ''} | Tags: ${(item.tags || []).slice(0, 4).join(', ')}`,
            source: 'StackOverflow',
          });
        }
      })
    );
  }

  if (wantAll || focus === 'github' || focus === 'forums') {
    sourcesChecked.push('GitHub Issues');
    tasks.push(
      withTimeout(async (signal) => {
        const resp = await fetch(
          `https://api.github.com/search/issues?q=${encodeURIComponent(cleanQuery)}&per_page=5`,
          {
            headers: {
              Accept: 'application/vnd.github+json',
              'User-Agent': 'A30-Command-Research/1.0',
            },
            signal,
          }
        );
        if (!resp.ok) return;
        const json = (await resp.json()) as {
          items?: Array<{
            title?: string;
            html_url?: string;
            state?: string;
            comments?: number;
            body?: string;
          }>;
        };
        for (const item of json.items || []) {
          if (!item.html_url) continue;
          const bodyPreview = String(item.body || '').replace(/\s+/g, ' ').trim().slice(0, 200);
          pushUnique({
            title: String(item.title || item.html_url),
            url: item.html_url,
            snippet: `[${item.state || 'issue'} · ${item.comments ?? 0} comentários] ${bodyPreview}`,
            source: 'GitHub Issues',
          });
        }
      })
    );
  }

  if (wantAll || focus === 'reddit' || focus === 'forums') {
    sourcesChecked.push('Reddit');
    tasks.push(
      withTimeout(async (signal) => {
        const resp = await fetch(
          `https://www.reddit.com/search.json?q=${encodeURIComponent(cleanQuery)}&limit=5&sort=relevance`,
          {
            headers: {
              Accept: 'application/json',
              'User-Agent': 'A30-Command-Research/1.0',
            },
            signal,
          }
        );
        if (!resp.ok) return;
        const json = (await resp.json()) as {
          data?: {
            children?: Array<{
              data?: {
                title?: string;
                permalink?: string;
                selftext?: string;
                subreddit_name_prefixed?: string;
                score?: number;
                num_comments?: number;
              };
            }>;
          };
        };
        for (const child of json.data?.children || []) {
          const d = child.data;
          if (!d?.permalink) continue;
          const postUrl = `https://www.reddit.com${d.permalink}`;
          const bodyPreview = String(d.selftext || '').replace(/\s+/g, ' ').trim().slice(0, 200);
          pushUnique({
            title: String(d.title || postUrl),
            url: postUrl,
            snippet: `${d.subreddit_name_prefixed || 'Reddit'} · score ${d.score ?? 0} · ${d.num_comments ?? 0} comments${bodyPreview ? ` — ${bodyPreview}` : ''}`,
            source: d.subreddit_name_prefixed || 'Reddit',
          });
        }
      })
    );
  }

  await Promise.allSettled(tasks);
  return {
    query: cleanQuery,
    focus,
    sourcesChecked,
    results: hits.slice(0, 18),
  };
}

async function readWebPageSafe(
  rawUrl: string,
  opts?: { activeTorMode?: boolean; hostUrl?: string; hostToken?: string }
): Promise<{ url: string; title: string; content: string; codeBlocksCount: number }> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('URL obrigatória.');
  }
  const initialCandidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.toLowerCase().includes('.onion')
      ? `http://${trimmed}`
      : `https://${trimmed}`;

  if (opts?.activeTorMode) {
    if (!opts.hostUrl) {
      throw new Error('Modo Tor ativo: leitura direta pela nuvem bloqueada por privacidade. Conecte o celular hospedeiro.');
    }
    let parsedTor: URL;
    try {
      parsedTor = new URL(initialCandidate);
    } catch {
      throw new Error('URL inválida.');
    }
    if (parsedTor.protocol !== 'http:' && parsedTor.protocol !== 'https:') {
      throw new Error('Protocolo não permitido.');
    }
    if (!parsedTor.hostname.toLowerCase().endsWith('.onion') && !validateOutboundUrl(initialCandidate, false)) {
      throw new Error('URL inválida ou endereço privado/local bloqueado.');
    }
    const py = Buffer.from(
      [
        'import json, subprocess',
        `target = ${JSON.stringify(parsedTor.toString())}`,
        'r = subprocess.run(["curl", "-sSL", "--max-time", "20", "--socks5-hostname", "127.0.0.1:9050", "-A", "Mozilla/5.0 (Windows NT 10.0; rv:128.0) Gecko/20100101 Firefox/128.0", target], capture_output=True, text=True, timeout=22)',
        'print(json.dumps({"ok": r.returncode == 0, "html": (r.stdout or "")[:512000], "err": (r.stderr or "")[:400]}))',
      ].join('\n'),
      'utf8'
    ).toString('base64');

    const execRes = await callHostEndpoint(
      opts.hostUrl,
      opts.hostToken || '',
      '/executar',
      'POST',
      { comando: `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${py}` },
      28000
    );
    const rawOut = String(execRes.data.saida || '').trim();
    const lines = rawOut.split(/\r?\n/).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].trim().startsWith('{')) {
        const parsed = JSON.parse(lines[i].trim()) as { ok?: boolean; html?: string; err?: string };
        const html = String(parsed.html || '');
        if (!html) {
          throw new Error(parsed.err || 'Nenhum conteúdo retornado via Tor.');
        }
        const extracted = extractReadableArticleWithCode(html, parsedTor.toString());
        return { url: parsedTor.toString(), ...extracted };
      }
    }
    throw new Error('Falha ao ler página via Tor no hospedeiro.');
  }

  let currentUrl = validateOutboundUrl(initialCandidate, false);
  if (!currentUrl) {
    if (opts?.hostUrl) {
      let localParsed: URL;
      try {
        localParsed = new URL(initialCandidate);
      } catch {
        throw new Error('URL inválida.');
      }
      if (localParsed.protocol === 'http:' || localParsed.protocol === 'https:') {
        const hostCurl = buildBase64PythonScriptCmd([
          'import json, subprocess',
          `target = ${JSON.stringify(localParsed.toString())}`,
          'r = subprocess.run(["curl", "-sSL", "--max-time", "15", "-A", "Mozilla/5.0 (Linux; Android 14)", target], capture_output=True, text=True, timeout=18)',
          'print(json.dumps({"ok": r.returncode == 0, "html": (r.stdout or "")[:512000], "err": (r.stderr or "")[:400]}))',
        ]);
        const execRes = await callHostEndpoint(opts.hostUrl, opts.hostToken || '', '/executar', 'POST', { comando: hostCurl }, 22000);
        const rawOut = String(execRes.data.saida || '').trim();
        const lines = rawOut.split(/\r?\n/).filter(Boolean);
        for (let i = lines.length - 1; i >= 0; i--) {
          if (lines[i].trim().startsWith('{')) {
            const parsed = JSON.parse(lines[i].trim()) as { ok?: boolean; html?: string; err?: string };
            if (parsed.html) {
              const extracted = extractReadableArticleWithCode(parsed.html, localParsed.toString());
              return { url: localParsed.toString(), ...extracted };
            }
          }
        }
      }
    }
    throw new Error('URL inválida ou endereço privado inacessível sem o celular hospedeiro conectado.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    let response: globalThis.Response | null = null;
    for (let hops = 0; hops < 4; hops++) {
      response = await fetch(currentUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8',
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        },
        signal: controller.signal,
        redirect: 'manual',
      });

      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) break;
        const nextResolved = new URL(loc, currentUrl).toString();
        const nextSafe = validateOutboundUrl(nextResolved, false);
        if (!nextSafe) {
          throw new Error('Redirecionamento para endereço não permitido.');
        }
        currentUrl = nextSafe;
        continue;
      }
      break;
    }

    if (!response) {
      throw new Error('Sem resposta do destino.');
    }

    const ctype = (response.headers.get('content-type') || '').toLowerCase();
    const raw = (await response.text()).slice(0, 512_000);
    if (ctype.includes('application/json') || ctype.includes('text/plain')) {
      return {
        url: currentUrl,
        title: currentUrl,
        content: raw.slice(0, 10000),
        codeBlocksCount: 0,
      };
    }
    const extracted = extractReadableArticleWithCode(raw, currentUrl);
    return {
      url: currentUrl,
      ...extracted,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function verifySkillSyntaxOnHost(
  hostUrl: string,
  hostToken: string,
  skill: A30SkillRecord
): Promise<{ ok: boolean; output: string }> {
  if (!hostUrl) return { ok: true, output: '' };
  const expanded = skill.scriptPath.startsWith('~/')
    ? `$HOME/${skill.scriptPath.slice(2)}`
    : skill.scriptPath;
  const safePath = expanded.replace(/"/g, '\\"');
  let checkCmd = '';
  if (skill.language === 'python') {
    checkCmd = `python3 -m py_compile "${safePath}"`;
  } else if (skill.language === 'bash') {
    checkCmd = `bash -n "${safePath}"`;
  } else if (skill.language === 'javascript') {
    checkCmd = `node --check "${safePath}"`;
  } else {
    return { ok: true, output: '' };
  }
  try {
    const res = await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: checkCmd }, 15000);
    const out = String(res.data.saida ?? '');
    const failed =
      /\[EXIT\s+[1-9]\d*\]/i.test(out) ||
      /\b(SyntaxError|IndentationError|TabError|syntax error|unexpected token)\b/i.test(out);
    return { ok: !failed, output: out };
  } catch {
    return { ok: true, output: '' };
  }
}

function parseHostCombinedOutput(combinedOutput: string): {
  stdout: string;
  stderr: string;
  exitCode: number | null;
} {
  const raw = String(combinedOutput || '');
  const exitMatches = [...raw.matchAll(/\[EXIT\s+(-?\d+)\]/gi)];
  const lastExit = exitMatches.length > 0 ? Number(exitMatches[exitMatches.length - 1][1]) : null;
  const stderrIdx = raw.search(/\[STDERR\]/i);
  const exitIdx = raw.search(/\[EXIT\s+-?\d+\]/i);
  let stdout = raw;
  let stderr = '';
  if (stderrIdx >= 0) {
    stdout = raw.slice(0, stderrIdx).replace(/^\[STDOUT\]\s*/i, '').trim();
    const afterStderr = raw.slice(stderrIdx).replace(/^\[STDERR\]\s*/i, '');
    stderr = exitIdx > stderrIdx ? afterStderr.slice(0, afterStderr.search(/\[EXIT\s+-?\d+\]/i)).trim() : afterStderr.trim();
  } else if (exitIdx >= 0) {
    stdout = raw.slice(0, exitIdx).replace(/^\[STDOUT\]\s*/i, '').trim();
  }
  return {
    stdout,
    stderr,
    exitCode: Number.isFinite(lastExit as number) ? lastExit : null,
  };
}

function buildHostProfileSummary(sess?: SessionConfig): string {
  const tel = sess?.id ? realtimeStates.get(sess.id)?.lastTelemetry : undefined;
  const prof = (tel?.host_profile && typeof tel.host_profile === 'object'
    ? tel.host_profile
    : null) as Record<string, unknown> | null;
  if (!prof) return 'android-termux (ou linux) | verificar host_profile';
  return [
    `${String(prof.platformLabel || prof.osType || 'host')}`,
    prof.deviceModel ? `${String(prof.deviceModel)}` : '',
    `Root: ${prof.hasRoot ? 'sim' : 'nao'}`,
    prof.arch ? `Arch: ${String(prof.arch)}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
}

async function fetchHostLogsTailSummary(hostUrl: string, hostToken: string, osType?: string): Promise<string> {
  if (!hostUrl) return '';
  try {
    const readRes = await callHostEndpoint(
      hostUrl,
      hostToken,
      '/ler_arquivo',
      'POST',
      { caminho: '~/servidor_a30.log', offset: 0, limite: 45000 },
      7000
    );
    const rawContent = typeof readRes.data.conteudo === 'string' ? readRes.data.conteudo : '';
    if (readRes.ok && rawContent) {
      const lines = rawContent.split(/\r?\n/).slice(-45);
      const pat = /error|exception|traceback|signal|failed|timeout|500|502/i;
      const hits = lines.filter((ln) => pat.test(ln)).slice(-12);
      if (hits.length > 0) return hits.join('\n').trim();
      return lines.slice(-12).join('\n').trim();
    }
  } catch {
    // fallback to python base64 tail if /ler_arquivo unavailable
  }
  try {
    const cmd = buildBase64PythonScriptCmd([
      'import os, re',
      'p = os.path.expanduser("~/servidor_a30.log")',
      'if not os.path.isfile(p): raise SystemExit(0)',
      'lines = open(p, "r", encoding="utf-8", errors="ignore").read().splitlines()[-35:]',
      'pat = re.compile(r"error|exception|traceback|signal|failed|timeout|500|502", re.I)',
      'hits = [ln for ln in lines if pat.search(ln)][-12:]',
      'print("\\n".join(hits))',
    ], osType);
    const r = await callHostEndpoint(
      hostUrl,
      hostToken,
      '/executar',
      'POST',
      {
        comando: cmd,
        timeout: 6,
      },
      7000
    );
    return String(r.data.saida || '').trim();
  } catch {
    return '';
  }
}

async function runCodeSyntaxCheckInStaging(
  hostUrl: string,
  hostToken: string,
  code: string,
  language: string
): Promise<SandboxCheckOutput> {
  const lang = String(language || 'bash').toLowerCase();
  const ext = skillExtForLang(lang);
  const cleanCode = String(code || '').replace(/\r\n/g, '\n');

  if (hostUrl) {
    const stageId = `syn_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const stageDir = `~/agente_a30/sandbox/${stageId}`;
    const stageFile = `${stageDir}/candidate.${ext}`;
    const b64 = Buffer.from(cleanCode, 'utf8').toString('base64');
    const runnerLabel = `staging-syntax-${lang}`;
    const cmd = buildBase64PythonScriptCmd([
      'import base64, json, os, shutil, sqlite3, subprocess, sys',
      `stage_dir = os.path.expanduser(${JSON.stringify(stageDir)})`,
      `stage_file = os.path.join(stage_dir, ${JSON.stringify(`candidate.${ext}`)})`,
      `lang = ${JSON.stringify(lang)}`,
      `code_bytes = base64.b64decode("${b64}")`,
      'os.makedirs(stage_dir, exist_ok=True)',
      'rc = 0',
      'try:',
      '  open(stage_file, "wb").write(code_bytes)',
      '  if lang == "python":',
      '    r = subprocess.run([sys.executable, "-m", "py_compile", stage_file], capture_output=True, text=True, timeout=12)',
      '    rc = r.returncode',
      '    if r.stdout: print(r.stdout, end="")',
      '    if r.stderr: print(r.stderr, file=sys.stderr, end="")',
      '  elif lang == "bash":',
      '    if shutil.which("bash"):',
      '      r = subprocess.run(["bash", "-n", stage_file], capture_output=True, text=True, timeout=12)',
      '      rc = r.returncode',
      '      if r.stdout: print(r.stdout, end="")',
      '      if r.stderr: print(r.stderr, file=sys.stderr, end="")',
      '  elif lang == "javascript":',
      '    node_bin = shutil.which("node.exe" if os.name == "nt" else "node") or shutil.which("node")',
      '    if node_bin:',
      '      r = subprocess.run([node_bin, "--check", stage_file], capture_output=True, text=True, timeout=12)',
      '      rc = r.returncode',
      '      if r.stdout: print(r.stdout, end="")',
      '      if r.stderr: print(r.stderr, file=sys.stderr, end="")',
      '  elif lang == "json":',
      '    json.loads(code_bytes.decode("utf-8"))',
      '  elif lang == "go":',
      '    if shutil.which("gofmt"):',
      '      r = subprocess.run(["gofmt", "-e", stage_file], capture_output=True, text=True, timeout=12)',
      '      if r.stderr:',
      '        print(r.stderr, file=sys.stderr, end="")',
      '        rc = 2',
      '  elif lang == "sql":',
      '    conn = sqlite3.connect(":memory:")',
      '    try:',
      '      conn.executescript(code_bytes.decode("utf-8"))',
      '    except Exception as exc:',
      '      print(str(exc), file=sys.stderr)',
      '      rc = 2',
      '    finally:',
      '      conn.close()',
      'except Exception as exc:',
      '  print(str(exc), file=sys.stderr)',
      '  rc = 2',
      'finally:',
      '  shutil.rmtree(stage_dir, ignore_errors=True)',
      'sys.exit(rc)',
    ]);

    try {
      const r = await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: cmd }, 20000);
      const combined = String(r.data.saida ?? '');
      const parsed = parseHostCombinedOutput(combined);
      const failed =
        (parsed.exitCode !== null && parsed.exitCode !== 0) ||
        /\b(SyntaxError|IndentationError|TabError|syntax error|unexpected token|unexpected EOF|JSONDecodeError)\b/i.test(
          combined
        );
      return {
        ok: !failed,
        exitCode: parsed.exitCode ?? (failed ? 2 : 0),
        stdout: parsed.stdout,
        stderr: parsed.stderr || (failed ? combined : ''),
        combinedOutput: combined || `Sintaxe ${lang} OK em ${stageFile}`,
        command: runnerLabel,
      };
    } catch (err) {
      return {
        ok: false,
        exitCode: 1,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        combinedOutput: `Erro ao validar sintaxe em staging: ${err instanceof Error ? err.message : String(err)}`,
        command: runnerLabel,
      };
    }
  }

  // Offline / Container local fallback syntax validation
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-syn-'));
  const tmpFile = path.join(tmpDir, `candidate.${ext}`);
  try {
    fs.writeFileSync(tmpFile, cleanCode, 'utf8');
    if (lang === 'bash') {
      execFileSync('bash', ['-n', tmpFile], { encoding: 'utf8', timeout: 8000 });
    } else if (lang === 'javascript') {
      execFileSync('node', ['--check', tmpFile], { encoding: 'utf8', timeout: 8000 });
    } else if (lang === 'python') {
      execFileSync('python3', ['-m', 'py_compile', tmpFile], { encoding: 'utf8', timeout: 8000 });
    } else if (lang === 'json') {
      JSON.parse(cleanCode);
    }
    return {
      ok: true,
      exitCode: 0,
      stdout: `Sintaxe local (${lang}) validada com sucesso.`,
      stderr: '',
      combinedOutput: `Sintaxe local (${lang}) validada com sucesso.`,
      command: `local-syntax-${lang}`,
    };
  } catch (err: unknown) {
    const e = err as { stderr?: Buffer | string; stdout?: Buffer | string; message?: string; status?: number };
    const stderr = String(e.stderr || e.message || err);
    return {
      ok: false,
      exitCode: typeof e.status === 'number' ? e.status : 2,
      stdout: String(e.stdout || ''),
      stderr,
      combinedOutput: `[STDERR]\n${stderr}\n[EXIT ${typeof e.status === 'number' ? e.status : 2}]`,
      command: `local-syntax-${lang}`,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function runCodeExecTestInHostSandbox(params: {
  hostUrl: string;
  hostToken: string;
  code: string;
  language: string;
  commandTemplate?: string;
  testArgs?: string;
  requiresRoot?: boolean;
}): Promise<SandboxCheckOutput> {
  const lang = String(params.language || 'bash').toLowerCase();
  const ext = skillExtForLang(lang);
  const cleanCode = String(params.code || '').replace(/\r\n/g, '\n');
  const stageId = `run_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const stageDir = `~/agente_a30/sandbox/${stageId}`;
  const b64 = Buffer.from(cleanCode, 'utf8').toString('base64');
  const safeArgs = (params.testArgs || '').trim();
  const runnerLabel = `sandbox-${lang}`;

  const sandboxCmd = buildBase64PythonScriptCmd([
    'import base64, json, os, shlex, shutil, sqlite3, subprocess, sys',
    `stage_dir = os.path.expanduser(${JSON.stringify(stageDir)})`,
    `stage_file = os.path.join(stage_dir, ${JSON.stringify(`candidate.${ext}`)})`,
    `lang = ${JSON.stringify(lang)}`,
    `raw_args = ${JSON.stringify(safeArgs)}`,
    `code_bytes = base64.b64decode("${b64}")`,
    'os.makedirs(stage_dir, exist_ok=True)',
    'rc = 0',
    'try:',
    '  open(stage_file, "wb").write(code_bytes)',
    '  if os.name != "nt":',
    '    try: os.chmod(stage_file, 0o755)',
    '    except Exception: pass',
    '  extra = shlex.split(raw_args) if raw_args else []',
    '  if lang == "json":',
    '    json.loads(code_bytes.decode("utf-8"))',
    '    print("JSON_OK")',
    '  elif lang == "sql":',
    '    conn = sqlite3.connect(":memory:")',
    '    conn.executescript(code_bytes.decode("utf-8"))',
    '    conn.close()',
    '    print("SQL_OK")',
    '  else:',
    '    if lang == "python": cmd = [sys.executable, stage_file, *extra]',
    '    elif lang == "javascript": cmd = [(shutil.which("node.exe" if os.name == "nt" else "node") or "node"), stage_file, *extra]',
    '    elif lang == "typescript": cmd = [(shutil.which("npx.cmd" if os.name == "nt" else "npx") or "npx"), "tsx", stage_file, *extra]',
    '    elif lang == "go": cmd = [(shutil.which("go.exe" if os.name == "nt" else "go") or "go"), "run", stage_file, *extra]',
    '    else: cmd = [(shutil.which("bash") or "bash"), stage_file, *extra]',
    '    r = subprocess.run(cmd, cwd=stage_dir, capture_output=True, text=True, timeout=20)',
    '    rc = r.returncode',
    '    if r.stdout: print(r.stdout, end="")',
    '    if r.stderr: print(r.stderr, file=sys.stderr, end="")',
    'except subprocess.TimeoutExpired:',
    '  print("Timeout ao executar script no sandbox (20s).", file=sys.stderr)',
    '  rc = 124',
    'except Exception as exc:',
    '  print(str(exc), file=sys.stderr)',
    '  rc = 1',
    'finally:',
    '  shutil.rmtree(stage_dir, ignore_errors=True)',
    'sys.exit(rc)',
  ]);

  const endpoint = params.requiresRoot ? '/executar_root' : '/executar';
  try {
    const r = await callHostEndpoint(
      params.hostUrl,
      params.hostToken,
      endpoint,
      'POST',
      { comando: sandboxCmd },
      35000
    );
    const combined = String(r.data.saida ?? '');
    const parsed = parseHostCombinedOutput(combined);
    const det = a30SelfHealingEngine.detectExecutionError(combined, lang);
    const failed = det.hasError || (parsed.exitCode !== null && parsed.exitCode !== 0);
    const logsTail = failed ? await fetchHostLogsTailSummary(params.hostUrl, params.hostToken) : '';
    return {
      ok: !failed,
      exitCode: parsed.exitCode ?? det.exitCode ?? (failed ? 1 : 0),
      stdout: parsed.stdout,
      stderr: parsed.stderr || det.stderr,
      combinedOutput: logsTail
        ? `${combined}\n\n[TAIL ~/servidor_a30.log]\n${logsTail}`
        : combined,
      command: runnerLabel,
      logsTail,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: msg,
      combinedOutput: `[STDERR]\n${msg}\n[EXIT 1]`,
      command: runnerLabel,
    };
  }
}

async function upsertSkillWithStagedGate(params: {
  hostUrl: string;
  hostToken: string;
  sess?: SessionConfig;
  nvidiaApiKey: string;
  model?: string;
  input: Partial<A30SkillRecord> & { name: string };
  testArgs?: string;
  skipExecTest?: boolean;
  maxAttempts?: number;
  maxFastAttempts?: number;
  onProgress?: (ev: StagedProgressEvent) => void;
}): Promise<{
  saved: { skill: A30SkillRecord; skills: A30SkillRecord[] } | null;
  blocked: boolean;
  validationResult: StagedHealPipelineResult;
}> {
  const { skills: existingList } = await loadSkillsFromHostOrSession(
    params.hostUrl,
    params.hostToken,
    params.sess
  );
  const slug = sanitizeSkillSlug(params.input.name);
  const existing = existingList.find((s) => s.id === params.input.id || s.name === slug);
  const language = (params.input.language || existing?.language || 'bash') as A30SkillRecord['language'];
  const codeToValidate =
    typeof params.input.code === 'string' ? params.input.code : existing?.code || '';
  const activeModel = (params.model || '').trim() || 'minimaxai/minimax-m3.1-flash';
  const hostProfileSummary = buildHostProfileSummary(params.sess);
  const hostLogsTail = params.hostUrl
    ? await fetchHostLogsTailSummary(params.hostUrl, params.hostToken)
    : '';
  const runExecInSandbox = Boolean(params.hostUrl) && !params.skipExecTest;

  const validationResult = await runStagedValidateTestAndHeal({
    skillName: slug,
    skillTitle: String(params.input.title || existing?.title || slug),
    language,
    initialCode: codeToValidate,
    dependencies: Array.isArray(params.input.dependencies)
      ? params.input.dependencies
      : existing?.dependencies || [],
    description: String(params.input.description || existing?.description || ''),
    testArgs: params.testArgs,
    hostProfileSummary,
    hostLogsTail,
    maxAttempts: params.maxAttempts ?? 6,
    maxFastAttempts: params.maxFastAttempts ?? 3,
    onProgress: params.onProgress,
    runSandboxSyntax: (code, lang) =>
      runCodeSyntaxCheckInStaging(params.hostUrl, params.hostToken, code, lang),
    runSandboxExec: runExecInSandbox
      ? (code, lang, args) =>
          runCodeExecTestInHostSandbox({
            hostUrl: params.hostUrl,
            hostToken: params.hostToken,
            code,
            language: lang,
            commandTemplate: params.input.commandTemplate || existing?.commandTemplate,
            testArgs: args,
            requiresRoot: Boolean(params.input.requiresRoot ?? existing?.requiresRoot),
          })
      : undefined,
    searchWebByFocus: async (query, focus) => {
      const res = await searchForumsAndWeb(query, {
        focus,
        hostUrl: params.hostUrl,
        hostToken: params.hostToken,
        torMode: Boolean(params.sess?.torMode),
      });
      return res.results.map((r) => ({
        title: r.title,
        url: r.url,
        snippet: r.snippet,
        source: r.source,
      }));
    },
    installPackages: params.hostUrl
      ? async (pkgs, lang) => {
          const safe = sanitizePackageList(pkgs);
          if (safe.length === 0) return '';
          const cmd =
            lang === 'python'
              ? `python3 -m pip install --upgrade ${safe.join(' ')} 2>&1 || true`
              : lang === 'javascript' || lang === 'typescript'
                ? `npm install ${safe.join(' ')} 2>&1 || true`
                : `pkg install -y ${safe.join(' ')} 2>&1 || true`;
          const r = await callHostEndpoint(
            params.hostUrl,
            params.hostToken,
            '/executar',
            'POST',
            { comando: cmd },
            90000
          );
          return String(r.data.saida ?? '');
        }
      : undefined,
    synthesizePatchWithAi: params.nvidiaApiKey
      ? async (ctx) => {
          const memorySnap = getUnifiedMemorySnapshot();
          const activeLessons = memorySnap.criticalErrors
            .filter((e) => !e.resolved)
            .slice(0, 8)
            .map((e) => `- [${e.severity}] ${e.errorSummary} -> REGRA: ${e.preventionRule}`)
            .join('\n');

          const healPrompt = [
            'Você é o Engenheiro Sênior de Auto-Cura Transacional do A30 Command (Validar → Testar em Sandbox → Só Depois Salvar).',
            'Você tem 100% de visibilidade dos logs completos (stdout, stderr, exitCode, ~/servidor_a30.log, histórico das tentativas anteriores e pesquisas web/fóruns).',
            ctx.forceAlternativeApproach
              ? 'ESCALONAMENTO CRÍTICO (FASE WEB): As abordagens anteriores já falharam. MUDE de estratégia/biblioteca/abordagem usando os achados dos fóruns/GitHub/StackOverflow. NÃO repita código parecido com as tentativas que falharam.'
              : 'Corrija completamente a causa raiz (sintaxe, porta local 8000/3000 em vez de 80, caminhos ~/ com expanduser, Chromium low-RAM / daemon 127.0.0.1:8000/browser, argparse com defaults seguros, dependências).',
            'REGRAS INVIOLÁVEIS:',
            '- Retorne o CÓDIGO COMPLETO pronto para rodar e sair [EXIT 0] no teste em Sandbox (nunca deixe placeholders).',
            '- Responda EXCLUSIVAMENTE em JSON válido com as chaves:',
            '  {"diagnosis": "...", "diffSummary": "...", "dependenciesToInstall": ["..."], "proposedCode": "..."}',
          ].join('\n');

          const prevHistory = ctx.previousAttempts
            .map(
              (a) =>
                `Tentativa ${a.attempt} (${a.phase}, stage=${a.stage}, EXIT=${a.exitCode}, hash=${a.codeHash}): ${a.logsSummary}\nMudança: ${a.changeSummary}\nStderr: ${a.stderrExcerpt.slice(-600)}`
            )
            .join('\n---\n');

          const healContext = [
            `Skill: ${ctx.skillName} (${ctx.skillTitle}) [${ctx.language}] | Tentativa ${ctx.attemptNumber}/${ctx.maxAttempts} (${ctx.phase})`,
            `Ambiente do Hospedeiro: ${ctx.hostProfileSummary || hostProfileSummary}`,
            activeLessons ? `Erros Críticos na Memória Unificada:\n${activeLessons}` : '',
            ctx.staticIssues.length > 0
              ? `Alertas Estáticos:\n${ctx.staticIssues.map((i) => `- ${i.code}: ${i.message} (${i.fixHint})`).join('\n')}`
              : '',
            `Exit Code atual: ${ctx.exitCode ?? 'erro'}`,
            ctx.stdout ? `STDOUT:\n${ctx.stdout.slice(-1500)}` : '',
            `STDERR / LOG:\n${ctx.stderr.slice(-2600)}`,
            ctx.hostLogsTail ? `Logs recentes de ~/servidor_a30.log:\n${ctx.hostLogsTail}` : '',
            prevHistory ? `Histórico das tentativas anteriores (PROIBIDO repetir códigos hashes ${ctx.forbiddenCodeHashes.join(', ')}):\n${prevHistory}` : '',
            ctx.matchedPatterns.length > 0
              ? `Padrões locais conhecidos:\n${JSON.stringify(ctx.matchedPatterns.map((m) => ({ id: m.id, title: m.title, resolution: m.resolution })))}`
              : '',
            ctx.webFindings.length > 0
              ? `Resultados Web / StackOverflow / GitHub / Fóruns:\n${JSON.stringify(ctx.webFindings.slice(0, 8))}`
              : '',
            ctx.deterministicCode
              ? `Sugestão determinística base:\n${ctx.deterministicCode.slice(0, 8000)}`
              : `Código atual que falhou:\n${ctx.currentCode.slice(0, 8000)}`,
          ]
            .filter(Boolean)
            .join('\n\n');

          const completion = await callNvidiaChat(
            params.nvidiaApiKey,
            activeModel,
            [
              { role: 'system', content: healPrompt },
              { role: 'user', content: healContext },
            ],
            false,
            ctx.phase === 'web_research' ? 0.25 : 0.1,
            4096
          );
          const choices = completion.choices as Array<{ message?: { content?: string } }> | undefined;
          const raw = stripThinkTags(String(choices?.[0]?.message?.content || ''));
          const jsonMatch = raw.match(/\{[\s\S]*\}/);
          if (!jsonMatch) return null;
          return JSON.parse(jsonMatch[0]) as {
            diagnosis?: string;
            diffSummary?: string;
            dependenciesToInstall?: string[];
            proposedCode?: string;
          };
        }
      : undefined,
  });

  if (!validationResult.approvedForSave) {
    return { saved: null, blocked: true, validationResult };
  }

  // Backup previous file before atomic promotion
  const targetScriptPath =
    (typeof params.input.scriptPath === 'string' && params.input.scriptPath.trim()) ||
    existing?.scriptPath ||
    `~/agente_a30/skills/${slug}.${skillExtForLang(language)}`;

  if (params.hostUrl) {
    await captureAndRecordFileBackup({
      hostUrl: params.hostUrl,
      hostToken: params.hostToken,
      callHostEndpoint,
      filePath: targetScriptPath,
      knownPreviousContent: existing?.code,
      newContent: validationResult.finalCode,
      sourceTool: 'staged_skill_gate',
    }).catch(() => null);
  }

  const saved = await upsertSkillEverywhere(params.hostUrl, params.hostToken, params.sess, {
    ...params.input,
    name: slug,
    language,
    scriptPath: targetScriptPath,
    dependencies: validationResult.installedDeps,
    code: validationResult.finalCode,
    lastRunOutput: runExecInSandbox
      ? validationResult.finalOutput
      : params.input.lastRunOutput ?? existing?.lastRunOutput,
    lastRunAt: runExecInSandbox ? Date.now() : params.input.lastRunAt ?? existing?.lastRunAt,
    validationMeta: {
      verifiedAt: Date.now(),
      verifiedScope: validationResult.verifiedScope,
      attemptsUsed: validationResult.attemptsUsed,
      phaseReached: validationResult.phaseReached,
      checksSummary: validationResult.checksSummary,
      status: 'verified',
    },
  });

  return { saved, blocked: false, validationResult };
}

function isLikelyNavigableUrlServer(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed) || /^about:/i.test(trimmed)) return true;
  return /^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(trimmed);
}

function normalizeNavigableUrlServer(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed) || /^about:/i.test(trimmed)) return trimmed;
  const hostPart = trimmed.split('/')[0].split(':')[0].toLowerCase();
  return hostPart.endsWith('.onion') ? `http://${trimmed}` : `https://${trimmed}`;
}

function unwrapSearchRedirectUrl(rawUrl: string): string {
  const cleaned = decodeHtmlEntities(String(rawUrl || '')).trim();
  if (!cleaned) return '';
  try {
    const full = cleaned.startsWith('//') ? `https:${cleaned}` : cleaned;
    const parsed = new URL(full, 'https://duckduckgo.com');
    const uddg = parsed.searchParams.get('uddg');
    if (uddg) return decodeURIComponent(uddg);
    if (parsed.hostname.includes('duckduckgo.com') && (parsed.pathname.startsWith('/y.js') || parsed.pathname.startsWith('/l/'))) {
      return '';
    }
    return parsed.toString();
  } catch {
    return /^https?:\/\//i.test(cleaned) ? cleaned : '';
  }
}

async function smartParseAndResolveDestination(params: {
  query: string;
  model: string;
  nvidiaApiKey: string;
  hostUrl: string;
  hostToken: string;
  currentTorMode: boolean;
  hybridFallback: boolean;
  currentUrl?: string;
  currentTitle?: string;
  currentTextSnippet?: string;
  currentElements?: Array<{
    index?: number;
    tag?: string;
    text?: string;
    href?: string;
    selector?: string;
  }>;
  conversationGoal?: string;
  recentMessages?: Array<{ role: string; content: string }>;
}): Promise<{
  query: string;
  isDirectUrl: boolean;
  targetNetwork: 'darkweb' | 'tor-clearnet' | 'normal';
  actionType: 'navigate' | 'click';
  clickedSelector?: string;
  clickedLabel?: string;
  selectedUrl: string;
  selectedTitle: string;
  reason: string;
  usedHybridSearch: boolean;
  alternatives: Array<{ title: string; url: string; source: string; isOnion?: boolean; snippet?: string }>;
}> {
  const rawQuery = params.query.trim();
  if (isLikelyNavigableUrlServer(rawQuery)) {
    const normalized = normalizeNavigableUrlServer(rawQuery);
    const isOnion = normalized.toLowerCase().includes('.onion');
    return {
      query: rawQuery,
      isDirectUrl: true,
      targetNetwork: isOnion ? 'darkweb' : params.currentTorMode ? 'tor-clearnet' : 'normal',
      actionType: 'navigate',
      selectedUrl: normalized,
      selectedTitle: normalized,
      reason: isOnion
        ? 'Endereço .onion detectado diretamente — roteando pela rede Tor.'
        : 'URL direta detectada — abrindo imediatamente.',
      usedHybridSearch: false,
      alternatives: [],
    };
  }

  const lower = rawQuery.toLowerCase();
  const darkWebRegex =
    /(\.onion|dark\s*web|darkweb|deep\s*web|deepweb|hidden\s*wiki|ahmia|dread|torbox|mercado\s+onion|diret[oó]rio\s+onion|f[oó]rum\s+an[oô]nimo|vazar|leak\s+db|onion\s+links?)/i;
  let intentNetwork: 'darkweb' | 'normal' = darkWebRegex.test(lower) ? 'darkweb' : 'normal';
  let optimizedSearchQuery = rawQuery
    .replace(/^(abra|abrir|veja|ver|procure|pesquise|busque|encontre|quero|me\s+mostre|acessar?|entrar\s+n[ao]|entrar\s+em)\s+(um\s+|uma\s+|uns\s+|alguns\s+|o\s+|a\s+)?(site|sites|p[aá]gina|link|links|portal|app)\s+(que\s+fale\s+de|que\s+fala\s+sobre|sobre|de|da|do|para)?\s*/i, '')
    .trim();
  if (!optimizedSearchQuery) optimizedSearchQuery = rawQuery;

  const currentUrl = String(params.currentUrl || '').trim();
  const currentTitle = String(params.currentTitle || '').trim();
  const conversationGoal = String(params.conversationGoal || '').trim();
  const currentElements = Array.isArray(params.currentElements)
    ? params.currentElements
        .filter((el) => el && typeof el.selector === 'string' && el.selector.trim())
        .slice(0, 40)
    : [];
  const recentMessages = Array.isArray(params.recentMessages)
    ? params.recentMessages.slice(-14)
    : [];

  const isOnActiveRealPage =
    Boolean(currentUrl) &&
    currentUrl !== 'about:blank' &&
    currentUrl !== 'data:,' &&
    !/^https?:\/\/(www\.)?duckduckgo\.com\/?(\?.*)?$/i.test(currentUrl);

  // Deterministic on-page element scorer (works even without LLM or as fallback)
  const stopWords = new Set([
    'a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'em', 'na', 'no', 'nas', 'nos',
    'para', 'pra', 'por', 'com', 'um', 'uma', 'meu', 'minha', 'quero', 'ir', 'abrir',
    'abra', 'entrar', 'acessar', 'clicar', 'clique', 'ver', 'pagina', 'site', 'link',
  ]);
  const queryTokens = rawQuery
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !stopWords.has(t));

  let deterministicMatch:
    | { selector: string; label: string; href?: string; score: number }
    | undefined;
  if (isOnActiveRealPage && currentElements.length > 0 && queryTokens.length > 0) {
    for (const el of currentElements) {
      const textNorm = String(el.text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      const hrefNorm = String(el.href || '').toLowerCase();
      if (!textNorm && !hrefNorm) continue;
      let score = 0;
      for (const tok of queryTokens) {
        if (textNorm.includes(tok)) score += 2;
        else if (hrefNorm.includes(tok)) score += 1;
      }
      if (score >= 4 && (!deterministicMatch || score > deterministicMatch.score)) {
        deterministicMatch = {
          selector: String(el.selector),
          label: String(el.text || el.href || el.selector).trim(),
          href: typeof el.href === 'string' && /^https?:\/\//i.test(el.href) ? el.href : undefined,
          score,
        };
      }
    }
  }

  let aiCandidateUrl = '';
  let aiReason = '';
  let aiClickSelector = '';
  let aiClickLabel = '';

  // Step 1: Context-aware LLM Intent & On-Page Action Resolver
  if (params.nvidiaApiKey) {
    try {
      const compactElements = currentElements.slice(0, 35).map((el) => ({
        text: String(el.text || '').slice(0, 70),
        href: el.href ? String(el.href).slice(0, 140) : undefined,
        selector: String(el.selector),
      }));
      const compactHistory = recentMessages
        .map((m) => `${m.role === 'user' ? 'Usuário' : 'IA'}: ${String(m.content || '').slice(0, 220)}`)
        .join('\n');

      const clsPrompt = [
        'Você é o Analisador de Intenção e Navegação do A30 Command.',
        'Analise a intenção real do usuário CONSIDERANDO a página aberta agora e o histórico recente da sessão.',
        'Responda APENAS JSON válido neste formato:',
        '{"action":"click_element"|"navigate","selector":"","label":"","targetNetwork":"darkweb"|"normal","searchQuery":"termos objetivos com contexto completo","candidateUrl":"https://... ou vazio","reason":"explicação curta em português (máx 20 palavras)"}',
        'Regras críticas:',
        '1. Se o usuário já está em uma página/portal/login (ex: área logada, conta Google, portal da faculdade) e pede algo que existe nos "Elementos visíveis da tela atual" (ex: "entrar no app da faculdade", "área do aluno", "acessar", "minhas aulas"), escolha "action":"click_element" com o "selector" exato do elemento e "label" legível.',
        '2. Caso precise navegar para fora da tela atual, use "action":"navigate" e incorpore o contexto do histórico em "searchQuery" (ex: se o histórico cita Cruzeiro do Sul e o usuário diz "entrar no app da faculdade", searchQuery deve ser "Cruzeiro do Sul Área do Aluno portal login").',
        '3. Em "candidateUrl", coloque a URL oficial direta quando tiver certeza (ex: https://novoportal.cruzeirodosul.edu.br/ ou https://www.cruzeirodosul.edu.br/area-do-aluno/). NUNCA coloque duckduckgo.com, bing.com ou google.com/search em candidateUrl.',
        '4. Escolha "targetNetwork":"darkweb" APENAS se o usuário pedir explicitamente rede Tor, .onion ou Ahmia.',
      ].join('\n');

      const userContextBlock = [
        `Pedido atual do usuário: "${rawQuery}"`,
        conversationGoal ? `Objetivo contínuo da conversa nesta aba: ${conversationGoal}` : '',
        isOnActiveRealPage
          ? `Página aberta agora: ${currentUrl} | Título: ${currentTitle || '(sem título)'}`
          : 'Nenhuma página relevante aberta ainda.',
        params.currentTextSnippet
          ? `Texto visível da tela atual: ${params.currentTextSnippet.slice(0, 700)}`
          : '',
        compactElements.length > 0
          ? `Elementos visíveis da tela atual: ${JSON.stringify(compactElements)}`
          : '',
        compactHistory ? `Conversa completa recente desta aba:\n${compactHistory}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const clsResp = await callNvidiaChat(
        params.nvidiaApiKey,
        params.model,
        [
          { role: 'system', content: clsPrompt },
          { role: 'user', content: userContextBlock },
        ],
        false,
        0.1,
        360
      );
      const clsMsg =
        (clsResp.choices as Array<{ message?: { content?: string } }> | undefined)?.[0]?.message
          ?.content || '';
      const cleanedJson = stripThinkTags(clsMsg)
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/i, '')
        .trim();
      const jsonMatch = cleanedJson.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          action?: string;
          selector?: string;
          label?: string;
          targetNetwork?: string;
          searchQuery?: string;
          candidateUrl?: string;
          reason?: string;
        };
        if (parsed.targetNetwork === 'darkweb' || parsed.targetNetwork === 'normal') {
          intentNetwork = parsed.targetNetwork;
        }
        if (typeof parsed.searchQuery === 'string' && parsed.searchQuery.trim()) {
          optimizedSearchQuery = parsed.searchQuery.trim();
        }
        if (typeof parsed.reason === 'string' && parsed.reason.trim()) {
          aiReason = parsed.reason.trim();
        }
        if (
          parsed.action === 'click_element' &&
          typeof parsed.selector === 'string' &&
          parsed.selector.trim() &&
          isOnActiveRealPage
        ) {
          const matchedEl = currentElements.find(
            (el) => el.selector === parsed.selector?.trim()
          );
          if (matchedEl) {
            aiClickSelector = matchedEl.selector || parsed.selector.trim();
            aiClickLabel = String(parsed.label || matchedEl.text || aiClickSelector).trim();
            if (matchedEl.href && /^https?:\/\//i.test(matchedEl.href)) {
              aiCandidateUrl = matchedEl.href;
            }
          }
        }
        if (typeof parsed.candidateUrl === 'string' && /^https?:\/\//i.test(parsed.candidateUrl.trim())) {
          const safe = validateOutboundUrl(parsed.candidateUrl.trim(), false);
          if (
            safe &&
            !safe.toLowerCase().includes('.onion') &&
            !/^https?:\/\/(www\.|html\.)?(duckduckgo|bing)\.com\/?(\?|$)/i.test(safe) &&
            !/^https?:\/\/(www\.)?google\.[a-z.]+\/search/i.test(safe)
          ) {
            aiCandidateUrl = safe;
          }
        }
      }
    } catch {
      // keep deterministic parser fallback
    }
  }

  // If AI (or deterministic high-confidence match when LLM is unavailable) matched an on-page element, click it in the SAME tab!
  const chosenClick = aiClickSelector
    ? { selector: aiClickSelector, label: aiClickLabel, href: aiCandidateUrl }
    : !params.nvidiaApiKey && deterministicMatch
      ? deterministicMatch
      : undefined;

  if (chosenClick && intentNetwork !== 'darkweb') {
    return {
      query: rawQuery,
      isDirectUrl: false,
      targetNetwork: params.currentTorMode ? 'tor-clearnet' : 'normal',
      actionType: 'click',
      clickedSelector: chosenClick.selector,
      clickedLabel: chosenClick.label,
      selectedUrl: chosenClick.href || currentUrl,
      selectedTitle: chosenClick.label || currentTitle || 'Elemento na página',
      reason:
        aiReason ||
        `Continuando na página atual: cliquei em "${chosenClick.label}" conforme sua intenção.`,
      usedHybridSearch: false,
      alternatives: [],
    };
  }

  let candidates: Array<{ title: string; url: string; source: string; isOnion?: boolean; snippet?: string }> = [];
  let usedHybridSearch = false;

  // Step 2: Query the appropriate search index(es)
  if (intentNetwork === 'darkweb' && params.hostUrl) {
    try {
      const torChk = await checkTermuxTorStatus(params.hostUrl, params.hostToken, true);
      if (torChk.torRunning) {
        const darkRes = await searchDarkWebViaTor(params.hostUrl, params.hostToken, optimizedSearchQuery);
        candidates = (darkRes.results || [])
          .filter((r) => typeof r.url === 'string' && r.url)
          .map((r) => ({
            title: String(r.title || r.url),
            url: String(r.url),
            source: String(r.source || 'Tor'),
            isOnion: Boolean(r.isOnion),
            snippet: String(r.snippet || ''),
          }));
      }
    } catch {
      // fall through
    }
  }

  if (candidates.length === 0 && (intentNetwork === 'normal' || params.hybridFallback || !params.hostUrl)) {
    if (intentNetwork === 'darkweb' || params.currentTorMode) {
      usedHybridSearch = true;
    }
    const queryForWeb =
      intentNetwork === 'darkweb' ? `${optimizedSearchQuery} onion tor directory` : optimizedSearchQuery;
    const ddgHits = await searchDuckDuckGoDirect(queryForWeb);
    candidates = ddgHits.map((h) => ({
      title: h.title,
      url: h.url,
      source: h.source || 'Web',
      isOnion: Boolean(h.isOnion),
      snippet: h.snippet,
    }));

    // Host residential IP search fallback when Cloud Run datacenter search gets throttled/blocked
    if (candidates.length === 0 && params.hostUrl && intentNetwork !== 'darkweb') {
      try {
        const hostSearchRes = await callHostEndpoint(
          params.hostUrl,
          params.hostToken,
          '/buscar',
          'POST',
          { query: queryForWeb, quantidade: 8 },
          14000
        );
        const hostHits = Array.isArray(hostSearchRes.data.resultados)
          ? (hostSearchRes.data.resultados as Array<Record<string, unknown>>)
          : [];
        for (const hit of hostHits) {
          const cleanUrl = unwrapSearchRedirectUrl(String(hit.url || ''));
          if (cleanUrl && /^https?:\/\//i.test(cleanUrl)) {
            candidates.push({
              title: String(hit.title || cleanUrl),
              url: cleanUrl,
              source: 'Busca Host',
              isOnion: cleanUrl.toLowerCase().includes('.onion'),
              snippet: String(hit.snippet || ''),
            });
          }
        }
      } catch {
        // ignore host search fallback error
      }
    }
  }

  // Filter candidates cleanly and exclude search-engine homepages/ads
  const validCandidates = candidates.filter((c) => {
    if (c.isOnion) return /^https?:\/\/[a-z2-7]{16,56}\.onion/i.test(c.url);
    if (!validateOutboundUrl(c.url, false)) return false;
    if (/^https?:\/\/(www\.|html\.)?duckduckgo\.com\/?(\?.*)?$/i.test(c.url)) return false;
    return true;
  });

  if (aiCandidateUrl && !validCandidates.some((c) => c.url === aiCandidateUrl)) {
    validCandidates.unshift({
      title: aiCandidateUrl.replace(/^https?:\/\//i, ''),
      url: aiCandidateUrl,
      source: 'Destino Oficial IA',
      isOnion: false,
      snippet: aiReason || `Portal principal para ${optimizedSearchQuery}`,
    });
  }

  // Step 3: Let AI pick the single best verified URL from actual candidates
  let chosen = validCandidates[0];
  if (params.nvidiaApiKey && validCandidates.length > 1) {
    try {
      const rankedList = validCandidates.slice(0, 7).map((c, idx) => ({
        index: idx,
        title: c.title,
        url: c.url,
        isOnion: Boolean(c.isOnion),
        snippet: (c.snippet || '').slice(0, 140),
      }));
      const pickResp = await callNvidiaChat(
        params.nvidiaApiKey,
        params.model,
        [
          {
            role: 'system',
            content:
              'Escolha o MELHOR índice (0..N) da lista real abaixo para levar o usuário direto ao portal, login, app web ou site oficial desejado. Evite agregadores genéricos e prefira o domínio oficial da instituição/serviço. Responda APENAS JSON: {"index":0,"reason":"motivo curto em português"}',
          },
          {
            role: 'user',
            content: `Pedido: "${rawQuery}"\nConsulta contextualizada: "${optimizedSearchQuery}"\nPágina atual: ${currentUrl || 'nenhuma'}\nOpções:\n${JSON.stringify(rankedList)}`,
          },
        ],
        false,
        0.1,
        160
      );
      const pickMsg =
        (pickResp.choices as Array<{ message?: { content?: string } }> | undefined)?.[0]?.message
          ?.content || '';
      const pickMatch = stripThinkTags(pickMsg).match(/\{[\s\S]*\}/);
      if (pickMatch) {
        const parsedPick = JSON.parse(pickMatch[0]) as { index?: number; reason?: string };
        if (typeof parsedPick.index === 'number' && validCandidates[parsedPick.index]) {
          chosen = validCandidates[parsedPick.index];
        }
        if (typeof parsedPick.reason === 'string' && parsedPick.reason.trim()) {
          aiReason = parsedPick.reason.trim();
        }
      }
    } catch {
      // keep validCandidates[0]
    }
  }

  // Step 4: Last-resort fallback (never send normal web user blindly to DuckDuckGo)
  if (!chosen) {
    if (intentNetwork === 'darkweb') {
      const ahmiaUrl = `https://ahmia.fi/search/?q=${encodeURIComponent(optimizedSearchQuery)}`;
      return {
        query: rawQuery,
        isDirectUrl: false,
        targetNetwork: 'darkweb',
        actionType: 'navigate',
        selectedUrl: ahmiaUrl,
        selectedTitle: `Ahmia Dark Web: ${optimizedSearchQuery}`,
        reason: aiReason || 'Abrindo pesquisa direta no índice Dark Web Ahmia via Tor.',
        usedHybridSearch,
        alternatives: [],
      };
    }
    const googleFallback = `https://www.google.com/search?q=${encodeURIComponent(optimizedSearchQuery)}`;
    return {
      query: rawQuery,
      isDirectUrl: false,
      targetNetwork: params.currentTorMode ? 'tor-clearnet' : 'normal',
      actionType: 'navigate',
      selectedUrl: googleFallback,
      selectedTitle: `Pesquisa Google: ${optimizedSearchQuery}`,
      reason:
        aiReason ||
        `Não encontrei link direto automático para "${optimizedSearchQuery}"; abri os resultados no Google para você escolher.`,
      usedHybridSearch,
      alternatives: [],
    };
  }

  const resolvedNetwork: 'darkweb' | 'tor-clearnet' | 'normal' =
    chosen.isOnion || intentNetwork === 'darkweb'
      ? chosen.isOnion || params.currentTorMode
        ? chosen.isOnion
          ? 'darkweb'
          : 'tor-clearnet'
        : 'darkweb'
      : params.currentTorMode
        ? 'tor-clearnet'
        : 'normal';

  const alternatives = validCandidates.filter((c) => c.url !== chosen.url).slice(0, 3);

  return {
    query: rawQuery,
    isDirectUrl: false,
    targetNetwork: resolvedNetwork,
    actionType: 'navigate',
    selectedUrl: chosen.url,
    selectedTitle: chosen.title,
    reason:
      aiReason ||
      (resolvedNetwork === 'darkweb'
        ? `Melhor destino na Dark Web selecionado para "${rawQuery}".`
        : resolvedNetwork === 'tor-clearnet'
          ? `URL encontrada${usedHybridSearch ? ' via busca híbrida' : ''} e aberta anonimamente no Tor.`
          : `Destino selecionado para "${rawQuery}".`),
    usedHybridSearch,
    alternatives,
  };
}

async function persistSkillsToHost(
  hostUrl: string,
  hostToken: string,
  skills: A30SkillRecord[]
): Promise<void> {
  if (!hostUrl) return;
  await callHostEndpoint(hostUrl, hostToken, '/escrever_arquivo', 'POST', {
    caminho: SKILLS_REGISTRY_PATH,
    conteudo: JSON.stringify(skills, null, 2),
  }, 15000);

  // Also keep ~/agente_a30/tools.json compatible with legacy host scripts
  const legacyTools = skills.map((s) => ({
    type: 'function',
    function: {
      name: s.name,
      description: s.description,
      parameters: {
        type: 'object',
        properties: {
          args: { type: 'string', description: 'Argumentos/alvo opcionais para a skill.' },
        },
      },
    },
    _comando_execucao: buildSkillShellCommand(s),
    _usa_root: Boolean(s.requiresRoot),
  }));
  await callHostEndpoint(hostUrl, hostToken, '/escrever_arquivo', 'POST', {
    caminho: LEGACY_TOOLS_PATH,
    conteudo: JSON.stringify(legacyTools, null, 2),
  }, 15000);
}

async function loadSkillsFromHostOrSession(
  hostUrl: string,
  hostToken: string,
  sess?: SessionConfig
): Promise<{ skills: A30SkillRecord[]; syncedFromHost: boolean }> {
  const localCache = sess?.skills ?? defaultSkillsStore;
  if (!hostUrl) {
    return { skills: localCache, syncedFromHost: false };
  }

  try {
    const readRes = await callHostEndpoint(hostUrl, hostToken, '/ler_arquivo', 'POST', {
      caminho: SKILLS_REGISTRY_PATH,
    }, 10000);

    if (typeof readRes.data.conteudo === 'string' && readRes.data.conteudo.trim()) {
      const parsed = JSON.parse(readRes.data.conteudo) as A30SkillRecord[];
      if (Array.isArray(parsed)) {
        if (sess) sess.skills = parsed;
        else defaultSkillsStore = parsed;
        return { skills: parsed, syncedFromHost: true };
      }
    }

    // Host file does not exist yet -> seed starter skill onto host
    const seed = localCache.length > 0 ? localCache : createDefaultStarterSkills();
    for (const sk of seed) {
      if (sk.code && sk.scriptPath) {
        await callHostEndpoint(hostUrl, hostToken, '/escrever_arquivo', 'POST', {
          caminho: sk.scriptPath,
          conteudo: sk.code,
        }, 12000);
      }
    }
    await persistSkillsToHost(hostUrl, hostToken, seed);
    if (sess) sess.skills = seed;
    else defaultSkillsStore = seed;
    return { skills: seed, syncedFromHost: true };
  } catch {
    return { skills: localCache, syncedFromHost: false };
  }
}

async function upsertSkillEverywhere(
  hostUrl: string,
  hostToken: string,
  sess: SessionConfig | undefined,
  input: Partial<A30SkillRecord> & { name: string }
): Promise<{ skill: A30SkillRecord; skills: A30SkillRecord[] }> {
  const { skills: current } = await loadSkillsFromHostOrSession(hostUrl, hostToken, sess);
  const slug = sanitizeSkillSlug(input.name);
  const existing = current.find((s) => s.id === input.id || s.name === slug);
  const allowedLangs = ['python', 'bash', 'typescript', 'javascript', 'go', 'sql', 'json'] as const;
  const language = (
    allowedLangs.includes(String(input.language || '') as (typeof allowedLangs)[number])
      ? String(input.language)
      : existing?.language || 'bash'
  ) as A30SkillRecord['language'];
  const ext = skillExtForLang(language);
  const scriptPath =
    (typeof input.scriptPath === 'string' && input.scriptPath.trim()) ||
    existing?.scriptPath ||
    `~/agente_a30/skills/${slug}.${ext}`;
  const commandTemplate =
    (typeof input.commandTemplate === 'string' && input.commandTemplate.trim()) ||
    existing?.commandTemplate ||
    defaultCommandTemplate(language, scriptPath);
  const code = typeof input.code === 'string' ? input.code : existing?.code || '';
  const now = Date.now();

  const skill: A30SkillRecord = {
    id: existing?.id || input.id || `skill-${slug}-${now.toString(36)}`,
    name: slug,
    title: (input.title || existing?.title || slug).trim(),
    description: (input.description || existing?.description || 'Skill personalizada do A30.').trim(),
    category: (input.category || existing?.category || 'Personalizada').trim(),
    language,
    scriptPath,
    commandTemplate,
    dependencies: Array.isArray(input.dependencies)
      ? input.dependencies.map((d) => String(d).trim()).filter(Boolean)
      : existing?.dependencies || [],
    requiresRoot: typeof input.requiresRoot === 'boolean' ? input.requiresRoot : Boolean(existing?.requiresRoot),
    code,
    createdBy: input.createdBy || existing?.createdBy || 'user',
    lastRunOutput: input.lastRunOutput ?? existing?.lastRunOutput,
    lastRunAt: input.lastRunAt ?? existing?.lastRunAt,
    validationMeta: input.validationMeta ?? existing?.validationMeta,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  const nextSkills = existing
    ? current.map((s) => (s.id === existing.id ? skill : s))
    : [skill, ...current];

  if (sess) sess.skills = nextSkills;
  else defaultSkillsStore = nextSkills;

  if (hostUrl) {
    if (skill.code) {
      await callHostEndpoint(hostUrl, hostToken, '/escrever_arquivo', 'POST', {
        caminho: skill.scriptPath,
        conteudo: skill.code,
      }, 15000);
      await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', {
        comando: buildBase64PythonScriptCmd([
          'import os',
          `p = os.path.expanduser(${JSON.stringify(skill.scriptPath)})`,
          'if os.name != "nt" and os.path.isfile(p): os.chmod(p, 0o755)',
        ]),
      }, 10000);
    }
    await persistSkillsToHost(hostUrl, hostToken, nextSkills);
  }

  return { skill, skills: nextSkills };
}

async function deleteSkillEverywhere(
  hostUrl: string,
  hostToken: string,
  sess: SessionConfig | undefined,
  nameOrId: string
): Promise<A30SkillRecord[]> {
  const { skills: current } = await loadSkillsFromHostOrSession(hostUrl, hostToken, sess);
  const nextSkills = current.filter((s) => s.id !== nameOrId && s.name !== nameOrId);
  if (sess) sess.skills = nextSkills;
  else defaultSkillsStore = nextSkills;
  if (hostUrl) {
    await persistSkillsToHost(hostUrl, hostToken, nextSkills);
  }
  return nextSkills;
}

async function runSkillOnHost(
  hostUrl: string,
  hostToken: string,
  sess: SessionConfig | undefined,
  skill: A30SkillRecord,
  argsText?: string
): Promise<{ output: string; skill: A30SkillRecord; skills: A30SkillRecord[] }> {
  if (!hostUrl) {
    throw new Error('Conecte o celular hospedeiro na aba Hospedeiro para executar skills remotamente.');
  }
  if (skill.code) {
    await callHostEndpoint(hostUrl, hostToken, '/escrever_arquivo', 'POST', {
      caminho: skill.scriptPath,
      conteudo: skill.code,
    }, 12000);
  }
  const cmd = buildSkillShellCommand(skill, argsText);
  const endpoint = skill.requiresRoot ? '/executar_root' : '/executar';
  const execRes = await callHostEndpoint(hostUrl, hostToken, endpoint, 'POST', { comando: cmd }, 120000);
  const output = String(execRes.data.saida ?? JSON.stringify(execRes.data));
  const boundedOutput =
    output.length > 12000
      ? `${output.slice(0, 3200)}\n...[saída intermediária omitida]...\n${output.slice(-8600)}`
      : output;
  const updated = await upsertSkillEverywhere(hostUrl, hostToken, sess, {
    ...skill,
    lastRunOutput: boundedOutput,
    lastRunAt: Date.now(),
  });
  return { output, skill: updated.skill, skills: updated.skills };
}

async function runSelfHealingForSkill(params: {
  skill: A30SkillRecord;
  rawOutput: string;
  hostUrl: string;
  hostToken: string;
  nvidiaApiKey: string;
  model?: string;
  torMode?: boolean;
}): Promise<SelfHealingAnalysisResult> {
  const activeModel = (params.model || '').trim() || 'minimaxai/minimax-m3.1-flash';
  return a30SelfHealingEngine.analyzeAndPropose({
    skill: {
      id: params.skill.id,
      name: params.skill.name,
      title: params.skill.title,
      language: params.skill.language,
      code: params.skill.code,
      dependencies: params.skill.dependencies,
      description: params.skill.description,
    },
    rawOutput: params.rawOutput,
    searchWeb: async (query) => {
      const res = await searchForumsAndWeb(query, {
        focus: 'all',
        hostUrl: params.hostUrl,
        hostToken: params.hostToken,
        torMode: Boolean(params.torMode),
      });
      return res.results.map((r) => ({
        title: r.title,
        url: r.url,
        snippet: r.snippet,
        source: r.source,
      }));
    },
    synthesizePatchWithAi: params.nvidiaApiKey
      ? async ({ skill, detection, matchedPatterns, deterministicCode, webFindings }) => {
          const healPrompt = [
            'Você é o módulo A30SelfHealingEngine para depuração e correção de scripts Termux/Linux/Python/Bash.',
            'Analise o código atual da skill, o stderr capturado, os padrões locais conhecidos e os resultados da pesquisa web.',
            'Responda EXCLUSIVAMENTE em JSON válido com estas chaves:',
            '{',
            '  "diagnosis": "explicação técnica clara da causa raiz e da correção aplicada",',
            '  "diffSummary": "resumo curto do que mudou no código",',
            '  "dependenciesToInstall": ["pacote1"],',
            '  "proposedCode": "código-fonte completo e corrigido pronto para revisão"',
            '}',
            'Regras: nunca deixe placeholders; em Python/Pillow >= 10 use draw.textbbox() em vez de textsize(); expanda ~/ com os.path.expanduser e garanta defaults seguros em argparse.',
          ].join('\n');

          const healContext = [
            `Skill: ${skill.name} (${skill.title}) [${skill.language}]`,
            `Exit Code: ${detection.exitCode ?? 'desconhecido'}`,
            `Stderr:\n${detection.stderr.slice(-3000)}`,
            matchedPatterns.length > 0
              ? `Padrões locais detectados:\n${JSON.stringify(
                  matchedPatterns.map((m) => ({
                    id: m.id,
                    title: m.title,
                    cause: m.cause,
                    resolution: m.resolution,
                    suggestedDeps: m.suggestedDeps,
                  }))
                )}`
              : 'Sem padrão local exato.',
            webFindings.length > 0
              ? `Resultados Web/Fóruns:\n${JSON.stringify(webFindings.slice(0, 6))}`
              : '',
            deterministicCode
              ? `Rascunho determinístico pré-aplicado:\n${deterministicCode.slice(0, 8000)}`
              : `Código atual da skill:\n${skill.code.slice(0, 8000)}`,
          ]
            .filter(Boolean)
            .join('\n\n');

          const completion = await callNvidiaChat(
            params.nvidiaApiKey,
            activeModel,
            [
              { role: 'system', content: healPrompt },
              { role: 'user', content: healContext },
            ],
            false,
            0.1,
            4096
          );
          const choices = completion.choices as Array<{ message?: { content?: string } }> | undefined;
          const raw = stripThinkTags(String(choices?.[0]?.message?.content || ''));
          const jsonMatch = raw.match(/\{[\s\S]*\}/);
          if (!jsonMatch) return null;
          const parsed = JSON.parse(jsonMatch[0]) as {
            diagnosis?: string;
            diffSummary?: string;
            dependenciesToInstall?: string[];
            proposedCode?: string;
          };
          return parsed;
        }
      : undefined,
  });
}

async function interceptAndHealHostExecution(params: {
  command?: string;
  filePath?: string;
  language?: string;
  sourceCode?: string;
  rawOutput: string;
  hostUrl: string;
  hostToken: string;
  nvidiaApiKey: string;
  sess?: SessionConfig;
  model?: string;
  autoApply?: boolean;
  rootMode?: boolean;
  context?: SelfHealingContextSnapshot;
}): Promise<ScriptInterceptionResult> {
  const activeModel = (params.model || '').trim() || 'minimaxai/minimax-m3.1-flash';
  const loadedSkills = await loadSkillsFromHostOrSession(
    params.hostUrl,
    params.hostToken,
    params.sess
  ).catch(() => ({ skills: [] as A30SkillRecord[] }));
  const skillsSummary =
    loadedSkills.skills.length > 0
      ? loadedSkills.skills.map((s) => `${s.name} (${s.language} -> ${s.scriptPath})`).join(', ')
      : undefined;

  const fullContext: SelfHealingContextSnapshot = {
    ...params.context,
    command: params.command,
    skillsSummary: params.context?.skillsSummary || skillsSummary,
  };

  const inferredPath =
    params.filePath ||
    params.context?.filePath ||
    undefined;

  // For script files with source code (or resolvable path on host), run the full 2-phase 6-attempt Validate->Test->Heal loop in Sandbox BEFORE writing to official file
  if (params.autoApply !== false && params.hostUrl && (inferredPath || params.sourceCode)) {
    let resolvedCode = typeof params.sourceCode === 'string' ? params.sourceCode : '';
    if (!resolvedCode && inferredPath) {
      const r = await callHostEndpoint(
        params.hostUrl,
        params.hostToken,
        '/ler_arquivo',
        'POST',
        { caminho: inferredPath },
        10000
      ).catch(() => null);
      if (r && typeof r.data.conteudo === 'string') {
        resolvedCode = r.data.conteudo;
      }
    }

    if (resolvedCode.trim()) {
      const lang =
        params.language ||
        inferCodeLanguageFromPath(inferredPath || 'script.py');
      const hostProfileSummary = buildHostProfileSummary(params.sess);
      const hostLogsTail = await fetchHostLogsTailSummary(params.hostUrl, params.hostToken);
      const initialDet = a30SelfHealingEngine.detectExecutionError(params.rawOutput, lang);
      const staged = await runStagedValidateTestAndHeal({
        skillName: inferredPath ? inferredPath.split('/').pop() || 'script' : 'script',
        skillTitle: inferredPath || params.command || 'Script no Hospedeiro',
        language: lang,
        initialCode: resolvedCode,
        description: params.context?.projectGoal || params.command || '',
        hostProfileSummary,
        hostLogsTail,
        maxAttempts: 6,
        maxFastAttempts: 3,
        runSandboxSyntax: (code, l) =>
          runCodeSyntaxCheckInStaging(params.hostUrl, params.hostToken, code, l),
        runSandboxExec: (code, l) =>
          runCodeExecTestInHostSandbox({
            hostUrl: params.hostUrl,
            hostToken: params.hostToken,
            code,
            language: l,
            requiresRoot: Boolean(params.rootMode),
          }),
        searchWebByFocus: async (query, focus) => {
          const res = await searchForumsAndWeb(query, {
            focus,
            hostUrl: params.hostUrl,
            hostToken: params.hostToken,
            torMode: Boolean(params.sess?.torMode),
          });
          return res.results.map((r) => ({
            title: r.title,
            url: r.url,
            snippet: r.snippet,
            source: r.source,
          }));
        },
        installPackages: async (pkgs, l) => {
          const safe = sanitizePackageList(pkgs);
          if (safe.length === 0) return '';
          const cmd =
            l === 'python'
              ? `python3 -m pip install --upgrade ${safe.join(' ')} 2>&1 || true`
              : l === 'javascript' || l === 'typescript'
                ? `npm install ${safe.join(' ')} 2>&1 || true`
                : `pkg install -y ${safe.join(' ')} 2>&1 || true`;
          const r = await callHostEndpoint(params.hostUrl, params.hostToken, '/executar', 'POST', { comando: cmd }, 90000);
          return String(r.data.saida ?? '');
        },
        synthesizePatchWithAi: params.nvidiaApiKey
          ? async (ctx) => {
              const healPrompt = [
                'Você é o A30SelfHealingEngine (2 Fases · 6 Tentativas · Sandbox Validado).',
                `Ambiente real: ${hostProfileSummary}`,
                ctx.forceAlternativeApproach
                  ? 'FASE WEB CRÍTICA: mude a estratégia/abordagem usando os resultados da Web/StackOverflow/GitHub/Fóruns e nunca repita código que já falhou.'
                  : 'Analise stdout, stderr, exitCode, ~/servidor_a30.log e contexto para corrigir a causa raiz.',
                'Responda EXCLUSIVAMENTE em JSON válido: {"diagnosis":"...","diffSummary":"...","dependenciesToInstall":["..."],"proposedCode":"..."}',
              ].join('\n');
              const healCtx = [
                `Alvo: ${ctx.skillTitle} [${ctx.language}] · Tentativa ${ctx.attemptNumber}/${ctx.maxAttempts} (${ctx.phase})`,
                params.context?.projectGoal ? `Objetivo: ${params.context.projectGoal}` : '',
                `Exit Code: ${ctx.exitCode ?? 'erro'}`,
                ctx.stdout ? `STDOUT:\n${ctx.stdout.slice(-1500)}` : '',
                `STDERR:\n${ctx.stderr.slice(-2600)}`,
                ctx.hostLogsTail ? `Logs ~/servidor_a30.log:\n${ctx.hostLogsTail}` : '',
                ctx.previousAttempts.length > 0
                  ? `Tentativas anteriores:\n${ctx.previousAttempts.map((a) => `#${a.attempt} (${a.phase}): ${a.logsSummary} -> ${a.stderrExcerpt.slice(-400)}`).join('\n')}`
                  : '',
                ctx.webFindings.length > 0 ? `Web/Fóruns:\n${JSON.stringify(ctx.webFindings.slice(0, 6))}` : '',
                ctx.deterministicCode ? `Patch determinístico:\n${ctx.deterministicCode.slice(0, 8000)}` : `Código atual:\n${ctx.currentCode.slice(0, 8000)}`,
              ]
                .filter(Boolean)
                .join('\n\n');
              const completion = await callNvidiaChat(
                params.nvidiaApiKey,
                activeModel,
                [
                  { role: 'system', content: healPrompt },
                  { role: 'user', content: healCtx },
                ],
                false,
                ctx.phase === 'web_research' ? 0.25 : 0.1,
                4096
              );
              const choices = completion.choices as Array<{ message?: { content?: string } }> | undefined;
              const raw = stripThinkTags(String(choices?.[0]?.message?.content || ''));
              const jsonMatch = raw.match(/\{[\s\S]*\}/);
              if (!jsonMatch) return null;
              return JSON.parse(jsonMatch[0]) as {
                diagnosis?: string;
                diffSummary?: string;
                dependenciesToInstall?: string[];
                proposedCode?: string;
              };
            }
          : undefined,
      });

      const appliedActions: string[] = [];
      let healedAuto = false;
      if (staged.approvedForSave && inferredPath && staged.finalCode.trim() !== resolvedCode.trim()) {
        await captureAndRecordFileBackup({
          hostUrl: params.hostUrl,
          hostToken: params.hostToken,
          callHostEndpoint,
          filePath: inferredPath,
          knownPreviousContent: resolvedCode,
          newContent: staged.finalCode,
          sourceTool: 'intercept_self_heal',
        }).catch(() => null);
        const w = await callHostEndpoint(
          params.hostUrl,
          params.hostToken,
          '/escrever_arquivo',
          'POST',
          { caminho: inferredPath, conteudo: staged.finalCode },
          12000
        );
        if (w.ok) {
          healedAuto = true;
          appliedActions.push(
            `Validado e curado em Sandbox (${staged.attemptsUsed}/${staged.maxAttempts} tentativas · fase ${staged.phaseReached}); promovido para ${inferredPath} com backup.`
          );
        }
      } else if (staged.approvedForSave) {
        healedAuto = true;
        appliedActions.push(
          `Validado no Sandbox após ${staged.attemptsUsed}/${staged.maxAttempts} tentativa(s) (dependências/ambiente ajustados).`
        );
      } else {
        appliedActions.push(
          `Bloqueado após ${staged.attemptsUsed}/${staged.maxAttempts} tentativas (incluindo pesquisa web/fóruns) — arquivo oficial preservado intacto.`
        );
      }

      return {
        detected: true,
        detection: initialDet,
        healedAutomatically: healedAuto,
        appliedActions,
        installedDeps: staged.installedDeps,
        targetFilePath: inferredPath,
        patchedCode: staged.approvedForSave ? staged.finalCode : undefined,
        finalOutput: staged.finalOutput || params.rawOutput,
        proposal: {
          id: `heal-${Date.now().toString(36)}`,
          skillId: inferredPath || 'host-script',
          skillName: inferredPath?.split('/').pop() || 'host_script',
          skillTitle: inferredPath || params.command || 'Script no Hospedeiro',
          language: lang,
          exitCode: initialDet.exitCode,
          stderrExcerpt: initialDet.stderr,
          errorSummary: initialDet.summary,
          source: staged.phaseReached === 'web_research' ? 'hybrid_ai' : 'local_knowledge',
          matchedPatterns: [],
          webFindings: staged.webFindings,
          diagnosis: staged.finalDiagnosis,
          originalCode: resolvedCode,
          proposedCode: staged.finalCode,
          diffSummary: appliedActions.join(' '),
          dependenciesToInstall: staged.installedDeps,
          confidence: staged.approvedForSave ? 'high' : 'low',
          status: staged.approvedForSave ? 'applied' : 'pending_review',
          createdAt: Date.now(),
        },
      };
    }
  }

  return a30SelfHealingEngine.interceptAndHealScript({
    command: params.command,
    filePath: params.filePath,
    language: params.language,
    sourceCode: params.sourceCode,
    rawOutput: params.rawOutput,
    autoApply: params.autoApply !== false && Boolean(params.hostUrl),
    context: fullContext,
    readHostFile: params.hostUrl
      ? async (p) => {
          const r = await callHostEndpoint(
            params.hostUrl,
            params.hostToken,
            '/ler_arquivo',
            'POST',
            { caminho: p },
            10000
          );
          return typeof r.data.conteudo === 'string' ? r.data.conteudo : null;
        }
      : undefined,
    writeHostFile: params.hostUrl
      ? async (p, content) => {
          const r = await callHostEndpoint(
            params.hostUrl,
            params.hostToken,
            '/escrever_arquivo',
            'POST',
            { caminho: p, conteudo: content },
            12000
          );
          return r.ok;
        }
      : undefined,
    installPackages: params.hostUrl
      ? async (packages, lang) => {
          const safePkgs = sanitizePackageList(packages);
          if (safePkgs.length === 0) return '';
          let cmd = '';
          if (lang === 'python') {
            cmd = `python3 -m pip install --upgrade ${safePkgs.join(' ')} 2>&1 || true`;
          } else if (lang === 'javascript' || lang === 'typescript') {
            cmd = `npm install ${safePkgs.join(' ')} 2>&1 || true`;
          } else {
            cmd = `pkg install -y ${safePkgs.join(' ')} 2>&1 || true`;
          }
          const r = await callHostEndpoint(
            params.hostUrl,
            params.hostToken,
            '/executar',
            'POST',
            { comando: cmd },
            90000
          );
          return String(r.data.saida ?? '');
        }
      : undefined,
    reRunCommand: params.hostUrl
      ? async (cmd) => {
          const endpoint = params.rootMode ? '/executar_root' : '/executar';
          const r = await callHostEndpoint(
            params.hostUrl,
            params.hostToken,
            endpoint,
            'POST',
            { comando: normalizeShellHomeQuotes(cmd) },
            60000
          );
          return String(r.data.saida ?? '');
        }
      : undefined,
    searchWeb: async (query) => {
      const res = await searchForumsAndWeb(query, {
        focus: 'all',
        hostUrl: params.hostUrl,
        hostToken: params.hostToken,
        torMode: Boolean(params.sess?.torMode),
      });
      return res.results.map((r) => ({
        title: r.title,
        url: r.url,
        snippet: r.snippet,
        source: r.source,
      }));
    },
    synthesizePatchWithAi: params.nvidiaApiKey
      ? async ({ skill, detection, matchedPatterns, deterministicCode, webFindings, context }) => {
          const healPrompt = [
            'Você é o A30SelfHealingEngine. Interceptou uma falha de execução.',
            `Ambiente do hospedeiro: ${buildHostProfileSummary(params.sess)}`,
            'Analise o log de erro completo, o código-fonte, os padrões detectados e o contexto atual do projeto.',
            'Corrija erros de sintaxe, APIs incompatíveis, portas locais (:8000/:3000), caminhos ~/ sem expanduser, flags argparse ou bibliotecas ausentes.',
            'Responda EXCLUSIVAMENTE em JSON válido com estas chaves:',
            '{',
            '  "diagnosis": "causa raiz e correção aplicada",',
            '  "diffSummary": "resumo curto do patch",',
            '  "dependenciesToInstall": ["pacote_se_necessario"],',
            '  "proposedCode": "código-fonte completo corrigido"',
            '}',
          ].join('\n');

          const healContext = [
            `Arquivo/Alvo: ${skill.title} [${skill.language}]`,
            context?.projectGoal ? `Objetivo da sessão: ${context.projectGoal}` : '',
            context?.skillsSummary ? `Skills registradas no hospedeiro: ${context.skillsSummary}` : '',
            context?.command ? `Comando executado: ${context.command}` : '',
            `Exit Code: ${detection.exitCode ?? 'erro'}`,
            `Log/Stderr:\n${safeSlice(detection.stderr, -3000)}`,
            matchedPatterns.length > 0
              ? `Padrões locais:\n${JSON.stringify(matchedPatterns.map((m) => ({ id: m.id, title: m.title, resolution: m.resolution, suggestedDeps: m.suggestedDeps })))}`
              : '',
            webFindings.length > 0 ? `Pesquisa Web:\n${JSON.stringify(webFindings.slice(0, 5))}` : '',
            deterministicCode
              ? `Patch determinístico inicial:\n${safeSlice(deterministicCode, 0, 8000)}`
              : skill.code
                ? `Código-fonte atual:\n${safeSlice(skill.code, 0, 8000)}`
                : 'Código-fonte não disponível diretamente (verifique se faltam pacotes ou flags no comando).',
          ]
            .filter(Boolean)
            .join('\n\n');

          const completion = await callNvidiaChat(
            params.nvidiaApiKey,
            activeModel,
            [
              { role: 'system', content: healPrompt },
              { role: 'user', content: healContext },
            ],
            false,
            0.1,
            4096
          );
          const choices = completion.choices as Array<{ message?: { content?: string } }> | undefined;
          const raw = stripThinkTags(String(choices?.[0]?.message?.content || ''));
          const jsonMatch = raw.match(/\{[\s\S]*\}/);
          if (!jsonMatch) return null;
          return JSON.parse(jsonMatch[0]) as {
            diagnosis?: string;
            diffSummary?: string;
            dependenciesToInstall?: string[];
            proposedCode?: string;
          };
        }
      : undefined,
  });
}

async function persistProjectMemoryToHost(
  hostUrl: string,
  hostToken: string,
  memory: A30ProjectMemoryRecord
): Promise<void> {
  if (!hostUrl) return;
  try {
    await callHostEndpoint(
      hostUrl,
      hostToken,
      '/escrever_arquivo',
      'POST',
      {
        caminho: PROJECT_MEMORY_PATH,
        conteudo: JSON.stringify(memory, null, 2),
      },
      12000
    );
  } catch {
    // ignore transient host persistence error
  }
}

async function loadProjectMemoryFromHostOrSession(
  hostUrl: string,
  hostToken: string,
  sess?: SessionConfig
): Promise<A30ProjectMemoryRecord> {
  const localMem = sess?.projectMemory ?? defaultProjectMemoryStore;
  if (!hostUrl) {
    if (sess && !sess.projectMemory) sess.projectMemory = localMem;
    return localMem;
  }
  try {
    const readRes = await callHostEndpoint(
      hostUrl,
      hostToken,
      '/ler_arquivo',
      'POST',
      { caminho: PROJECT_MEMORY_PATH },
      8000
    );
    if (typeof readRes.data.conteudo === 'string' && readRes.data.conteudo.trim()) {
      const parsed = JSON.parse(readRes.data.conteudo) as A30ProjectMemoryRecord;
      if (parsed && parsed.activeProjectId) {
        if (sess) sess.projectMemory = parsed;
        else defaultProjectMemoryStore = parsed;
        return parsed;
      }
    }
  } catch {
    // fallback to local memory if file doesn't exist yet
  }
  if (sess && !sess.projectMemory) sess.projectMemory = localMem;
  return localMem;
}

async function updateProjectMemoryEverywhere(
  hostUrl: string,
  hostToken: string,
  sess: SessionConfig | undefined,
  patch: {
    activeProjectName?: string;
    projectGoal?: string;
    architectureSummary?: string;
    codeSnapshot?: Partial<A30ProjectMemoryRecord['codeSnapshot']>;
    browserSnapshot?: Partial<A30ProjectMemoryRecord['browserSnapshot']>;
    addDecision?: { tab: A30ProjectDecisionRecord['tab']; summary: string };
    createProject?: { name: string; goal?: string; architectureSummary?: string };
    switchProjectId?: string;
  }
): Promise<A30ProjectMemoryRecord> {
  const current = await loadProjectMemoryFromHostOrSession(hostUrl, hostToken, sess);
  const now = Date.now();
  let next: A30ProjectMemoryRecord = {
    ...current,
    decisions: [...(current.decisions || [])],
    savedProjects: [...(current.savedProjects || [])],
    codeSnapshot: { ...(current.codeSnapshot || { filePath: '', language: 'python', linkedFiles: [] }) },
    browserSnapshot: { ...(current.browserSnapshot || { lastUrl: '', lastTitle: '' }) },
  };

  if (patch.createProject && patch.createProject.name.trim()) {
    const archived = {
      id: next.activeProjectId,
      name: next.activeProjectName,
      goal: next.projectGoal,
      architectureSummary: next.architectureSummary,
      updatedAt: now,
    };
    const filteredSaved = next.savedProjects.filter((p) => p.id !== archived.id);
    const newId = `proj-${sanitizeSkillSlug(patch.createProject.name)}-${now.toString(36)}`;
    const newEntry = {
      id: newId,
      name: patch.createProject.name.trim(),
      goal: (patch.createProject.goal || '').trim(),
      architectureSummary: (patch.createProject.architectureSummary || '').trim(),
      updatedAt: now,
    };
    next = {
      ...next,
      activeProjectId: newId,
      activeProjectName: newEntry.name,
      projectGoal: newEntry.goal,
      architectureSummary: newEntry.architectureSummary,
      decisions: [
        {
          id: crypto.randomUUID(),
          tab: 'dashboard',
          summary: `Novo projeto iniciado: ${newEntry.name}`,
          timestamp: now,
        },
      ],
      savedProjects: [newEntry, archived, ...filteredSaved].slice(0, 12),
    };
  } else if (patch.switchProjectId) {
    const target = next.savedProjects.find((p) => p.id === patch.switchProjectId);
    if (target) {
      const archived = {
        id: next.activeProjectId,
        name: next.activeProjectName,
        goal: next.projectGoal,
        architectureSummary: next.architectureSummary,
        updatedAt: now,
      };
      next.savedProjects = [
        target,
        archived,
        ...next.savedProjects.filter((p) => p.id !== target.id && p.id !== archived.id),
      ].slice(0, 12);
      next.activeProjectId = target.id;
      next.activeProjectName = target.name;
      next.projectGoal = target.goal;
      next.architectureSummary = target.architectureSummary;
    }
  }

  if (typeof patch.activeProjectName === 'string' && patch.activeProjectName.trim()) {
    next.activeProjectName = patch.activeProjectName.trim();
  }
  if (typeof patch.projectGoal === 'string') {
    next.projectGoal = patch.projectGoal;
  }
  if (typeof patch.architectureSummary === 'string') {
    next.architectureSummary = patch.architectureSummary;
  }
  if (patch.codeSnapshot) {
    next.codeSnapshot = { ...next.codeSnapshot, ...patch.codeSnapshot };
  }
  if (patch.browserSnapshot) {
    next.browserSnapshot = { ...next.browserSnapshot, ...patch.browserSnapshot };
  }
  if (patch.addDecision && patch.addDecision.summary.trim()) {
    next.decisions = [
      ...next.decisions,
      {
        id: crypto.randomUUID(),
        tab: patch.addDecision.tab,
        summary: patch.addDecision.summary.trim().slice(0, 320),
        timestamp: now,
      },
    ].slice(-20);
  }

  next.savedProjects = next.savedProjects.map((p) =>
    p.id === next.activeProjectId
      ? {
          ...p,
          name: next.activeProjectName,
          goal: next.projectGoal,
          architectureSummary: next.architectureSummary,
          updatedAt: now,
        }
      : p
  );
  next.updatedAt = now;

  if (sess) sess.projectMemory = next;
  else defaultProjectMemoryStore = next;

  await persistProjectMemoryToHost(hostUrl, hostToken, next);
  if (sess?.id) {
    broadcastToSession(sess.id, { type: 'project_memory', memory: next });
  }
  return next;
}

const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'executar_comando',
      description: 'Executa um comando shell normal no Termux do celular hospedeiro.',
      parameters: {
        type: 'object',
        properties: { comando: { type: 'string', description: 'Comando bash a executar.' } },
        required: ['comando'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'executar_root',
      description: 'Executa um comando com privilégios root (su) no celular hospedeiro.',
      parameters: {
        type: 'object',
        properties: { comando: { type: 'string', description: 'Comando root a executar.' } },
        required: ['comando'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'executar_async',
      description: 'Enfileira um comando demorado em background na fila SQLite do servidor hospedeiro.',
      parameters: {
        type: 'object',
        properties: {
          comando: { type: 'string' },
          tipo: { type: 'string', enum: ['normal', 'root'] },
        },
        required: ['comando'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'listar_estrutura',
      description: 'Lista diretórios e arquivos no celular hospedeiro (ex: ~/agente_a30/skills).',
      parameters: {
        type: 'object',
        properties: {
          caminho: { type: 'string', description: 'Diretório base, ex: ~/agente_a30' },
          max_profundidade: { type: 'integer', description: 'Profundidade máxima (1 a 4).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ler_arquivo',
      description: 'Lê o conteúdo de um arquivo no celular hospedeiro.',
      parameters: {
        type: 'object',
        properties: { caminho: { type: 'string' } },
        required: ['caminho'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'escrever_arquivo',
      description: 'Cria ou sobrescreve um arquivo ou código completo no celular hospedeiro (cria pastas intermediárias automaticamente se necessário).',
      parameters: {
        type: 'object',
        properties: {
          caminho: { type: 'string' },
          conteudo: { type: 'string' },
        },
        required: ['caminho', 'conteudo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'criar_pasta',
      description: 'Cria uma ou mais pastas/subpastas no workspace do projeto no celular hospedeiro (ex: ~/agente_a30/workspaces/btc_monitor/src/services).',
      parameters: {
        type: 'object',
        properties: {
          caminho: { type: 'string', description: 'Caminho completo da pasta a criar (com ~/...)' },
        },
        required: ['caminho'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'editar_arquivo_cirurgico',
      description: 'Aplica alterações pontuais (search/replace cirúrgico) em um arquivo existente no hospedeiro sem reescrever o restante do arquivo.',
      parameters: {
        type: 'object',
        properties: {
          caminho: { type: 'string', description: 'Caminho do arquivo existente no hospedeiro' },
          patches: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                search: { type: 'string', description: 'Trecho exato atual a substituir' },
                replace: { type: 'string', description: 'Novo trecho substituto' },
              },
              required: ['search', 'replace'],
            },
          },
        },
        required: ['caminho', 'patches'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'abrir_ou_copiar_no_workspace',
      description:
        'Copia ou abre um arquivo existente no celular hospedeiro (ex.: HTML clonado por uma skill em ~/ ou ~/agente_a30/) diretamente para dentro do workspace da sessão atual, abrindo na hora no Editor e no Preview Web sem truncar o conteúdo.',
      parameters: {
        type: 'object',
        properties: {
          caminho_origem: {
            type: 'string',
            description:
              'Caminho do arquivo existente no hospedeiro (ex.: ~/www.exemplo.com_cloned.html ou /data/data/com.termux/files/home/...)',
          },
          caminho_destino: {
            type: 'string',
            description:
              'Caminho de destino opcional dentro do workspace da sessão atual. Se omitido, usa o workspace ativo com o mesmo nome do arquivo.',
          },
        },
        required: ['caminho_origem'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_navegar',
      description: 'Abre uma URL no navegador em tempo real do servidor hospedeiro e retorna o frame atual e elementos visíveis.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_clicar',
      description: 'Clica em um elemento do navegador ao vivo usando seletor CSS ou coordenadas (x, y).',
      parameters: {
        type: 'object',
        properties: {
          seletor: { type: 'string', description: 'Seletor CSS do elemento.' },
          x: { type: 'integer', description: 'Coordenada horizontal X se não usar seletor.' },
          y: { type: 'integer', description: 'Coordenada vertical Y se não usar seletor.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_digitar',
      description: 'Digita texto em um campo do navegador ao vivo e opcionalmente pressiona Enter.',
      parameters: {
        type: 'object',
        properties: {
          texto: { type: 'string' },
          seletor: { type: 'string', description: 'Seletor CSS opcional do campo.' },
          submit: { type: 'boolean', description: 'Se true, envia Enter após digitar.' },
        },
        required: ['texto'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_rolar',
      description: 'Rola a página no navegador ao vivo para cima ou para baixo.',
      parameters: {
        type: 'object',
        properties: { deltaY: { type: 'integer', description: 'Pixels para rolar (ex: 500 ou -500).' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_observar',
      description: 'Captura o estado atual (URL, título, texto visível e elementos interativos) do navegador ao vivo.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_controle',
      description:
        'Executa controles do navegador no celular hospedeiro na aba atual (hover, tecla key, scroll_to em seletor, gerar PDF, rodar JavaScript execute, voltar back, avançar forward, recarregar reload). IMPORTANTE: NUNCA use new_tab a menos que o usuário peça literalmente uma nova aba; trabalhe sempre na aba atual para preservar o login do usuário.',
      parameters: {
        type: 'object',
        properties: {
          acao: {
            type: 'string',
            enum: ['hover', 'key', 'scroll_to', 'viewport', 'pdf', 'execute', 'back', 'forward', 'reload', 'new_tab', 'switch_tab', 'close_tab', 'reset'],
          },
          seletor: { type: 'string', description: 'Seletor CSS para hover ou scroll_to.' },
          codigo: { type: 'string', description: 'Tecla para acao=key (ex: ENTER, TAB, ESCAPE).' },
          script: { type: 'string', description: 'Código JavaScript para acao=execute.' },
          indice: { type: 'integer', description: 'Índice da aba (0, 1, ...) para acao=switch_tab.' },
          largura: { type: 'integer', description: 'Largura para acao=viewport.' },
          altura: { type: 'integer', description: 'Altura para acao=viewport.' },
        },
        required: ['acao'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_extrair_estudo',
      description:
        'Extrai o conteúdo completo de estudo da página/aula aberta agora (incluindo iframes do mesmo domínio, vídeos detectados, legendas/transcrições .vtt/.srt e links de PDFs/materiais). Ideal para explicar matérias de faculdade como professor.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ler_tela_android',
      description: 'Lê os elementos nativos da tela do Android no celular hospedeiro via uiautomator.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'interagir_tela_android',
      description: 'Interage com a tela nativa do Android hospedeiro: tap, swipe, texto, keyevent, abrir_app (por pacote, ex: com.whatsapp) ou url (am start).',
      parameters: {
        type: 'object',
        properties: {
          acao: { type: 'string', enum: ['tap', 'swipe', 'texto', 'keyevent', 'abrir_app', 'url'] },
          x: { type: 'integer' },
          y: { type: 'integer' },
          texto: { type: 'string', description: 'Texto a digitar, nome do pacote Android (abrir_app) ou URL.' },
          codigo: { type: 'integer', description: 'Código keyevent Android (ex: 3=Home, 4=Voltar).' },
          duracao: { type: 'integer', description: 'Duração em ms para swipe (padrão 300).' },
        },
        required: ['acao'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'buscar_internet',
      description: 'Pesquisa na internet via DuckDuckGo para descobrir pacotes Termux/Linux, flags de ferramentas (como nmap, masscan, etc.) e documentação técnica.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pesquisar_foruns_e_web',
      description:
        'Pesquisa avançada em paralelo em documentação, DuckDuckGo, StackOverflow, GitHub Issues, Reddit e fóruns/canais técnicos (oficiais e não oficiais) para diagnosticar erros, descobrir APIs atualizadas (ex: Pillow textbbox), pacotes Termux e workarounds.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Erro, biblioteca, sintoma ou dúvida técnica para pesquisar.' },
          focus: {
            type: 'string',
            enum: ['all', 'stackoverflow', 'github', 'reddit', 'forums', 'docs'],
            description: 'Foco opcional da pesquisa (padrão: all).',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ler_pagina_web',
      description:
        'Abre e extrai o texto legível e blocos de código (<pre>/<code>) de uma URL pública (StackOverflow, GitHub Issue, Reddit, documentação oficial ou fórum técnico) encontrada nas buscas.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL http(s) ou .onion completa da página/tópico a ler.' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'listar_skills',
      description: 'Lista todas as skills registradas no catálogo do A30 (nome, descrição, linguagem, dependências e comando). Use antes de criar ou escolher uma skill.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'criar_ou_atualizar_skill',
      description: 'Cria ou atualiza uma skill reutilizável no gerenciador da aba Skills e salva o script executável em ~/agente_a30/skills/ no celular hospedeiro.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Identificador snake_case único, ex: varredura_nmap' },
          title: { type: 'string', description: 'Nome amigável exibido na aba Skills.' },
          description: { type: 'string', description: 'Quando e como a IA e o usuário devem usar esta skill.' },
          category: { type: 'string', description: 'Ex: Rede & Segurança, Automação Web, Sistema & Root, Dados & OSINT.' },
          language: { type: 'string', enum: ['python', 'bash', 'typescript', 'javascript', 'go', 'sql', 'json'] },
          scriptPath: { type: 'string', description: 'Opcional, ex: ~/agente_a30/skills/varredura_nmap.sh' },
          commandTemplate: { type: 'string', description: 'Comando para rodar a skill, usando {{args}} se aceitar alvo/parâmetro.' },
          dependencies: { type: 'array', items: { type: 'string' }, description: 'Pacotes/ferramentas CLI necessários, ex: ["nmap", "python3"].' },
          requiresRoot: { type: 'boolean' },
          code: { type: 'string', description: 'Código-fonte completo e funcional do script da skill.' },
        },
        required: ['name', 'title', 'description', 'language', 'code'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'executar_skill',
      description: 'Executa uma skill existente do catálogo A30 no celular hospedeiro passando múltiplos flags/argumentos CLI com tokenização segura (ex: --prompt "Passarinho azul" --output_path "$HOME/passarinho.png").',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Nome snake_case da skill registrada.' },
          args: { type: 'string', description: 'Flags ou alvo opcionais (ex: 192.168.1.0/24 ou --prompt "texto" --output_path "$HOME/out.png").' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remover_skill',
      description: 'Remove uma skill do catálogo do gerenciador de skills.',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'registrar_memoria_projeto',
      description: 'Salva decisões arquiteturais, objetivo ou marco do projeto ativo na memória persistente entre todas as abas (~/agente_a30/project_memory.json).',
      parameters: {
        type: 'object',
        properties: {
          projectGoal: { type: 'string', description: 'Objetivo atualizado do projeto, se houver.' },
          architectureSummary: { type: 'string', description: 'Resumo da arquitetura ou stack escolhida.' },
          decisionSummary: { type: 'string', description: 'Decisão ou etapa concluída a registrar no histórico global.' },
        },
        required: ['decisionSummary'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_resumo_conectores',
      description: 'Consulta o último resumo consolidado dos Conectores (Gmail, WhatsApp, Telegram Pessoal e Outros Serviços) e a fila de aprovações pendentes.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'buscar_deepweb_tor',
      description:
        'Pesquisa em índices públicos e serviços .onion (Ahmia + DuckDuckGo Onion) através da rede Tor no celular hospedeiro (SOCKS5 127.0.0.1:9050). Use no Modo Tor para descobrir links .onion e sites reais antes de abrir no navegador.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Assunto, tema ou palavras-chave que o usuário quer encontrar.' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'navegar_inteligente',
      description:
        'Smart Query Parser: recebe um pedido ou assunto em linguagem natural (ex: "sites sobre codificação python", "documentação fastapi"), seleciona o melhor destino (Web padrão ou rede Tor .onion), resolve uma URL real e navega no navegador ao vivo.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Tema, intenção ou pedido livre do usuário.' },
          hybridFallback: {
            type: 'boolean',
            description: 'Se true (padrão), permite usar busca na Web Normal para descobrir a URL exata caso o índice Tor não encontre.',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'listar_conversas_whatsapp',
      description: 'Lista todas as conversas e grupos recentes do WhatsApp conectado no hospedeiro com contagem de não lidas e prévia da última mensagem.',
      parameters: {
        type: 'object',
        properties: { search: { type: 'string', description: 'Filtro opcional por nome ou JID.' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ler_mensagens_whatsapp',
      description: 'Lê as mensagens recentes do WhatsApp (quem mandou mensagem, grupos, conteúdo completo) no celular hospedeiro.',
      parameters: {
        type: 'object',
        properties: {
          contatoOuJid: { type: 'string', description: 'Nome do contato/grupo ou JID opcional.' },
          query: { type: 'string', description: 'Palavra-chave opcional.' },
          limit: { type: 'integer', description: 'Quantidade (padrão 50).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'listar_grupos_whatsapp',
      description: 'Lista todos os grupos do WhatsApp em que o usuário participa.',
      parameters: {
        type: 'object',
        properties: { search: { type: 'string' }, refresh: { type: 'boolean' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'enviar_whatsapp_direto',
      description: 'Envia uma mensagem no WhatsApp imediatamente para um contato, número ou grupo.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'JID, telefone ou nome.' },
          text: { type: 'string', description: 'Mensagem a enviar.' },
        },
        required: ['to', 'text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'iniciar_chamada_whatsapp_root',
      description:
        'Inicia uma chamada de VÍDEO ou VOZ real pelo WhatsApp diretamente no celular Galaxy A30 usando Root (su + am start + uiautomator + tap). Aceita nome do contato (ex: "Técnico Ronaldo") ou telefone.',
      parameters: {
        type: 'object',
        properties: {
          contato: { type: 'string', description: 'Nome do contato no WhatsApp ou telefone com DDD/país.' },
          tipo: {
            type: 'string',
            enum: ['video', 'voz'],
            description: 'Tipo de chamada: "video" (padrão) ou "voz".',
          },
          confirmarAutomaticamente: {
            type: 'boolean',
            description: 'Se true (padrão), confirma automaticamente o pop-up "Ligar" no WhatsApp.',
          },
        },
        required: ['contato'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'buscar_contatos_whatsapp',
      description: 'Consulta a agenda de contatos sincronizada do WhatsApp por nome ou telefone.',
      parameters: {
        type: 'object',
        properties: { search: { type: 'string', description: 'Nome ou número para filtrar.' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'configurar_regra_whatsapp_auto',
      description:
        'Cria, atualiza, lista, ativa/desativa ou remove regras de RESPOSTA AUTOMÁTICA EM TEMPO REAL no WhatsApp (o servidor monitora novas mensagens a cada 6s). Use SEMPRE que o usuário pedir para responder automaticamente mensagens de alguém (ex: "responda qualquer mensagem do técnico Ronaldo").',
      parameters: {
        type: 'object',
        properties: {
          acao: {
            type: 'string',
            enum: ['criar_ou_atualizar', 'listar', 'ativar_desativar', 'remover', 'definir_modo'],
          },
          contato: { type: 'string', description: 'Nome do contato, telefone ou "*" para todos.' },
          palavrasChave: { type: 'string', description: 'Opcional; vazio responde qualquer mensagem do contato.' },
          instrucao: { type: 'string', description: 'Como responder como o usuário.' },
          nomeRegra: { type: 'string' },
          ruleId: { type: 'string' },
          ativa: { type: 'boolean' },
          modo: { type: 'string', enum: ['auto_rules', 'approval'] },
          ativarModoAutomatico: { type: 'boolean' },
          responderPendenteAgora: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'listar_conversas_telegram',
      description: 'Lista diálogos, grupos e canais do Telegram pessoal conectado no hospedeiro.',
      parameters: {
        type: 'object',
        properties: { search: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ler_mensagens_telegram',
      description: 'Lê mensagens recentes de um chat ou grupo do Telegram pessoal.',
      parameters: {
        type: 'object',
        properties: {
          contatoOuId: { type: 'string' },
          query: { type: 'string' },
          limit: { type: 'integer' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'enviar_telegram_direto',
      description: 'Envia uma mensagem imediatamente pelo Telegram pessoal.',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['target', 'text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'buscar_emails_gmail',
      description: 'Busca e-mails recentes na conta Gmail conectada na sessão.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' }, maxResults: { type: 'integer' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ler_email_gmail',
      description: 'Lê o conteúdo completo de um e-mail do Gmail pelo externalId.',
      parameters: {
        type: 'object',
        properties: { messageId: { type: 'string' } },
        required: ['messageId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'enviar_email_gmail',
      description: 'Envia um e-mail imediatamente via Gmail.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string' },
          subject: { type: 'string' },
          body: { type: 'string' },
        },
        required: ['to', 'subject', 'body'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'despachar_para_aba',
      description:
        'Ponte direta entre a IA do Painel e as outras abas do A30 Command (Navegador, Código, Skills, Conectores ou Hospedeiro). Envia uma ordem estruturada para a aba destino executar imediatamente com o contexto especializado dela.',
      parameters: {
        type: 'object',
        properties: {
          aba: {
            type: 'string',
            enum: ['browser', 'code', 'skills', 'connectors', 'host'],
            description: 'Aba de destino: browser (Navegador IA), code (Estúdio de Código), skills (Skills & Tools), connectors (WhatsApp/Telegram/Gmail), host (Hospedeiro/Deploy).',
          },
          ordem: {
            type: 'string',
            description: 'Instrução clara e completa do que a aba destino deve executar.',
          },
          executarAgora: {
            type: 'boolean',
            description: 'Se true (padrão), executa a ordem automaticamente na IA/fluxo da aba destino.',
          },
          abrirAba: {
            type: 'boolean',
            description: 'Se true, abre a aba destino após a resposta atual terminar. Padrão false para não interromper o chat.',
          },
          urlOpcional: {
            type: 'string',
            description: 'URL opcional caso a ordem para a aba browser já defina um endereço inicial.',
          },
          arquivoOpcional: {
            type: 'string',
            description: 'Caminho opcional de arquivo caso a ordem para a aba code crie/abra um arquivo específico (ex: ~/agente_a30/workspaces/sessao_principal/script.py).',
          },
          linguagemOpcional: {
            type: 'string',
            enum: ['auto', 'python', 'bash', 'typescript', 'javascript', 'html', 'css', 'go', 'sql', 'json'],
            description: 'Linguagem opcional para a aba code.',
          },
        },
        required: ['aba', 'ordem'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'diagnosticar_signal9',
      description:
        'Diagnostica por que ocorreu ou pode ocorrer "[Process completed (signal 9)]" no Termux/Android: verifica RAM, subprocessos do Termux, Phantom Process Killer do Android, whitelist Doze, wake-lock, logs dmesg/logcat (via root) e snapshot pré-queda salvo.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'blindar_contra_signal9',
      description:
        'Aplica correção preventiva imediata contra Signal 9 no celular A30 (com root quando disponível): desativa Phantom Process Killer do Android, coloca com.termux na whitelist de bateria/Doze, ajusta oom_score_adj=-850 para servidor_a30/cloudflared/node, ativa termux-wake-lock e opcionalmente libera RAM ociosa.',
      parameters: {
        type: 'object',
        properties: {
          limpar_ram: {
            type: 'boolean',
            description: 'Se true (padrão), encerra Chromium residual, instâncias duplicadas e apps Android em cache quando RAM estiver alta.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'gerar_imagem_chat',
      description:
        'Gera uma imagem nativa (foto realista via FLUX/SD3 OU ilustração/diagrama vetorial SVG) e exibe diretamente no chat com visualização ampliada e download. REGRA: chame esta ferramenta EXATAMENTE 1 VEZ por pedido por padrão; NÃO gere múltiplas variações a menos que o usuário peça explicitamente mais de 1 imagem. Use modo="foto" para cenas/fotos realistas e modo="vetor" para diagramas, fluxogramas, logos, ícones ou ilustrações SVG. NUNCA execute comandos PowerShell/curl/wget para baixar imagens externas fingindo ser esta ferramenta. Sempre informe ao usuário qual motor real (`engine`) gerou a imagem.',
      parameters: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description: 'Descrição detalhada da imagem desejada (ex: "um pato nadando em um lago ao entardecer").',
          },
          modo: {
            type: 'string',
            enum: ['auto', 'foto', 'vetor'],
            description: 'Separa geração fotográfica real ("foto") de ilustração/diagrama vetorial SVG ("vetor"). Use "auto" se não tiver certeza.',
          },
          estilo: {
            type: 'string',
            description: 'Opcional: estilo visual (ex: realista, ilustração 3D, anime, técnico, vetor limpo).',
          },
          proporcao: {
            type: 'string',
            enum: ['1:1', '16:9', '9:16', '4:3', '3:4'],
            description: 'Proporção da imagem (padrão 1:1).',
          },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'gerar_video_chat',
      description:
        'Gera um vídeo MP4 reproduzível diretamente no player do chat (com movimento cinematográfico e narração em voz opcional) e libera o download. Use quando o usuário pedir para criar ou mostrar um vídeo no chat.',
      parameters: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description: 'Descrição da cena ou tema do vídeo.',
          },
          duracao_segundos: {
            type: 'integer',
            description: 'Duração entre 3 e 20 segundos (padrão 5).',
          },
          proporcao: {
            type: 'string',
            enum: ['16:9', '9:16', '1:1', '4:3'],
            description: 'Formato do vídeo (padrão 16:9).',
          },
          narracao_texto: {
            type: 'string',
            description: 'Opcional: texto falado para incluir como áudio narrado dentro do vídeo.',
          },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'gerar_audio_chat',
      description:
        'Sintetiza áudio de voz natural em português (WAV via Gemini TTS) e envia com player integrado direto no chat.',
      parameters: {
        type: 'object',
        properties: {
          texto: { type: 'string', description: 'Texto a ser falado no áudio.' },
          voz: {
            type: 'string',
            enum: ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'],
            description: 'Voz predefinida (padrão Kore).',
          },
          estilo: { type: 'string', description: 'Estilo opcional da locução.' },
          nome_arquivo: { type: 'string', description: 'Nome opcional (ex: resumo_audio.wav).' },
        },
        required: ['texto'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'enviar_arquivo_chat',
      description:
        'Envia QUALQUER tipo de arquivo diretamente no chat (PDF, ZIP, MP4, MP3, WAV, PNG, JPG, HTML, Python, JSON, CSV, DOCX, XLSX, APK, SQLite, binário, etc.) com player/prévia e botão de download. Pode enviar um arquivo existente do hospedeiro/servidor (`caminho_arquivo`) ou criar um arquivo na hora (`nome_arquivo` + `conteudo_texto` ou `conteudo_base64`).',
      parameters: {
        type: 'object',
        properties: {
          caminho_arquivo: {
            type: 'string',
            description: 'Opcional: caminho no celular hospedeiro (ex: ~/agente_a30/foto.png ou /sdcard/Download/video.mp4) ou no servidor.',
          },
          nome_arquivo: {
            type: 'string',
            description: 'Nome do arquivo com extensão exibido no chat (ex: relatorio.pdf, script.py, dados.csv, arquivo.zip).',
          },
          conteudo_texto: {
            type: 'string',
            description: 'Opcional: conteúdo textual/código para criar e enviar o arquivo direto no chat.',
          },
          conteudo_base64: {
            type: 'string',
            description: 'Opcional: conteúdo binário em base64.',
          },
          mime: {
            type: 'string',
            description: 'Opcional: MIME type explícito.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'salvar_memoria_permanente',
      description:
        'Grava um fato permanente de longo prazo na memória unificada indexada (perfil do usuário, preferência fixa, porta/host do sistema, regra de fluxo ou decisão arquitetural) para ser lembrado em todas as abas e chamadas Gemini Live.',
      parameters: {
        type: 'object',
        properties: {
          categoria: {
            type: 'string',
            enum: ['user_profile', 'preference', 'system', 'project', 'workflow'],
          },
          assunto: {
            type: 'string',
            description: 'Título curto do fato (ex: "Porta servidor WhatsApp", "Preferência de resposta").',
          },
          conteudo: {
            type: 'string',
            description: 'Informação exata a memorizar permanentemente.',
          },
          importancia: {
            type: 'integer',
            description: '1 (baixa), 2 (média), 3 (alta/prioritária).',
          },
        },
        required: ['assunto', 'conteudo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'registrar_erro_critico',
      description:
        'Registra um erro crítico cometido pela IA, comando ou sistema junto com a causa raiz e a regra obrigatória de prevenção para que a IA NUNCA repita esse erro no futuro.',
      parameters: {
        type: 'object',
        properties: {
          aba_origem: {
            type: 'string',
            enum: ['dashboard', 'code', 'skills', 'browser', 'connectors', 'videocall', 'server'],
          },
          ferramenta: { type: 'string', description: 'Nome da ferramenta ou skill envolvida.' },
          resumo_erro: { type: 'string', description: 'O que falhou ou foi respondido errado.' },
          suposicao_errada: { type: 'string', description: 'Qual suposição errada causou o problema.' },
          causa_raiz: { type: 'string', description: 'Causa técnica real identificada.' },
          regra_prevencao: {
            type: 'string',
            description: 'Regra clara e imperativa de prevenção para nunca repetir o erro.',
          },
          severidade: { type: 'string', enum: ['critical', 'high', 'medium'] },
        },
        required: ['resumo_erro', 'causa_raiz', 'regra_prevencao'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'consultar_memoria',
      description:
        'Faz busca indexada SQLite FTS5 em TODA a memória de longo prazo (fatos permanentes, erros críticos aprendidos, dossiês de contatos e histórico completo de conversas de todas as abas, sem limite de 120 mensagens).',
      parameters: {
        type: 'object',
        properties: {
          consulta: { type: 'string', description: 'Termos ou palavras-chave para pesquisar.' },
          aba: {
            type: 'string',
            description: 'Opcional: filtrar por aba (all, dashboard, code, skills, browser, connectors, videocall).',
          },
          limite: { type: 'integer', description: 'Quantidade de resultados (padrão 8).' },
        },
        required: ['consulta'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'atualizar_dossie_contato',
      description:
        'Cria ou atualiza a ficha de memória de relacionamento de um contato (WhatsApp, Telegram, Gmail): papel/relação, observações importantes, pendências em aberto e tom de comunicação preferido.',
      parameters: {
        type: 'object',
        properties: {
          canal: { type: 'string', enum: ['whatsapp', 'telegram', 'gmail', 'other'] },
          chave_contato: { type: 'string', description: 'JID, telefone, @username ou e-mail.' },
          nome: { type: 'string', description: 'Nome de exibição do contato.' },
          relacao: { type: 'string', description: 'Ex: Técnico de suporte, Cliente, Fornecedor, Familiar.' },
          notas: { type: 'string', description: 'Fatos combinados, contexto contínuo e detalhes.' },
          pendencias: { type: 'string', description: 'Assuntos pendentes ou combinados futuros.' },
          tom_preferido: { type: 'string', description: 'Ex: objetivo e cordial, formal, técnico.' },
        },
        required: ['nome'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analisar_contexto_servidor',
      description:
        'Executa inspeção completa em tempo real de TODO o contexto do servidor e do celular hospedeiro A30: CPU/RAM/Heap do servidor Node, sessões e WebSockets, telemetria Termux, risco/cache Signal 9, últimos erros reais de ~/servidor_a30.log, saúde das skills, estado de WhatsApp/Telegram/Gmail, cache/logs de IA e erros críticos ativos.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reverter_arquivo',
      description:
        'Desfaz a última edição feita em um arquivo no celular A30 restaurando automaticamente o snapshot .bak anterior (ou um backup_id específico).',
      parameters: {
        type: 'object',
        properties: {
          caminho: { type: 'string', description: 'Caminho do arquivo (ex: ~/agente_a30/app.py).' },
          backup_id: { type: 'string', description: 'ID específico do snapshot de backup (opcional).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'gerenciar_agendamentos',
      description:
        'Lista, cria, ativa/pausa, remove ou executa agora rotinas agendadas (cron diário HH:MM em Brasília, intervalo em minutos ou watchdog proativo de bateria/RAM/Signal 9 com aviso no Painel e WhatsApp).',
      parameters: {
        type: 'object',
        properties: {
          operacao: {
            type: 'string',
            enum: ['listar', 'criar', 'alternar', 'remover', 'executar_agora'],
          },
          id: { type: 'string', description: 'ID da tarefa (para alternar/remover/executar_agora).' },
          nome: { type: 'string', description: 'Nome claro da rotina.' },
          gatilho: { type: 'string', enum: ['interval_minutes', 'daily_time', 'watchdog'] },
          intervalo_minutos: { type: 'integer', description: 'Ex: 30 para rodar a cada 30 minutos.' },
          horario_diario: { type: 'string', description: 'HH:MM no horário de Brasília (ex: 08:00).' },
          acao: {
            type: 'string',
            enum: ['command', 'skill', 'server_audit', 'workspace_digest', 'watchdog_check'],
          },
          payload: { type: 'string', description: 'Comando shell ou nome/args da skill.' },
          notificar_whatsapp: { type: 'string', description: 'Nome ou número opcional para enviar alerta no WhatsApp.' },
          ativo: { type: 'boolean' },
        },
        required: ['operacao'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ler_logs_completos',
      description:
        'Lê em detalhes TODOS os logs recentes para diagnóstico completo: ~/servidor_a30.log, ~/a30_app.log, ~/a30_browser.log no hospedeiro, últimos erros de IA/ferramentas no painel, falhas registradas nas skills (lastRunOutput) e estado Signal 9.',
      parameters: {
        type: 'object',
        properties: {
          linhas: {
            type: 'integer',
            description: 'Quantidade de linhas finais por arquivo de log (padrão 80, máx 200).',
          },
          filtro: {
            type: 'string',
            description: 'Filtro opcional (ex: "error|traceback|curl|chrome|signal").',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_listar_repositorios',
      description:
        'Lista TODOS os repositórios do GitHub do usuário conectado (públicos e privados), com dono, branch padrão, URL e descrição.',
      parameters: {
        type: 'object',
        properties: {
          busca: {
            type: 'string',
            description: 'Filtro opcional por nome, linguagem ou descrição.',
          },
          limite: {
            type: 'integer',
            description: 'Máximo de repositórios (padrão 50, máx 100).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_criar_repositorio',
      description: 'Cria um novo repositório na conta GitHub conectada do usuário.',
      parameters: {
        type: 'object',
        properties: {
          nome: { type: 'string', description: 'Nome do repositório (sem espaços).' },
          descricao: { type: 'string', description: 'Descrição opcional.' },
          privado: { type: 'boolean', description: 'Se true, cria repositório privado.' },
        },
        required: ['nome'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_listar_arvore_repo',
      description:
        'Lista diretórios e arquivos de um repositório GitHub (uma pasta específica ou árvore recursiva completa).',
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string', description: 'Usuário/organização dona do repositório.' },
          repo: { type: 'string', description: 'Nome do repositório.' },
          caminho: { type: 'string', description: 'Caminho da pasta (vazio para raiz).' },
          branch: { type: 'string', description: 'Branch opcional (padrão: branch principal).' },
          recursivo: { type: 'boolean', description: 'Se true, retorna toda a árvore de pastas/arquivos.' },
        },
        required: ['owner', 'repo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_ler_arquivo',
      description: 'Lê o conteúdo completo e SHA de um arquivo em um repositório GitHub conectado.',
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string' },
          repo: { type: 'string' },
          caminho: { type: 'string', description: 'Caminho do arquivo dentro do repositório.' },
          branch: { type: 'string' },
        },
        required: ['owner', 'repo', 'caminho'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_escrever_arquivo',
      description:
        'Cria ou modifica qualquer arquivo no GitHub (criando pastas/subpastas no caminho automaticamente e fazendo commit).',
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string' },
          repo: { type: 'string' },
          caminho: { type: 'string', description: 'Ex: "src/novo_modulo/app.py".' },
          conteudo: { type: 'string', description: 'Conteúdo completo do arquivo.' },
          mensagem_commit: { type: 'string' },
          branch: { type: 'string' },
        },
        required: ['owner', 'repo', 'caminho', 'conteudo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_criar_diretorio',
      description:
        'Cria uma pasta ou subpastas dentro de um repositório GitHub (com .gitkeep ou arquivo inicial) e faz commit.',
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string' },
          repo: { type: 'string' },
          diretorio: { type: 'string', description: 'Ex: "docs/arquitetura" ou "nova-pasta".' },
          arquivo_inicial: { type: 'string', description: 'Opcional (padrão ".gitkeep").' },
          conteudo_inicial: { type: 'string', description: 'Conteúdo opcional do arquivo inicial.' },
          branch: { type: 'string' },
          mensagem_commit: { type: 'string' },
        },
        required: ['owner', 'repo', 'diretorio'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_mover_ou_renomear_caminho',
      description:
        'Renomeia ou move um arquivo ou diretório inteiro (com todos os arquivos internos) no GitHub em um commit atômico.',
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string' },
          repo: { type: 'string' },
          origem: { type: 'string', description: 'Caminho atual do arquivo ou diretório.' },
          destino: { type: 'string', description: 'Novo caminho do arquivo ou diretório.' },
          branch: { type: 'string' },
          mensagem_commit: { type: 'string' },
        },
        required: ['owner', 'repo', 'origem', 'destino'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_deletar_caminho',
      description:
        'Exclui um arquivo ou um diretório inteiro (e todo o seu conteúdo) de um repositório GitHub.',
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string' },
          repo: { type: 'string' },
          caminho: { type: 'string', description: 'Caminho do arquivo ou pasta para remover.' },
          branch: { type: 'string' },
          mensagem_commit: { type: 'string' },
        },
        required: ['owner', 'repo', 'caminho'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_branches_e_commits',
      description: 'Lista branches/commits de um repositório GitHub ou cria um novo branch.',
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string' },
          repo: { type: 'string' },
          acao: {
            type: 'string',
            enum: ['listar', 'criar_branch'],
            description: 'Padrão "listar". Use "criar_branch" para criar um branch.',
          },
          branch: { type: 'string', description: 'Branch para listar commits ou criar novo branch.' },
          branch_origem: { type: 'string', description: 'Branch base ao criar novo branch.' },
        },
        required: ['owner', 'repo'],
      },
    },
  },
];

function getToolsForScope(scope: AgentScope): Array<Record<string, unknown>> {
  if (scope === 'dashboard') {
    return AGENT_TOOLS;
  }
  const sharedMemoryTools = [
    'salvar_memoria_permanente',
    'registrar_erro_critico',
    'consultar_memoria',
    'atualizar_dossie_contato',
    'analisar_contexto_servidor',
    'ler_logs_completos',
    'reverter_arquivo',
    'gerenciar_agendamentos',
    'github_listar_repositorios',
    'github_criar_repositorio',
    'github_listar_arvore_repo',
    'github_ler_arquivo',
    'github_escrever_arquivo',
    'github_criar_diretorio',
    'github_mover_ou_renomear_caminho',
    'github_deletar_caminho',
    'github_branches_e_commits',
  ];
  const allowedByScope: Record<Exclude<AgentScope, 'dashboard'>, Set<string>> = {
    browser: new Set([
      'navegar_inteligente',
      'buscar_deepweb_tor',
      'buscar_internet',
      'pesquisar_foruns_e_web',
      'ler_pagina_web',
      'browser_navegar',
      'browser_clicar',
      'browser_digitar',
      'browser_rolar',
      'browser_observar',
      'browser_controle',
      'browser_extrair_estudo',
      'gerar_imagem_chat',
      'gerar_video_chat',
      'gerar_audio_chat',
      'enviar_arquivo_chat',
      ...sharedMemoryTools,
    ]),
    skills: new Set([
      'listar_skills',
      'criar_ou_atualizar_skill',
      'executar_skill',
      'remover_skill',
      'buscar_internet',
      'pesquisar_foruns_e_web',
      'ler_pagina_web',
      'buscar_deepweb_tor',
      'executar_comando',
      'executar_root',
      'executar_async',
      'listar_estrutura',
      'ler_arquivo',
      'escrever_arquivo',
      'gerar_imagem_chat',
      'gerar_video_chat',
      'gerar_audio_chat',
      'enviar_arquivo_chat',
      ...sharedMemoryTools,
    ]),
    code: new Set([
      'listar_skills',
      'executar_skill',
      'criar_ou_atualizar_skill',
      'executar_comando',
      'executar_root',
      'executar_async',
      'listar_estrutura',
      'ler_arquivo',
      'escrever_arquivo',
      'editar_arquivo_cirurgico',
      'abrir_ou_copiar_no_workspace',
      'criar_pasta',
      'buscar_internet',
      'pesquisar_foruns_e_web',
      'ler_pagina_web',
      'gerar_imagem_chat',
      'gerar_video_chat',
      'gerar_audio_chat',
      'enviar_arquivo_chat',
      ...sharedMemoryTools,
    ]),
    connectors: new Set([
      'consultar_resumo_conectores',
      'listar_conversas_whatsapp',
      'ler_mensagens_whatsapp',
      'listar_grupos_whatsapp',
      'buscar_contatos_whatsapp',
      'configurar_regra_whatsapp_auto',
      'enviar_whatsapp_direto',
      'iniciar_chamada_whatsapp_root',
      'listar_conversas_telegram',
      'ler_mensagens_telegram',
      'enviar_telegram_direto',
      'buscar_emails_gmail',
      'ler_email_gmail',
      'enviar_email_gmail',
      'gerar_imagem_chat',
      'gerar_video_chat',
      'gerar_audio_chat',
      'enviar_arquivo_chat',
      ...sharedMemoryTools,
    ]),
  };
  const allow = allowedByScope[scope];
  return AGENT_TOOLS.filter((t) => allow.has(t.function.name));
}

async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  hostUrl: string,
  hostToken: string,
  sess?: SessionConfig,
  torModeOverride?: boolean,
  gmailToken?: string,
  activeModel?: string,
  workspaceRootOverride?: string,
  browserProfileOverride?: {
    profileId?: string;
    profileMode?: 'isolated' | 'shared';
    currentUrl?: string;
    currentTitle?: string;
    currentTextSnippet?: string;
    currentElements?: Array<{
      index?: number;
      tag?: string;
      text?: string;
      href?: string;
      selector?: string;
    }>;
    recentMessages?: Array<{ role: string; content: string }>;
  },
  githubSessionId?: string
): Promise<{
  output: string;
  frame?: Record<string, unknown>;
  skillUpdated?: boolean;
  memoryUpdated?: A30ProjectMemoryRecord;
  fileUpdated?: { path: string; content: string; language: string };
  workspaceTreeUpdated?: boolean;
  generatedAttachments?: ChatAttachment[];
  tabDispatch?: {
    id: string;
    targetTab: 'browser' | 'code' | 'skills' | 'connectors' | 'host';
    instruction: string;
    autoExecute: boolean;
    switchToTab: boolean;
    browserUrl?: string;
    codeFilePath?: string;
    codeLanguage?: string;
    summary?: string;
    createdAt: number;
  };
}> {
  const rtState = sess?.id ? realtimeStates.get(sess.id) : undefined;
  const activeTorMode = Boolean(torModeOverride ?? sess?.torMode ?? rtState?.torMode);
  const hostTelemetry = rtState?.lastTelemetry as Record<string, unknown> | undefined;
  const hostProfile =
    hostTelemetry?.host_profile && typeof hostTelemetry.host_profile === 'object'
      ? (hostTelemetry.host_profile as Record<string, unknown>)
      : undefined;
  const hostSymbiosis =
    hostProfile?.symbiosis && typeof hostProfile.symbiosis === 'object'
      ? (hostProfile.symbiosis as Record<string, unknown>)
      : undefined;
  const hostOsType = typeof hostProfile?.osType === 'string' ? hostProfile.osType : '';
  const hostHomeDir = typeof hostSymbiosis?.homeDir === 'string' ? hostSymbiosis.homeDir : undefined;
  const hostShellFlavor = typeof hostSymbiosis?.shellFlavor === 'string' ? hostSymbiosis.shellFlavor : undefined;

  if (
    name === 'listar_conversas_whatsapp' ||
    name === 'ler_mensagens_whatsapp' ||
    name === 'listar_grupos_whatsapp' ||
    name === 'buscar_contatos_whatsapp' ||
    name === 'configurar_regra_whatsapp_auto' ||
    name === 'enviar_whatsapp_direto' ||
    name === 'iniciar_chamada_whatsapp_root' ||
    name === 'listar_conversas_telegram' ||
    name === 'ler_mensagens_telegram' ||
    name === 'enviar_telegram_direto' ||
    name === 'buscar_emails_gmail' ||
    name === 'ler_email_gmail' ||
    name === 'enviar_email_gmail'
  ) {
    const out = await executeOmnichannelToolAction(
      {
        callHostEndpoint,
        hasGeminiApiKey,
        generateGeminiTextReply,
        generateGeminiMultimodalReply,
        transcribeAudioWithGemini,
        analyzeMediaWithGemini,
      },
      {
        sessionId: sess?.id,
        action: name,
        args,
        hostUrl,
        hostToken,
        gmailToken,
        nvidiaApiKey: (sess?.nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim(),
        callNvidiaChat,
        stripThinkTags,
      }
    );
    return { output: out };
  }

  if (name === 'navegar_inteligente') {
    const query = String(args.query || '').trim();
    if (!query) {
      return { output: 'Informe o tema ou assunto que deseja acessar.' };
    }
    const hybridFallback = args.hybridFallback !== false;
    const resolved = await smartParseAndResolveDestination({
      query,
      model: activeModel || 'minimaxai/minimax-m3.1-flash',
      nvidiaApiKey: (sess?.nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim(),
      hostUrl,
      hostToken,
      currentTorMode: activeTorMode,
      hybridFallback,
      currentUrl: browserProfileOverride?.currentUrl,
      currentTitle: browserProfileOverride?.currentTitle,
      currentTextSnippet: browserProfileOverride?.currentTextSnippet,
      currentElements: browserProfileOverride?.currentElements,
      recentMessages: browserProfileOverride?.recentMessages,
    });

    const useTorNav = activeTorMode || resolved.targetNetwork === 'darkweb' || resolved.targetNetwork === 'tor-clearnet';
    if (useTorNav && hostUrl && !activeTorMode && resolved.targetNetwork === 'darkweb') {
      const booted = await ensureTermuxTorStarted(hostUrl, hostToken);
      if (booted.ok && sess) {
        sess.torMode = true;
      }
    }

    if (!hostUrl) {
      if (useTorNav && resolved.targetNetwork === 'darkweb') {
        return {
          output: `Destino Dark Web resolvido (${resolved.selectedUrl}), mas o celular hospedeiro está offline para abrir via Tor.`,
        };
      }
      const frame = await inspectPublicWebSafe(resolved.selectedUrl);
      return {
        output: JSON.stringify({ ...resolved, snippet: frame.textSnippet.slice(0, 1400) }),
        frame,
      };
    }

    const payload: Record<string, unknown> =
      resolved.actionType === 'click' && resolved.clickedSelector
        ? {
            acao: 'click',
            seletor: resolved.clickedSelector,
            ...(useTorNav ? { torMode: true } : {}),
            ...(browserProfileOverride?.profileId ? { profileId: browserProfileOverride.profileId } : {}),
            ...(browserProfileOverride?.profileMode ? { profileMode: browserProfileOverride.profileMode } : {}),
          }
        : {
            acao: 'goto',
            url: resolved.selectedUrl,
            ...(useTorNav ? { torMode: true } : {}),
            ...(browserProfileOverride?.profileId ? { profileId: browserProfileOverride.profileId } : {}),
            ...(browserProfileOverride?.profileMode ? { profileMode: browserProfileOverride.profileMode } : {}),
          };
    const data = await runHostBrowserWithAutoHeal(hostUrl, hostToken, '/browser/action', payload, useTorNav, rtState);
    const frame = (data.frame as Record<string, unknown> | undefined) ?? undefined;
    if (frame) {
      return {
        output: JSON.stringify({
          resolved,
          url: frame.url,
          title: frame.title,
          textSnippet: String(frame.textSnippet || '').slice(0, 1800),
        }),
        frame: { ...frame, mode: 'host-stream', torMode: useTorNav },
      };
    }
    return { output: JSON.stringify({ resolved, raw: data }) };
  }

  if (name === 'buscar_deepweb_tor') {
    const query = String(args.query || '').trim();
    if (!hostUrl) {
      return { output: 'Celular hospedeiro offline. O Modo Tor exige o celular conectado para pesquisar pela rede Tor sem vazar pela nuvem.' };
    }
    const torChk = await checkTermuxTorStatus(hostUrl, hostToken);
    if (!torChk.torRunning) {
      const booted = await ensureTermuxTorStarted(hostUrl, hostToken);
      if (!booted.ok) {
        return { output: `Serviço Tor não está ativo no Termux: ${booted.error || 'falha ao iniciar tor.'}` };
      }
    }
    const found = await searchDarkWebViaTor(hostUrl, hostToken, query);
    return { output: JSON.stringify(found) };
  }

  if (name === 'buscar_internet') {
    const query = String(args.query || '');
    if (activeTorMode) {
      if (!hostUrl) {
        return { output: 'Modo Tor ativo: pesquisa direta pela nuvem bloqueada por privacidade. Conecte o celular hospedeiro.' };
      }
      const found = await searchDarkWebViaTor(hostUrl, hostToken, query);
      return { output: JSON.stringify(found) };
    }
    if (hostUrl) {
      try {
        const r = await callHostEndpoint(hostUrl, hostToken, '/buscar', 'POST', { query });
        const payload = r.data.conteudo ?? r.data;
        const hasResults =
          Array.isArray(payload)
            ? payload.length > 0
            : payload && typeof payload === 'object' && Array.isArray((payload as Record<string, unknown>).results)
              ? ((payload as Record<string, unknown>).results as unknown[]).length > 0
              : typeof payload === 'string'
                ? payload.trim().length > 2 && payload.trim() !== '[]'
                : Boolean(payload);
        if (hasResults) {
          return { output: JSON.stringify(payload) };
        }
      } catch {
        // fallback to direct DuckDuckGo search if host search fails
      }
    }
    const direct = await searchDuckDuckGoDirect(query);
    return { output: JSON.stringify(direct) };
  }

  if (name === 'pesquisar_foruns_e_web') {
    const query = String(args.query || '').trim();
    const rawFocus = typeof args.focus === 'string' ? args.focus : 'all';
    const focus = (['all', 'stackoverflow', 'github', 'reddit', 'forums', 'docs'].includes(rawFocus)
      ? rawFocus
      : 'all') as 'all' | 'stackoverflow' | 'github' | 'reddit' | 'forums' | 'docs';
    const found = await searchForumsAndWeb(query, {
      focus,
      hostUrl,
      hostToken,
      torMode: activeTorMode,
    });
    return { output: JSON.stringify(found) };
  }

  if (name === 'ler_pagina_web') {
    const url = String(args.url || '').trim();
    try {
      const page = await readWebPageSafe(url, {
        activeTorMode,
        hostUrl,
        hostToken,
      });
      return { output: JSON.stringify(page) };
    } catch (err) {
      return {
        output: `Erro ao ler página '${url}': ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (name === 'listar_skills') {
    const { skills } = await loadSkillsFromHostOrSession(hostUrl, hostToken, sess);
    return {
      output: JSON.stringify(
        skills.map((s) => ({
          name: s.name,
          title: s.title,
          category: s.category,
          language: s.language,
          description: s.description,
          dependencies: s.dependencies,
          requiresRoot: s.requiresRoot,
          commandTemplate: s.commandTemplate,
        }))
      ),
    };
  }

  if (name === 'criar_ou_atualizar_skill') {
    const gateRes = await upsertSkillWithStagedGate({
      hostUrl,
      hostToken,
      sess,
      nvidiaApiKey: (sess?.nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim(),
      model: activeModel,
      maxAttempts: 6,
      maxFastAttempts: 3,
      input: {
        name: String(args.name || 'nova_skill'),
        title: String(args.title || args.name || 'Nova Skill'),
        description: String(args.description || 'Skill criada autonomamente pela IA.'),
        category: typeof args.category === 'string' ? args.category : 'Personalizada',
        language: (typeof args.language === 'string' ? args.language : 'bash') as A30SkillRecord['language'],
        scriptPath: typeof args.scriptPath === 'string' ? args.scriptPath : undefined,
        commandTemplate: typeof args.commandTemplate === 'string' ? args.commandTemplate : undefined,
        dependencies: Array.isArray(args.dependencies) ? args.dependencies.map(String) : [],
        requiresRoot: Boolean(args.requiresRoot),
        code: String(args.code || ''),
        createdBy: 'ai',
      },
    });
    if (gateRes.blocked || !gateRes.saved) {
      const trace = gateRes.validationResult.attempts
        .map(
          (a) =>
            `• Tentativa ${a.attempt}/${gateRes.validationResult.maxAttempts} (${a.phase}, stage=${a.stage}, EXIT=${a.exitCode}): ${a.logsSummary}\n  Stderr: ${a.stderrExcerpt.slice(-320)}`
        )
        .join('\n');
      return {
        output: `BLOQUEADO PELO PIPELINE VALIDAR → TESTAR → SALVAR: A skill '${String(args.name || 'nova_skill')}' NÃO foi salva porque falhou após ${gateRes.validationResult.attemptsUsed}/${gateRes.validationResult.maxAttempts} tentativas (incluindo pesquisa web/fóruns).\nDiagnóstico: ${gateRes.validationResult.finalDiagnosis}\n\nLog completo das tentativas:\n${trace}\n\nÚltima saída:\n${gateRes.validationResult.finalOutput.slice(-1500)}`,
      };
    }
    const saved = gateRes.saved;
    return {
      output: `Skill '${saved.skill.name}' VALIDADA, TESTADA NO SANDBOX (${gateRes.validationResult.attemptsUsed} tentativa(s), fase ${gateRes.validationResult.phaseReached}) e SALVA com backup em ${saved.skill.scriptPath} (deps: ${saved.skill.dependencies.join(', ') || 'nenhuma'}).\nChecks: ${gateRes.validationResult.checksSummary.join(' | ')}\nSaída do teste:\n${gateRes.validationResult.finalOutput.slice(-1200)}`,
      skillUpdated: true,
    };
  }

  if (name === 'remover_skill') {
    const target = String(args.name || '');
    await deleteSkillEverywhere(hostUrl, hostToken, sess, target);
    return { output: `Skill '${target}' removida do catálogo.`, skillUpdated: true };
  }

  if (name === 'registrar_memoria_projeto') {
    const updatedMem = await updateProjectMemoryEverywhere(hostUrl, hostToken, sess, {
      projectGoal: typeof args.projectGoal === 'string' ? args.projectGoal : undefined,
      architectureSummary: typeof args.architectureSummary === 'string' ? args.architectureSummary : undefined,
      addDecision: {
        tab: 'dashboard',
        summary: String(args.decisionSummary || 'Marco de projeto atualizado pela IA'),
      },
    });
    return {
      output: `Memória persistente do projeto '${updatedMem.activeProjectName}' atualizada com sucesso em todas as abas.`,
      memoryUpdated: updatedMem,
    };
  }

  if (name === 'consultar_resumo_conectores') {
    const store = getConnectorsStore(sess?.id);
    return {
      output: JSON.stringify({
        whatsappApprovalMode: store.whatsappApprovalMode,
        whatsappRulesCount: store.whatsappRules.length,
        customConnectorsCount: store.customConnectors.length,
        pendingApprovals: store.pendingApprovals.filter((a) => a.status === 'pending'),
        lastSummary: store.lastSummary,
      }),
    };
  }

  if (name === 'executar_skill') {
    const targetName = String(args.name || '').trim();
    const { skills } = await loadSkillsFromHostOrSession(hostUrl, hostToken, sess);
    const skill = skills.find((s) => s.name === targetName || s.id === targetName);
    if (!skill) {
      return { output: `Skill '${targetName}' não encontrada no catálogo.` };
    }
    try {
      const runArgsStr = typeof args.args === 'string' ? args.args : undefined;
      const runRes = await runSkillOnHost(hostUrl, hostToken, sess, skill, runArgsStr);
      if (sess?.id) {
        broadcastToSession(sess.id, { type: 'skill_updated', tool: 'executar_skill' });
      }
      const detection = a30SelfHealingEngine.detectExecutionError(runRes.output, skill.language);
      if (detection.hasError) {
        const logsTail = hostUrl ? await fetchHostLogsTailSummary(hostUrl, hostToken, hostOsType) : '';
        const gateHeal = await upsertSkillWithStagedGate({
          hostUrl,
          hostToken,
          sess,
          nvidiaApiKey: (sess?.nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim(),
          model: activeModel,
          testArgs: runArgsStr,
          maxAttempts: 6,
          maxFastAttempts: 3,
          input: {
            ...runRes.skill,
            code: runRes.skill.code,
          },
        });
        if (!gateHeal.blocked && gateHeal.saved) {
          return {
            output: `${runRes.output}\n\n=== A30SelfHealingEngine (VALIDADO → TESTADO EM SANDBOX → SALVO EM ${gateHeal.validationResult.attemptsUsed}/6 TENTATIVAS) ===\nFase alcançada: ${gateHeal.validationResult.phaseReached}\nChecks: ${gateHeal.validationResult.checksSummary.join(' | ')}\nSaída validada após cura:\n${gateHeal.validationResult.finalOutput.slice(-2000)}`,
            skillUpdated: true,
          };
        }
        return {
          output: `${runRes.output}${logsTail ? `\n\n[TAIL ~/servidor_a30.log]\n${logsTail}` : ''}\n\n=== A30SelfHealingEngine (BLOQUEADO APÓS ${gateHeal.validationResult.attemptsUsed}/6 TENTATIVAS) ===\nDiagnóstico: ${gateHeal.validationResult.finalDiagnosis}\nHistórico:\n${gateHeal.validationResult.attempts.map((a) => `#${a.attempt} (${a.phase}): ${a.logsSummary} | ${a.stderrExcerpt.slice(-250)}`).join('\n')}`,
          skillUpdated: true,
        };
      }
      let finalSkillOut = runRes.output;
      if (workspaceRootOverride) {
        const fileHintMatch = finalSkillOut.match(
          /(?:~\/|\/data\/data\/com\.termux\/files\/home\/)[^\s"'`<>]+\.(?:html?|css|js|ts|py|json|csv|txt)/i
        ) || finalSkillOut.match(/([a-zA-Z0-9._-]+_cloned\.html?)/i);
        if (fileHintMatch) {
          const detectedFile = fileHintMatch[0].startsWith('~') || fileHintMatch[0].startsWith('/')
            ? fileHintMatch[0]
            : `~/${fileHintMatch[0]}`;
          finalSkillOut += `\n\n[DICA WORKSPACE]: Arquivo detectado em '${detectedFile}'. Chame \`abrir_ou_copiar_no_workspace\` com caminho_origem='${detectedFile}' para copiar para ${workspaceRootOverride} e abrir automaticamente no Editor e Preview Web.`;
        }
      }
      return { output: finalSkillOut, skillUpdated: true };
    } catch (err) {
      return { output: `Erro ao executar skill '${targetName}': ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  if (!hostUrl) {
    if (activeTorMode) {
      return {
        output: 'Modo Tor ativo: navegação pública fora do Tor está bloqueada. Conecte o celular hospedeiro na aba Hospedeiro.',
      };
    }
    // Allow public web navigation fallback in inspect mode if host is offline
    if (name === 'browser_navegar' && typeof args.url === 'string') {
      const snapFrame = await inspectPublicWebSafe(args.url);
      return {
        output: JSON.stringify({
          url: snapFrame.url,
          title: snapFrame.title,
          textSnippet: snapFrame.textSnippet.slice(0, 2000),
          elementsCount: snapFrame.elements.length,
        }),
        frame: snapFrame,
      };
    }
    return {
      output: 'Servidor hospedeiro não configurado. Peça ao usuário para conectar o celular hospedeiro na aba Hospedeiro.',
    };
  }

  try {
    if (name === 'executar_comando') {
      const cmdStr = adaptShellCommandForOs(
        normalizeShellHomeQuotes(String(args.comando || '')),
        hostOsType,
        hostShellFlavor
      );
      const r = await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: cmdStr }, 60000);
      const rawOut = String(r.data.saida ?? JSON.stringify(r.data));
      const detection = a30SelfHealingEngine.detectExecutionError(rawOut);
      if (detection.hasError && args.autoHeal !== false) {
        const healRes = await interceptAndHealHostExecution({
          command: cmdStr,
          rawOutput: rawOut,
          hostUrl,
          hostToken,
          nvidiaApiKey: (sess?.nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim(),
          sess,
          model: activeModel,
          autoApply: true,
          rootMode: false,
        });
        if (healRes.healedAutomatically) {
          return {
            output: `${rawOut}\n\n=== A30SelfHealingEngine (Auto-Cura Executada no Hospedeiro) ===\nAções aplicadas: ${healRes.appliedActions.join(' | ')}\nDiagnóstico: ${healRes.proposal?.diagnosis || ''}\n\nSaída após reexecução:\n${healRes.finalOutput}`,
          };
        }
        if (healRes.proposal) {
          return {
            output: `${rawOut}\n\n=== A30SelfHealingEngine (Diagnóstico Automático) ===\n${healRes.proposal.diagnosis}`,
          };
        }
      }
      return { output: rawOut };
    }
    if (name === 'executar_root') {
      const cmdStr = adaptShellCommandForOs(
        normalizeShellHomeQuotes(String(args.comando || '')),
        hostOsType,
        hostShellFlavor
      );
      const r = await callHostEndpoint(hostUrl, hostToken, '/executar_root', 'POST', { comando: cmdStr }, 60000);
      const rawOut = String(r.data.saida ?? JSON.stringify(r.data));
      const detection = a30SelfHealingEngine.detectExecutionError(rawOut);
      if (detection.hasError && args.autoHeal !== false) {
        const healRes = await interceptAndHealHostExecution({
          command: cmdStr,
          rawOutput: rawOut,
          hostUrl,
          hostToken,
          nvidiaApiKey: (sess?.nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim(),
          sess,
          model: activeModel,
          autoApply: true,
          rootMode: true,
        });
        if (healRes.healedAutomatically) {
          return {
            output: `${rawOut}\n\n=== A30SelfHealingEngine (Auto-Cura Executada no Hospedeiro) ===\nAções aplicadas: ${healRes.appliedActions.join(' | ')}\n\nSaída após reexecução:\n${healRes.finalOutput}`,
          };
        }
      }
      return { output: rawOut };
    }
    if (name === 'executar_async') {
      const cmdAsync = adaptShellCommandForOs(
        normalizeShellHomeQuotes(String(args.comando || '')),
        hostOsType,
        hostShellFlavor
      );
      const r = await callHostEndpoint(hostUrl, hostToken, '/executar_async', 'POST', {
        comando: cmdAsync,
        tipo: args.tipo === 'root' ? 'root' : 'normal',
      });
      return { output: JSON.stringify(r.data) };
    }
    if (name === 'listar_estrutura') {
      const rawPath = String(args.caminho || '~/agente_a30');
      const safePath = validateHostPathSafe(rawPath, hostHomeDir) || '~/agente_a30';
      const maxDepth = Math.max(1, Math.min(4, Number(args.max_profundidade || 3)));
      const r = await callHostEndpoint(hostUrl, hostToken, '/listar_estrutura', 'POST', {
        caminho: safePath,
        max_profundidade: maxDepth,
      });
      if (r.status === 404) {
        const fbCmd = buildBase64PythonScriptCmd([
          'import os, json',
          `base = os.path.expanduser(${JSON.stringify(safePath)})`,
          `max_d = ${maxDepth}`,
          'itens = []',
          'if os.path.exists(base):',
          '  base_depth = base.rstrip("/").count("/")',
          '  for root, dirs, files in os.walk(base):',
          '    d = root.rstrip("/").count("/") - base_depth',
          '    if d >= max_d: dirs[:] = []',
          '    for dn in sorted(dirs):',
          '      p = os.path.join(root, dn)',
          '      itens.append({"tipo": "dir", "caminho": p, "relativo": os.path.relpath(p, base)})',
          '    for fn in sorted(files):',
          '      p = os.path.join(root, fn)',
          '      itens.append({"tipo": "file", "caminho": p, "relativo": os.path.relpath(p, base)})',
          'print(json.dumps(itens[:150], ensure_ascii=False))',
        ], hostOsType);
        const fb = await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: fbCmd });
        return { output: String(fb.data.saida ?? '') };
      }
      return { output: JSON.stringify(r.data.itens ?? r.data) };
    }
    if (name === 'criar_pasta') {
      const safeDir = validateHostPathSafe(String(args.caminho || ''), hostHomeDir);
      if (!safeDir) {
        return { output: 'Erro: caminho de pasta inválido (use ~/... ou um caminho dentro da HOME do hospedeiro sem "..").' };
      }
      const mkCmd = buildBase64PythonScriptCmd([
        'import os',
        `target = os.path.expanduser(${JSON.stringify(safeDir)})`,
        'os.makedirs(target, exist_ok=True)',
        'print("Pasta criada/verificada:", target)',
      ], hostOsType);
      const r = await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: mkCmd });
      return { output: String(r.data.saida ?? `Pasta criada: ${safeDir}`), workspaceTreeUpdated: true };
    }
    if (name === 'ler_arquivo') {
      const safeFile = validateHostPathSafe(String(args.caminho || ''), hostHomeDir);
      if (!safeFile) {
        return { output: 'Erro: caminho de arquivo inválido (use ~/... ou um caminho dentro da HOME do hospedeiro sem "..").' };
      }
      const r = await callHostEndpoint(hostUrl, hostToken, '/ler_arquivo', 'POST', { caminho: safeFile });
      return { output: String(r.data.conteudo ?? r.data.saida ?? JSON.stringify(r.data)) };
    }
    if (name === 'escrever_arquivo') {
      const rawPath = String(args.caminho || '');
      const safeFile = validateHostPathSafe(rawPath, hostHomeDir);
      if (!safeFile) {
        return { output: 'Erro: caminho de arquivo inválido (use ~/... ou um caminho dentro da HOME do hospedeiro sem "..").' };
      }
      const conteudo = String(args.conteudo ?? '');
      // Ensure parent directory exists safely before writing
      const parentDir = safeFile.includes('/') ? safeFile.slice(0, safeFile.lastIndexOf('/')) : '';
      if (parentDir && parentDir !== '~') {
        const mkParent = buildBase64PythonScriptCmd([
          'import os',
          `os.makedirs(os.path.expanduser(${JSON.stringify(parentDir)}), exist_ok=True)`,
        ], hostOsType);
        await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: mkParent }).catch(() => {});
      }
      const bak = await captureAndRecordFileBackup({
        hostUrl,
        hostToken,
        callHostEndpoint,
        filePath: safeFile,
        newContent: conteudo,
        sourceTool: 'escrever_arquivo',
      }).catch(() => null);
      const r = await callHostEndpoint(hostUrl, hostToken, '/escrever_arquivo', 'POST', {
        caminho: safeFile,
        conteudo,
      });
      return {
        output: `${String(r.data.saida ?? `Arquivo salvo: ${safeFile}`)}${bak ? ` [Backup .bak: ${bak.id}]` : ''}`,
        fileUpdated: {
          path: safeFile,
          content: conteudo,
          language: inferCodeLanguageFromPath(safeFile),
        },
        workspaceTreeUpdated: true,
      };
    }
    if (name === 'editar_arquivo_cirurgico') {
      const safeFile = validateHostPathSafe(String(args.caminho || ''), hostHomeDir);
      if (!safeFile) {
        return { output: 'Erro: caminho de arquivo inválido (use ~/... ou um caminho dentro da HOME do hospedeiro sem "..").' };
      }
      const patches = Array.isArray(args.patches)
        ? (args.patches as Array<{ search: string; replace: string }>)
        : [];
      if (patches.length === 0) {
        return { output: 'Erro: informe ao menos um bloco { search, replace } em patches.' };
      }
      const readRes = await callHostEndpoint(hostUrl, hostToken, '/ler_arquivo', 'POST', { caminho: safeFile });
      if (typeof readRes.data.conteudo !== 'string') {
        return { output: `Erro: não foi possível ler ${safeFile} para edição cirúrgica.` };
      }
      const original = readRes.data.conteudo;
      const { code: patched, appliedCount } = applySurgicalSearchReplace(original, patches);
      if (appliedCount === 0) {
        return {
          output: `Erro: nenhum dos trechos em "search" foi encontrado exatamente em ${safeFile}. Leia o arquivo primeiro com ler_arquivo.`,
        };
      }
      const bak = await captureAndRecordFileBackup({
        hostUrl,
        hostToken,
        callHostEndpoint,
        filePath: safeFile,
        newContent: patched,
        sourceTool: 'editar_arquivo_cirurgico',
        knownPreviousContent: original,
      }).catch(() => null);
      const writeRes = await callHostEndpoint(hostUrl, hostToken, '/escrever_arquivo', 'POST', {
        caminho: safeFile,
        conteudo: patched,
      });
      return {
        output: `${String(writeRes.data.saida ?? 'Arquivo atualizado.')} (${appliedCount}/${patches.length} patch(es) aplicados em ${safeFile}${bak ? `, backup ${bak.id}` : ''})`,
        fileUpdated: {
          path: safeFile,
          content: patched,
          language: inferCodeLanguageFromPath(safeFile),
        },
        workspaceTreeUpdated: true,
      };
    }
    if (name === 'abrir_ou_copiar_no_workspace') {
      const rawSrc = String(args.caminho_origem || '').trim();
      const normalizedSrc =
        rawSrc && !rawSrc.startsWith('~') && !rawSrc.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(rawSrc) && !rawSrc.includes('..')
          ? `~/${rawSrc}`
          : rawSrc;
      const safeSource = validateHostPathSafe(normalizedSrc, hostHomeDir);
      if (!safeSource) {
        return {
          output: 'Erro: caminho_origem inválido (use ~/... ou um caminho dentro da HOME do hospedeiro sem "..").',
        };
      }

      const safeWorkspaceRoot =
        validateHostPathSafe(String(workspaceRootOverride || '~/agente_a30/workspaces/sessao'), hostHomeDir) ||
        '~/agente_a30/workspaces/sessao';
      const srcBaseName = safeSource.split('/').filter(Boolean).pop() || 'arquivo.txt';
      const rawDest = typeof args.caminho_destino === 'string' && args.caminho_destino.trim()
        ? args.caminho_destino.trim()
        : `${safeWorkspaceRoot.replace(/\/+$/, '')}/${srcBaseName}`;
      const normalizedDest =
        rawDest && !rawDest.startsWith('~') && !rawDest.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(rawDest) && !rawDest.includes('..')
          ? `${safeWorkspaceRoot.replace(/\/+$/, '')}/${rawDest}`
          : rawDest;
      const safeDest = validateHostPathSafe(normalizedDest, hostHomeDir);
      if (!safeDest) {
        return {
          output: 'Erro: caminho_destino inválido (use ~/... ou um caminho dentro da HOME do hospedeiro sem "..").',
        };
      }

      const copyCmd = buildBase64PythonScriptCmd([
        'import os, shutil, glob',
        'home = os.path.expanduser("~")',
        `src_req = os.path.expanduser(${JSON.stringify(safeSource)})`,
        `dst_req = os.path.expanduser(${JSON.stringify(safeDest)})`,
        `ws_root = os.path.expanduser(${JSON.stringify(safeWorkspaceRoot)})`,
        'base = os.path.basename(src_req)',
        'candidates = [src_req, os.path.join(ws_root, base), os.path.join(home, base), os.path.join(home, "agente_a30", base), os.path.join(home, "agente_a30", "skills", base)]',
        'src_found = next((c for c in candidates if c and os.path.isfile(c)), None)',
        'if not src_found:',
        '  recent = sorted(glob.glob(os.path.join(home, "*.html")) + glob.glob(os.path.join(home, "agente_a30", "**", "*.html"), recursive=True), key=lambda p: os.path.getmtime(p) if os.path.exists(p) else 0, reverse=True)[:8]',
        '  print("ERR_NOT_FOUND|" + src_req + "|RECENT:" + ", ".join(recent))',
        'else:',
        '  os.makedirs(os.path.dirname(dst_req), exist_ok=True)',
        '  if os.path.abspath(src_found) != os.path.abspath(dst_req):',
        '    shutil.copy2(src_found, dst_req)',
        '  size = os.path.getsize(dst_req)',
        '  rel_dst = "~/" + os.path.relpath(dst_req, home) if os.path.abspath(dst_req).startswith(os.path.abspath(home) + os.sep) else dst_req',
        '  rel_src = "~/" + os.path.relpath(src_found, home) if os.path.abspath(src_found).startswith(os.path.abspath(home) + os.sep) else src_found',
        '  print(f"OK_WORKSPACE_FILE|{rel_src}|{rel_dst}|{size}")',
      ], hostOsType);

      const copyRes = await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: copyCmd }, 25000);
      const copyOut = String(copyRes.data.saida ?? '');
      const okMatch = copyOut.match(/OK_WORKSPACE_FILE\|([^|\r\n]+)\|([^|\r\n]+)\|(\d+)/);
      if (!okMatch) {
        return {
          output: `Não foi possível localizar/copiar '${safeSource}' para o workspace. Detalhe: ${copyOut}`,
        };
      }

      const resolvedSrcTilde = okMatch[1].trim();
      const finalHostPath = validateHostPathSafe(okMatch[2].trim(), hostHomeDir) || safeDest;
      const sizeBytes = Number(okMatch[3] || 0);

      const readRes = await callHostEndpoint(hostUrl, hostToken, '/ler_arquivo', 'POST', {
        caminho: finalHostPath,
      });
      const fullContent = typeof readRes.data.conteudo === 'string' ? readRes.data.conteudo : '';
      const maxEditorChars = 1_200_000;
      const truncatedForEditor = fullContent.length > maxEditorChars;
      const editorContent = truncatedForEditor
        ? `${fullContent.slice(0, maxEditorChars)}\n<!-- [A30]: Visualização truncada em 1.2MB no editor; arquivo completo (${Math.round(sizeBytes / 1024)} KB) preservado em ${finalHostPath} -->`
        : fullContent;

      return {
        output: `Arquivo sincronizado no workspace com sucesso (${resolvedSrcTilde} -> ${finalHostPath}, ${Math.max(1, Math.round(sizeBytes / 1024))} KB). Já está aberto automaticamente no Editor e no Preview Web da sessão!`,
        fileUpdated: {
          path: finalHostPath,
          content: editorContent,
          language: inferCodeLanguageFromPath(finalHostPath),
        },
        workspaceTreeUpdated: true,
      };
    }
    if (
      name === 'browser_navegar' ||
      name === 'browser_clicar' ||
      name === 'browser_digitar' ||
      name === 'browser_rolar' ||
      name === 'browser_observar' ||
      name === 'browser_controle'
    ) {
      const acaoMap: Record<string, string> = {
        browser_navegar: 'goto',
        browser_clicar: 'click',
        browser_digitar: 'type',
        browser_rolar: 'scroll',
        browser_observar: 'observe',
      };
      const nextArgs = { ...args };
      if (name === 'browser_navegar' && typeof nextArgs.url === 'string') {
        const rawTarget = nextArgs.url.trim();
        const looksLikeUrl =
          /^https?:\/\//i.test(rawTarget) ||
          (/^[^\s]+\.[a-z]{2,}(?:[/:?#]|$)/i.test(rawTarget) && !rawTarget.includes(' '));
        if (!looksLikeUrl && activeTorMode && rawTarget) {
          nextArgs.url = `https://ahmia.fi/search/?q=${encodeURIComponent(rawTarget)}`;
        } else if (!/^https?:\/\//i.test(rawTarget)) {
          const hostPart = rawTarget.split('/')[0].split(':')[0].toLowerCase();
          nextArgs.url = hostPart.endsWith('.onion') ? `http://${rawTarget}` : `https://${rawTarget}`;
        }
      }
      const resolvedAcao = name === 'browser_controle' ? String(nextArgs.acao || 'observe') : acaoMap[name];
      const payload: Record<string, unknown> = {
        ...nextArgs,
        acao: resolvedAcao,
        ...(activeTorMode ? { torMode: true } : {}),
        ...(browserProfileOverride?.profileId ? { profileId: browserProfileOverride.profileId } : {}),
        ...(browserProfileOverride?.profileMode ? { profileMode: browserProfileOverride.profileMode } : {}),
      };
      const endpoint = name === 'browser_observar' ? '/browser/frame' : '/browser/action';
      const data = await runHostBrowserWithAutoHeal(hostUrl, hostToken, endpoint, payload, activeTorMode, rtState);
      if (data.status === 'erro') {
        return { output: `Erro no navegador do hospedeiro: ${String(data.saida || data.error || 'Falha desconhecida')}` };
      }
      if (typeof data.pdf === 'string') {
        return { output: JSON.stringify({ pdfBase64Length: data.pdf.length, status: 'PDF capturado com sucesso' }) };
      }
      if ('resultado' in data) {
        return { output: JSON.stringify({ resultado: data.resultado }) };
      }
      const frame = (data.frame as Record<string, unknown> | undefined) ?? undefined;
      if (frame) {
        const summary = {
          url: frame.url,
          title: frame.title,
          torMode: Boolean(activeTorMode || frame.torMode),
          tabsCount: frame.tabsCount,
          textSnippet: String(frame.textSnippet || '').slice(0, 2200),
          elements: Array.isArray(frame.elements) ? frame.elements.slice(0, 25) : [],
        };
        return {
          output: JSON.stringify(summary),
          frame: { ...frame, mode: 'host-stream', torMode: Boolean(activeTorMode || frame.torMode) },
        };
      }
      return { output: String(data.saida ?? JSON.stringify(data)) };
    }
    if (name === 'browser_extrair_estudo') {
      const payload: Record<string, unknown> = {
        acao: 'extract_study',
        ...(activeTorMode ? { torMode: true } : {}),
        ...(browserProfileOverride?.profileId ? { profileId: browserProfileOverride.profileId } : {}),
        ...(browserProfileOverride?.profileMode ? { profileMode: browserProfileOverride.profileMode } : {}),
      };
      const data = await runHostBrowserWithAutoHeal(hostUrl, hostToken, '/browser/action', payload, activeTorMode, rtState);
      if (data.status === 'erro') {
        return { output: `Erro ao extrair conteúdo de estudo: ${String(data.saida || data.error || 'Falha desconhecida')}` };
      }
      return { output: JSON.stringify(data.study || data) };
    }
    if (name === 'ler_tela_android') {
      const r = await callHostEndpoint(hostUrl, hostToken, '/ler_tela', 'POST', {});
      return { output: JSON.stringify(r.data.conteudo ?? r.data) };
    }
    if (name === 'interagir_tela_android') {
      const r = await callHostEndpoint(hostUrl, hostToken, '/interagir_tela', 'POST', args);
      return { output: String(r.data.saida ?? JSON.stringify(r.data)) };
    }
    if (name === 'despachar_para_aba') {
      const rawTab = String(args.aba || '').trim().toLowerCase();
      const allowedTabs = new Set(['browser', 'code', 'skills', 'connectors', 'host']);
      if (!allowedTabs.has(rawTab)) {
        return { output: `Erro: aba inválida "${rawTab}". Use: browser, code, skills, connectors ou host.` };
      }
      const targetTab = rawTab as 'browser' | 'code' | 'skills' | 'connectors' | 'host';
      const instruction = String(args.ordem || '').trim();
      if (!instruction) {
        return { output: 'Erro: informe o campo "ordem" para despachar para a aba destino.' };
      }
      const autoExecute = args.executarAgora !== false;
      const switchToTab = args.abrirAba === true;
      const browserUrl =
        typeof args.urlOpcional === 'string' && args.urlOpcional.trim()
          ? args.urlOpcional.trim()
          : undefined;
      const codeFilePath =
        typeof args.arquivoOpcional === 'string' && args.arquivoOpcional.trim()
          ? args.arquivoOpcional.trim()
          : undefined;
      const codeLanguage =
        typeof args.linguagemOpcional === 'string' && args.linguagemOpcional.trim()
          ? args.linguagemOpcional.trim()
          : undefined;

      const dispatch = {
        id: crypto.randomUUID(),
        targetTab,
        instruction,
        autoExecute,
        switchToTab,
        ...(browserUrl ? { browserUrl } : {}),
        ...(codeFilePath ? { codeFilePath } : {}),
        ...(codeLanguage ? { codeLanguage } : {}),
        summary: safeSlice(instruction, 0, 140),
        createdAt: Date.now(),
      };

      // Dispatch must not wait on a best-effort host memory write.
      void updateProjectMemoryEverywhere(hostUrl, hostToken, sess, {
        addDecision: { tab: 'dashboard', summary: '[Ponte -> ' + targetTab + '] ' + safeSlice(instruction, 0, 140) },
      }).catch(() => undefined);

      return {
        output: JSON.stringify({
          ok: true,
          dispatchedTo: targetTab,
          autoExecute,
          switchToTab,
          instruction,
        }),
        tabDispatch: dispatch,
      };
    }
    if (name === 'diagnosticar_signal9') {
      if (!hostUrl) {
        return {
          output: JSON.stringify({
            status: 'offline_cached',
            offlineHint: 'Hospedeiro Termux offline no momento. Exibindo último snapshot capturado antes da queda.',
            cachedPreCrash: signal9CacheStore,
          }),
        };
      }
      try {
        const r = await callHostEndpoint(hostUrl, hostToken, '/signal9/status', 'GET', undefined, 15000);
        if (r.ok && r.data && typeof r.data === 'object') {
          if (r.data.atual && typeof r.data.atual === 'object') {
            recordSignal9SnapshotCache(r.data.atual as Record<string, unknown>);
          }
          return { output: JSON.stringify({ ...r.data, cachedPreCrash: signal9CacheStore }) };
        }
        return {
          output: JSON.stringify({
            status: 'fallback_cache',
            httpStatus: r.status,
            raw: r.data,
            cachedPreCrash: signal9CacheStore,
          }),
        };
      } catch (err) {
        return {
          output: JSON.stringify({
            status: 'offline_cached',
            error: err instanceof Error ? err.message : String(err),
            cachedPreCrash: signal9CacheStore,
          }),
        };
      }
    }
    if (name === 'blindar_contra_signal9') {
      if (!hostUrl) {
        return {
          output: 'Celular hospedeiro offline: não foi possível aplicar blindagem remota agora. Suba com bash ~/subir_tudo_a30.sh no Termux.',
        };
      }
      const limparRam = args.limpar_ram !== false;
      const r = await callHostEndpoint(
        hostUrl,
        hostToken,
        `/signal9/blindar?limpar_ram=${limparRam ? 'true' : 'false'}`,
        'POST',
        {},
        20000
      );
      if (r.ok && r.data?.estado && typeof r.data.estado === 'object') {
        recordSignal9SnapshotCache(r.data.estado as Record<string, unknown>);
      }
      return { output: JSON.stringify(r.data) };
    }
    if (name === 'gerar_imagem_chat') {
      const prompt = String(args.prompt || '').trim();
      if (!prompt) {
        return { output: 'Erro: informe o campo "prompt" descrevendo a imagem.' };
      }
      const nvidiaApiKey = (sess?.nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim();
      const rawModo = typeof args.modo === 'string' ? args.modo.trim().toLowerCase() : 'auto';
      const mode: 'auto' | 'photo' | 'vector' =
        rawModo === 'vetor' || rawModo === 'vector'
          ? 'vector'
          : rawModo === 'foto' || rawModo === 'photo'
            ? 'photo'
            : 'auto';
      try {
        const result = await generateChatImage(
          {
            hasGeminiApiKey,
            generateVisualPromptAndSvgWithGemini,
            generateSpeechWavWithGemini,
            callNvidiaChat,
            stripThinkTags,
          },
          {
            prompt,
            mode,
            style: typeof args.estilo === 'string' ? args.estilo : undefined,
            aspectRatio: typeof args.proporcao === 'string' ? args.proporcao : '1:1',
            nvidiaApiKey,
            model: activeModel || 'nvidia/nemotron-3.5-lightning-30b-a3b',
          }
        );
        return {
          output: JSON.stringify({
            ok: true,
            attachedInChat: true,
            mode: result.mode,
            provider: result.provider,
            engine: result.engineUsed,
            width: result.width,
            height: result.height,
            mime: result.mime,
            sizeBytes: result.sizeBytes,
            fileName: result.attachment.name,
            mediaUrl: result.attachment.mediaUrl,
            downloadUrl: result.attachment.downloadUrl,
            attempts: result.attempts,
          }),
          generatedAttachments: [result.attachment],
        };
      } catch (err) {
        if (err instanceof ImageGenerationError) {
          return {
            output: JSON.stringify({
              ok: false,
              mode: err.mode,
              error: err.message,
              attempts: err.attempts,
              suggestion: err.suggestion,
            }),
          };
        }
        return {
          output: JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }),
        };
      }
    }

    if (name === 'gerar_video_chat') {
      const prompt = String(args.prompt || '').trim();
      if (!prompt) {
        return { output: 'Erro: informe o campo "prompt" descrevendo o vídeo.' };
      }
      const nvidiaApiKey = (sess?.nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim();
      const { attachment, engineUsed } = await generateChatVideo(
        {
          hasGeminiApiKey,
          generateVisualPromptAndSvgWithGemini,
          generateSpeechWavWithGemini,
          callNvidiaChat,
          stripThinkTags,
        },
        {
          prompt,
          durationSeconds: typeof args.duracao_segundos === 'number' ? args.duracao_segundos : 5,
          aspectRatio: typeof args.proporcao === 'string' ? args.proporcao : '16:9',
          narrationText: typeof args.narracao_texto === 'string' ? args.narracao_texto : undefined,
          nvidiaApiKey,
          model: activeModel || 'deepseek-ai/deepseek-v4.1-flash',
        }
      );
      return {
        output: JSON.stringify({
          ok: true,
          attachedInChat: true,
          engine: engineUsed,
          fileName: attachment.name,
          mediaUrl: attachment.mediaUrl,
          downloadUrl: attachment.downloadUrl,
        }),
        generatedAttachments: [attachment],
      };
    }

    if (name === 'gerar_audio_chat') {
      const texto = String(args.texto || '').trim();
      if (!texto) {
        return { output: 'Erro: informe o campo "texto" para gerar o áudio.' };
      }
      const attachment = await generateChatAudio(
        {
          hasGeminiApiKey,
          generateVisualPromptAndSvgWithGemini,
          generateSpeechWavWithGemini,
        },
        {
          text: texto,
          voiceName: typeof args.voz === 'string' ? args.voz : 'Kore',
          style: typeof args.estilo === 'string' ? args.estilo : undefined,
          fileName: typeof args.nome_arquivo === 'string' ? args.nome_arquivo : undefined,
        }
      );
      return {
        output: JSON.stringify({
          ok: true,
          attachedInChat: true,
          fileName: attachment.name,
          mediaUrl: attachment.mediaUrl,
          downloadUrl: attachment.downloadUrl,
        }),
        generatedAttachments: [attachment],
      };
    }

    if (name === 'enviar_arquivo_chat') {
      const attachment = await attachAnyFileForChat(
        { callHostEndpoint },
        {
          filePath: typeof args.caminho_arquivo === 'string' ? args.caminho_arquivo : undefined,
          fileName: typeof args.nome_arquivo === 'string' ? args.nome_arquivo : undefined,
          contentText: typeof args.conteudo_texto === 'string' ? args.conteudo_texto : undefined,
          contentBase64: typeof args.conteudo_base64 === 'string' ? args.conteudo_base64 : undefined,
          mime: typeof args.mime === 'string' ? args.mime : undefined,
          hostUrl,
          hostToken,
        }
      );
      return {
        output: JSON.stringify({
          ok: true,
          attachedInChat: true,
          fileName: attachment.name,
          kind: attachment.kind,
          mime: attachment.mime,
          size: attachment.size,
          mediaUrl: attachment.mediaUrl,
          downloadUrl: attachment.downloadUrl,
        }),
        generatedAttachments: [attachment],
      };
    }

    if (name === 'salvar_memoria_permanente') {
      const assunto = String(args.assunto || '').trim();
      const conteudo = String(args.conteudo || '').trim();
      if (!assunto || !conteudo) {
        return { output: 'Erro: informe assunto e conteudo para salvar na memória permanente.' };
      }
      const record = upsertMemoryFact({
        category: (args.categoria as MemoryFactCategory) || 'system',
        subject: assunto,
        content: conteudo,
        importance: (args.importancia === 3 ? 3 : args.importancia === 1 ? 1 : 2) as 1 | 2 | 3,
        sourceTab: 'dashboard',
      });
      return { output: JSON.stringify({ ok: true, savedFact: record }) };
    }

    if (name === 'registrar_erro_critico') {
      const resumo = String(args.resumo_erro || '').trim();
      const causa = String(args.causa_raiz || resumo).trim();
      const regra = String(args.regra_prevencao || '').trim();
      if (!resumo || !regra) {
        return { output: 'Erro: informe resumo_erro e regra_prevencao.' };
      }
      const lesson = upsertCriticalErrorLesson({
        sourceTab: (args.aba_origem as CriticalErrorLessonRecord['sourceTab']) || 'server',
        toolName: typeof args.ferramenta === 'string' ? args.ferramenta : undefined,
        errorSummary: resumo,
        wrongAssumption: typeof args.suposicao_errada === 'string' ? args.suposicao_errada : undefined,
        rootCause: causa,
        preventionRule: regra,
        severity: (args.severidade as CriticalErrorSeverity) || 'critical',
      });
      return { output: JSON.stringify({ ok: true, recordedLesson: lesson }) };
    }

    if (name === 'consultar_memoria') {
      const consulta = String(args.consulta || '').trim();
      const aba = typeof args.aba === 'string' ? args.aba : undefined;
      const limite = typeof args.limite === 'number' ? args.limite : 8;
      const results = searchUnifiedMemory(consulta, { tab: aba, limit: limite });
      return { output: JSON.stringify(results) };
    }

    if (name === 'atualizar_dossie_contato') {
      const nome = String(args.nome || '').trim();
      if (!nome) {
        return { output: 'Erro: informe o nome do contato.' };
      }
      const dossier = upsertContactDossier({
        channel: (args.canal as 'whatsapp' | 'telegram' | 'gmail' | 'other') || 'whatsapp',
        contactKey: String(args.chave_contato || nome).trim(),
        displayName: nome,
        roleOrRelation: typeof args.relacao === 'string' ? args.relacao : undefined,
        notes: typeof args.notas === 'string' ? args.notas : undefined,
        pendingItems: typeof args.pendencias === 'string' ? args.pendencias : undefined,
        preferredTone: typeof args.tom_preferido === 'string' ? args.tom_preferido : undefined,
      });
      return { output: JSON.stringify({ ok: true, dossier }) };
    }

    if (name === 'analisar_contexto_servidor') {
      const report = await buildFullServerContextForSession(sess, hostUrl, hostToken, gmailToken);
      return { output: JSON.stringify(report) };
    }

    if (name === 'ler_logs_completos') {
      const nLines = Math.max(20, Math.min(200, Number(args.linhas) || 80));
      const filtroRaw = typeof args.filtro === 'string' ? args.filtro.trim() : '';
      let filterRx: RegExp | null = null;
      if (filtroRaw) {
        try {
          filterRx = new RegExp(filtroRaw, 'i');
        } catch {
          filterRx = null;
        }
      }
      const applyFilter = (txt: string) => {
        if (!filterRx) return txt;
        return txt
          .split(/\r?\n/)
          .filter((l) => filterRx!.test(l))
          .join('\n');
      };

      const { skills: allSkills } = await loadSkillsFromHostOrSession(hostUrl, hostToken, sess);
      const failingSkills = allSkills
        .filter((s) => {
          const out = String(s.lastRunOutput || '');
          return a30SelfHealingEngine.detectExecutionError(out, s.language).hasError;
        })
        .map((s) => ({
          name: s.name,
          language: s.language,
          validationStatus: s.validationMeta?.status || 'unverified',
          lastRunAt: s.lastRunAt,
          outputTail: applyFilter(String(s.lastRunOutput || '').slice(-1400)),
        }));

      let hostServerLog = '';
      let hostAppLog = '';
      let hostBrowserLog = '';
      if (hostUrl) {
        const readTail = async (p: string) => {
          try {
            const r = await callHostEndpoint(
              hostUrl,
              hostToken,
              '/ler_arquivo',
              'POST',
              { caminho: p, offset: 0, limite: 60000 },
              9000
            );
            const raw = typeof r.data.conteudo === 'string' ? r.data.conteudo : '';
            if (!r.ok || !raw) return '';
            const tailed = raw.split(/\r?\n/).slice(-nLines).join('\n');
            return applyFilter(tailed.trim()).slice(-4500);
          } catch {
            return '';
          }
        };
        [hostServerLog, hostAppLog, hostBrowserLog] = await Promise.all([
          readTail('~/servidor_a30.log'),
          readTail('~/a30_app.log'),
          readTail('~/a30_browser.log'),
        ]);
      }

      const recentAiErrors = aiInteractionLogs
        .filter((l) => /(erro|falha|exception|503|timeout|failed|exit)/i.test(`${l.title} ${l.aiReasoning}`))
        .slice(0, 12)
        .map((l) => ({
          tab: l.tab,
          title: l.title,
          timestamp: l.timestamp,
          summary: l.aiReasoning.slice(0, 320),
        }));

      return {
        output: JSON.stringify({
          hostOnline: Boolean(hostUrl),
          hostProfile: buildHostProfileSummary(sess),
          hostServerLog: hostServerLog || '(sem log ou offline)',
          hostAppLog: hostAppLog || '(sem log ou offline)',
          hostBrowserLog: hostBrowserLog || '(sem log ou offline)',
          failingSkillsCount: failingSkills.length,
          failingSkills,
          recentAiErrors,
        }),
      };
    }

    if (name === 'reverter_arquivo') {
      const targetPath =
        typeof args.caminho === 'string'
          ? validateHostPathSafe(args.caminho, hostHomeDir) || args.caminho
          : undefined;
      const bakId = typeof args.backup_id === 'string' ? args.backup_id.trim() : undefined;
      const restored = await restoreFileBackupToHost({
        id: bakId,
        filePath: targetPath,
        hostUrl,
        hostToken,
        callHostEndpoint,
      });
      if (restored.ok && restored.snapshot) {
        return {
          output: restored.output,
          fileUpdated: {
            path: restored.snapshot.filePath,
            content: restored.snapshot.previousContent,
            language: inferCodeLanguageFromPath(restored.snapshot.filePath),
          },
          workspaceTreeUpdated: true,
        };
      }
      return { output: restored.output };
    }

    if (name === 'github_listar_repositorios') {
      try {
        const repos = await listGithubRepos(githubSessionId, {
          query: typeof args.busca === 'string' ? args.busca : undefined,
          limit: typeof args.limite === 'number' ? args.limite : 60,
        });
        return { output: JSON.stringify({ ok: true, total: repos.length, repos }) };
      } catch (err) {
        return { output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Erro ao listar repositórios GitHub.' }) };
      }
    }

    if (name === 'github_criar_repositorio') {
      try {
        const repo = await createGithubRepo(githubSessionId, {
          name: String(args.nome || ''),
          description: typeof args.descricao === 'string' ? args.descricao : undefined,
          privateRepo: Boolean(args.privado),
          autoInit: true,
        });
        return { output: JSON.stringify({ ok: true, repo }) };
      } catch (err) {
        return { output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Erro ao criar repositório GitHub.' }) };
      }
    }

    if (name === 'github_listar_arvore_repo') {
      try {
        const tree = await listGithubTree(githubSessionId, {
          owner: String(args.owner || ''),
          repo: String(args.repo || ''),
          path: typeof args.caminho === 'string' ? args.caminho : '',
          branch: typeof args.branch === 'string' ? args.branch : undefined,
          recursive: Boolean(args.recursivo),
        });
        return { output: JSON.stringify({ ok: true, ...tree }) };
      } catch (err) {
        return { output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Erro ao listar repositório GitHub.' }) };
      }
    }

    if (name === 'github_ler_arquivo') {
      try {
        const file = await readGithubFile(githubSessionId, {
          owner: String(args.owner || ''),
          repo: String(args.repo || ''),
          path: String(args.caminho || ''),
          branch: typeof args.branch === 'string' ? args.branch : undefined,
        });
        return { output: JSON.stringify({ ok: true, file }) };
      } catch (err) {
        return { output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Erro ao ler arquivo GitHub.' }) };
      }
    }

    if (name === 'github_escrever_arquivo') {
      try {
        const res = await writeGithubFile(githubSessionId, {
          owner: String(args.owner || ''),
          repo: String(args.repo || ''),
          path: String(args.caminho || ''),
          content: String(args.conteudo ?? ''),
          message: typeof args.mensagem_commit === 'string' ? args.mensagem_commit : undefined,
          branch: typeof args.branch === 'string' ? args.branch : undefined,
        });
        return { output: JSON.stringify({ ok: true, ...res }) };
      } catch (err) {
        return { output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Erro ao escrever arquivo GitHub.' }) };
      }
    }

    if (name === 'github_criar_diretorio') {
      try {
        const res = await createGithubDirectory(githubSessionId, {
          owner: String(args.owner || ''),
          repo: String(args.repo || ''),
          dirPath: String(args.diretorio || ''),
          fileName: typeof args.arquivo_inicial === 'string' ? args.arquivo_inicial : '.gitkeep',
          initialContent: typeof args.conteudo_inicial === 'string' ? args.conteudo_inicial : '',
          branch: typeof args.branch === 'string' ? args.branch : undefined,
          message: typeof args.mensagem_commit === 'string' ? args.mensagem_commit : undefined,
        });
        return { output: JSON.stringify({ ok: true, ...res }) };
      } catch (err) {
        return { output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Erro ao criar diretório GitHub.' }) };
      }
    }

    if (name === 'github_mover_ou_renomear_caminho') {
      try {
        const res = await moveOrRenameGithubPath(githubSessionId, {
          owner: String(args.owner || ''),
          repo: String(args.repo || ''),
          fromPath: String(args.origem || ''),
          toPath: String(args.destino || ''),
          branch: typeof args.branch === 'string' ? args.branch : undefined,
          message: typeof args.mensagem_commit === 'string' ? args.mensagem_commit : undefined,
        });
        return { output: JSON.stringify({ ok: true, ...res }) };
      } catch (err) {
        return { output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Erro ao renomear/mover no GitHub.' }) };
      }
    }

    if (name === 'github_deletar_caminho') {
      try {
        const res = await deleteGithubPath(githubSessionId, {
          owner: String(args.owner || ''),
          repo: String(args.repo || ''),
          path: String(args.caminho || ''),
          branch: typeof args.branch === 'string' ? args.branch : undefined,
          message: typeof args.mensagem_commit === 'string' ? args.mensagem_commit : undefined,
        });
        return { output: JSON.stringify({ ok: true, ...res }) };
      } catch (err) {
        return { output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Erro ao excluir no GitHub.' }) };
      }
    }

    if (name === 'github_branches_e_commits') {
      try {
        const acao = String(args.acao || 'listar').trim();
        const owner = String(args.owner || '');
        const repo = String(args.repo || '');
        if (acao === 'criar_branch') {
          const created = await createGithubBranch(githubSessionId, {
            owner,
            repo,
            newBranch: String(args.branch || ''),
            fromBranch: typeof args.branch_origem === 'string' ? args.branch_origem : undefined,
          });
          return { output: JSON.stringify({ ok: true, createdBranch: created }) };
        }
        const [branches, commits] = await Promise.all([
          listGithubBranches(githubSessionId, { owner, repo }),
          listGithubCommits(githubSessionId, {
            owner,
            repo,
            branch: typeof args.branch === 'string' ? args.branch : undefined,
          }),
        ]);
        return { output: JSON.stringify({ ok: true, branches, commits }) };
      } catch (err) {
        return { output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Erro ao consultar branches/commits.' }) };
      }
    }

    if (name === 'gerenciar_agendamentos') {
      const op = String(args.operacao || 'listar').trim();
      if (op === 'listar') {
        return {
          output: JSON.stringify({
            tasks: listScheduledTasks(),
            recentAlerts: listSchedulerAlerts(10),
          }),
        };
      }
      if (op === 'criar') {
        const task = upsertScheduledTask({
          id: typeof args.id === 'string' ? args.id : undefined,
          name: String(args.nome || 'Rotina A30'),
          enabled: args.ativo !== undefined ? Boolean(args.ativo) : true,
          trigger: (args.gatilho as ScheduledTaskTrigger) || 'interval_minutes',
          intervalMinutes: typeof args.intervalo_minutos === 'number' ? args.intervalo_minutos : undefined,
          dailyTime: typeof args.horario_diario === 'string' ? args.horario_diario : undefined,
          action: (args.acao as ScheduledTaskAction) || 'watchdog_check',
          payload: String(args.payload || ''),
          notifyWhatsAppTarget:
            typeof args.notificar_whatsapp === 'string' ? args.notificar_whatsapp : undefined,
        });
        return { output: JSON.stringify({ ok: true, task }) };
      }
      if (op === 'alternar' && typeof args.id === 'string') {
        const task = toggleScheduledTask(args.id, Boolean(args.ativo ?? true));
        return { output: task ? JSON.stringify({ ok: true, task }) : 'Erro: tarefa não encontrada.' };
      }
      if (op === 'remover' && typeof args.id === 'string') {
        const ok = deleteScheduledTask(args.id);
        return { output: JSON.stringify({ ok }) };
      }
      if (op === 'executar_agora' && typeof args.id === 'string') {
        const task = await executeScheduledTaskById(args.id);
        return { output: task ? JSON.stringify({ ok: true, task }) : 'Erro: tarefa não encontrada.' };
      }
      return { output: 'Operação de agendamento inválida ou sem ID.' };
    }

    return { output: `Ferramenta desconhecida: ${name}` };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    recordCriticalErrorAuto({
      sourceTab: 'server',
      toolName: name,
      rawError: errMsg,
      argsPreview: safeSlice(JSON.stringify(args || {}), 0, 160),
    });
    return { output: `Erro ao executar ${name}: ${errMsg}` };
  }
}

async function buildFullServerContextForSession(
  sess: SessionConfig | undefined,
  hostUrlOverride?: string,
  hostTokenOverride?: string,
  gmailToken?: string
) {
  const cfg = sess ? resolveSessionEffective(sess) : {
    hostUrl: (process.env.HOST_SERVER_URL || '').trim(),
    hostToken: (process.env.HOST_AUTH_TOKEN || '').trim(),
    nvidiaApiKey: (process.env.NVIDIA_API_KEY || '').trim(),
  };
  const hostUrl = hostUrlOverride || cfg.hostUrl;
  const hostToken = hostTokenOverride || cfg.hostToken;
  const rt = sess?.id ? realtimeStates.get(sess.id) : undefined;
  const bridgeStatus = rt ? getBridgeStatusPayload(rt) : { hostWsConnected: false, hostEngine: '' };

  const [skillsRes, omniRes] = await Promise.allSettled([
    loadSkillsFromHostOrSession(hostUrl, hostToken, sess),
    getOmnichannelLiveSnapshot(
      { callHostEndpoint },
      { sessionId: sess?.id, hostUrl, hostToken, gmailToken }
    ),
  ]);

  const activeSkills = skillsRes.status === 'fulfilled' ? skillsRes.value.skills : [];
  const omni = omniRes.status === 'fulfilled' ? omniRes.value : null;

  return analyzeFullServerContext({
    hostUrl,
    hostToken,
    hostUrlMasked: hostUrl ? maskUrl(hostUrl) : 'não configurado',
    activeAuthSessions: sessions.size,
    hostWsConnected: Boolean(bridgeStatus.hostWsConnected),
    hostEngine: bridgeStatus.hostEngine || undefined,
    signal9Cache: signal9CacheStore.updatedAt > 0 ? (signal9CacheStore as unknown as Record<string, unknown>) : null,
    signal9CacheUpdatedAt: signal9CacheStore.updatedAt || undefined,
    collectionStatus: {
      skills: skillsRes.status === 'fulfilled' ? 'available' : 'unavailable',
      connectors: omniRes.status === 'fulfilled' ? 'available' : 'unavailable',
      skillsError: skillsRes.status === 'rejected' ? (skillsRes.reason instanceof Error ? skillsRes.reason.message : String(skillsRes.reason)) : undefined,
      connectorsError: omniRes.status === 'rejected' ? (omniRes.reason instanceof Error ? omniRes.reason.message : String(omniRes.reason)) : undefined,
    },
    skills: activeSkills,
    aiLogs: aiInteractionLogs,
    cacheStats: getNvidiaCacheStats(),
    geminiConfigured: hasGeminiApiKey(),
    nvidiaConfigured: Boolean(cfg.nvidiaApiKey),
    connectorsSnapshot: omni
      ? {
          whatsappState: omni.whatsapp.connected ? `conectado (${omni.whatsapp.phoneNumber || 'ativo'})` : omni.whatsapp.state,
          whatsappRulesActive: omni.whatsapp.rules.filter((r) => r.enabled).length,
          telegramState: omni.telegram.connected ? `conectado (${omni.telegram.accountName || 'ativo'})` : omni.telegram.state,
          gmailConnected: omni.gmail.connected,
          pendingApprovals: omni.pendingApprovalsCount,
          customConnectors: omni.customConnectorsCount,
          lastAutoReplyError: omni.whatsapp.lastAutoReplyError,
        }
      : null,
    callHostEndpoint,
  });
}

interface NvidiaCacheOptions {
  enabled?: boolean;
  scope?: string;
  cacheKey?: string;
  promptPreview?: string;
  ttlMs?: number;
  bypassCache?: boolean;
  sessionId?: string;
}

const NVIDIA_FALLBACK_QUEUE: string[] = [
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3.5-bolt-e4b',
  'minimaxai/minimax-m3.1-flash',
  'qwen/qwen3-coder-480b',
  'qwen/qwen3.5-397b-a17b',
  'mistralai/mistral-large-4',
  'poolside/laguna-xs-2.1',
  'moonshotai/kimi-k3.1-pro',
];

function supportsDisableThinkingServer(model: string): boolean {
  return /nemotron-3\.5|qwen|glm|minimax/i.test(model);
}

function resolveMaxImagesPerTurn(userText: string): number {
  const txt = String(userText || '').toLowerCase();
  const explicitNum = txt.match(/\b([2-9]|10)\s*(?:imagens?|fotos?|artes?|desenhos?|varia[çc][õo]es|op[çc][õo]es|vers[õo]es|exemplos|gatos?|cachorros?|cenas?)\b/);
  if (explicitNum) {
    return Math.min(6, Math.max(1, Number(explicitNum[1]) || 1));
  }
  const wordNumMap: Record<string, number> = {
    duas: 2,
    dois: 2,
    tres: 3,
    três: 3,
    quatro: 4,
    cinco: 5,
    seis: 6,
  };
  const explicitWord = txt.match(/\b(duas|dois|tr[êe]s|quatro|cinco|seis)\s+(?:imagens?|fotos?|artes?|desenhos?|varia[çc][õo]es|op[çc][õo]es|vers[õo]es|exemplos)\b/);
  if (explicitWord) {
    return wordNumMap[explicitWord[1]] || 4;
  }
  if (/\b(?:v[áa]rias|m[úu]ltiplas|algumas|mais de uma|op[çc][õo]es|varia[çc][õo]es|alternativas|imagens|fotos|vers[õo]es)\b/.test(txt)) {
    return 4;
  }
  return 1;
}

const NVIDIA_MODEL_ALIASES: Record<string, string[]> = {
  'mistralai/mistral-large-4': ['mistralai/mistral-large-4-1t-a52b'],
  'qwen/qwen3-coder-480b': ['qwen/qwen3-coder-480b-a35b-instruct'],
};

function buildOrderedFallbackCandidates(primaryModel: string): string[] {
  const normalized = sanitizeUtf16ForJson(primaryModel).trim() || 'nvidia/nemotron-3.5-lightning-30b-a3b';
  const candidates: string[] = [normalized];
  for (const alias of NVIDIA_MODEL_ALIASES[normalized] || []) {
    if (!candidates.includes(alias)) candidates.push(alias);
  }

  if (isCoarenaModel(normalized)) {
    for (const cm of COARENA_MODELS) {
      if (!candidates.includes(cm)) candidates.push(cm);
    }
  }

  const primaryIdx = NVIDIA_FALLBACK_QUEUE.indexOf(normalized);
  const orderedTail =
    primaryIdx >= 0
      ? [
          ...NVIDIA_FALLBACK_QUEUE.slice(primaryIdx + 1),
          ...NVIDIA_FALLBACK_QUEUE.slice(0, primaryIdx),
        ]
      : NVIDIA_FALLBACK_QUEUE;

  for (const m of orderedTail) {
    if (!candidates.includes(m)) candidates.push(m);
    for (const alias of NVIDIA_MODEL_ALIASES[m] || []) {
      if (!candidates.includes(alias)) candidates.push(alias);
    }
  }

  if (!isCoarenaModel(normalized) && getCoarenaApiKey()) {
    for (const cm of COARENA_MODELS) {
      if (!candidates.includes(cm)) candidates.push(cm);
    }
  }
  return candidates;
}

async function callNvidiaChat(
  apiKey: string,
  model: string,
  messages: Array<Record<string, unknown>>,
  withTools: boolean,
  temperature = 0.2,
  maxTokens = 2048,
  customTools?: Array<Record<string, unknown>>,
  cacheOpts?: NvidiaCacheOptions
): Promise<Record<string, unknown>> {
  const safeMessages = sanitizeJsonValueDeep(messages);
  const safeCustomTools = customTools ? sanitizeJsonValueDeep(customTools) : undefined;
  const gambiarraModel = parseGambiarraSelection(model);
  if (gambiarraModel) {
    if (withTools) {
      if (!apiKey && !getCoarenaApiKey()) throw new Error('GAMBIARRA_TOOL_BRIDGE_PENDING: este pedido exige ferramentas A30, mas nenhum provedor de ações está configurado.');
      const actionModel = process.env.A30_ACTION_MODEL || 'minimaxai/minimax-m3.1-flash';
      const actionResult = await callNvidiaChat(apiKey, actionModel, safeMessages, true, temperature, maxTokens, safeCustomTools, cacheOpts);
      return { ...actionResult, _requestedModel: model, _modelFallbackReason: 'Ações A30 com ferramentas usam o provedor de execução autorizado.' };
    }
    const completion = await generateGambiarraCompletion({ messages: safeMessages, requestedModel: gambiarraModel, sessionId: cacheOpts?.sessionId, scope: cacheOpts?.scope || 'general' });
    return { ...completion, _cacheHit: false, _provider: 'gambiarra' };
  }

  if (!apiKey && !getCoarenaApiKey() && !withTools) {
    const gambiarraCompletion = await generateGambiarraCompletion({
      messages: safeMessages,
      requestedModel: process.env.GAMBIARRA_DEFAULT_MODEL,
      sessionId: cacheOpts?.sessionId,
      scope: cacheOpts?.scope || 'background',
    });
    return { ...gambiarraCompletion, _cacheHit: false };
  }

  const hasMultimodalPayload = safeMessages.some((m) => Array.isArray(m.content));
  const canUseCache =
    !withTools &&
    !hasMultimodalPayload &&
    !cacheOpts?.bypassCache &&
    (cacheOpts?.enabled ?? temperature <= 0.35);

  const lastUserMsg = [...safeMessages].reverse().find((m) => m.role === 'user');
  const promptPreview = sanitizeUtf16ForJson(
    cacheOpts?.promptPreview ||
      safeSlice(extractPlainMessageText(lastUserMsg?.content).replace(/\s+/g, ' ').trim(), 0, 110)
  );

  const keyHash = canUseCache
    ? computeCacheHash(
        cacheOpts?.cacheKey
          ? { scope: cacheOpts.scope || 'custom', model, cacheKey: cacheOpts.cacheKey }
          : { scope: cacheOpts?.scope || 'general', model, temperature, messages: safeMessages }
      )
    : '';

  if (canUseCache && keyHash) {
    const cached = nvidiaResponseCache.get(keyHash);
    const now = Date.now();
    if (cached && now - cached.createdAt < cached.ttlMs) {
      cached.hits += 1;
      cached.updatedAt = now;
      cached.savedTokens += cached.estimatedTokensPerCall;
      nvidiaCacheMeta.hits += 1;
      nvidiaCacheMeta.estimatedTokensSaved += cached.estimatedTokensPerCall;
      scheduleSaveLocalCache();
      if (cacheOpts?.sessionId) {
        broadcastToSession(cacheOpts.sessionId, {
          type: 'ai_cache_updated',
          stats: getNvidiaCacheStats(),
        });
      }
      return {
        ...structuredClone(cached.response),
        _cacheHit: true,
        _cacheKey: keyHash,
        _actualModel: cached.model || model,
      };
    }
    if (cached) {
      nvidiaResponseCache.delete(keyHash);
    }
  }

  const candidateModels = buildOrderedFallbackCandidates(model);
  let lastErrorMsg = 'Falha na API NVIDIA NIM.';

  for (let idx = 0; idx < candidateModels.length; idx++) {
    const candidateModel = candidateModels[idx];
    const useCoarena = isCoarenaModel(candidateModel);
    const activeApiKey = useCoarena ? getCoarenaApiKey() : apiKey;
    const targetUrl = useCoarena ? getCoarenaChatUrl() : NVIDIA_API_URL;
    if (!activeApiKey) {
      continue;
    }
    const isPrimary = idx === 0;
    const payload: Record<string, unknown> = {
      model: candidateModel,
      messages: safeMessages,
      temperature,
      max_tokens: maxTokens,
    };
    if (withTools) {
      payload.tools =
        safeCustomTools && safeCustomTools.length > 0
          ? safeCustomTools
          : sanitizeJsonValueDeep(AGENT_TOOLS);
      payload.tool_choice = 'auto';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), isPrimary ? 35000 : 25000);
    const tryDisableThinking = !useCoarena && supportsDisableThinkingServer(candidateModel);

    const doPost = async (withDisableThinking: boolean) => {
      const reqPayload: Record<string, unknown> = { ...payload };
      if (withDisableThinking) {
        reqPayload.chat_template_kwargs = { enable_thinking: false };
      }
      return fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeApiKey}`,
        },
        body: JSON.stringify(reqPayload),
        signal: controller.signal,
      });
    };

    try {
      let resp = await doPost(tryDisableThinking);
      let text = await resp.text();
      if (
        !resp.ok &&
        tryDisableThinking &&
        (resp.status === 400 || resp.status === 422) &&
        /chat_template_kwargs|enable_thinking|extra_body|unknown|unexpected/i.test(text)
      ) {
        resp = await doPost(false);
        text = await resp.text();
      }
      if (!resp.ok) {
        lastErrorMsg = `${useCoarena ? 'Coarena' : 'NVIDIA'} API (${resp.status}) [${candidateModel}]: ${safeSlice(text, 0, 320)}`;

        const isModelOrCapacityRetryable =
          resp.status === 404 ||
          resp.status === 410 ||
          resp.status === 429 ||
          resp.status === 500 ||
          resp.status === 502 ||
          resp.status === 503 ||
          resp.status === 504 ||
          /overloaded|service temporarily|rate limit|capacity|not found|unknown model/i.test(text);

        if (isModelOrCapacityRetryable && idx < candidateModels.length - 1) {
          continue;
        }

        // If input was rejected by NVIDIA content safety screening (422), try next fallback model first
        // keeping tools enabled, or compact system prompt WITH tools preserved.
        const isSafetyScreening422 =
          resp.status === 422 && /content safety screening|input rejected/i.test(text);
        if (isSafetyScreening422 && idx < candidateModels.length - 1) {
          continue;
        }
        const firstSysLen =
          safeMessages[0]?.role === 'system' ? String(safeMessages[0]?.content || '').length : 0;
        if (isSafetyScreening422 && firstSysLen > 600) {
          const compactSystem =
            'Você é o assistente técnico do A30 Command conectado ao ambiente Android/Termux do proprietário. Obedeça diretamente em português (BR) usando as ferramentas.';
          const recentTurns = safeMessages.filter((m) => m.role !== 'system').slice(-6);
          return callNvidiaChat(
            apiKey,
            candidateModel,
            [{ role: 'system', content: compactSystem }, ...recentTurns],
            withTools,
            temperature,
            maxTokens,
            safeCustomTools,
            cacheOpts
          );
        }

        // Retry once without tools only if model explicitly rejects tool schema (400/422 non-safety)
        if (withTools && (resp.status === 400 || resp.status === 422)) {
          return callNvidiaChat(
            apiKey,
            candidateModel,
            safeMessages,
            false,
            temperature,
            maxTokens,
            undefined,
            cacheOpts
          );
        }

        throw new Error(lastErrorMsg);
      }

      const parsed = JSON.parse(text) as Record<string, unknown>;
      const actualModel = resolveActualModel({ requestedModel: candidateModel, responseModel: typeof parsed.model === 'string' ? parsed.model : undefined, providerModelHeader: resp.headers.get('x-coarena-model') });

      if (canUseCache && keyHash) {
        nvidiaCacheMeta.misses += 1;
        const usage = parsed.usage as { total_tokens?: number } | undefined;
        const estTokens = Number(
          usage?.total_tokens ||
            Math.max(120, Math.round((JSON.stringify(messages).length + text.length) / 4))
        );
        if (nvidiaResponseCache.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = nvidiaResponseCache.keys().next().value;
          if (oldestKey) nvidiaResponseCache.delete(oldestKey);
        }
        const now = Date.now();
        nvidiaResponseCache.set(keyHash, {
          keyHash,
          scope: cacheOpts?.scope || 'general',
          model: actualModel,
          promptPreview: promptPreview || 'Consulta NVIDIA NIM',
          response: structuredClone(parsed),
          hits: 0,
          savedTokens: 0,
          estimatedTokensPerCall: estTokens,
          createdAt: now,
          updatedAt: now,
          ttlMs: cacheOpts?.ttlMs || DEFAULT_CACHE_TTL_MS,
        });
        scheduleSaveLocalCache();
        if (cacheOpts?.sessionId) {
          broadcastToSession(cacheOpts.sessionId, {
            type: 'ai_cache_updated',
            stats: getNvidiaCacheStats(),
          });
        }
      }

      return {
        ...parsed,
        _cacheHit: false,
        _actualModel: actualModel,
        _requestedModel: candidateModel,
        _provider: useCoarena ? 'coarena' : 'nvidia',
        ...(resp.headers.get('x-coarena-substituted-from') ? { _modelSubstitution: { from: resp.headers.get('x-coarena-substituted-from'), to: resp.headers.get('x-coarena-substituted-to'), reason: resp.headers.get('x-coarena-substituted-reason') } } : {}),
        ...(typeof parsed.id === 'string' ? { _responseId: parsed.id } : {}),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastErrorMsg = msg;
      const isAbortOrNetwork =
        (err instanceof Error && err.name === 'AbortError') ||
        /fetch failed|econnreset|etimedout|socket|network|503|overloaded|429/i.test(msg);
      if (isAbortOrNetwork && idx < candidateModels.length - 1) {
        continue;
      }
      if (idx < candidateModels.length - 1 && /(?:NVIDIA|Coarena) API \((404|410|429|5\d\d)\)/.test(msg)) {
        continue;
      }
      throw err instanceof Error ? err : new Error(lastErrorMsg);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(lastErrorMsg);
}

async function callNvidiaChatStream(
  apiKey: string,
  model: string,
  messages: Array<Record<string, unknown>>,
  withTools: boolean,
  temperature = 0.2,
  maxTokens = 4096,
  customTools?: Array<Record<string, unknown>>,
  onDelta?: (chunk: string, modelUsed: string) => void,
  providerContext?: { sessionId?: string; scope?: string; forceGambiarra?: boolean }
): Promise<Record<string, unknown>> {
  const safeMessages = sanitizeJsonValueDeep(messages);
  const safeCustomTools = customTools ? sanitizeJsonValueDeep(customTools) : undefined;
  const gambiarraModel = parseGambiarraSelection(model);
  if (gambiarraModel) {
    const completion = await generateGambiarraCompletion({ messages: safeMessages, requestedModel: gambiarraModel, sessionId: providerContext?.sessionId, scope: providerContext?.scope || 'agent' });
    const firstChoice = (completion.choices as Array<{ message?: { content?: string } }> | undefined)?.[0];
    const answer = String(firstChoice?.message?.content || '');
    if (answer) onDelta?.(answer, String(completion._actualModel || completion.model || gambiarraModel));
    return { ...completion, _provider: 'gambiarra' };
  }

  if (!withTools && (providerContext?.forceGambiarra || (!apiKey && !getCoarenaApiKey()))) {
    const gambiarraCompletion = await generateGambiarraCompletion({
      messages: safeMessages,
      requestedModel: process.env.GAMBIARRA_DEFAULT_MODEL,
      sessionId: providerContext?.sessionId,
      scope: providerContext?.scope || 'agent',
    });
    const firstChoice = (gambiarraCompletion.choices as Array<{ message?: { content?: string } }> | undefined)?.[0];
    const answer = String(firstChoice?.message?.content || '');
    if (answer) onDelta?.(answer, String(gambiarraCompletion._actualModel || gambiarraCompletion.model || 'Gambiarra'));
    return gambiarraCompletion;
  }

  const candidateModels = buildOrderedFallbackCandidates(model);

  for (let idx = 0; idx < candidateModels.length; idx++) {
    const candidateModel = candidateModels[idx];
    const useCoarena = isCoarenaModel(candidateModel);
    const activeApiKey = useCoarena ? getCoarenaApiKey() : apiKey;
    const targetUrl = useCoarena ? getCoarenaChatUrl() : NVIDIA_API_URL;
    if (!activeApiKey) {
      continue;
    }
    const isPrimary = idx === 0;
    const payload: Record<string, unknown> = {
      model: candidateModel,
      messages: safeMessages,
      temperature,
      max_tokens: maxTokens,
      stream: true,
    };
    if (withTools) {
      payload.tools =
        safeCustomTools && safeCustomTools.length > 0
          ? safeCustomTools
          : sanitizeJsonValueDeep(AGENT_TOOLS);
      payload.tool_choice = 'auto';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), isPrimary ? 40000 : 28000);
    const tryDisableThinking = !useCoarena && supportsDisableThinkingServer(candidateModel);

    const doStreamPost = async (withDisableThinking: boolean) => {
      const reqPayload: Record<string, unknown> = { ...payload };
      if (withDisableThinking) {
        reqPayload.chat_template_kwargs = { enable_thinking: false };
      }
      return fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: `Bearer ${activeApiKey}`,
        },
        body: JSON.stringify(reqPayload),
        signal: controller.signal,
      });
    };

    try {
      let resp = await doStreamPost(tryDisableThinking);
      let prefetchedErrText = '';
      if (
        !resp.ok &&
        tryDisableThinking &&
        (resp.status === 400 || resp.status === 422)
      ) {
        prefetchedErrText = await resp.text().catch(() => '');
        if (/chat_template_kwargs|enable_thinking|extra_body|unknown|unexpected/i.test(prefetchedErrText)) {
          resp = await doStreamPost(false);
          prefetchedErrText = '';
        }
      }

      if (!resp.ok || !resp.body) {
        const errText = prefetchedErrText || (await resp.text().catch(() => ''));
        const retryable =
          resp.status === 404 ||
          resp.status === 422 ||
          resp.status === 429 ||
          resp.status >= 500 ||
          /overloaded|rate limit|capacity/i.test(errText);
        if (retryable && idx < candidateModels.length - 1) {
          continue;
        }
        return callNvidiaChat(apiKey, candidateModel, messages, withTools, temperature, maxTokens, customTools);
      }

      const providerModelHeader = resp.headers.get('x-coarena-model') || '';
      let eventModel = '';
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = '';
      let rawContent = '';
      let reasoningTrace = '';
      let inThinkBlock = false;
      let usageObj: Record<string, unknown> | undefined;
      const toolMap = new Map<number, { id: string; type: 'function'; function: { name: string; arguments: string } }>();

      const emitVisibleText = (rawPiece: string) => {
        if (!rawPiece || !onDelta) return;
        let cur = rawPiece;
        let visible = '';
        while (cur.length > 0) {
          if (!inThinkBlock) {
            const openIdx = cur.search(/<(?:think|reasoning|thought)>/i);
            if (openIdx === -1) {
              visible += cur;
              break;
            }
            visible += cur.slice(0, openIdx);
            const tagEnd = cur.indexOf('>', openIdx);
            cur = tagEnd >= 0 ? cur.slice(tagEnd + 1) : '';
            inThinkBlock = true;
          } else {
            const closeMatch = cur.match(/<\/(?:think|reasoning|thought)>/i);
            if (!closeMatch || closeMatch.index === undefined) {
              break;
            }
            cur = cur.slice(closeMatch.index + closeMatch[0].length);
            inThinkBlock = false;
          }
        }
        if (visible && toolMap.size === 0) {
          onDelta(visible, resolveActualModel({ requestedModel: candidateModel, providerModelHeader, eventModel }));
        }
      };

      const handleDataLine = (dataStr: string) => {
        if (!dataStr || dataStr === '[DONE]') return;
        try {
          const evt = JSON.parse(dataStr) as {
            model?: string;
            usage?: Record<string, unknown>;
            choices?: Array<{
              delta?: {
                content?: string | null;
                reasoning_content?: string | null;
                tool_calls?: Array<{
                  index?: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
          };
          if (typeof evt.model === 'string' && evt.model.trim()) eventModel = evt.model.trim();
          if (evt.usage) usageObj = evt.usage;
          const delta = evt.choices?.[0]?.delta;
          if (!delta) return;
          if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
            reasoningTrace += delta.reasoning_content;
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const tIdx = Number(tc.index ?? 0);
              const existing = toolMap.get(tIdx) || {
                id: tc.id || `call_${crypto.randomBytes(4).toString('hex')}`,
                type: 'function' as const,
                function: { name: '', arguments: '' },
              };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.function.name += tc.function.name;
              if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
              toolMap.set(tIdx, existing);
            }
          }
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            rawContent += delta.content;
            emitVisibleText(delta.content);
          }
        } catch {
          // ignore malformed SSE chunk
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          if (sseBuf.trim()) {
            for (const line of sseBuf.split(/\r?\n/)) {
              if (line.startsWith('data: ')) handleDataLine(line.slice(6).trim());
            }
          }
          break;
        }
        sseBuf += decoder.decode(value, { stream: true });
        const lines = sseBuf.split(/\r?\n/);
        sseBuf = lines.pop() ?? '';
        for (const line of lines) {
          const cleanLine = line.replace(/\r$/, '');
          if (cleanLine.startsWith('data: ')) {
            handleDataLine(cleanLine.slice(6).trim());
          }
        }
      }

      const assembledTools = Array.from(toolMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, v]) => v);

      return {
        choices: [
          {
            message: {
              role: 'assistant',
              content: rawContent,
              ...(reasoningTrace ? { reasoning_content: reasoningTrace } : {}),
              ...(assembledTools.length > 0 ? { tool_calls: assembledTools } : {}),
            },
          },
        ],
        ...(usageObj ? { usage: usageObj } : {}),
        _cacheHit: false,
        _actualModel: resolveActualModel({ requestedModel: candidateModel, providerModelHeader, eventModel }),
        _requestedModel: candidateModel,
        _provider: useCoarena ? 'coarena' : 'nvidia',
      };
    } catch {
      if (idx < candidateModels.length - 1) {
        continue;
      }
      return callNvidiaChat(apiKey, model, messages, withTools, temperature, maxTokens, customTools);
    } finally {
      clearTimeout(timer);
    }
  }

  return callNvidiaChat(apiKey, model, messages, withTools, temperature, maxTokens, customTools);
}

function stripThinkTags(text: string): string {
  let out = String(text || '');
  out = out.replace(/<(?:think|reasoning|thought)>[\s\S]*?<\/(?:think|reasoning|thought)>/gi, '');
  if (/<(?:think|reasoning|thought)>/i.test(out)) {
    out = out.replace(/<(?:think|reasoning|thought)>[\s\S]*/gi, '');
  }
  return out.trim();
}

export function looksPredominantlyEnglish(text: string): boolean {
  const withoutCode = String(text || '').replace(/```[\s\S]*?```/g, ' ').trim();
  if (withoutCode.length < 40) return false;
  const enHits =
    withoutCode.match(
      /\b(?:the|this|that|need to|let me|i will|i can|i have|already|however|given the|you can|should|would|could|first,|next,|here is|let's|based on|available at|attempt)\b/gi
    )?.length || 0;
  const ptHits =
    withoutCode.match(
      /\b(?:não|para|com|você|está|arquivo|página|código|sessão|execução|erro|usar|criar|abrir|dados|próximos|passos|aqui|feito|concluído|sucesso|porém|mas|também|entre|sobre|como|deseja|gostaria)\b|[ãõáéíóúâêôç]/gi
    )?.length || 0;
  return enHits >= 3 && ptHits <= 1;
}

async function ensurePortugueseAgentText(
  rawCandidate: string,
  apiKey: string,
  model: string,
  messagesSoFar: Array<Record<string, unknown>>
): Promise<string> {
  const cleaned = stripThinkTags(rawCandidate);
  if (!cleaned) {
    const textSafeHistory = messagesSoFar.map((m) =>
      Array.isArray(m.content)
        ? { ...m, content: extractPlainMessageText(m.content) }
        : m
    );
    const recoveryResp = await callNvidiaChat(
      apiKey,
      model,
      [
        ...textSafeHistory,
        {
          role: 'user',
          content:
            'Escreva agora sua resposta final ao usuário EXCLUSIVAMENTE em Português do Brasil (PT-BR), clara e objetiva, resumindo apenas o que foi realmente feito com as ferramentas (sem pensar em inglês).',
        },
      ],
      false,
      0.15,
      2048
    );
    const recChoice = recoveryResp.choices as Array<{ message?: Record<string, unknown> }> | undefined;
    const recContent = stripThinkTags(String(recChoice?.[0]?.message?.content || ''));
    if (recContent && !looksPredominantlyEnglish(recContent)) {
      return recContent;
    }
    if (!recContent) {
      return '';
    }
    return ensurePortugueseAgentText(recContent, apiKey, model, []);
  }

  if (!looksPredominantlyEnglish(cleaned)) {
    return cleaned;
  }

  try {
    const trResp = await callNvidiaChat(
      apiKey,
      model,
      [
        {
          role: 'system',
          content:
            'Traduza e adapte o texto abaixo para Português do Brasil (PT-BR) natural e técnico. Remova qualquer monólogo interno tipo "Let me..." e mantenha intactos caminhos de arquivos, URLs, blocos de código e tags [PROXIMOS_PASSOS]...[/PROXIMOS_PASSOS]. Responda APENAS com o texto final em português.',
        },
        { role: 'user', content: cleaned },
      ],
      false,
      0.1,
      2048
    );
    const trChoices = trResp.choices as Array<{ message?: Record<string, unknown> }> | undefined;
    const translated = stripThinkTags(String(trChoices?.[0]?.message?.content || ''));
    return translated || cleaned;
  } catch {
    return cleaned;
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));
  installServerNervousSystem(app);
  app.use(attachSession);

  mcpEngine.registerTool(
    {
      name: 'a30_connectors_snapshot',
      description: 'Consulta o estado atual dos conectores pessoais do A30 (WhatsApp e Telegram), incluindo conversas/mensagens recentes e fila de aprovações. Somente leitura; não envia mensagens nem altera configurações.',
      inputSchema: { type: 'object', properties: { sessionId: { type: 'string', description: 'ID de uma sessão A30 ativa; opcional, usa a sessão mais recente quando omitido.' } } },
    },
    async (args) => {
      const requestedId = String(args.sessionId || '').trim();
      const activeSession = requestedId
        ? sessions.get(requestedId)
        : Array.from(sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (!activeSession) return { available: false, error: 'Nenhuma sessão A30 ativa para consultar os conectores.' };
      const effective = resolveSessionEffective(activeSession);
      return getOmnichannelLiveSnapshot(
        { callHostEndpoint },
        { sessionId: activeSession.id, hostUrl: effective.hostUrl, hostToken: effective.hostToken }
      );
    }
  );

  // Local-only, read-only MCP bridge: Gambiarra can query A30 context without gaining write access.
  app.post('/api/mcp/gambiarra', async (req, res) => {
    const remoteAddress = String(req.socket.remoteAddress || '').toLowerCase();
    const isLoopback = remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
    if (!isLoopback) {
      res.status(403).json({ jsonrpc: '2.0', id: req.body?.id ?? null, error: { code: -32003, message: 'O bridge MCP do A30 aceita somente conexões locais.' } });
      return;
    }
    const payload = req.body as { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
    if (!payload || typeof payload !== 'object' || payload.jsonrpc !== '2.0' || typeof payload.method !== 'string') {
      res.status(400).json({ jsonrpc: '2.0', id: payload?.id ?? null, error: { code: -32600, message: 'Requisição JSON-RPC inválida.' } });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await mcpEngine.handleGambiarraBridgeRpc(payload));
    } catch (err) {
      res.status(500).json({ jsonrpc: '2.0', id: payload.id ?? null, error: { code: -32603, message: err instanceof Error ? err.message : 'Erro interno no bridge MCP A30.' } });
    }
  });


  // Private OpenAI-compatible gateway: exposes the live GambiarraFree catalog to OpenCode.
  const authorizeOpenCodeGambiarra = (req: Request, res: Response): boolean => {
    if (isOpenCodeGambiarraAuthorized(req.headers.authorization)) return true;
    res.status(401).json({ error: { message: 'Credencial interna do gateway A30 inválida.', type: 'authentication_error' } });
    return false;
  };

  const handleOpenCodeGambiarraModels = async (req: Request, res: Response) => {
    if (!authorizeOpenCodeGambiarra(req, res)) return;
    try {
      const models = await getGambiarraModels();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        object: 'list',
        data: models.filter((model) => model.enabled && model.status === 'active').map((model) => ({
          id: model.providerID + '/' + model.id,
          object: 'model',
          created: 0,
          owned_by: model.providerID,
        })),
      });
    } catch (error) {
      res.status(503).json({ error: { message: error instanceof Error ? error.message : 'Catálogo Gambiarra indisponível.', type: 'server_error' } });
    }
  };

  const handleOpenCodeGambiarraCompletion = async (req: Request, res: Response, forcedSessionId?: string) => {
    if (!authorizeOpenCodeGambiarra(req, res)) return;
    const body = (req.body || {}) as {
      model?: unknown;
      messages?: Array<{ role?: unknown; content?: unknown }>;
      user?: unknown;
      stream?: unknown;
    };
    try {
      const rawModel = String(body.model || '').replace(/^a30-gambiarra\//, '');
      const catalog = await getGambiarraModels();
      const selected = catalog.find((model) => (model.providerID + '/' + model.id) === rawModel && model.enabled && model.status === 'active');
      if (!selected) {
        res.status(400).json({ error: { message: 'Modelo Gambiarra não disponível: ' + rawModel, type: 'invalid_request_error' } });
        return;
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const transcript = messages.map((message) => {
        const role = String(message.role || 'user').toUpperCase().slice(0, 24);
        const content = typeof message.content === 'string'
          ? message.content
          : Array.isArray(message.content)
            ? message.content.filter((part: any) => part && part.type === 'text').map((part: any) => String(part.text || '')).join('\n')
            : '';
        return content ? '[' + role + ']\n' + content : '';
      }).filter(Boolean).join('\n\n');
      if (!transcript.trim()) {
        res.status(400).json({ error: { message: 'A solicitação não contém mensagens textuais.', type: 'invalid_request_error' } });
        return;
      }
      const sessionIdentity = forcedSessionId || crypto.createHash('sha256')
        .update(typeof body.user === 'string' ? body.user : transcript.slice(0, 4000))
        .digest('hex').slice(0, 48);
      const workspaceRoot = getOpenCodeWorkspaceRoot(sessionIdentity, 'OpenCode');
      const projectsBefore = inventoryWorkspace(workspaceRoot);
      const engineeringState = loadEngineeringState(workspaceRoot, sessionIdentity);
      const latestUserMessage = [...messages].reverse().find((message) => String(message.role || '').toLowerCase() === 'user');
      const latestUserPrompt = typeof latestUserMessage?.content === 'string'
        ? latestUserMessage.content
        : Array.isArray(latestUserMessage?.content)
          ? latestUserMessage.content.filter((part: any) => part && part.type === 'text').map((part: any) => String(part.text || '')).join('\n')
          : transcript.slice(-3000);
      const engineering = buildSoftwareEngineeringContext({
        root: workspaceRoot,
        sessionId: sessionIdentity,
        prompt: latestUserPrompt,
        state: engineeringState,
        projects: projectsBefore,
      });
      saveEngineeringState(workspaceRoot, engineering.state);
      const instructions = [
        'INTEGRAÇÃO OPENCODE + GAMBIARRAFREE:',
        'Use o agente Build e as ferramentas nativas do OpenCode. OpenCode permanece responsável por planejamento, orquestração de agentes, execução de ferramentas, implementação e verificação.',
        'Workspace compartilhado com OpenCode, Explorer e editor: ' + workspaceRoot,
        'A30 fornece somente o contexto autoritativo do projeto ativo e o limite do workspace. Para uma melhoria do projeto existente, não crie uma pasta irmã nem duplique a aplicação.',
        'Preserve o histórico e as instruções da conversa abaixo. Relate os caminhos reais e somente as verificações que realmente executou.',
        engineering.context,
      ].join('\n\n');
      const prompt = instructions + '\n\n' + transcript.slice(-Math.max(0, 11_500 - instructions.length));
      const policy = classifyRequestedOperationText(prompt);
      if (policy.blocked) {
        res.status(403).json({ error: { message: '[PolicyGate] ' + policy.reason, type: 'policy_error' } });
        return;
      }
      const result = await runGambiarraPrompt({
        a30SessionId: sessionIdentity,
        text: prompt,
        model: selected.providerID + '/' + selected.id,
        title: 'OpenCode - ' + selected.name,
        agent: 'build',
        scope: 'opencode',
        workspaceRoot,
      });
      const projectsAfter = inventoryWorkspace(workspaceRoot);
      const completedState = finalizeEngineeringState({
        state: engineering.state,
        prompt: latestUserPrompt,
        projectsBefore,
        projectsAfter,
      });
      saveEngineeringState(workspaceRoot, completedState);
      const completionId = 'chatcmpl-a30-' + crypto.randomUUID();
      const created = Math.floor(Date.now() / 1000);
      const responseBody = {
        id: completionId,
        object: 'chat.completion',
        created,
        model: rawModel,
        choices: [{ index: 0, message: { role: 'assistant', content: result.text }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      };
      if (body.stream === true) {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.write('data: ' + JSON.stringify({ id: completionId, object: 'chat.completion.chunk', created, model: rawModel, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] }) + '\n\n');
        const chunks = result.text.match(/[\s\S]{1,700}/g) || [];
        for (const chunk of chunks) {
          if (res.writableEnded) break;
          res.write('data: ' + JSON.stringify({ id: completionId, object: 'chat.completion.chunk', created, model: rawModel, choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }] }) + '\n\n');
        }
        res.write('data: ' + JSON.stringify({ id: completionId, object: 'chat.completion.chunk', created, model: rawModel, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.json(responseBody);
    } catch (error) {
      res.status(502).json({ error: { message: error instanceof Error ? error.message : 'Falha ao executar modelo pelo GambiarraFree.', type: 'server_error' } });
    }
  };

  app.get('/api/opencode-gambiarra/:sessionId/v1/models', handleOpenCodeGambiarraModels);
  app.post('/api/opencode-gambiarra/:sessionId/v1/chat/completions', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId || '').slice(0, 128);
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) {
      res.status(400).json({ error: { message: 'Identificador de workspace inválido.', type: 'invalid_request_error' } });
      return;
    }
    void handleOpenCodeGambiarraCompletion(req, res, sessionId);
  });

  app.get('/api/opencode-gambiarra/v1/models', async (req: Request, res: Response) => {
    if (!authorizeOpenCodeGambiarra(req, res)) return;
    try {
      const models = await getGambiarraModels();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        object: 'list',
        data: models.filter((model) => model.enabled && model.status === 'active').map((model) => ({
          id: model.providerID + '/' + model.id,
          object: 'model',
          created: 0,
          owned_by: model.providerID,
        })),
      });
    } catch (error) {
      res.status(503).json({ error: { message: error instanceof Error ? error.message : 'Catálogo Gambiarra indisponível.', type: 'server_error' } });
    }
  });

  app.post('/api/opencode-gambiarra/v1/chat/completions', async (req: Request, res: Response) => {
    if (!authorizeOpenCodeGambiarra(req, res)) return;
    const body = (req.body || {}) as {
      model?: unknown;
      messages?: Array<{ role?: unknown; content?: unknown }>;
      user?: unknown;
      stream?: unknown;
    };
    try {
      const rawModel = String(body.model || '').replace(/^a30-gambiarra\//, '');
      const catalog = await getGambiarraModels();
      const selected = catalog.find((model) => (model.providerID + '/' + model.id) === rawModel && model.enabled && model.status === 'active');
      if (!selected) {
        res.status(400).json({ error: { message: 'Modelo Gambiarra não disponível: ' + rawModel, type: 'invalid_request_error' } });
        return;
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const transcript = messages.map((message) => {
        const role = String(message.role || 'user').toUpperCase().slice(0, 24);
        const content = typeof message.content === 'string'
          ? message.content
          : Array.isArray(message.content)
            ? message.content.filter((part: any) => part && part.type === 'text').map((part: any) => String(part.text || '')).join('\n')
            : '';
        return content ? '[' + role + ']\n' + content : '';
      }).filter(Boolean).join('\n\n');
      if (!transcript.trim()) {
        res.status(400).json({ error: { message: 'A solicitação não contém mensagens textuais.', type: 'invalid_request_error' } });
        return;
      }
      const workspaceRoot = path.join(os.homedir(), 'Documents', 'A30-OpenCode-Workspaces');
      const instructions = [
        'INTEGRAÇÃO OPENCODE + GAMBIARRAFREE:',
        'Você é o agente Build de programação do A30. Execute operações reais de leitura, escrita e shell usando as ferramentas nativas do agente Build.',
        'Workspace compartilhado com OpenCode: ' + workspaceRoot,
        'Crie e edite arquivos nesse workspace; não altere a instalação do A30 nem a pasta GambiarraFree.',
        'Preserve o histórico e as instruções da conversa abaixo. Informe os caminhos reais dos arquivos criados e os testes executados.',
      ].join('\n\n');
      const prompt = instructions + '\n\n' + transcript.slice(-Math.max(0, 11_500 - instructions.length));
      const policy = classifyRequestedOperationText(prompt);
      if (policy.blocked) {
        res.status(403).json({ error: { message: '[PolicyGate] ' + policy.reason, type: 'policy_error' } });
        return;
      }
      const firstSystem = messages.find((message) => String(message.role || '').toLowerCase() === 'system')?.content;
      const firstUser = messages.find((message) => String(message.role || '').toLowerCase() === 'user')?.content;
      const identitySource = typeof body.user === 'string' && body.user.trim()
        ? body.user
        : String(firstSystem || '') + '\n' + String(firstUser || '');
      const sessionIdentity = crypto.createHash('sha256').update(identitySource).digest('hex').slice(0, 48);
      const result = await runGambiarraPrompt({
        a30SessionId: sessionIdentity,
        text: prompt,
        model: selected.providerID + '/' + selected.id,
        title: 'OpenCode - ' + selected.name,
        agent: 'build',
        scope: 'opencode',
        workspaceRoot,
      });
      const completionId = 'chatcmpl-a30-' + crypto.randomUUID();
      const created = Math.floor(Date.now() / 1000);
      const responseBody = {
        id: completionId,
        object: 'chat.completion',
        created,
        model: rawModel,
        choices: [{ index: 0, message: { role: 'assistant', content: result.text }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      };
      if (body.stream === true) {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.write('data: ' + JSON.stringify({ id: completionId, object: 'chat.completion.chunk', created, model: rawModel, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] }) + '\n\n');
        const chunks = result.text.match(/[\s\S]{1,700}/g) || [];
        for (const chunk of chunks) {
          if (res.writableEnded) break;
          res.write('data: ' + JSON.stringify({ id: completionId, object: 'chat.completion.chunk', created, model: rawModel, choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }] }) + '\n\n');
        }
        res.write('data: ' + JSON.stringify({ id: completionId, object: 'chat.completion.chunk', created, model: rawModel, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.json(responseBody);
    } catch (error) {
      res.status(502).json({ error: { message: error instanceof Error ? error.message : 'Falha ao executar modelo pelo GambiarraFree.', type: 'server_error' } });
    }
  });

  // OpenCode is an additional coding engine for Code Studio only; Gambiarra routes remain unchanged.
  app.get('/api/opencode/status', async (req: AuthenticatedRequest, res) => {
    if (!req.sessionConfig) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de acessar o OpenCode.' });
      return;
    }
    const sessionId = String(req.query.sessionId || '').slice(0, 128);
    const projectName = String(req.query.projectName || 'Projeto').slice(0, 90);
    if (!sessionId) return res.status(400).json({ ok: false, error: 'Identificador da sessão A30 obrigatório.' });
    const status = await getOpenCodeStatus(sessionId, projectName);
    res.status(status.available ? 200 : 503).json({ ok: status.available, status, uiAccessToken: getOpenCodeUiAccessToken(), uiPort: OPEN_CODE_UI_PORT });
  });

  const getOpenCodeWorkspaceInput = (body: any) => ({
    a30SessionId: String(body?.a30SessionId || '').slice(0, 128),
    projectName: String(body?.projectName || 'Projeto').slice(0, 90),
  });
  app.post('/api/opencode/workspace/list', (req: AuthenticatedRequest, res) => {
    try {
      if (!req.sessionConfig) return res.status(401).json({ error: 'Sessão A30 não autenticada.' });
      const input = getOpenCodeWorkspaceInput(req.body);
      if (!input.a30SessionId) return res.status(400).json({ error: 'Sessão A30 obrigatória.' });
      return res.json(listOpenCodeWorkspaceFiles({ ...input, directory: String(req.body?.directory || ''), depth: Number(req.body?.depth) || 4 }));
    } catch (error) {
      return res.status(400).json({ error: error instanceof Error ? error.message : 'Falha ao listar workspace OpenCode.' });
    }
  });
  app.post('/api/opencode/workspace/read', (req: AuthenticatedRequest, res) => {
    try {
      if (!req.sessionConfig) return res.status(401).json({ error: 'Sessão A30 não autenticada.' });
      const input = getOpenCodeWorkspaceInput(req.body);
      if (!input.a30SessionId || !req.body?.filePath) return res.status(400).json({ error: 'Sessão e arquivo obrigatórios.' });
      return res.json(readOpenCodeWorkspaceFile({ ...input, filePath: String(req.body.filePath) }));
    } catch (error) {
      return res.status(400).json({ error: error instanceof Error ? error.message : 'Falha ao ler arquivo OpenCode.' });
    }
  });
  app.post('/api/opencode/workspace/write', (req: AuthenticatedRequest, res) => {
    try {
      if (!req.sessionConfig) return res.status(401).json({ error: 'Sessão A30 não autenticada.' });
      const input = getOpenCodeWorkspaceInput(req.body);
      if (!input.a30SessionId || !req.body?.filePath || typeof req.body?.content !== 'string') return res.status(400).json({ error: 'Sessão, arquivo e conteúdo obrigatórios.' });
      return res.json(writeOpenCodeWorkspaceFile({ ...input, filePath: String(req.body.filePath), content: req.body.content }));
    } catch (error) {
      return res.status(400).json({ error: error instanceof Error ? error.message : 'Falha ao salvar arquivo OpenCode.' });
    }
  });
  app.post('/api/opencode/workspace/mkdir', (req: AuthenticatedRequest, res) => {
    try {
      if (!req.sessionConfig) return res.status(401).json({ error: 'Sessão A30 não autenticada.' });
      const input = getOpenCodeWorkspaceInput(req.body);
      if (!input.a30SessionId || !req.body?.directory) return res.status(400).json({ error: 'Sessão e pasta obrigatórias.' });
      return res.json(createOpenCodeWorkspaceDirectory({ ...input, directory: String(req.body.directory) }));
    } catch (error) {
      return res.status(400).json({ error: error instanceof Error ? error.message : 'Falha ao criar pasta OpenCode.' });
    }
  });

  app.post('/api/opencode/prompt', async (req: AuthenticatedRequest, res) => {
    if (!req.sessionConfig) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de executar o OpenCode.' });
      return;
    }
    const body = (req.body || {}) as {
      a30SessionId?: unknown; prompt?: unknown; projectName?: unknown; language?: unknown;
      currentFile?: unknown; currentCode?: unknown; projectGoal?: unknown;
    };
    if (typeof body.prompt !== 'string' || !body.prompt.trim()) {
      res.status(400).json({ ok: false, error: 'Informe a tarefa de desenvolvimento.' });
      return;
    }
    try {
      const result = await runOpenCodePrompt({
        a30SessionId: typeof body.a30SessionId === 'string' ? body.a30SessionId.slice(0, 128) : req.sessionConfig.id,
        prompt: body.prompt,
        projectName: typeof body.projectName === 'string' ? body.projectName : undefined,
        language: typeof body.language === 'string' ? body.language : undefined,
        currentFile: typeof body.currentFile === 'string' ? body.currentFile : undefined,
        currentCode: typeof body.currentCode === 'string' ? body.currentCode : undefined,
        projectGoal: typeof body.projectGoal === 'string' ? body.projectGoal : undefined,
      });
      res.json({ ok: true, result });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Falha na execução do OpenCode.' });
    }
  });

  // GambiarraFree runtime bridge: authenticated through the active A30 session.
  app.get('/api/gambiarra/status', async (req: AuthenticatedRequest, res) => {
    if (!req.sessionConfig) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de acessar o Gambiarra.' });
      return;
    }
    try {
      const status = await getGambiarraRuntimeStatus();
      res.json({ ok: true, status: { ...status, cliPath: undefined } });
    } catch (err) {
      res.status(503).json({ ok: false, error: err instanceof Error ? err.message : 'Gambiarra indisponível.' });
    }
  });

  app.get('/api/gambiarra/agents', async (req: AuthenticatedRequest, res) => {
    if (!req.sessionConfig) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de acessar os agentes.' });
      return;
    }
    try {
      res.json({ ok: true, agents: await getGambiarraAgents() });
    } catch (err) {
      res.status(503).json({ ok: false, error: err instanceof Error ? err.message : 'Não foi possível listar os agentes do Gambiarra.' });
    }
  });

  app.get('/api/gambiarra/models', async (req: AuthenticatedRequest, res) => {
    if (!req.sessionConfig) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de acessar os modelos.' });
      return;
    }
    try {
      res.json({ ok: true, models: await getGambiarraModels() });
    } catch (err) {
      res.status(503).json({ ok: false, error: err instanceof Error ? err.message : 'Não foi possível listar os modelos do Gambiarra.' });
    }
  });

  app.post('/api/gambiarra/prompt', async (req: AuthenticatedRequest, res) => {
    if (!req.sessionConfig) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de executar o Gambiarra.' });
      return;
    }
    const body = (req.body || {}) as { text?: unknown; model?: unknown; title?: unknown; agent?: unknown; scope?: unknown };
    if (typeof body.text !== 'string' || !body.text.trim()) {
      res.status(400).json({ ok: false, error: 'Informe o texto da solicitação.' });
      return;
    }
    try {
      const selectedAgent = typeof body.agent === 'string' ? body.agent : 'plan';
      const availableAgents = await getGambiarraAgents();
      if (!availableAgents.some((agent) => agent.id === selectedAgent)) {
        res.status(400).json({ ok: false, error: 'Agente Gambiarra inválido ou indisponível.' });
        return;
      }
      const result = await runGambiarraPrompt({
        a30SessionId: req.sessionConfig.id,
        text: body.text,
        model: typeof body.model === 'string' ? body.model : undefined,
        title: typeof body.title === 'string' ? body.title : undefined,
        agent: typeof body.agent === 'string' ? body.agent : 'plan',
        scope: typeof body.scope === 'string' ? body.scope : 'code-workbench',
      });
      res.json({ ok: true, result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Falha na execução do Gambiarra.';
      res.status(message.startsWith('POLICY_BLOCKED:') ? 403 : 502).json({ ok: false, error: message });
    }
  });

  registerGithubOAuthAndApiRoutes(app);

  // Parse uploaded files (images, prints, PDF, DOCX/XLSX/PPTX, ZIP, SQLite, text, audio, binary)
  app.post('/api/ai/parse-attachment', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as {
      name?: string;
      mime?: string;
      size?: number;
      base64?: string;
    };
    if (!body.base64 || typeof body.base64 !== 'string') {
      res.status(400).json({ error: 'Conteúdo do arquivo não enviado.' });
      return;
    }
    try {
      const attachment = await parseUploadedAttachment({
        name: String(body.name || 'arquivo'),
        mime: typeof body.mime === 'string' ? body.mime : undefined,
        size: typeof body.size === 'number' ? body.size : undefined,
        base64: body.base64,
        hostUrl: cfg.hostUrl,
        hostToken: cfg.hostToken,
        callHostEndpoint,
        storeMediaBuffer: (opts) => storeBufferInChatMedia(opts),
        transcribeAudioWithGemini: hasGeminiApiKey() ? transcribeAudioWithGemini : undefined,
        analyzeMediaWithGemini: hasGeminiApiKey() ? analyzeMediaWithGemini : undefined,
      });
      res.json({ ok: true, attachment });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Falha ao processar arquivo anexo.',
      });
    }
  });

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  registerCodeGraphRoutes(app);
  registerEngineeringRoutes(app);

  // Local NVIDIA AI Cache stats & clear
  app.get('/api/ai/cache', (_req, res) => {
    res.json({ stats: getNvidiaCacheStats() });
  });

  app.post('/api/ai/cache/clear', (req: AuthenticatedRequest, res) => {
    const stats = clearNvidiaCache();
    if (req.sessionConfig?.id) {
      broadcastToSession(req.sessionConfig.id, { type: 'ai_cache_updated', stats });
    }
    res.json({ ok: true, stats });
  });

  // AI Interaction & Skill Automation Logs
  app.get('/api/ai/logs', (req, res) => {
    const tab = typeof req.query.tab === 'string' ? req.query.tab.trim() : '';
    const limit = Math.min(Math.max(Number(req.query.limit || 60), 1), MAX_AI_LOGS);
    const filtered = tab && tab !== 'all'
      ? aiInteractionLogs.filter((l) => l.tab === tab || (tab === 'skills_and_code' && (l.actionType === 'skill_created' || l.actionType === 'skill_executed' || l.actionType === 'code_generated')))
      : aiInteractionLogs;
    res.json({ logs: filtered.slice(0, limit) });
  });

  app.post('/api/ai/logs/clear', (req: AuthenticatedRequest, res) => {
    aiInteractionLogs = [];
    scheduleSaveLocalLogs();
    if (req.sessionConfig?.id) {
      broadcastToSession(req.sessionConfig.id, { type: 'ai_log_added', logs: [] });
    }
    res.json({ ok: true, logs: [] });
  });

  // Session configuration & status (auto-provisions persistent HttpOnly session cookie + WS token)
  app.get('/api/session/status', (req: AuthenticatedRequest, res) => {
    let sess = req.sessionConfig;
    if (!sess) {
      const mintedToken = crypto.randomBytes(24).toString('hex');
      sess = {
        id: mintedToken,
        hostUrl: '',
        hostToken: '',
        nvidiaApiKey: '',
        vncUrl: '',
        updatedAt: Date.now(),
      };
      sessions.set(mintedToken, sess);
      req.sessionConfig = sess;
      scheduleSaveSessions();
    }
    setSessionCookie(req, res, sess.id);
    const cfg = resolveEffectiveConfig(req);
    if (cfg.hostUrl) {
      ensureHostWsBridge(sess.id, sess);
    }
    res.json({
      sessionToken: sess.id,
      authenticated: Boolean(sess),
      sessionTokenPresent: true,
      hostConfigured: Boolean(cfg.hostUrl),
      hostUrlMasked: maskUrl(cfg.hostUrl),
      hasHostToken: Boolean(cfg.hostToken),
      hasNvidiaKey: Boolean(cfg.nvidiaApiKey || getCoarenaApiKey()),
      hasCoarenaKey: Boolean(sess.coarenaApiKey || getEnvCoarenaApiKey()),
      hasGeminiKey: hasGeminiApiKey(),
      envNvidiaConfigured: Boolean((process.env.NVIDIA_API_KEY || '').trim()),
      envCoarenaConfigured: Boolean(getEnvCoarenaApiKey()),
      envHostConfigured: Boolean((process.env.HOST_SERVER_URL || '').trim()),
      vncUrl: cfg.vncUrl,
      torMode: Boolean(sess.torMode),
    });
  });

  app.get('/api/gemini-live/voices', async (req: AuthenticatedRequest, res) => {
    if (!req.sessionConfig) {
      res.status(401).json({ error: 'Sessão não autenticada.' });
      return;
    }
    if (!hasGeminiApiKey()) {
      res.status(400).json({
        error:
          'GEMINI_API_KEY não configurada no servidor. Configure sua chave no painel Settings > Secrets do AI Studio.',
        hasGeminiKey: false,
      });
      return;
    }
    try {
      const voices = await listGeminiLiveVoices();
      res.json({ voices, hasGeminiKey: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao consultar vozes Gemini Live.';
      res.status(502).json({ error: msg, hasGeminiKey: true });
    }
  });

  app.post('/api/session/configure', (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawHostUrl = typeof body.hostUrl === 'string' ? body.hostUrl.trim() : '';
    const rawVncUrl = typeof body.vncUrl === 'string' ? body.vncUrl.trim() : '';
    const rawHostToken = typeof body.hostToken === 'string' ? body.hostToken.trim() : '';
    const rawNvidiaKey = typeof body.nvidiaApiKey === 'string' ? body.nvidiaApiKey.trim() : '';
    const rawCoarenaKey = typeof body.coarenaApiKey === 'string' ? body.coarenaApiKey.trim() : '';

    let validatedHost = '';
    if (rawHostUrl) {
      const checked = validateOutboundUrl(rawHostUrl, ALLOW_LAN_HOST);
      if (!checked) {
        res.status(400).json({
          error: ALLOW_LAN_HOST
            ? 'URL do hospedeiro inválida. Use http:// ou https:// (loopback e metadados bloqueados).'
            : 'URL do hospedeiro inválida ou privada. Use uma URL pública HTTPS de túnel (Cloudflare Tunnel / Ngrok / Tailscale).',
        });
        return;
      }
      validatedHost = checked;
    }

    let validatedVnc = '';
    if (rawVncUrl) {
      const checkedVnc = validateOutboundUrl(rawVncUrl, ALLOW_LAN_HOST);
      if (!checkedVnc) {
        res.status(400).json({ error: 'URL do noVNC inválida ou privada.' });
        return;
      }
      validatedVnc = checkedVnc;
    }

    const existing = req.sessionConfig;
    const token = existing?.id || crypto.randomBytes(24).toString('hex');
    const updated: SessionConfig = existing
      ? Object.assign(existing, {
          hostUrl: rawHostUrl ? validatedHost : existing.hostUrl || '',
          hostToken: rawHostToken || existing.hostToken || '',
          nvidiaApiKey: rawNvidiaKey || existing.nvidiaApiKey || '',
          coarenaApiKey: rawCoarenaKey || existing.coarenaApiKey || '',
          vncUrl: rawVncUrl ? validatedVnc : existing.vncUrl || '',
          updatedAt: Date.now(),
        })
      : {
          id: token,
          hostUrl: validatedHost,
          hostToken: rawHostToken,
          nvidiaApiKey: rawNvidiaKey,
          coarenaApiKey: rawCoarenaKey,
          vncUrl: validatedVnc,
          updatedAt: Date.now(),
        };
    sessions.set(token, updated);
    saveSessionsToDiskImmediate();
    setSessionCookie(req, res, token);
    ensureHostWsBridge(token, updated, true);

    const effective = {
      hostUrl: updated.hostUrl || (process.env.HOST_SERVER_URL || '').trim(),
      hostToken: updated.hostToken || (process.env.HOST_AUTH_TOKEN || '').trim(),
      nvidiaApiKey: updated.nvidiaApiKey || (process.env.NVIDIA_API_KEY || '').trim(),
      coarenaApiKey: updated.coarenaApiKey || getEnvCoarenaApiKey(),
      vncUrl: updated.vncUrl || (process.env.HOST_VNC_URL || '').trim(),
    };

    res.json({
      sessionToken: token,
      status: {
        authenticated: true,
        sessionTokenPresent: true,
        hostConfigured: Boolean(effective.hostUrl),
        hostUrlMasked: maskUrl(effective.hostUrl),
        hasHostToken: Boolean(effective.hostToken),
        hasNvidiaKey: Boolean(effective.nvidiaApiKey || effective.coarenaApiKey),
        hasCoarenaKey: Boolean(effective.coarenaApiKey),
        hasGeminiKey: hasGeminiApiKey(),
        envNvidiaConfigured: Boolean((process.env.NVIDIA_API_KEY || '').trim()),
        envCoarenaConfigured: Boolean(getEnvCoarenaApiKey()),
        envHostConfigured: Boolean((process.env.HOST_SERVER_URL || '').trim()),
        vncUrl: effective.vncUrl,
        torMode: Boolean(updated.torMode),
      },
    });
  });

  app.post('/api/session/clear', (req: AuthenticatedRequest, res) => {
    if (req.sessionConfig) {
      const rt = realtimeStates.get(req.sessionConfig.id);
      if (rt) {
        for (const client of rt.clients) {
          try {
            client.close(4001, 'Session cleared');
          } catch {
            // ignore client close errors
          }
        }
        rt.clients.clear();
        disconnectHostWs(rt);
        realtimeStates.delete(req.sessionConfig.id);
      }
      sessions.delete(req.sessionConfig.id);
      saveSessionsToDiskImmediate();
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  function maskTelegramSecret(raw: string): string {
    const t = String(raw || '').trim();
    if (!t) return '';
    if (t.length <= 10) return '****';
    return `${t.slice(0, 6)}...${t.slice(-4)}`;
  }

  async function readHostTelegramEnv(hostUrl: string, hostToken: string): Promise<{
    token: string;
    chatId: string;
    tunnels: string;
    found: boolean;
  }> {
    if (!hostUrl) return { token: '', chatId: '', tunnels: '2', found: false };
    try {
      const cmd = buildBase64PythonScriptCmd([
        'import json, pathlib, re',
        'p = pathlib.Path.home() / ".a30_env"',
        'data = {}',
        'if p.is_file():',
        '  for ln in p.read_text(encoding="utf-8", errors="ignore").splitlines():',
        '    m = re.match(r"^\\s*(?:export\\s+)?([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.+?)\\s*$", ln)',
        '    if m:',
        '      data[m.group(1)] = m.group(2).strip().strip(\'"\').strip("\'")',
        'print(json.dumps({"token": data.get("A30_TELEGRAM_TOKEN", ""), "chatId": data.get("A30_CHAT_ID", ""), "tunnels": data.get("A30_TUNEIS", "2"), "found": p.is_file()}))',
      ]);
      const r = await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: cmd }, 8000);
      const line = String(r.data.saida || '').split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
      if (line) {
        const parsed = JSON.parse(line) as { token?: string; chatId?: string; tunnels?: string; found?: boolean };
        return {
          token: String(parsed.token || ''),
          chatId: String(parsed.chatId || ''),
          tunnels: parsed.tunnels === '1' ? '1' : '2',
          found: Boolean(parsed.found),
        };
      }
    } catch {
      // ignore offline host env read errors
    }
    return { token: '', chatId: '', tunnels: '2', found: false };
  }

  // Host Phone Proxy Routes
  app.get('/api/host/status', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.json({ online: false, error: 'URL do hospedeiro não configurada.' });
      return;
    }
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/status', 'GET', undefined, 8000);
      if (req.sessionConfig?.id && result.ok) {
        if (result.data.host_profile && typeof result.data.host_profile === 'object') {
          const st = getOrCreateRealtimeState(req.sessionConfig.id);
          st.lastTelemetry = {
            ...(st.lastTelemetry || {}),
            host_profile: result.data.host_profile,
          };
        }
        if (result.data.websocket) {
          ensureHostWsBridge(req.sessionConfig.id, req.sessionConfig);
        }
      }
      let statusError: string | undefined;
      const isOnline = result.ok && result.data.status === 'online';
      if (!isOnline) {
        statusError = typeof result.data.saida === 'string' && result.data.saida.trim()
          ? result.data.saida.trim()
          : `Hospedeiro respondeu HTTP ${result.status} sem status online.`;
        if (statusError.includes('página HTML')) {
          try {
            const probeRes = await fetch(`${cfg.hostUrl.replace(/\/+$/, '')}/api/health`, {
              method: 'GET',
              signal: AbortSignal.timeout(4000),
            });
            if (probeRes.ok) {
              const probeJson = (await probeRes.json()) as { ok?: boolean };
              if (probeJson?.ok) {
                statusError =
                  'Você colou a URL do App Web (porta :4173) em vez da URL da API do Hospedeiro (porta :8000). Abra a URL :4173 no navegador e cole aqui a URL "API Hospedeiro (:8000)".';
              }
            }
          } catch {
            // ignore wrong-port probe failure
          }
        }
      }
      const envFallbackConfigured = Boolean(process.env.A30_TELEGRAM_TOKEN?.trim() && process.env.A30_CHAT_ID?.trim());
      res.json({
        online: isOnline,
        versao: result.data.versao,
        engine: typeof result.data.engine === 'string' ? result.data.engine : undefined,
        websocket: Boolean(result.data.websocket),
        chroot: Boolean(result.data.chroot),
        v24Features: Boolean(result.data.browser_stream),
        runtimes: (result.data.runtimes as Record<string, boolean | string> | undefined) || undefined,
        host_profile: (result.data.host_profile as Record<string, unknown> | undefined) || undefined,
        hostProfile: (result.data.host_profile as Record<string, unknown> | undefined) || undefined,
        telegramConfigured: Boolean(result.data.telegram_configured) || envFallbackConfigured,
        latencyMs: result.latencyMs,
        ...(statusError ? { error: statusError } : {}),
      });
    } catch (err) {
      let errorMsg = err instanceof Error ? err.message : 'Falha ao conectar no hospedeiro.';
      try {
        const parsedHost = new URL(cfg.hostUrl);
        if (parsedHost.hostname.toLowerCase().endsWith('.ts.net')) {
          let isNxdomain = false;
          try {
            const dnsResp = await fetch(
              `https://dns.google/resolve?name=${encodeURIComponent(parsedHost.hostname)}&type=A`,
              { signal: AbortSignal.timeout(3000) }
            );
            if (dnsResp.ok) {
              const dnsJson = (await dnsResp.json()) as { Status?: number; Answer?: unknown[] };
              isNxdomain = dnsJson.Status === 3 || !Array.isArray(dnsJson.Answer) || dnsJson.Answer.length === 0;
            }
          } catch {
            // ignore DoH diagnostic failure
          }
          const portHint = !parsedHost.port
            ? ' Atenção: com 2 túneis no Tailscale, a porta :443 é o App Web (:4173) e a API do Hospedeiro (:8000) fica em :8443.'
            : '';
          if (isNxdomain) {
            errorMsg =
              `O endereço ${parsedHost.hostname} está privado (Tailscale Serve) e retorna NXDOMAIN no DNS público — este servidor na nuvem não consegue acessá-lo. O app agora usa Cloudflare (cloudflared) por padrão: rode "py -3 iniciar_a30.py" no Windows e cole aqui a URL pública https://...trycloudflare.com da API (:8000).${portHint}`;
          } else {
            errorMsg = `${errorMsg} — não foi possível alcançar ${parsedHost.host}. Confirme se o Funnel/túnel está ativo e se o servidor local (:8000) está respondendo.${portHint}`;
          }
        }
      } catch {
        // ignore URL parse error
      }
      res.json({
        online: false,
        error: errorMsg,
      });
    }
  });

  app.get('/api/host/telegram-config', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const envTok = (process.env.A30_TELEGRAM_TOKEN || '').trim();
    const envChat = (process.env.A30_CHAT_ID || '').trim();
    const hostEnv = cfg.hostUrl
      ? await readHostTelegramEnv(cfg.hostUrl, cfg.hostToken)
      : { token: '', chatId: '', tunnels: '2', found: false };
    const effectiveTok = hostEnv.token || envTok;
    const effectiveChat = hostEnv.chatId || envChat;
    const source: 'host' | 'env' | 'none' =
      hostEnv.token && hostEnv.chatId ? 'host' : envTok && envChat ? 'env' : 'none';
    res.json({
      configured: Boolean(effectiveTok && effectiveChat),
      hasToken: Boolean(effectiveTok),
      tokenMasked: maskTelegramSecret(effectiveTok),
      chatId: effectiveChat,
      tunnelsDefault: hostEnv.tunnels === '1' ? '1' : '2',
      source,
    });
  });

  app.post('/api/host/telegram-config', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as {
      botToken?: string;
      chatId?: string;
      tunnelsDefault?: string;
      testSend?: boolean;
    };

    const rawTok = typeof body.botToken === 'string' ? body.botToken.trim() : '';
    const rawChat = typeof body.chatId === 'string' ? body.chatId.trim() : '';
    const tunnelsDefault = body.tunnelsDefault === '1' ? '1' : '2';

    if (rawTok && !/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(rawTok)) {
      res.status(400).json({ error: 'Formato de Bot Token do Telegram inválido (esperado: 123456:ABC...).' });
      return;
    }
    if (rawChat && !/^-?\d{4,}$/.test(rawChat)) {
      res.status(400).json({ error: 'Chat ID inválido (informe apenas o número do chat/usuário, ex: 123456789).' });
      return;
    }

    const existingHost = cfg.hostUrl
      ? await readHostTelegramEnv(cfg.hostUrl, cfg.hostToken)
      : { token: '', chatId: '', tunnels: '2', found: false };
    const finalTok = rawTok || existingHost.token || (process.env.A30_TELEGRAM_TOKEN || '').trim();
    const finalChat = rawChat || existingHost.chatId || (process.env.A30_CHAT_ID || '').trim();

    if (!finalTok || !finalChat) {
      res.status(400).json({ error: 'Informe Bot Token e Chat ID para salvar.' });
      return;
    }

    let savedOnHost = false;
    if (cfg.hostUrl) {
      const writeEnvCmd = buildBase64PythonScriptCmd([
        'import os, pathlib, re',
        `tok = ${JSON.stringify(finalTok)}`,
        `cid = ${JSON.stringify(finalChat)}`,
        `tun = ${JSON.stringify(tunnelsDefault)}`,
        'p = pathlib.Path.home() / ".a30_env"',
        'lines = []',
        'if p.is_file():',
        '  for ln in p.read_text(encoding="utf-8", errors="ignore").splitlines():',
        '    if re.match(r"^\\s*(?:export\\s+)?(A30_TELEGRAM_TOKEN|A30_CHAT_ID|A30_TUNEIS)=", ln):',
        '      continue',
        '    if ln.strip(): lines.append(ln)',
        'lines.append(f\'A30_TELEGRAM_TOKEN="{tok}"\')',
        'lines.append(f\'A30_CHAT_ID="{cid}"\')',
        'lines.append(f\'A30_TUNEIS="{tun}"\')',
        'p.write_text("\\n".join(lines) + "\\n", encoding="utf-8")',
        'if os.name != "nt":',
        '  try: os.chmod(p, 0o600)',
        '  except Exception: pass',
        'print("ENV_SAVED")',
      ]);
      try {
        const wr = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: writeEnvCmd }, 12000);
        savedOnHost = wr.ok && String(wr.data.saida || '').includes('ENV_SAVED');
      } catch {
        savedOnHost = false;
      }
    }

    let testSent = false;
    let testError: string | undefined;
    if (body.testSend) {
      try {
        const tgResp = await fetch(`https://api.telegram.org/bot${encodeURIComponent(finalTok)}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: finalChat,
            text: `A30 Command: Notificações do Telegram validadas com sucesso! (Padrão: ${tunnelsDefault === '2' ? '2 Túneis — API + Painel' : '1 Túnel — API'})`,
          }),
        });
        if (tgResp.ok) {
          testSent = true;
        } else {
          const errTxt = await tgResp.text().catch(() => '');
          testError = `Telegram HTTP ${tgResp.status}: ${errTxt.slice(0, 180)}`;
        }
      } catch (e) {
        testError = e instanceof Error ? e.message : 'Falha ao enviar teste para a API do Telegram.';
      }
    }

    res.json({
      ok: true,
      configured: true,
      hasToken: true,
      tokenMasked: maskTelegramSecret(finalTok),
      chatId: finalChat,
      tunnelsDefault,
      source: savedOnHost ? 'host' : 'env',
      savedOnHost,
      testSent,
      ...(testError ? { testError } : {}),
    });
  });

  app.get('/api/host/telemetria', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Servidor hospedeiro não configurado.' });
      return;
    }
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/telemetria', 'GET', undefined, 12000);
      if (result.data.telemetria && typeof result.data.telemetria === 'object') {
        const telemetriaObj = result.data.telemetria as Record<string, unknown>;
        recordSignal9PreCrashTelemetry(telemetriaObj);
        if (req.sessionConfig?.id) {
          const st = getOrCreateRealtimeState(req.sessionConfig.id);
          st.lastTelemetry = telemetriaObj;
          broadcastToSession(req.sessionConfig.id, { type: 'telemetry', telemetria: st.lastTelemetry });
        }
      }
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro de conexão com o hospedeiro.' });
    }
  });

  app.post('/api/host/executar', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const { comando, modo, autoHeal, context } = (req.body || {}) as {
      comando?: string;
      modo?: string;
      autoHeal?: boolean;
      context?: {
        projectGoal?: string;
        filePath?: string;
        code?: string;
        language?: string;
        model?: string;
      };
    };
    if (!comando || typeof comando !== 'string') {
      res.status(400).json({ error: 'Comando obrigatório.' });
      return;
    }
    try {
      const safeCmd = normalizeShellHomeQuotes(comando);
      const endpoint =
        modo === 'root' ? '/executar_root' : modo === 'async' ? '/executar_async' : '/executar';
      const payload = modo === 'async' ? { comando: safeCmd, tipo: 'normal' } : { comando: safeCmd };
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, endpoint, 'POST', payload, 60000);
      if (modo === 'async' && result.data.job_id && req.sessionConfig?.id) {
        broadcastToSession(req.sessionConfig.id, {
          type: 'job_new',
          job_id: String(result.data.job_id),
          comando: safeCmd.slice(0, 200),
          tipo: 'normal',
          status: 'PENDING',
          created_at: Date.now() / 1000,
        });
      }

      if (autoHeal && modo !== 'async') {
        const rawOut = String(result.data.saida ?? '');
        const healRes = await interceptAndHealHostExecution({
          command: safeCmd,
          filePath: context?.filePath,
          language: context?.language,
          sourceCode: context?.code,
          rawOutput: rawOut,
          hostUrl: cfg.hostUrl,
          hostToken: cfg.hostToken,
          nvidiaApiKey: cfg.nvidiaApiKey,
          sess: req.sessionConfig,
          model: context?.model,
          autoApply: true,
          rootMode: modo === 'root',
          context: context ? { projectGoal: context.projectGoal, filePath: context.filePath } : undefined,
        });
        if (healRes.detected) {
          res.json({
            ...result.data,
            saida: healRes.healedAutomatically ? healRes.finalOutput : rawOut,
            selfHealReport: {
              detected: healRes.detected,
              healedAutomatically: healRes.healedAutomatically,
              appliedActions: healRes.appliedActions,
              installedDeps: healRes.installedDeps,
              targetFilePath: healRes.targetFilePath,
              patchedCode: healRes.patchedCode,
              initialOutput: rawOut,
              proposal: healRes.proposal,
            },
          });
          return;
        }
      }

      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao executar no hospedeiro.' });
    }
  });

  // Code Studio isolated sessions (persisted on session + ~/agente_a30/code_sessions.json)
  app.get('/api/code/sessions', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    let sessionsList: Array<Record<string, unknown>> = req.sessionConfig?.codeSessions || [];
    let activeSessionId = req.sessionConfig?.activeCodeSessionId || '';
    let syncedFromHost = false;

    if (cfg.hostUrl) {
      try {
        const r = await callHostEndpoint(
          cfg.hostUrl,
          cfg.hostToken,
          '/ler_arquivo',
          'POST',
          { caminho: CODE_SESSIONS_PATH },
          8000
        );
        if (typeof r.data.conteudo === 'string' && r.data.conteudo.trim()) {
          const parsed = JSON.parse(r.data.conteudo) as {
            sessions?: Array<Record<string, unknown>>;
            activeSessionId?: string;
          };
          if (Array.isArray(parsed.sessions) && parsed.sessions.length > 0) {
            sessionsList = parsed.sessions;
            activeSessionId = String(parsed.activeSessionId || parsed.sessions[0].id || '');
            syncedFromHost = true;
            if (req.sessionConfig) {
              req.sessionConfig.codeSessions = sessionsList;
              req.sessionConfig.activeCodeSessionId = activeSessionId;
            }
          }
        }
      } catch {
        // file may not exist yet
      }
    }

    res.json({ sessions: sessionsList, activeSessionId, syncedFromHost });
  });

  app.post('/api/code/sessions', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as {
      sessions?: Array<Record<string, unknown>>;
      activeSessionId?: string;
    };
    const sessionsList = Array.isArray(body.sessions) ? body.sessions.slice(0, 30) : [];
    const activeSessionId = String(body.activeSessionId || sessionsList[0]?.id || '');

    if (req.sessionConfig) {
      req.sessionConfig.codeSessions = sessionsList;
      req.sessionConfig.activeCodeSessionId = activeSessionId;
    }

    let syncedToHost = false;
    if (cfg.hostUrl) {
      try {
        await callHostEndpoint(
          cfg.hostUrl,
          cfg.hostToken,
          '/escrever_arquivo',
          'POST',
          {
            caminho: CODE_SESSIONS_PATH,
            conteudo: JSON.stringify({ sessions: sessionsList, activeSessionId }, null, 2),
          },
          10000
        );
        syncedToHost = true;
      } catch {
        syncedToHost = false;
      }
    }

    res.json({ ok: true, sessions: sessionsList, activeSessionId, syncedToHost });
  });

  // Execute Code Studio script on host with A30SelfHealingEngine interception
  app.post('/api/code/run', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Conecte o celular hospedeiro antes de executar scripts.' });
      return;
    }

    const body = (req.body || {}) as {
      filePath?: string;
      language?: string;
      content?: string;
      projectGoal?: string;
      linkedFiles?: Array<{ path: string; content: string }>;
      terminalHistory?: Array<{ cmd: string; mode: string; output: string }>;
      model?: string;
      autoHeal?: boolean;
    };

    const filePath = String(body.filePath || '~/agente_a30/skills/script.py').trim();
    const language = String(body.language || 'python').toLowerCase();
    const content = String(body.content || '');
    const expanded = filePath === '~' ? '$HOME' : filePath.startsWith('~/') ? `$HOME/${filePath.slice(2)}` : filePath;

    let runnerCmd = `python3 "${expanded}"`;
    if (language === 'bash') runnerCmd = `bash "${expanded}"`;
    else if (language === 'typescript') runnerCmd = `npx tsx "${expanded}"`;
    else if (language === 'javascript') runnerCmd = `node "${expanded}"`;
    else if (language === 'go') runnerCmd = `go run "${expanded}"`;
    else if (language === 'sql') {
      runnerCmd = buildBase64PythonScriptCmd([
        'import os, sqlite3',
        `sql_p = os.path.expanduser(${JSON.stringify(filePath)})`,
        'db_p = os.path.expanduser("~/agente_a30/sandbox/a30_memory.sqlite3")',
        'os.makedirs(os.path.dirname(db_p), exist_ok=True)',
        'conn = sqlite3.connect(db_p)',
        'conn.executescript(open(sql_p, "r", encoding="utf-8", errors="replace").read())',
        'conn.commit(); conn.close()',
        'print("SQL executado com sucesso.")',
      ]);
    } else if (language === 'json') {
      runnerCmd = buildBase64PythonScriptCmd([
        'import json, os',
        `p = os.path.expanduser(${JSON.stringify(filePath)})`,
        'json.loads(open(p, "r", encoding="utf-8", errors="replace").read())',
        'print("JSON válido")',
      ]);
    }
    else if (language === 'html' || language === 'css') {
      runnerCmd = buildBase64PythonScriptCmd([
        'import os, html.parser',
        `p = os.path.expanduser(${JSON.stringify(filePath)})`,
        'txt = open(p, "r", encoding="utf-8", errors="replace").read()',
        'if p.lower().endswith((".html", ".htm")):',
        '  parser = html.parser.HTMLParser()',
        '  parser.feed(txt)',
        'print(f"Arquivo web validado ({len(txt)} bytes): {p}\\nUse o Preview Visual na aba Código para renderizar a página.")',
      ]);
    }

    try {
      const parentDir = filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '';
      if (parentDir && parentDir !== '~') {
        const mkParent = buildBase64PythonScriptCmd([
          'import os',
          `os.makedirs(os.path.expanduser(${JSON.stringify(parentDir)}), exist_ok=True)`,
        ]);
        await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: mkParent }).catch(() => {});
      }
      await captureAndRecordFileBackup({
        hostUrl: cfg.hostUrl,
        hostToken: cfg.hostToken,
        callHostEndpoint,
        filePath,
        newContent: content,
        sourceTool: 'code_run',
      }).catch(() => null);
      await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/escrever_arquivo',
        'POST',
        { caminho: filePath, conteudo: content },
        15000
      );

      const execRes = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/executar',
        'POST',
        { comando: runnerCmd },
        60000
      );

      const initialOutput = String(execRes.data.saida ?? 'Execução finalizada sem saída.');
      const initialDetection = a30SelfHealingEngine.detectExecutionError(initialOutput, language);

      if (!initialDetection.hasError) {
        res.json({
          output: initialOutput,
          hasError: false,
          autoHealed: false,
          appliedActions: [],
          installedDeps: [],
        });
        return;
      }

      const healRes = await interceptAndHealHostExecution({
        command: runnerCmd,
        filePath,
        language,
        sourceCode: content,
        rawOutput: initialOutput,
        hostUrl: cfg.hostUrl,
        hostToken: cfg.hostToken,
        nvidiaApiKey: cfg.nvidiaApiKey,
        sess: req.sessionConfig,
        model: body.model,
        autoApply: body.autoHeal !== false,
        rootMode: false,
        context: {
          projectGoal: body.projectGoal,
          filePath,
          linkedFiles: body.linkedFiles,
          terminalHistory: body.terminalHistory,
        },
      });

      const finalDetection = a30SelfHealingEngine.detectExecutionError(healRes.finalOutput, language);
      res.json({
        output: healRes.finalOutput,
        initialOutput: healRes.healedAutomatically ? initialOutput : undefined,
        hasError: finalDetection.hasError,
        autoHealed: healRes.healedAutomatically,
        appliedActions: healRes.appliedActions,
        installedDeps: healRes.installedDeps,
        patchedCode: healRes.patchedCode,
        targetFilePath: healRes.targetFilePath || filePath,
        proposal: healRes.proposal,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao executar código no hospedeiro.' });
    }
  });

  app.post('/api/host/job', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const { job_id } = (req.body || {}) as { job_id?: string };
    if (!job_id) {
      res.status(400).json({ error: 'job_id obrigatório.' });
      return;
    }
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/status_job', 'POST', { job_id });
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao consultar job.' });
    }
  });

  app.get('/api/host/jobs', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.json({ status: 'offline', total: 0, jobs: [] });
      return;
    }
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
    const limite = Math.max(1, Math.min(100, Number(req.query.limite) || 30));
    try {
      const result = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        `/jobs?status=${encodeURIComponent(statusFilter)}&limite=${limite}`,
        'GET',
        undefined,
        10000
      );
      if (result.status === 404) {
        res.json({ status: 'legacy', total: 0, jobs: [] });
        return;
      }
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao listar jobs.' });
    }
  });

  app.post('/api/host/jobs/cancelar', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const { job_id } = (req.body || {}) as { job_id?: string };
    if (!job_id) {
      res.status(400).json({ error: 'job_id obrigatório.' });
      return;
    }
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/jobs/cancelar', 'POST', { job_id });
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao cancelar job.' });
    }
  });

  app.post('/api/host/jobs/repetir', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const { job_id } = (req.body || {}) as { job_id?: string };
    if (!job_id) {
      res.status(400).json({ error: 'job_id obrigatório.' });
      return;
    }
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/jobs/repetir', 'POST', { job_id });
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao repetir job.' });
    }
  });

  app.post('/api/host/jobs/limpar', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const dias = Math.max(0, Number(req.query.dias ?? (req.body as { dias?: number })?.dias ?? 7));
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, `/jobs/limpar?dias=${dias}`, 'POST', {});
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao limpar jobs.' });
    }
  });

  app.post('/api/host/estrutura', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const { caminho, max_profundidade } = (req.body || {}) as { caminho?: string; max_profundidade?: number };
    const alvo = caminho || '~/agente_a30';
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/listar_estrutura', 'POST', {
        caminho: alvo,
        max_profundidade: max_profundidade ?? 2,
      });
      if (result.status === 404) {
        const fb = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', {
          comando: `ls -la ${alvo}`,
        });
        res.json({ itens: [], fallbackSaida: fb.data.saida });
        return;
      }
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao listar arquivos.' });
    }
  });

  app.post('/api/host/arquivo/ler', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const { caminho } = (req.body || {}) as { caminho?: string };
    if (!caminho) {
      res.status(400).json({ error: 'Caminho obrigatório.' });
      return;
    }
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/ler_arquivo', 'POST', { caminho });
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao ler arquivo.' });
    }
  });

  app.post('/api/host/arquivo/escrever', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const { caminho, conteudo } = (req.body || {}) as { caminho?: string; conteudo?: string };
    if (!caminho || typeof conteudo !== 'string') {
      res.status(400).json({ error: 'Caminho e conteúdo obrigatórios.' });
      return;
    }
    try {
      await captureAndRecordFileBackup({
        hostUrl: cfg.hostUrl,
        hostToken: cfg.hostToken,
        callHostEndpoint,
        filePath: caminho,
        newContent: conteudo,
        sourceTool: 'host_editor',
      }).catch(() => null);
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/escrever_arquivo', 'POST', {
        caminho,
        conteudo,
      });
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao salvar arquivo.' });
    }
  });

  app.post('/api/host/arquivo/base64', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const { caminho, base64 } = (req.body || {}) as { caminho?: string; base64?: string };
    if (!caminho || typeof base64 !== 'string') {
      res.status(400).json({ error: 'Caminho e base64 obrigatórios.' });
      return;
    }
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/arquivo/base64', 'POST', {
        caminho,
        base64,
      });
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao gravar arquivo base64.' });
    }
  });

  app.post('/api/host/tela/ler', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/ler_tela', 'POST', {});
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao ler tela Android.' });
    }
  });

  app.post('/api/host/tela/interagir', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/interagir_tela', 'POST', req.body || {});
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao interagir com tela.' });
    }
  });

  app.post('/api/host/vnc/:action', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const action = req.params.action === 'stop' ? '/stop_vnc' : '/start_vnc';
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, action, 'POST', {});
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao controlar VNC.' });
    }
  });

  app.post('/api/host/chroot/:acao', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const acao = String(req.params.acao || 'run').toLowerCase();
    if (!['start', 'stop', 'run'].includes(acao)) {
      res.status(400).json({ error: 'Ação chroot inválida (start|stop|run).' });
      return;
    }
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, `/chroot/${acao}`, 'POST', {}, 45000);
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao controlar Ubuntu Chroot.' });
    }
  });

  async function migrateTelegramEnvOnHost(hostUrl: string, hostToken: string): Promise<boolean> {
    try {
      const serverEnvTok = (process.env.A30_TELEGRAM_TOKEN || '').trim();
      const serverEnvChat = (process.env.A30_CHAT_ID || '').trim();
      const migrateCmd = buildBase64PythonScriptCmd([
        'import os, pathlib, re',
        `srv_tok = ${JSON.stringify(serverEnvTok)}`,
        `srv_cid = ${JSON.stringify(serverEnvChat)}`,
        'home = pathlib.Path.home()',
        'env_path = home / ".a30_env"',
        'existing = {}',
        'if env_path.exists():',
        '    for ln in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():',
        '        m = re.match(r"^\\s*(?:export\\s+)?([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.+?)\\s*$", ln)',
        '        if m:',
        '            existing[m.group(1)] = m.group(2).strip().strip(\'"\').strip("\'")',
        'tok = existing.get("A30_TELEGRAM_TOKEN", "") or srv_tok',
        'cid = existing.get("A30_CHAT_ID", "") or srv_cid',
        'cands = [home / "subir_tudo_a30.sh"] + sorted(home.glob("subir_tudo_a30.sh.bak*"), reverse=True)',
        'if not tok or not cid:',
        '    for p in cands:',
        '        if not p.is_file():',
        '            continue',
        '        txt = p.read_text(encoding="utf-8", errors="ignore")',
        '        if not tok:',
        '            m = re.search(r\'(?:TG_TOKEN|A30_TELEGRAM_TOKEN)="\\$\\{A30_TELEGRAM_TOKEN:-([^"}]+)\\}"\', txt)',
        '            if not m:',
        '                m = re.search(r\'(?:TG_TOKEN|A30_TELEGRAM_TOKEN)=["\\\']?([0-9]+:[A-Za-z0-9_-]{20,})["\\\']?\', txt)',
        '            if m:',
        '                tok = m.group(1).strip()',
        '        if not cid:',
        '            m = re.search(r\'(?:TG_CHAT_ID|A30_CHAT_ID)="\\$\\{A30_CHAT_ID:-([^"}]+)\\}"\', txt)',
        '            if not m:',
        '                m = re.search(r\'(?:TG_CHAT_ID|A30_CHAT_ID)=["\\\']?(-?[0-9]{5,})["\\\']?\', txt)',
        '            if m:',
        '                cid = m.group(1).strip()',
        '        if tok and cid:',
        '            break',
        'if tok and cid:',
        '    existing["A30_TELEGRAM_TOKEN"] = tok',
        '    existing["A30_CHAT_ID"] = cid',
        '    lines = [f\'{k}="{v}"\' for k, v in existing.items() if v]',
        '    env_path.write_text("\\n".join(lines) + "\\n", encoding="utf-8")',
        '    if os.name != "nt":',
        '        try: os.chmod(env_path, 0o600)',
        '        except Exception: pass',
        '    print("MIGRATED_OK")',
        'else:',
        '    print("NO_TG_FOUND")',
      ]);
      const migRes = await callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', {
        comando: migrateCmd,
      }, 12000);
      return String(migRes.data?.saida || '').includes('MIGRATED_OK');
    } catch {
      return false;
    }
  }

  app.post('/api/host/upgrade', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Servidor hospedeiro não configurado.' });
      return;
    }
    try {
      const migratedTelegram = await migrateTelegramEnvOnHost(cfg.hostUrl, cfg.hostToken);

      const writeServer = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/escrever_arquivo', 'POST', {
        caminho: '~/servidor_a30_v27.py',
        conteudo: HOST_SERVER_SCRIPT_V24,
        backup: true,
      }, 20000);
      if (!writeServer.ok || writeServer.data.status === 'erro') {
        res.status(502).json({
          error: String(writeServer.data.saida || `Falha ao gravar ~/servidor_a30_v27.py (HTTP ${writeServer.status}).`),
        });
        return;
      }

      const writeBoot = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/escrever_arquivo', 'POST', {
        caminho: '~/start_a30.sh',
        conteudo: HOST_STARTUP_SCRIPT_SH,
        backup: true,
      }, 20000);
      if (!writeBoot.ok || writeBoot.data.status === 'erro') {
        res.status(502).json({
          error: String(writeBoot.data.saida || `Falha ao gravar ~/start_a30.sh (HTTP ${writeBoot.status}).`),
        });
        return;
      }

      const writeStack = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/escrever_arquivo', 'POST', {
        caminho: '~/subir_tudo_a30.sh',
        conteudo: HOST_STACK_SCRIPT_SH,
        backup: true,
      }, 20000);
      if (!writeStack.ok || writeStack.data.status === 'erro') {
        res.status(502).json({
          error: String(writeStack.data.saida || `Falha ao gravar ~/subir_tudo_a30.sh (HTTP ${writeStack.status}).`),
        });
        return;
      }

      const sentFiles = ['~/servidor_a30_v27.py', '~/start_a30.sh', '~/subir_tudo_a30.sh'];

      const extraLaunchers: Array<{ path: string; content: string }> = [
        { path: '~/iniciar_a30.py', content: HOST_LAUNCHER_PY },
        { path: '~/subir_tudo_a30.bat', content: HOST_WINDOWS_BAT },
        { path: '~/subir_tudo_a30.ps1', content: HOST_WINDOWS_PS1 },
      ];
      for (const item of extraLaunchers) {
        try {
          const wr = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/escrever_arquivo', 'POST', {
            caminho: item.path,
            conteudo: item.content,
            backup: true,
          }, 15000);
          if (wr.ok && wr.data.status !== 'erro') {
            sentFiles.push(item.path);
          }
        } catch {
          // best-effort multi-OS launcher upload
        }
      }

      try {
        const writeDaemon = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/escrever_arquivo', 'POST', {
          caminho: '~/.a30_browser_daemon.py',
          conteudo: A30_BROWSER_DAEMON_PY,
        }, 15000);
        if (writeDaemon.ok && writeDaemon.data.status !== 'erro') {
          daemonUpdatedHosts.add(cfg.hostUrl);
          sentFiles.push('~/.a30_browser_daemon.py');
        }
      } catch {
        // best-effort browser daemon update
      }

      try {
        await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', {
          comando: buildBase64PythonScriptCmd([
            'import os',
            'if os.name != "nt":',
            '  for rel in ["~/start_a30.sh", "~/subir_tudo_a30.sh", "~/iniciar_a30.py"]:',
            '    p = os.path.expanduser(rel)',
            '    if os.path.isfile(p):',
            '      try: os.chmod(p, 0o755)',
            '      except Exception: pass',
          ]),
        }, 10000);
      } catch {
        // best-effort chmod when upgrading from an older host version
      }

      let restarted = false;
      try {
        const restartRes = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/reiniciar', 'POST', {}, 6000);
        restarted = restartRes.ok && restartRes.data.status === 'sucesso';
      } catch {
        restarted = false;
      }

      const tgInfo = migratedTelegram
        ? ' Token/Chat do Telegram preservados automaticamente em ~/.a30_env.'
        : '';
      res.json({
        ok: true,
        restarted,
        migratedTelegram,
        files: sentFiles,
        message: restarted
          ? `Todos os scripts atualizados (${sentFiles.join(', ')}) para v${HOST_SERVER_VERSION} e reinício automático disparado.${tgInfo}`
          : `Todos os scripts salvos (${sentFiles.join(', ')}) para v${HOST_SERVER_VERSION} no hospedeiro.${tgInfo}`,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao enviar atualização.' });
    }
  });

  app.get('/api/host/signal9/status', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.json({
        status: 'offline_cached',
        source: 'offline_cached',
        offlineHint: 'Hospedeiro desconectado. Exibindo último snapshot pré-queda salvo em cache.',
        cachedAt: signal9CacheStore.updatedAt || undefined,
        atual: (signal9CacheStore.lastSnapshot as Record<string, unknown> | null) || null,
        snapshot_anterior_queda: signal9CacheStore.telemetrySummary || signal9CacheStore.lastSnapshot || null,
        evidencias_kernel: [],
        evidencias_logcat: [],
        causas_provaveis: [
          'Hospedeiro offline no momento (pode ter sido encerrado por Signal 9 ou desligado).',
        ],
      });
      return;
    }
    try {
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/signal9/status', 'GET', undefined, 15000);
      if (result.ok && result.data && typeof result.data === 'object') {
        if (result.data.atual && typeof result.data.atual === 'object') {
          recordSignal9SnapshotCache(result.data.atual as Record<string, unknown>);
        }
        res.json({ source: 'live', ...result.data });
        return;
      }
      res.json({
        status: 'offline_cached',
        source: 'offline_cached',
        offlineHint: `Hospedeiro retornou HTTP ${result.status} (atualize ~/servidor_a30_v27.py para v${HOST_SERVER_VERSION} se ainda estiver em versão antiga).`,
        cachedAt: signal9CacheStore.updatedAt || undefined,
        atual: (signal9CacheStore.lastSnapshot as Record<string, unknown> | null) || null,
        snapshot_anterior_queda: signal9CacheStore.telemetrySummary || signal9CacheStore.lastSnapshot || null,
        evidencias_kernel: [],
        evidencias_logcat: [],
        causas_provaveis: [
          'Rota /signal9/status ainda não disponível nesta versão do hospedeiro ou falha temporária.',
        ],
      });
    } catch (err) {
      res.json({
        status: 'offline_cached',
        source: 'offline_cached',
        offlineHint: err instanceof Error ? err.message : 'Hospedeiro inacessível; usando último snapshot salvo.',
        cachedAt: signal9CacheStore.updatedAt || undefined,
        atual: (signal9CacheStore.lastSnapshot as Record<string, unknown> | null) || null,
        snapshot_anterior_queda: signal9CacheStore.telemetrySummary || signal9CacheStore.lastSnapshot || null,
        evidencias_kernel: [],
        evidencias_logcat: [],
        causas_provaveis: [
          'Sem resposta do Termux — se o terminal mostrou [Process completed (signal 9)], reinicie usando ~/subir_tudo_a30.sh blindado.',
        ],
      });
    }
  });

  app.post('/api/host/signal9/blindar', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const body = (req.body || {}) as { limparRam?: boolean };
    const limparRam = body.limparRam !== false;
    try {
      const result = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        `/signal9/blindar?limpar_ram=${limparRam ? 'true' : 'false'}`,
        'POST',
        {},
        20000
      );
      if (result.ok && result.data?.estado && typeof result.data.estado === 'object') {
        recordSignal9SnapshotCache(result.data.estado as Record<string, unknown>);
      }
      if (!result.ok && result.status === 404) {
        res.status(400).json({
          error: `Seu servidor_a30 no celular ainda não tem /signal9/blindar (requer v${HOST_SERVER_VERSION}). Clique em "Enviar para o Hospedeiro" primeiro.`,
        });
        return;
      }
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao aplicar blindagem Signal 9.' });
    }
  });

  app.post('/api/host/stack-script', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    try {
      const migratedTelegram = await migrateTelegramEnvOnHost(cfg.hostUrl, cfg.hostToken);

      const writeStack = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/escrever_arquivo',
        'POST',
        {
          caminho: '~/subir_tudo_a30.sh',
          conteudo: HOST_STACK_SCRIPT_SH,
          backup: true,
        },
        20000
      );
      if (!writeStack.ok || writeStack.data.status === 'erro') {
        res.status(502).json({
          error: String(writeStack.data.saida || `Falha ao gravar ~/subir_tudo_a30.sh (HTTP ${writeStack.status}).`),
        });
        return;
      }
      try {
        await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', {
          comando: buildBase64PythonScriptCmd([
            'import os',
            'if os.name != "nt":',
            '  p = os.path.expanduser("~/subir_tudo_a30.sh")',
            '  if os.path.isfile(p):',
            '    try: os.chmod(p, 0o755)',
            '    except Exception: pass',
          ]),
        }, 10000);
      } catch {
        // best effort chmod
      }
      res.json({
        ok: true,
        migratedTelegram,
        message: migratedTelegram
          ? 'Script ~/subir_tudo_a30.sh blindado instalado e token/chat do Telegram migrados automaticamente para ~/.a30_env (sem precisar digitar nada).'
          : 'Script ~/subir_tudo_a30.sh blindado instalado (backup automático preservado) e marcado como executável.',
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao enviar ~/subir_tudo_a30.sh.' });
    }
  });

  app.get('/api/host/processos', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const rawLimite = Number(req.query.limite || 80);
    const limite = Number.isFinite(rawLimite) ? Math.min(200, Math.max(10, Math.round(rawLimite))) : 80;

    try {
      const result = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        `/processos?limite=${limite}`,
        'GET',
        undefined,
        15000
      );

      if (result.ok && Array.isArray(result.data.processos)) {
        const enriched = (result.data.processos as Array<Record<string, unknown>>).map(enrichHostProcessRecord);
        res.json({
          ...result.data,
          processos: enriched,
        });
        return;
      }

      if (result.status !== 404) {
        res.status(result.status >= 400 ? result.status : 502).json({
          error: String(result.data.saida || result.data.detail || `Erro HTTP ${result.status} ao listar processos.`),
        });
        return;
      }

      // Fallback para servidores < v27.8 via /executar
      const pyScript = `
import json, os, re, shutil, subprocess
LIM = ${limite}
PROT = {'init','systemd','zygote','zygote64','webview_zygote','system_server','surfaceflinger','servicemanager','hwservicemanager','vndservicemanager','netd','vold','ueventd','logd','adbd','lmkd','healthd','installd','storaged','keystore2','gatekeeperd','audioserver','cameraserver','mediaserver','media.codec','rild','tombstoned','statsd','traced','wpa_supplicant','sshd','tmux','com.termux','com.android.systemui','com.android.phone','com.android.networkstack','com.android.providers.telephony'}
PROT_CMDS = ('servidor_a30','start_a30','subir_tudo_a30','_a30_app_supervisor','_a30_tun_supervisor','a30_browser_daemon','start_app.sh','server.ts','a30-command-app','cloudflared','com.termux')
PKG_RE = re.compile(r'^[a-zA-Z0-9_]+(\\.[a-zA-Z0-9_]+)+$')
mi = {}
try:
    with open('/proc/meminfo') as f:
        for l in f:
            p = l.split()
            if len(p) >= 2: mi[p[0].rstrip(':')] = int(p[1])
except Exception: pass
tot_kb = mi.get('MemTotal', 1) or 1
avail_kb = mi.get('MemAvailable', mi.get('MemFree', 0))
used_kb = max(0, tot_kb - avail_kb)
tuid = str(os.getuid())
def classify(name, cmd, uid):
    lo = f'{name} {cmd}'.lower()
    prot = name in PROT or any(t in lo for t in PROT_CMDS)
    if any(t in lo for t in ('servidor_a30','start_a30','subir_tudo_a30','a30_browser_daemon','server.ts','cloudflared')): return 'termux', True
    if uid == tuid: return 'termux', prot
    if PKG_RE.match(name): return 'android', prot
    return 'system', prot
procs = []
root_mode = False
if shutil.which('su'):
    try:
        r = subprocess.run(['su', '-c', 'ps -A -o PID,UID,RSS,PCPU,NAME,ARGS'], capture_output=True, text=True, timeout=6)
        if r.returncode == 0 and r.stdout.strip():
            root_mode = True
            for ln in r.stdout.splitlines()[1:]:
                ps = ln.split(None, 5)
                if len(ps) < 5 or not ps[0].isdigit(): continue
                pid, uid, rss, cpu, nm = int(ps[0]), ps[1], int(ps[2]) if ps[2].isdigit() else 0, ps[3], ps[4]
                cmd = ps[5] if len(ps) > 5 else nm
                if pid <= 2: continue
                mb = round(rss / 1024.0, 1)
                orig, prot = classify(nm, cmd, uid)
                pkg = nm if orig == 'android' and PKG_RE.match(nm) else ''
                procs.append({'pid':pid,'ppid':0,'user':uid,'name':nm[:80],'command':cmd[:160],'origem':orig,'packageName':pkg,'rssMb':mb,'ramPct':round(rss*100.0/tot_kb,2),'cpuPct':float(cpu.replace('%','')) if cpu.replace('.','').isdigit() else 0.0,'protected':prot})
    except Exception: pass
if not procs:
    for e in os.listdir('/proc'):
        if not e.isdigit(): continue
        pid = int(e)
        if pid <= 2: continue
        try:
            with open(f'/proc/{pid}/status') as f: st = f.read()
            m_r = re.search(r'^VmRSS:\\s+(\\d+)\\s+kB', st, re.M)
            m_n = re.search(r'^Name:\\s+(.+)$', st, re.M)
            m_u = re.search(r'^Uid:\\s+(\\d+)', st, re.M)
            rss = int(m_r.group(1)) if m_r else 0
            nm = m_n.group(1).strip() if m_n else str(pid)
            uid = m_u.group(1) if m_u else ''
            with open(f'/proc/{pid}/cmdline', 'rb') as f:
                cmd = f.read().replace(b'\\x00', b' ').decode('utf-8', errors='replace').strip() or nm
            if rss <= 0: continue
            orig, prot = classify(nm, cmd, uid)
            pkg = cmd.split()[0] if PKG_RE.match(cmd.split()[0] if cmd else '') else ''
            procs.append({'pid':pid,'ppid':0,'user':uid,'name':nm[:80],'command':cmd[:160],'origem':orig,'packageName':pkg,'rssMb':round(rss/1024.0,1),'ramPct':round(rss*100.0/tot_kb,2),'cpuPct':0.0,'protected':prot})
        except Exception: continue
procs.sort(key=lambda x: x['rssMb'], reverse=True)
print(json.dumps({'status':'sucesso','root':root_mode,'ram_total_mb':round(tot_kb/1024),'ram_disponivel_mb':round(avail_kb/1024),'ram_usada_pct':round(used_kb*100.0/tot_kb,1),'total_processos':len(procs),'processos':procs[:LIM]}))
`.trim();
      const b64 = Buffer.from(pyScript, 'utf8').toString('base64');
      const fallbackRes = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/executar',
        'POST',
        { comando: `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${b64}` },
        18000
      );
      const rawOut = String(fallbackRes.data.saida || '').trim();
      const jsonLine = rawOut.split('\n').reverse().find((l) => l.trim().startsWith('{'));
      if (!jsonLine) {
        res.status(502).json({ error: rawOut || 'Falha ao coletar processos no hospedeiro.' });
        return;
      }
      const fallbackParsed = JSON.parse(jsonLine) as Record<string, unknown>;
      if (Array.isArray(fallbackParsed.processos)) {
        fallbackParsed.processos = (fallbackParsed.processos as Array<Record<string, unknown>>).map(enrichHostProcessRecord);
      }
      res.json(fallbackParsed);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao listar processos.' });
    }
  });

  app.post('/api/host/processos/kill', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;

    const body = (req.body || {}) as {
      pid?: number;
      packageName?: string;
      signal?: string;
      allowProtected?: boolean;
    };
    const pid = Number(body.pid || 0);
    if (!Number.isInteger(pid) || pid <= 2) {
      res.status(400).json({ error: 'PID inválido ou protegido do kernel.' });
      return;
    }

    const packageName =
      typeof body.packageName === 'string' && /^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(body.packageName.trim())
        ? body.packageName.trim()
        : undefined;
    const signal = body.signal === 'TERM' ? 'TERM' : 'KILL';
    const allowProtected = Boolean(body.allowProtected);

    try {
      const result = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/processos/kill',
        'POST',
        {
          pid,
          package_name: packageName,
          signal_name: signal,
          allow_protected: allowProtected,
        },
        15000
      );

      if (result.ok && result.status !== 404) {
        if (result.data.status === 'erro') {
          res.status(400).json({ error: String(result.data.saida || 'Falha ao encerrar processo.') });
          return;
        }
        res.json(result.data);
        return;
      }

      if (result.status !== 404) {
        res.status(result.status >= 400 ? result.status : 502).json({
          error: String(result.data.saida || result.data.detail || `Erro HTTP ${result.status}`),
        });
        return;
      }

      // Fallback para servidores < v27.8
      const sigFlag = signal === 'TERM' ? '-15' : '-9';
      const cmds: string[] = [];
      if (packageName && packageName !== 'com.termux') {
        cmds.push(`am force-stop ${packageName} 2>/dev/null || true`);
      }
      cmds.push(`kill ${sigFlag} ${pid} 2>/dev/null || true`);
      const cmdJoined = cmds.join(' ; ');
      const ep = packageName ? '/executar_root' : '/executar';
      const killExec = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, ep, 'POST', { comando: cmdJoined }, 10000);
      if (killExec.data.status === 'erro') {
        res.status(400).json({ error: String(killExec.data.saida || `Falha ao encerrar PID ${pid}.`) });
        return;
      }
      res.json({
        status: 'sucesso',
        saida: String(killExec.data.saida || `Comando ${sigFlag} enviado para PID ${pid}.`),
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao encerrar processo.' });
    }
  });

  app.post('/api/host/processos/kill-batch', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;

    const body = (req.body || {}) as {
      targets?: Array<{ pid?: number; packageName?: string }>;
      signal?: string;
    };
    const rawTargets = Array.isArray(body.targets) ? body.targets.slice(0, 80) : [];
    const targets = rawTargets
      .map((item) => {
        const pid = Number(item?.pid || 0);
        const pkg =
          typeof item?.packageName === 'string' &&
          /^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(item.packageName.trim())
            ? item.packageName.trim()
            : undefined;
        return { pid, package_name: pkg };
      })
      .filter((t) => Number.isInteger(t.pid) && t.pid > 2 && t.package_name !== 'com.termux');

    if (targets.length === 0) {
      res.status(400).json({ error: 'Nenhum processo não-protegido válido foi enviado para limpeza em lote.' });
      return;
    }

    const signal = body.signal === 'TERM' ? 'TERM' : 'KILL';

    try {
      // Verifica snapshot atual para filtrar alvos protegidos mesmo se o servidor remoto for < v28.3
      const snapRes = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/processos?limite=200', 'GET', undefined, 12000);
      const liveMap = new Map<number, { protected?: boolean; packageName?: string; rssMb?: number; name?: string; command?: string }>();
      if (snapRes.ok && Array.isArray(snapRes.data.processos)) {
        for (const rawP of snapRes.data.processos as Array<Record<string, unknown>>) {
          const p = enrichHostProcessRecord(rawP);
          liveMap.set(Number(p.pid), {
            protected: Boolean(p.protected),
            packageName: typeof p.packageName === 'string' ? p.packageName : undefined,
            rssMb: Number(p.rssMb || 0),
            name: typeof p.name === 'string' ? p.name : undefined,
            command: typeof p.command === 'string' ? p.command : undefined,
          });
        }
      }

      const safeTargets: Array<{ pid: number; package_name?: string; rssMb: number }> = [];
      let skippedProtected = 0;
      for (const t of targets) {
        const info = liveMap.get(t.pid);
        const lowCmd = String(info?.command || '').toLowerCase();
        const lowName = String(info?.name || '').toLowerCase();
        const isProt =
          Boolean(info?.protected) ||
          A30_PROTECTED_NAMES.has(lowName) ||
          A30_PROTECTED_CMD_PATTERNS.some((tok) => lowCmd.includes(tok)) ||
          info?.packageName === 'com.termux';
        if (isProt) {
          skippedProtected += 1;
          continue;
        }
        safeTargets.push({
          pid: t.pid,
          package_name: t.package_name || info?.packageName,
          rssMb: info?.rssMb || 0,
        });
      }

      if (safeTargets.length === 0) {
        res.json({
          status: 'sucesso',
          killedCount: 0,
          skippedProtected,
          freedEstimateMb: 0,
          saida: `Todos os ${skippedProtected} processo(s) selecionados estavam protegidos e foram preservados.`,
        });
        return;
      }

      const result = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/processos/kill_lote',
        'POST',
        {
          targets: safeTargets.map((s) => ({ pid: s.pid, package_name: s.package_name })),
          signal_name: signal,
        },
        24000
      );

      if (result.ok && result.status !== 404) {
        if (result.data.status === 'erro') {
          res.status(400).json({ error: String(result.data.saida || 'Falha ao encerrar processos em lote.') });
          return;
        }
        res.json(result.data);
        return;
      }

      if (result.status !== 404) {
        res.status(result.status >= 400 ? result.status : 502).json({
          error: String(result.data.saida || result.data.detail || `Erro HTTP ${result.status}`),
        });
        return;
      }

      // Fallback ultrarrapido para servidores < v28.3: 1 UNICA chamada su -c via /executar
      const sigFlag = signal === 'TERM' ? '-15' : '-9';
      const batchPy = `
import json, os, shlex, shutil, signal, subprocess
TARGETS = ${JSON.stringify(safeTargets)}
SIG = ${signal === 'TERM' ? 'signal.SIGTERM' : 'signal.SIGKILL'}
SIG_FLAG = ${JSON.stringify(sigFlag)}
has_root = bool(shutil.which('su'))
killed = 0
freed = 0.0
pkgs = []
seen_pkgs = set()
root_pids = []
info_by_pid = {int(t['pid']): float(t.get('rssMb') or 0.0) for t in TARGETS}
for t in TARGETS:
    pid = int(t['pid'])
    pkg = (t.get('package_name') or '').strip()
    if pkg and pkg not in seen_pkgs and pkg != 'com.termux' and has_root:
        seen_pkgs.add(pkg)
        pkgs.append(pkg)
    try:
        os.kill(pid, SIG)
        killed += 1
        freed += info_by_pid.get(pid, 0.0)
    except ProcessLookupError:
        killed += 1
        freed += info_by_pid.get(pid, 0.0)
    except PermissionError:
        if has_root:
            root_pids.append(pid)
    except Exception:
        pass
if has_root and (pkgs or root_pids):
    cmds = [f'am force-stop {shlex.quote(pk)} 2>/dev/null || true' for pk in pkgs[:40]]
    if root_pids:
        cmds.append(f'kill {SIG_FLAG} ' + ' '.join(str(p) for p in root_pids[:80]) + ' 2>/dev/null || true')
    r = subprocess.run(['su', '-c', '; '.join(cmds)], capture_output=True, text=True, timeout=18)
    if r.returncode == 0:
        for rp in root_pids:
            killed += 1
            freed += info_by_pid.get(rp, 0.0)
print(json.dumps({'killed': killed, 'freed': round(freed, 1)}))
`.trim();

      const b64 = Buffer.from(batchPy, 'utf8').toString('base64');
      const execRes = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/executar',
        'POST',
        { comando: `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${b64}` },
        24000
      );

      const rawOut = String(execRes.data.saida || '').trim();
      const jsonLine = rawOut.split('\n').reverse().find((l) => l.trim().startsWith('{'));
      const parsed = jsonLine ? (JSON.parse(jsonLine) as { killed?: number; freed?: number }) : {};
      const killedCount = Number(parsed.killed ?? 0);
      const freedEstimateMb = Number(parsed.freed ?? 0);

      res.json({
        status: 'sucesso',
        killedCount,
        skippedProtected,
        freedEstimateMb,
        saida: `${killedCount} processo(s) encerrado(s) (~${freedEstimateMb} MB)${skippedProtected ? ` · ${skippedProtected} protegido(s) preservado(s)` : ''}`,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha na limpeza em lote.' });
    }
  });

  app.post('/api/host/processos/modo-enxuto', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;

    const body = (req.body || {}) as { modo?: string };
    const modo =
      body.modo === 'pausar_gms' || body.modo === 'restaurar_gms' ? body.modo : 'limpar_seguro';

    try {
      const result = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/processos/modo_enxuto',
        'POST',
        { modo },
        35000
      );
      if (result.ok && result.status !== 404) {
        if (result.data.status === 'erro') {
          res.status(400).json({ error: String(result.data.saida || 'Falha no Modo Enxuto.') });
          return;
        }
        res.json(result.data);
        return;
      }
      if (result.status !== 404) {
        res.status(result.status >= 400 ? result.status : 502).json({
          error: String(result.data.saida || result.data.detail || `Erro HTTP ${result.status}`),
        });
        return;
      }

      // Fallback para servidor_a30 < v28.2 via /executar (multi-SO)
      const pyFallback = `
import ctypes, json, os, platform, re, shutil, subprocess, sys, time
MODO = ${JSON.stringify(modo)}
STATE = os.path.expanduser('~/agente_a30/gms_paused.json')
ESS = {'com.termux','com.android.systemui','com.android.phone','com.android.settings','com.android.networkstack','com.android.wifi','com.android.providers.telephony','com.android.providers.settings','com.sec.android.app.launcher','com.samsung.android.honeyboard','com.google.android.inputmethod.latin'}
GMS = ['com.google.android.gms','com.android.vending','com.google.android.gsf','com.google.android.googlequicksearchbox','com.samsung.android.bixby.agent','com.samsung.android.app.spage','com.samsung.android.game.gos','com.samsung.android.forest']
SYS = platform.system().lower()
has_root = bool(shutil.which('su')) and SYS == 'linux'

def ram_mb():
    tot = avail = 0
    if SYS == 'windows':
        class MEM(ctypes.Structure):
            _fields_ = [
                ('dwLength', ctypes.c_ulong),
                ('dwMemoryLoad', ctypes.c_ulong),
                ('ullTotalPhys', ctypes.c_ulonglong),
                ('ullAvailPhys', ctypes.c_ulonglong),
                ('ullTotalPageFile', ctypes.c_ulonglong),
                ('ullAvailPageFile', ctypes.c_ulonglong),
                ('ullTotalVirtual', ctypes.c_ulonglong),
                ('ullAvailVirtual', ctypes.c_ulonglong),
                ('sullAvailExtendedVirtual', ctypes.c_ulonglong),
            ]
        m = MEM()
        m.dwLength = ctypes.sizeof(MEM)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)):
            tot = int(m.ullTotalPhys // (1024 * 1024))
            avail = int(m.ullAvailPhys // (1024 * 1024))
    elif SYS == 'darwin':
        try:
            tot = int(subprocess.check_output(['sysctl', '-n', 'hw.memsize'], text=True).strip()) // (1024 * 1024)
            vm = subprocess.check_output(['vm_stat'], text=True)
            ps_m = re.search(r'page size of (\\d+) bytes', vm)
            page_sz = int(ps_m.group(1)) if ps_m else 4096
            pages = 0
            for k in ('Pages free', 'Pages inactive', 'Pages speculative'):
                m = re.search(rf'{k}:\\s+(\\d+)', vm)
                if m: pages += int(m.group(1))
            avail = (pages * page_sz) // (1024 * 1024)
        except Exception:
            pass
    elif os.path.exists('/proc/meminfo'):
        for l in open('/proc/meminfo', encoding='utf-8', errors='ignore'):
            if l.startswith('MemTotal:'): tot = int(l.split()[1]) // 1024
            elif l.startswith('MemAvailable:'): avail = int(l.split()[1]) // 1024
    pct = round(((tot - avail) / tot) * 100.0, 1) if tot > 0 else 0.0
    return tot, avail, pct

_, antes, _ = ram_mb()
if MODO == 'restaurar_gms':
    if SYS != 'linux' or not has_root:
        _, depois, pct = ram_mb()
        print(json.dumps({'status':'sucesso','modo':MODO,'gms_pausado':False,'ram_antes_mb':antes,'ram_depois_mb':depois,'ram_ganho_mb':depois-antes,'ram_usada_pct':pct,'saida':'Restauracao GMS e exclusiva para Android/Termux com root.'}))
        sys.exit(0)
    cmds = [f"pm enable --user 0 {p} 2>/dev/null || pm enable {p} 2>/dev/null || true; cmd appops set {p} RUN_ANY_IN_BACKGROUND default 2>/dev/null || true; cmd appops set {p} RUN_IN_BACKGROUND default 2>/dev/null || true; am set-standby-bucket {p} active 2>/dev/null || true" for p in GMS]
    subprocess.run(['su','-c','; '.join(cmds)], capture_output=True, timeout=25)
    if os.path.exists(STATE): os.remove(STATE)
    time.sleep(0.4)
    _, depois, pct = ram_mb()
    print(json.dumps({'status':'sucesso','modo':MODO,'gms_pausado':False,'ram_antes_mb':antes,'ram_depois_mb':depois,'ram_ganho_mb':depois-antes,'ram_usada_pct':pct,'saida':'Google Play Services reativado.'}))
else:
    if SYS == 'windows':
        for img in ('chromedriver.exe', 'msedgedriver.exe'):
            subprocess.run(['taskkill', '/F', '/IM', img], capture_output=True, timeout=6)
    else:
        subprocess.run(['pkill','-9','-f','chromedriver'], capture_output=True, timeout=4)
        subprocess.run(['pkill','-9','-f','chromium.*--headless'], capture_output=True, timeout=4)
    pkgs = []
    if has_root:
        ps = subprocess.run(['su','-c','ps -A -o NAME'], capture_output=True, text=True, timeout=6).stdout.splitlines()[1:]
        for nm in ps:
            p = nm.strip().split(':')[0]
            if re.match(r'^[a-zA-Z0-9_]+(?:\\.[a-zA-Z0-9_]+)+$', p) and p not in ESS and not p.startswith('com.android.providers.'):
                if MODO == 'limpar_seguro' and (p in GMS or p.startswith('com.google.android.gms')): continue
                if p not in pkgs: pkgs.append(p)
        cmds = ['am kill-all 2>/dev/null || true'] + [f'am force-stop {p} 2>/dev/null || true' for p in pkgs[:40]]
        if MODO == 'pausar_gms':
            for g in GMS:
                cmds.append(f'cmd appops set {g} RUN_ANY_IN_BACKGROUND ignore 2>/dev/null || true; cmd appops set {g} RUN_IN_BACKGROUND ignore 2>/dev/null || true; am set-standby-bucket {g} restricted 2>/dev/null || true; am force-stop {g} 2>/dev/null || true; pm disable-user --user 0 {g} 2>/dev/null || true')
            os.makedirs(os.path.dirname(STATE), exist_ok=True)
            json.dump({'packages':GMS}, open(STATE,'w',encoding='utf-8'))
        cmds.append('sync; echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true')
        subprocess.run(['su','-c','; '.join(cmds)], capture_output=True, timeout=25)
    elif MODO == 'pausar_gms':
        raise RuntimeError('Root Android necessario para pausar Google Play Services.')
    time.sleep(0.4)
    _, depois, pct = ram_mb()
    print(json.dumps({'status':'sucesso','modo':MODO,'gms_pausado':os.path.exists(STATE),'ram_antes_mb':antes,'ram_depois_mb':depois,'ram_ganho_mb':depois-antes,'ram_usada_pct':pct,'saida':f'RAM livre ({SYS}): {antes} MB -> {depois} MB ({pct}% uso)'}))
`.trim();
      const execRes = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/executar',
        'POST',
        { comando: buildBase64PythonScriptCmd(pyFallback) },
        35000
      );
      const rawOut = String(execRes.data.saida || '').trim();
      const jsonLine = rawOut.split('\n').reverse().find((l) => l.trim().startsWith('{'));
      if (!jsonLine) {
        res.status(502).json({ error: rawOut || 'Falha ao executar Modo Enxuto no hospedeiro.' });
        return;
      }
      res.json(JSON.parse(jsonLine));
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha no Modo Enxuto.' });
    }
  });

  app.post('/api/host/deploy-app', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;

    const body = (req.body || {}) as {
      targetDir?: string;
      restartWebApp?: boolean;
      port?: number | 'auto';
    };
    const rawTarget = typeof body.targetDir === 'string' && body.targetDir.trim()
      ? body.targetDir.trim()
      : '~/a30-command-app';

    if (/[;&|`$()\n\r<>]/.test(rawTarget) || rawTarget.includes('..')) {
      res.status(400).json({
        error: 'Caminho de destino inválido no hospedeiro. Use ex: ~/a30-command-app',
      });
      return;
    }

    const explicitPort =
      typeof body.port === 'number' && Number.isInteger(body.port) && body.port >= 1 && body.port <= 65535
        ? body.port
        : 0;
    const restartWebApp = body.restartWebApp !== false;
    const tmpZipPath = path.join(os.tmpdir(), `a30-deploy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.zip`);

    try {
      // Ensure local dist/ is freshly compiled so the host immediately serves the updated bundle without burning Termux RAM
      try {
        const distIndexPath = path.join(__dirname, 'dist', 'index.html');
        const distMtime = fs.existsSync(distIndexPath) ? fs.statSync(distIndexPath).mtimeMs : 0;
        const latestSrcMtime = (() => {
          let newest = 0;
          const checkStat = (p: string) => {
            try {
              const st = fs.statSync(p);
              if (st.mtimeMs > newest) newest = st.mtimeMs;
            } catch {
              // ignore
            }
          };
          checkStat(path.join(__dirname, 'index.html'));
          checkStat(path.join(__dirname, 'package.json'));
          const walk = (dir: string) => {
            try {
              for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.isFile()) checkStat(full);
              }
            } catch {
              // ignore
            }
          };
          walk(path.join(__dirname, 'src'));
          return newest;
        })();

        if (!distMtime || latestSrcMtime > distMtime) {
          execFileSync('npx', ['vite', 'build'], {
            cwd: __dirname,
            timeout: 120000,
            stdio: 'pipe',
          });
        }
      } catch {
        // Fallback: if local build fails, host deployPy checks/builds dist as fallback
      }

      const zipPy = `
import os, sys, zipfile
root = sys.argv[1]
out = sys.argv[2]
skip_dirs = {'.git', 'node_modules', '.cache', '.next', '__pycache__', '.aistudio'}
skip_files = {'.env', '.env.local', 'a30-command-app.zip'}
with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for cur, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in skip_dirs and not d.startswith('.a30-')]
        for fn in files:
            if fn in skip_files or fn.startswith('.a30-') or fn.endswith('.log'):
                continue
            full = os.path.join(cur, fn)
            rel = os.path.relpath(full, root).replace('\\\\', '/')
            if rel in ('public/a30-command-app.zip', 'dist/a30-command-app.zip') or rel.startswith('public/assets/aistudio/') or rel.startswith('dist/assets/aistudio/'):
                continue
            zf.write(full, rel)
`.trim();

      execFileSync('python3', ['-c', zipPy, __dirname, tmpZipPath], { timeout: 60000 });
      const zipBuf = fs.readFileSync(tmpZipPath);
      const zipBytes = zipBuf.length;
      const chunkSize = 360 * 1024;
      const totalChunks = Math.ceil(zipBytes / chunkSize);

      for (let idx = 0; idx < totalChunks; idx++) {
        const slice = zipBuf.subarray(idx * chunkSize, Math.min((idx + 1) * chunkSize, zipBytes));
        const partName = `p_${String(idx).padStart(4, '0')}`;
        const upRes = await callHostEndpoint(
          cfg.hostUrl,
          cfg.hostToken,
          '/arquivo/base64',
          'POST',
          {
            caminho: `~/.a30_deploy_parts/${partName}`,
            base64: slice.toString('base64'),
          },
          30000
        );
        if (!upRes.ok || upRes.data.status === 'erro') {
          res.status(502).json({
            error: `Falha ao enviar parte ${idx + 1}/${totalChunks}: ${String(upRes.data.saida || `HTTP ${upRes.status}`)}`,
          });
          return;
        }
      }

      const deployPy = `
import glob, hashlib, json, os, shutil, signal, subprocess, sys, time, zipfile
IS_WIN = os.name == 'nt'
TARGET_RAW = ${JSON.stringify(rawTarget)}
RESTART_WEB = ${restartWebApp ? 'True' : 'False'}
EXPLICIT_PORT = ${explicitPort}
parts_dir = os.path.expanduser('~/.a30_deploy_parts')
zip_tmp = os.path.expanduser('~/.a30_deploy_pkg.zip')
target = os.path.expanduser(TARGET_RAW)
os.makedirs(target, exist_ok=True)
parts = sorted(glob.glob(os.path.join(parts_dir, 'p_*')))
if not parts:
    raise RuntimeError('Nenhuma parte recebida em ~/.a30_deploy_parts')
with open(zip_tmp, 'wb') as out_f:
    for p in parts:
        with open(p, 'rb') as pf:
            shutil.copyfileobj(pf, out_f)
shutil.rmtree(parts_dir, ignore_errors=True)
preserve_exact = {'.env', '.env.local', '.a30_pkg_hash'}
extracted = 0
has_dist_in_zip = False
with zipfile.ZipFile(zip_tmp, 'r') as zf:
    has_dist_in_zip = any(i.filename.lstrip('/') == 'dist/index.html' for i in zf.infolist())
    if has_dist_in_zip:
        shutil.rmtree(os.path.join(target, 'dist'), ignore_errors=True)
    for info in zf.infolist():
        if info.is_dir():
            continue
        rel = info.filename.lstrip('/')
        if '..' in rel.split('/'):
            continue
        base = os.path.basename(rel)
        if base.startswith('.a30-') or rel in preserve_exact:
            if os.path.exists(os.path.join(target, rel)):
                continue
        dest = os.path.join(target, rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with zf.open(info, 'r') as src, open(dest, 'wb') as dst:
            shutil.copyfileobj(src, dst)
        extracted += 1
try:
    os.remove(zip_tmp)
except Exception:
    pass
pkg_path = os.path.join(target, 'package.json')
hash_path = os.path.join(target, '.a30_pkg_hash')
new_hash = hashlib.sha256(open(pkg_path, 'rb').read()).hexdigest() if os.path.exists(pkg_path) else ''
old_hash = open(hash_path).read().strip() if os.path.exists(hash_path) else ''
need_npm = (not os.path.isdir(os.path.join(target, 'node_modules'))) or (new_hash != old_hash)
npm_bin = (shutil.which('npm.cmd') or shutil.which('npm')) if IS_WIN else (shutil.which('npm') or 'npm')
npx_bin = (shutil.which('npx.cmd') or shutil.which('npx')) if IS_WIN else (shutil.which('npx') or 'npx')
npm_installed = False
npm_log = ''
if need_npm and npm_bin:
    r = subprocess.run([npm_bin, 'install', '--legacy-peer-deps', '--no-audit', '--no-fund'], cwd=target, capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        raise RuntimeError(f'npm install falhou (rc={r.returncode}): {(r.stderr or r.stdout)[-800:]}')
    npm_installed = True
    npm_log = (r.stdout or '').strip().splitlines()[-1] if r.stdout else 'npm install ok'
    with open(hash_path, 'w') as hf:
        hf.write(new_hash)
dist_index = os.path.join(target, 'dist', 'index.html')
if not os.path.isfile(dist_index) and npm_bin:
    env_b = dict(os.environ)
    env_b['NODE_OPTIONS'] = env_b.get('NODE_OPTIONS') or '--max-old-space-size=448'
    rb = subprocess.run([npm_bin, 'run', 'build'], cwd=target, env=env_b, capture_output=True, text=True, timeout=140)
    if rb.returncode != 0:
        npm_log = (npm_log + ' | build aviso: ' + (rb.stderr or rb.stdout)[-240:]).strip()
has_dist = os.path.isfile(dist_index)

def detect_active_port():
    if EXPLICIT_PORT > 0:
        return EXPLICIT_PORT
    port_file = os.path.expanduser('~/.a30_app_port')
    if os.path.isfile(port_file):
        raw = ''.join(ch for ch in open(port_file).read() if ch.isdigit())
        if raw and 1 <= int(raw) <= 65535:
            return int(raw)
    if os.path.isdir('/proc'):
        try:
            for e in os.listdir('/proc'):
                if not e.isdigit(): continue
                cmd_p = f'/proc/{e}/cmdline'
                env_p = f'/proc/{e}/environ'
                cmd = open(cmd_p, 'rb').read().replace(b'\\x00', b' ').decode('utf-8', 'ignore')
                if 'server.ts' in cmd and ('tsx' in cmd or 'node' in cmd):
                    env_raw = open(env_p, 'rb').read().decode('utf-8', 'ignore')
                    for kv in env_raw.split('\\x00'):
                        if kv.startswith('PORT='):
                            v = kv.split('=', 1)[1].strip()
                            if v.isdigit():
                                return int(v)
        except Exception:
            pass
    if os.path.isfile(os.path.expanduser('~/a30_tunnel_app.log')) or os.path.isfile(os.path.expanduser('~/.a30_stack.pid')):
        return 4173
    return 3000

web_port = detect_active_port()
open(os.path.expanduser('~/.a30_app_port'), 'w').write(str(web_port))
open(os.path.expanduser('~/.a30_app_dir'), 'w').write(target)
serving_mode = 'production' if has_dist else 'dev'
tsx_local = os.path.join(target, 'node_modules', '.bin', 'tsx.cmd' if IS_WIN else 'tsx')
if IS_WIN:
    start_bat = os.path.join(target, 'start_app.bat')
    with open(start_bat, 'w', encoding='utf-8') as bf:
        bf.write('@echo off\\n')
        bf.write(f'cd /d "{target}"\\n')
        bf.write(f'set "PORT={web_port}"\\n')
        if has_dist:
            bf.write('set "NODE_ENV=production"\\n')
            bf.write('set "NODE_OPTIONS=--max-old-space-size=384"\\n')
        else:
            bf.write('set "NODE_OPTIONS=--max-old-space-size=512"\\n')
        runner_win = f'"{tsx_local}"' if os.path.isfile(tsx_local) else 'npx.cmd --yes tsx'
        bf.write(f'{runner_win} "{target}\\\\server.ts" >> "%USERPROFILE%\\\\a30_webapp.log" 2>&1\\n')
else:
    tsx_exec = tsx_local if os.path.isfile(tsx_local) else 'npx --yes tsx'
    start_sh = os.path.join(target, 'start_app.sh')
    with open(start_sh, 'w') as sf:
        sf.write('#!/usr/bin/env bash\\n')
        sf.write(f'cd "{target}"\\n')
        sf.write(f'export PORT="{web_port}"\\n')
        if has_dist:
            sf.write('export NODE_ENV="production"\\n')
            sf.write('export NODE_OPTIONS="\${NODE_OPTIONS:---max-old-space-size=384}"\\n')
        else:
            sf.write('export NODE_OPTIONS="\${NODE_OPTIONS:---max-old-space-size=512}"\\n')
        sf.write('pkill -f "tsx.*server\\\\.ts" 2>/dev/null || true\\n')
        sf.write('pkill -f "node.*server\\\\.ts" 2>/dev/null || true\\n')
        sf.write('sleep 1\\n')
        sf.write(f'exec {tsx_exec} "{target}/server.ts" >> "$HOME/a30_webapp.log" 2>&1\\n')
    try: os.chmod(start_sh, 0o755)
    except Exception: pass
restarted = False
if RESTART_WEB:
    sup_pid_file = os.path.expanduser('~/.a30_app_supervisor.pid')
    app_pid_file = os.path.expanduser('~/.a30_webapp.pid')
    sup_alive = False
    if os.path.isfile(sup_pid_file):
        sp_raw = ''.join(ch for ch in open(sup_pid_file).read() if ch.isdigit())
        if sp_raw:
            try:
                os.kill(int(sp_raw), 0)
                sup_alive = True
            except Exception:
                pass
    if IS_WIN:
        ps = "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*server.ts*' -or $_.CommandLine -like '*vite*' } | Select-Object -ExpandProperty ProcessId"
        pr = subprocess.run(['powershell', '-NoProfile', '-Command', ps], capture_output=True, text=True, timeout=6)
        for ln in (pr.stdout or '').splitlines():
            if ln.strip().isdigit():
                subprocess.run(['taskkill', '/PID', ln.strip(), '/T', '/F'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
        if not sup_alive:
            env_run = dict(os.environ)
            env_run['PORT'] = str(web_port)
            if has_dist:
                env_run['NODE_ENV'] = 'production'
                env_run.setdefault('NODE_OPTIONS', '--max-old-space-size=384')
            else:
                env_run.setdefault('NODE_OPTIONS', '--max-old-space-size=512')
            cmd_run = [tsx_local, os.path.join(target, 'server.ts')] if os.path.isfile(tsx_local) else ([npx_bin, '--yes', 'tsx', os.path.join(target, 'server.ts')] if npx_bin else ['npx.cmd', '--yes', 'tsx', os.path.join(target, 'server.ts')])
            flags = getattr(subprocess, 'DETACHED_PROCESS', 8) | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 512) | getattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000)
            lf = open(os.path.expanduser('~/a30_webapp.log'), 'ab')
            p = subprocess.Popen(cmd_run, cwd=target, env=env_run, stdin=subprocess.DEVNULL, stdout=lf, stderr=subprocess.STDOUT, creationflags=flags)
            open(app_pid_file, 'w').write(str(p.pid))
        restarted = True
    else:
        tsx_exec = tsx_local if os.path.isfile(tsx_local) else 'npx --yes tsx'
        if sup_alive:
            cmd_restart = (
                'sleep 1.8; '
                f'OLD_WP="$(tr -dc "0-9" < "{app_pid_file}" 2>/dev/null || true)"; '
                '[ -n "$OLD_WP" ] && kill -TERM "$OLD_WP" 2>/dev/null || true; '
                'pkill -f "tsx.*server\\\\.ts" 2>/dev/null || true; '
                'pkill -f "node.*server\\\\.ts" 2>/dev/null || true; '
                'sleep 1.2; '
                '[ -n "$OLD_WP" ] && kill -KILL "$OLD_WP" 2>/dev/null || true'
            )
        else:
            node_env_part = 'NODE_ENV=production NODE_OPTIONS="--max-old-space-size=384"' if has_dist else 'NODE_OPTIONS="--max-old-space-size=512"'
            cmd_restart = (
                'sleep 1.8; '
                'pkill -f "tsx.*server\\\\.ts" 2>/dev/null || true; '
                'pkill -f "node.*server\\\\.ts" 2>/dev/null || true; '
                'pkill -f "vite" 2>/dev/null || true; '
                'sleep 1.2; '
                f'cd "{target}" && PORT="{web_port}" {node_env_part} nohup {tsx_exec} "{target}/server.ts" >> "$HOME/a30_webapp.log" 2>&1 & '
                f'NPID=$!; echo "$NPID" > "{app_pid_file}" 2>/dev/null || true'
            )
        subprocess.Popen(['bash', '-c', cmd_restart], start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        restarted = True
print(json.dumps({'ok': True, 'targetDir': target, 'extracted': extracted, 'npmInstalled': npm_installed, 'npmLog': npm_log, 'restartedWebApp': restarted, 'activePort': web_port, 'servingMode': serving_mode, 'hasDist': has_dist}))
`.trim();

      const deployB64 = Buffer.from(deployPy, 'utf8').toString('base64');
      const execRes = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/executar',
        'POST',
        { comando: `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${deployB64}` },
        180000
      );

      const rawOut = String(execRes.data.saida || '').trim();
      if (!execRes.ok || execRes.data.status === 'erro') {
        res.status(502).json({ error: rawOut || 'Falha ao aplicar pacote no hospedeiro.' });
        return;
      }

      const jsonLine = rawOut.split('\n').reverse().find((l) => l.trim().startsWith('{'));
      const parsed = jsonLine ? (JSON.parse(jsonLine) as Record<string, unknown>) : {};
      const activePort = typeof parsed.activePort === 'number' ? parsed.activePort : undefined;
      const servingMode = typeof parsed.servingMode === 'string' ? parsed.servingMode : 'production';
      res.json({
        ok: true,
        targetDir: String(parsed.targetDir || rawTarget),
        zipBytes,
        chunksSent: totalChunks,
        npmInstalled: Boolean(parsed.npmInstalled),
        restartedWebApp: Boolean(parsed.restartedWebApp),
        activePort,
        servingMode,
        hasDist: Boolean(parsed.hasDist),
        output: rawOut,
        message: `App atualizado em ${String(parsed.targetDir || rawTarget)} (${parsed.extracted ?? '?'} arquivos, ${(zipBytes / 1024).toFixed(0)} KB · modo ${servingMode}${activePort ? ` · porta ${activePort}` : ''}${parsed.npmInstalled ? ' · npm install executado' : ''}${parsed.restartedWebApp ? ' · servidor web reiniciado' : ''}).`,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha no deploy direto para o hospedeiro.' });
    } finally {
      try {
        if (fs.existsSync(tmpZipPath)) fs.unlinkSync(tmpZipPath);
      } catch {
        // ignore cleanup failure
      }
    }
  });

  const handleHostDiagnosis = async (req: AuthenticatedRequest, res: Response) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as { rawLog?: string; lastHttpError?: string; endpoint?: string };
    let rawLog = typeof body.rawLog === 'string' ? body.rawLog : '';
    let hostFetchError = '';

    if (!rawLog && cfg.hostUrl) {
      try {
        const tailRes = await callHostEndpoint(
          cfg.hostUrl,
          cfg.hostToken,
          '/ler_arquivo',
          'POST',
          { caminho: '~/servidor_a30.log', offset: 0, limite: 45000 },
          12000
        );
        if (tailRes.ok && typeof tailRes.data.conteudo === 'string') {
          const total = Number(tailRes.data.total_caracteres || tailRes.data.conteudo.length);
          if (total > 45000) {
            const tailOnly = await callHostEndpoint(
              cfg.hostUrl,
              cfg.hostToken,
              '/ler_arquivo',
              'POST',
              { caminho: '~/servidor_a30.log', offset: Math.max(0, total - 45000), limite: 45000 },
              12000
            );
            rawLog = typeof tailOnly.data.conteudo === 'string' ? tailOnly.data.conteudo : tailRes.data.conteudo;
          } else {
            rawLog = tailRes.data.conteudo;
          }
        } else {
          hostFetchError = String(tailRes.data.saida || `HTTP ${tailRes.status} ao ler ~/servidor_a30.log`);
        }
      } catch (err) {
        hostFetchError = err instanceof Error ? err.message : 'Falha ao buscar ~/servidor_a30.log';
      }
    }

    const lastErr = body.lastHttpError || hostFetchError || undefined;
    const report = analyzeHostServerLog(rawLog, lastErr, body.endpoint);
    res.json({
      ok: true,
      report,
      logTail: rawLog ? rawLog.slice(-12000) : '',
      hostFetchError: hostFetchError || undefined,
    });
  };

  app.get('/api/host/diagnosis', handleHostDiagnosis);
  app.post('/api/host/diagnosis', handleHostDiagnosis);

  // Surgical Sandbox Self-Healing for ~/servidor_a30.log & host scripts (Review before applying)
  app.post('/api/host/diagnosis/sandbox-heal', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Conecte o celular hospedeiro antes de executar o sandbox.' });
      return;
    }
    if (!cfg.nvidiaApiKey && !getCoarenaApiKey()) {
      res.status(400).json({ error: 'Configure NVIDIA_API_KEY ou COARENA_API_KEY para gerar correção cirúrgica.' });
      return;
    }

    const body = (req.body || {}) as {
      rawLog?: string;
      targetFilePath?: string;
      model?: string;
    };

    try {
      let rawLog = typeof body.rawLog === 'string' ? body.rawLog : '';
      if (!rawLog) {
        const tailRes = await callHostEndpoint(
          cfg.hostUrl,
          cfg.hostToken,
          '/ler_arquivo',
          'POST',
          { caminho: '~/servidor_a30.log', offset: 0, limite: 45000 },
          12000
        );
        rawLog = typeof tailRes.data.conteudo === 'string' ? tailRes.data.conteudo : '';
      }

      const report = analyzeHostServerLog(rawLog, body.rawLog);
      const model =
        typeof body.model === 'string' && body.model.trim()
          ? body.model.trim()
          : 'minimaxai/minimax-m3.1-flash';

      // Determine target file from explicit arg, traceback, or default servidor_a30_v27.py
      let targetFile = validateHostPathSafe(String(body.targetFilePath || '')) || '';
      if (!targetFile) {
        const tbFile = rawLog.match(/File\s+"([^"]+\.py)"/i)?.[1];
        if (tbFile && tbFile.includes('servidor_a30')) {
          targetFile = tbFile.replace('/data/data/com.termux/files/home/', '~/');
        } else if (report.primaryCategory === 'syntax_or_startup' && /start_a30/i.test(rawLog)) {
          targetFile = '~/start_a30.sh';
        } else {
          targetFile = '~/servidor_a30_v27.py';
        }
      }

      const fileRes = await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/ler_arquivo',
        'POST',
        { caminho: targetFile },
        15000
      );
      const originalCode = typeof fileRes.data.conteudo === 'string' ? fileRes.data.conteudo : '';
      if (!originalCode) {
        res.status(404).json({ error: `Arquivo alvo não encontrado no hospedeiro: ${targetFile}` });
        return;
      }

      const healId = `${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const sandboxDir = `~/agente_a30/sandbox/heal_${healId}`;
      const baseName = targetFile.split('/').pop() || 'target.py';
      const sandboxFile = `${sandboxDir}/${baseName}`;
      const backupPath = `~/agente_a30/backups/${baseName}.bak.${Date.now()}`;

      // Search web for specific runtime error pattern (e.g. FastAPI RuntimeError: No response returned)
      let webFindings: Array<{ title: string; url: string; snippet: string }> = [];
      const firstEvidence = report.findings[0]?.evidence?.[0] || report.summaryText.slice(0, 140);
      try {
        const hits = await searchDuckDuckGoDirect(
          `fastapi uvicorn termux ${firstEvidence.replace(/\/data\/data\/[^\s]+/g, '').slice(0, 120)}`
        );
        webFindings = hits.slice(0, 5).map((h) => ({ title: h.title, url: h.url, snippet: h.snippet }));
      } catch {
        webFindings = [];
      }

      // Extract relevant lines around traceback line numbers if any, plus header/middleware/lifespan
      const lineMatches = [...rawLog.matchAll(/line\s+(\d+)/gi)].map((m) => Number(m[1])).filter((n) => n > 0);
      const codeLines = originalCode.split(/\r?\n/);
      const snippetBlocks: string[] = [
        `--- INÍCIO DO ARQUIVO (${targetFile}, total ${codeLines.length} linhas) ---\n${codeLines.slice(0, 140).join('\n')}`,
      ];
      for (const ln of [...new Set(lineMatches)].slice(0, 4)) {
        const from = Math.max(0, ln - 35);
        const to = Math.min(codeLines.length, ln + 35);
        snippetBlocks.push(`--- TRECHO AO REDOR DA LINHA ${ln} (${from + 1}..${to}) ---\n${codeLines.slice(from, to).join('\n')}`);
      }
      const mwIdx = codeLines.findIndex((l) => /BaseHTTPMiddleware|HeaderTempoASGI|exception_handler|add_middleware/i.test(l));
      if (mwIdx >= 0) {
        const from = Math.max(0, mwIdx - 20);
        const to = Math.min(codeLines.length, mwIdx + 65);
        snippetBlocks.push(`--- MIDDLEWARE & EXCEPTION HANDLER (${from + 1}..${to}) ---\n${codeLines.slice(from, to).join('\n')}`);
      }

      const runSandboxChecks = async (candidateCode: string): Promise<{ passed: boolean; checks: HostLogSandboxCheck[] }> => {
        const checks: HostLogSandboxCheck[] = [];
        const prepCmd = buildBase64PythonScriptCmd([
          'import os',
          `os.makedirs(os.path.expanduser(${JSON.stringify(sandboxDir)}), exist_ok=True)`,
          `os.makedirs(os.path.expanduser("~/agente_a30/backups"), exist_ok=True)`,
        ]);
        await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: prepCmd }, 10000);
        await callHostEndpoint(
          cfg.hostUrl,
          cfg.hostToken,
          '/escrever_arquivo',
          'POST',
          { caminho: sandboxFile, conteudo: candidateCode },
          15000
        );

        if (baseName.endsWith('.py')) {
          const compileCmd = buildBase64PythonScriptCmd([
            'import os, py_compile, sys',
            `p = os.path.expanduser(${JSON.stringify(sandboxFile)})`,
            'try:',
            '  py_compile.compile(p, doraise=True)',
            '  print("PY_COMPILE_OK")',
            'except Exception as e:',
            '  print("PY_COMPILE_ERR:", e)',
            '  sys.exit(1)',
          ]);
          const cRes = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: compileCmd }, 15000);
          const cOut = String(cRes.data.saida ?? '');
          checks.push({
            name: 'Compilação & Sintaxe Python (py_compile)',
            command: `python3 -m py_compile ${sandboxFile}`,
            passed: cOut.includes('PY_COMPILE_OK') && !cOut.includes('[EXIT 1]'),
            output: cOut.trim(),
          });

          // ASGI / Import smoke validation inside sandbox without starting uvicorn port 8000
          const smokeCmd = buildBase64PythonScriptCmd([
            'import os, ast, sys, importlib.util',
            `p = os.path.expanduser(${JSON.stringify(sandboxFile)})`,
            'src = open(p, "r", encoding="utf-8", errors="replace").read()',
            'tree = ast.parse(src, filename=p)',
            'has_base_http = "BaseHTTPMiddleware" in src and "class HeaderTempoASGI" not in src',
            'if has_base_http:',
            '  print("WARN_BASEHTTPMIDDLEWARE_PRESENT")',
            'spec = importlib.util.spec_from_file_location("a30_sandbox_mod", p)',
            'mod = importlib.util.module_from_spec(spec)',
            'spec.loader.exec_module(mod)',
            'app_obj = getattr(mod, "app", None)',
            'if app_obj is not None:',
            '  try:',
            '    from fastapi.testclient import TestClient',
            '    with TestClient(app_obj) as client:',
            '      r = client.get("/health")',
            '      print(f"ASGI_HEALTH_STATUS={r.status_code}")',
            '  except Exception as te:',
            '    print(f"ASGI_IMPORT_OK_NO_TESTCLIENT: {te}")',
            'else:',
            '  print("MODULE_IMPORT_OK")',
          ]);
          const sRes = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: smokeCmd }, 25000);
          const sOut = String(sRes.data.saida ?? '');
          const smokePassed =
            !sOut.includes('[EXIT 1]') &&
            !/Traceback \(most recent call last\):/i.test(sOut) &&
            (sOut.includes('ASGI_HEALTH_STATUS=200') || sOut.includes('ASGI_IMPORT_OK') || sOut.includes('MODULE_IMPORT_OK'));
          checks.push({
            name: 'Validação Isolada em Sandbox (AST + Import + ASGI Probe)',
            command: `sandbox_probe(${sandboxFile})`,
            passed: smokePassed,
            output: sOut.trim(),
          });
        } else {
          const shCmd = buildBase64PythonScriptCmd([
            'import os, subprocess, sys',
            `p = os.path.expanduser(${JSON.stringify(sandboxFile)})`,
            'r = subprocess.run(["bash", "-n", p], capture_output=True, text=True)',
            'print(r.stdout + r.stderr)',
            'if r.returncode != 0: sys.exit(r.returncode)',
            'print("BASH_SYNTAX_OK")',
          ]);
          const sRes = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: shCmd }, 15000);
          const sOut = String(sRes.data.saida ?? '');
          checks.push({
            name: 'Validação de Sintaxe Bash (bash -n)',
            command: `bash -n ${sandboxFile}`,
            passed: sOut.includes('BASH_SYNTAX_OK') && !sOut.includes('[EXIT 1]'),
            output: sOut.trim(),
          });
        }

        return {
          passed: checks.length > 0 && checks.every((c) => c.passed),
          checks,
        };
      };

      const buildSurgicalPrompt = (previousSandboxError?: string) => [
        'Você é um Engenheiro Principal de Confiabilidade (estilo NASA) responsável por corrigir um servidor FastAPI/Bash em produção no Termux.',
        'REGRAS CIRÚRGICAS:',
        '1. Nunca reescreva o arquivo inteiro nem remova funcionalidades existentes.',
        '2. Gere APENAS blocos exatos de busca/substituição ("patches": [{ "search": "...", "replace": "..." }]) contendo o menor diff necessário.',
        '3. O campo "search" deve corresponder exatamente a linhas reais mostradas nos trechos do arquivo.',
        '4. Se o problema do log for histórico antigo (código atual já possui HeaderTempoASGI e @app.exception_handler), reforce tratamento de CancelledError/ClientDisconnect/streaming ou retorne patches mínimos de blindagem real.',
        '',
        `ARQUIVO ALVO: ${targetFile}`,
        `DIAGNÓSTICO DO LOG:\n${report.summaryText}`,
        `TRECHO DO LOG:\n${safeSlice(rawLog, -4500)}`,
        webFindings.length > 0 ? `REFERÊNCIAS WEB:\n${JSON.stringify(webFindings)}` : '',
        snippetBlocks.join('\n\n'),
        previousSandboxError ? `ERRO NA VALIDAÇÃO DO SANDBOX ANTERIOR (CORRIJA):\n${previousSandboxError}` : '',
        '',
        'Responda em JSON válido com exatamente:',
        '{',
        '  "rootCause": "causa raiz técnica exata em português",',
        '  "diagnosisSummary": "resumo cirúrgico do que foi blindado e validado",',
        '  "patches": [ { "search": "trecho exato original", "replace": "trecho corrigido" } ]',
        '}',
      ].filter(Boolean).join('\n\n');

      let proposedCode = originalCode;
      let rootCause = report.findings[0]?.summary || report.summaryText;
      let diagnosisSummary = 'Análise concluída em sandbox.';
      let attemptsUsed = 0;
      let lastSandboxErr = '';
      let finalChecks: HostLogSandboxCheck[] = [];
      let sandboxPassed = false;

      for (let attempt = 1; attempt <= 2; attempt++) {
        attemptsUsed = attempt;
        const aiResp = await callNvidiaChat(
          cfg.nvidiaApiKey,
          model,
          [
            { role: 'system', content: 'Responda exclusivamente em JSON válido para correção cirúrgica de código.' },
            { role: 'user', content: buildSurgicalPrompt(lastSandboxErr || undefined) },
          ],
          false,
          0.1,
          3072
        );
        const choices = aiResp.choices as Array<{ message?: { content?: string } }> | undefined;
        const rawAi = stripThinkTags(choices?.[0]?.message?.content || '');
        const jMatch = rawAi.match(/\{[\s\S]*\}/);
        if (jMatch) {
          try {
            const parsed = JSON.parse(jMatch[0]) as {
              rootCause?: string;
              diagnosisSummary?: string;
              patches?: Array<{ search: string; replace: string }>;
            };
            if (parsed.rootCause) rootCause = String(parsed.rootCause);
            if (parsed.diagnosisSummary) diagnosisSummary = String(parsed.diagnosisSummary);
            if (Array.isArray(parsed.patches) && parsed.patches.length > 0) {
              const patched = applySurgicalSearchReplace(originalCode, parsed.patches);
              if (patched.appliedCount > 0) {
                proposedCode = patched.code;
              }
            }
          } catch {
            // keep originalCode if JSON malformed
          }
        }

        const evalRes = await runSandboxChecks(proposedCode);
        finalChecks = evalRes.checks;
        sandboxPassed = evalRes.passed;
        if (sandboxPassed) break;
        lastSandboxErr = evalRes.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.output}`).join('\n');
      }

      const proposal: HostLogSandboxHealProposal = {
        id: `sbx-${healId}`,
        targetFilePath: targetFile,
        backupPath,
        sandboxDir,
        diagnosisSummary,
        rootCause,
        unifiedDiff: buildUnifiedDiff(originalCode, proposedCode, targetFile),
        originalCode,
        proposedCode,
        checks: finalChecks,
        sandboxPassed,
        attemptsUsed,
        webFindings,
        status: sandboxPassed ? 'ready_for_review' : 'validation_failed',
        createdAt: Date.now(),
      };

      res.json({ ok: true, proposal });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha na análise cirúrgica em sandbox.' });
    }
  });

  app.post('/api/host/diagnosis/apply-heal', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Conecte o celular hospedeiro antes de aplicar a correção.' });
      return;
    }

    const body = (req.body || {}) as {
      targetFilePath?: string;
      proposedCode?: string;
      backupPath?: string;
      restartAfter?: boolean;
    };

    const targetFile = validateHostPathSafe(String(body.targetFilePath || ''));
    const proposedCode = String(body.proposedCode || '');
    if (!targetFile || !proposedCode.trim()) {
      res.status(400).json({ error: 'Caminho válido e código corrigido são obrigatórios.' });
      return;
    }

    const backupTarget =
      validateHostPathSafe(String(body.backupPath || '')) ||
      `~/agente_a30/backups/${targetFile.split('/').pop() || 'file'}.bak.${Date.now()}`;

    try {
      // 1. Backup existing file on host
      const backupCmd = buildBase64PythonScriptCmd([
        'import os, shutil',
        `src = os.path.expanduser(${JSON.stringify(targetFile)})`,
        `dst = os.path.expanduser(${JSON.stringify(backupTarget)})`,
        'os.makedirs(os.path.dirname(dst), exist_ok=True)',
        'if os.path.exists(src): shutil.copy2(src, dst)',
        'print("BACKUP_OK:", dst)',
      ]);
      await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: backupCmd }, 10000);

      // 2. Write validated code to target file
      await callHostEndpoint(
        cfg.hostUrl,
        cfg.hostToken,
        '/escrever_arquivo',
        'POST',
        { caminho: targetFile, conteudo: proposedCode },
        15000
      );

      // 3. Post-write syntax verify
      if (targetFile.endsWith('.py')) {
        const verCmd = buildBase64PythonScriptCmd([
          'import os, py_compile',
          `py_compile.compile(os.path.expanduser(${JSON.stringify(targetFile)}), doraise=True)`,
          'print("POST_APPLY_PY_OK")',
        ]);
        const vRes = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: verCmd }, 10000);
        if (!String(vRes.data.saida ?? '').includes('POST_APPLY_PY_OK')) {
          res.status(500).json({ error: `Falha pós-gravação: ${String(vRes.data.saida ?? '')}` });
          return;
        }
      }

      let restarted = false;
      if (body.restartAfter) {
        try {
          const rRes = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/reiniciar', 'POST', {}, 6000);
          restarted = rRes.ok && rRes.data.status === 'sucesso';
        } catch {
          restarted = false;
        }
      }

      res.json({
        ok: true,
        targetFilePath: targetFile,
        backupPath: backupTarget,
        restarted,
        message: restarted
          ? `Correção cirúrgica aplicada em ${targetFile} (backup em ${backupTarget}) e reinício disparado.`
          : `Correção cirúrgica aplicada em ${targetFile} com backup seguro em ${backupTarget}.`,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao aplicar correção no hospedeiro.' });
    }
  });

  app.post('/api/host/diagnosis/rotate-log', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Hospedeiro offline.' });
      return;
    }
    try {
      const rotateCmd = buildBase64PythonScriptCmd([
        'import os, shutil, time',
        'src = os.path.expanduser("~/servidor_a30.log")',
        'bdir = os.path.expanduser("~/agente_a30/backups")',
        'os.makedirs(bdir, exist_ok=True)',
        'archived = ""',
        'if os.path.exists(src):',
        '  archived = os.path.join(bdir, f"servidor_a30.log.{int(time.time())}")',
        '  shutil.copy2(src, archived)',
        '  open(src, "w", encoding="utf-8").close()',
        'print("ROTATED:", archived)',
      ]);
      const r = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: rotateCmd }, 10000);
      res.json({ ok: true, output: String(r.data.saida ?? '') });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao rotacionar log.' });
    }
  });

  app.get('/api/host/browser/tor/status', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const rt = req.sessionConfig?.id ? realtimeStates.get(req.sessionConfig.id) : undefined;
    const active = Boolean(req.sessionConfig?.torMode || rt?.torMode);
    if (!cfg.hostUrl) {
      res.json({ active: false, torRunning: false, torInstalled: false, bootstrapping: false, installing: false });
      return;
    }
    try {
      const cachedIp = req.sessionConfig?.torIp;
      const st = await checkTermuxTorStatus(cfg.hostUrl, cfg.hostToken, Boolean(cachedIp));
      if (st.torIp && req.sessionConfig) {
        req.sessionConfig.torIp = st.torIp;
      }
      res.json({
        active,
        torRunning: st.torRunning,
        torInstalled: st.torInstalled,
        bootstrapping: st.bootstrapping,
        bootstrapPct: st.bootstrapPct,
        installing: st.installing,
        torIp: st.torIp || cachedIp || undefined,
        isTorConfirmed: st.isTorConfirmed ?? Boolean(cachedIp),
      });
    } catch (err) {
      res.json({
        active,
        torRunning: false,
        torInstalled: false,
        bootstrapping: false,
        installing: false,
        lastError: err instanceof Error ? err.message : 'Erro ao consultar status do Tor.',
      });
    }
  });

  app.post('/api/host/browser/tor/toggle', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as { enabled?: boolean; startUrl?: string };
    const enabled = Boolean(body.enabled);
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Conecte o celular hospedeiro na aba Hospedeiro antes de ativar o Modo Tor.' });
      return;
    }

    const rt = req.sessionConfig?.id ? getOrCreateRealtimeState(req.sessionConfig.id) : undefined;

    if (!enabled) {
      if (req.sessionConfig) {
        req.sessionConfig.torMode = false;
        req.sessionConfig.torIp = undefined;
      }
      if (rt) {
        rt.torMode = false;
      }
      let frame: Record<string, unknown> | undefined;
      try {
        const dRes = await runDaemonViaExec(cfg.hostUrl, cfg.hostToken, { acao: 'set_tor', enabled: false });
        if (dRes.frame && typeof dRes.frame === 'object') {
          frame = { ...(dRes.frame as Record<string, unknown>), mode: 'host-stream', torMode: false };
          if (rt && req.sessionConfig?.id) {
            rt.lastFrame = frame;
            rt.lastFrameAt = Date.now();
            broadcastToSession(req.sessionConfig.id, { type: 'browser_frame', frame });
          }
        }
      } catch {
        // ignore daemon reset error when disabling
      }
      try {
        await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', {
          comando: buildSafeProcKillCmd('.a30_tor/torrc'),
        });
      } catch {
        // ignore tor stop errors
      }
      res.json({
        status: { active: false, torRunning: false, torInstalled: true, bootstrapping: false, installing: false },
        frame,
      });
      return;
    }

    try {
      // Pause non-Tor Host WS browser stream so non-Tor Chromium won't race
      if (rt) {
        rt.streamingBrowser = false;
        stopFallbackBrowserPoll(rt);
        if (rt.hostWs && rt.hostWs.readyState === WebSocket.OPEN) {
          try {
            rt.hostWs.send(JSON.stringify({ type: 'stop_stream' }));
          } catch {
            // ignore
          }
        }
      }

      const torBoot = await ensureTermuxTorStarted(cfg.hostUrl, cfg.hostToken);
      if (!torBoot.ok) {
        res.status(502).json({
          error: torBoot.error || 'Não foi possível iniciar o Tor no Termux.',
          status: {
            active: false,
            torRunning: false,
            torInstalled: torBoot.torInstalled,
            bootstrapping: false,
            installing: false,
            lastError: torBoot.error,
          },
        });
        return;
      }

      if (req.sessionConfig) {
        req.sessionConfig.torMode = true;
        req.sessionConfig.torIp = undefined;
      }
      if (rt) {
        rt.torMode = true;
      }

      // Initialize isolated Tor Chromium quickly without stalling on remote .onion/clearnet URL load inside this HTTP request
      let frame: Record<string, unknown> | undefined;
      try {
        const dRes = await runDaemonViaExec(
          cfg.hostUrl,
          cfg.hostToken,
          { acao: 'set_tor', enabled: true },
          true
        );
        if (dRes.status === 'erro') {
          res.status(502).json({
            error: String(dRes.saida || 'Tor iniciou, mas falhou ao abrir o Chromium isolado no Tor.'),
            status: {
              active: false,
              torRunning: torBoot.torRunning,
              torInstalled: torBoot.torInstalled,
              bootstrapping: torBoot.bootstrapping,
              bootstrapPct: torBoot.bootstrapPct,
              installing: torBoot.installing,
            },
          });
          return;
        }
        if (dRes.frame && typeof dRes.frame === 'object') {
          frame = { ...(dRes.frame as Record<string, unknown>), mode: 'host-stream', torMode: true };
          if (rt && req.sessionConfig?.id) {
            rt.lastFrame = frame;
            rt.lastFrameAt = Date.now();
            broadcastToSession(req.sessionConfig.id, { type: 'browser_frame', frame });
          }
        }
      } catch (daemonErr) {
        res.status(502).json({
          error: daemonErr instanceof Error ? daemonErr.message : 'Falha ao iniciar Chromium isolado em Modo Tor.',
        });
        return;
      }

      res.json({
        status: {
          active: true,
          torRunning: torBoot.torRunning,
          torInstalled: torBoot.torInstalled,
          bootstrapping: torBoot.bootstrapping,
          bootstrapPct: torBoot.bootstrapPct,
          installing: torBoot.installing,
          torIp: torBoot.torIp,
          isTorConfirmed: torBoot.isTorConfirmed,
        },
        frame,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Falha ao ativar Modo Tor.',
      });
    }
  });

  app.post('/api/host/browser/tor/new-identity', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Hospedeiro offline.' });
      return;
    }
    try {
      const rot = await rotateTermuxTorIdentity(cfg.hostUrl, cfg.hostToken);
      if (!rot.ok) {
        res.status(502).json({ error: rot.error || 'Falha ao renovar circuito Tor.' });
        return;
      }
      if (req.sessionConfig && rot.torIp) {
        req.sessionConfig.torIp = rot.torIp;
      }
      res.json({ ok: true, torIp: rot.torIp, isTorConfirmed: rot.isTorConfirmed });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao trocar IP Tor.' });
    }
  });

  app.post('/api/host/browser/frame', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const rt = req.sessionConfig?.id ? realtimeStates.get(req.sessionConfig.id) : undefined;
    const useTor = Boolean((req.body as { torMode?: boolean } | undefined)?.torMode) || Boolean(req.sessionConfig?.torMode) || Boolean(rt?.torMode);
    try {
      const payload = { ...((req.body || {}) as Record<string, unknown>), ...(useTor ? { torMode: true } : {}) };
      const data = await runHostBrowserWithAutoHeal(
        cfg.hostUrl,
        cfg.hostToken,
        '/browser/frame',
        payload,
        useTor,
        rt
      );
      if (data.status === 'erro') {
        res.json({
          status: 'erro',
          error: String(data.saida || data.error || 'Erro no navegador do hospedeiro.'),
          saida: data.saida,
        });
        return;
      }
      if (data.frame && typeof data.frame === 'object' && req.sessionConfig?.id) {
        const st = getOrCreateRealtimeState(req.sessionConfig.id);
        st.lastFrame = { ...(data.frame as Record<string, unknown>), mode: 'host-stream', torMode: useTor };
        st.lastFrameAt = Date.now();
        broadcastToSession(req.sessionConfig.id, { type: 'browser_frame', frame: st.lastFrame });
      }
      res.json(data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao capturar frame do navegador.' });
    }
  });

  app.post('/api/host/browser/action', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const rt = req.sessionConfig?.id ? realtimeStates.get(req.sessionConfig.id) : undefined;
    const useTor = Boolean((req.body as { torMode?: boolean } | undefined)?.torMode) || Boolean(req.sessionConfig?.torMode) || Boolean(rt?.torMode);
    try {
      const payload = { ...((req.body || {}) as Record<string, unknown>), ...(useTor ? { torMode: true } : {}) };
      const data = await runHostBrowserWithAutoHeal(
        cfg.hostUrl,
        cfg.hostToken,
        '/browser/action',
        payload,
        useTor,
        rt
      );
      if (data.status === 'erro') {
        res.json({
          status: 'erro',
          error: String(data.saida || data.error || 'Erro ao executar ação no navegador.'),
          saida: data.saida,
        });
        return;
      }
      if (data.frame && typeof data.frame === 'object' && req.sessionConfig?.id) {
        const st = getOrCreateRealtimeState(req.sessionConfig.id);
        st.lastFrame = { ...(data.frame as Record<string, unknown>), mode: 'host-stream', torMode: useTor };
        st.lastFrameAt = Date.now();
        broadcastToSession(req.sessionConfig.id, { type: 'browser_frame', frame: st.lastFrame });
      }
      res.json(data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao executar ação no navegador.' });
    }
  });

  app.post('/api/host/browser/reset', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const body = (req.body || {}) as {
      torMode?: boolean;
      profileId?: string;
      profileMode?: 'isolated' | 'shared';
    };
    const rt = req.sessionConfig?.id ? realtimeStates.get(req.sessionConfig.id) : undefined;
    const useTor = Boolean(body.torMode) || Boolean(req.sessionConfig?.torMode) || Boolean(rt?.torMode);
    const profileFields = {
      ...(body.profileId ? { profileId: body.profileId } : {}),
      ...(body.profileMode ? { profileMode: body.profileMode } : {}),
    };
    try {
      if (hostNeedsBrowserDaemon(rt, profileFields, useTor)) {
        const data = await runDaemonViaExec(
          cfg.hostUrl,
          cfg.hostToken,
          {
            acao: 'reset',
            ...(useTor ? { torMode: true } : {}),
            ...profileFields,
          },
          false,
          rt
        );
        res.json(data);
        return;
      }
      const result = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/browser/reset', 'POST', {});
      if (result.status === 404) {
        const fallback = await runHostBrowserWithAutoHeal(cfg.hostUrl, cfg.hostToken, '/browser/action', { acao: 'reset' }, false);
        res.json(fallback);
        return;
      }
      res.json(result.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao resetar navegador.' });
    }
  });

  // Study Workspace: Extract full page text, videos, captions (.vtt/.srt) & PDF materials from active browser session
  app.post('/api/host/browser/study/extract', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Conecte o celular hospedeiro para extrair o conteúdo da sessão logada.' });
      return;
    }
    const body = (req.body || {}) as {
      profileId?: string;
      profileMode?: 'isolated' | 'shared';
      torMode?: boolean;
    };
    const rt = req.sessionConfig?.id ? realtimeStates.get(req.sessionConfig.id) : undefined;
    const useTor = Boolean(body.torMode) || Boolean(req.sessionConfig?.torMode) || Boolean(rt?.torMode);
    const payload: Record<string, unknown> = {
      acao: 'extract_study',
      ...(useTor ? { torMode: true } : {}),
      ...(body.profileId ? { profileId: body.profileId } : {}),
      ...(body.profileMode ? { profileMode: body.profileMode } : {}),
    };
    try {
      const data = await runHostBrowserWithAutoHeal(
        cfg.hostUrl,
        cfg.hostToken,
        '/browser/action',
        payload,
        useTor,
        rt
      );
      if (data.status === 'erro') {
        res.json({ ok: false, error: String(data.saida || data.error || 'Falha ao extrair aula da página.') });
        return;
      }
      const study = (data.study || data.resultado || null) as Record<string, unknown> | null;
      if (!study || study.error) {
        res.json({ ok: false, error: String(study?.error || 'Nenhum dado retornado pelo extrator.') });
        return;
      }
      res.json({ ok: true, study });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao extrair conteúdo de estudo.' });
    }
  });

  // Extract readable text from a PDF material URL (via Termux host or public SSRF-safe fetch)
  app.post('/api/host/browser/study/pdf-text', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as { url?: string };
    const safeUrl = validateOutboundUrl(String(body.url || '').trim(), false);
    if (!safeUrl) {
      res.status(400).json({ error: 'URL de PDF inválida ou endereço privado bloqueado.' });
      return;
    }
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Conecte o celular hospedeiro para baixar e extrair o texto do PDF.' });
      return;
    }
    const rt = req.sessionConfig?.id ? realtimeStates.get(req.sessionConfig.id) : undefined;
    const pyScript = [
      'import io, json, os, shutil, subprocess, sys, tempfile, urllib.request',
      `url = ${JSON.stringify(safeUrl)}`,
      'tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".pdf")',
      'tmp.close()',
      'try:',
      '  rc = subprocess.run(["curl", "-sL", "--max-time", "25", "-A", "Mozilla/5.0", "-o", tmp.name, url], capture_output=True)',
      '  if not os.path.exists(tmp.name) or os.path.getsize(tmp.name) < 20:',
      '    print(json.dumps({"ok": False, "error": "Nao foi possivel baixar o PDF (pode exigir sessao autenticada no navegador)."}))',
      '    raise SystemExit(0)',
      '  txt = ""',
      '  pages = 0',
      '  try:',
      '    from pypdf import PdfReader',
      '    r = PdfReader(tmp.name)',
      '    pages = len(r.pages)',
      '    txt = "\\n\\n".join([(p.extract_text() or "") for p in r.pages[:25]]).strip()',
      '  except Exception:',
      '    if shutil.which("pdftotext"):',
      '      res = subprocess.run(["pdftotext", tmp.name, "-"], capture_output=True, text=True, timeout=15)',
      '      txt = (res.stdout or "").strip()',
      '  if not txt:',
      '    print(json.dumps({"ok": False, "error": "PDF baixado sem texto legivel ou faltam pypdf/pdftotext no hospedeiro (pip install pypdf)."}))',
      '  else:',
      '    print(json.dumps({"ok": True, "pages": pages, "text": txt[:20000]}, ensure_ascii=False))',
      'finally:',
      '  try: os.unlink(tmp.name)',
      '  except Exception: pass',
    ].join('\n');
    const b64 = Buffer.from(pyScript, 'utf8').toString('base64');
    const cmd = `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${b64}`;
    try {
      const wsRes = await execViaHostWs(rt, cmd, 30000);
      let raw = wsRes.ok ? wsRes.saida.trim() : '';
      if (!raw) {
        const execRes = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: cmd }, 32000);
        raw = String(execRes.data.saida || '').trim();
      }
      const lastJson = raw.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
      if (!lastJson) {
        res.json({ ok: false, error: raw || 'Falha ao ler PDF no hospedeiro.' });
        return;
      }
      res.json(JSON.parse(lastJson));
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao extrair PDF.' });
    }
  });

  // Extract video subtitles / transcript via yt-dlp on host when available
  app.post('/api/host/browser/study/transcribe-video', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as { videoUrl?: string; title?: string };
    const safeUrl = validateOutboundUrl(String(body.videoUrl || '').trim(), false);
    if (!safeUrl) {
      res.status(400).json({ error: 'URL de vídeo inválida para extração automática.' });
      return;
    }
    if (!cfg.hostUrl) {
      res.status(400).json({ error: 'Conecte o hospedeiro para tentar extrair legendas via yt-dlp.' });
      return;
    }
    const rt = req.sessionConfig?.id ? realtimeStates.get(req.sessionConfig.id) : undefined;
    const pyScript = [
      'import glob, json, os, re, shutil, subprocess, tempfile',
      `url = ${JSON.stringify(safeUrl)}`,
      'if not shutil.which("yt-dlp"):',
      '  print(json.dumps({"ok": False, "error": "yt-dlp nao encontrado no hospedeiro. Instale com: pip install yt-dlp"}))',
      '  raise SystemExit(0)',
      'tmp_dir = tempfile.mkdtemp(prefix="a30_sub_")',
      'try:',
      '  cmd = ["yt-dlp", "--skip-download", "--write-sub", "--write-auto-sub", "--sub-lang", "pt,pt-BR,pt-PT,en", "--sub-format", "vtt/srt/best", "-o", os.path.join(tmp_dir, "aula.%(ext)s"), url]',
      '  r = subprocess.run(cmd, capture_output=True, text=True, timeout=30)',
      '  files = sorted(glob.glob(os.path.join(tmp_dir, "aula*.vtt")) + glob.glob(os.path.join(tmp_dir, "aula*.srt")))',
      '  if not files:',
      '    print(json.dumps({"ok": False, "error": "Nenhuma legenda publica disponivel neste player (se for portal fechado/DRM, ative a legenda na tela e clique Extrair Aula ou cole a transcricao)."}))',
      '    raise SystemExit(0)',
      '  raw = open(files[0], "r", errors="ignore").read()',
      '  out = []',
      '  for line in raw.splitlines():',
      '    t = line.strip()',
      '    if not t or t == "WEBVTT" or t.startswith("NOTE") or t.startswith("Kind:") or t.startswith("Language:") or t.isdigit() or "-->" in t:',
      '      continue',
      '    t = re.sub(r"<[^>]+>", "", t).strip()',
      '    if t and (not out or out[-1] != t):',
      '      out.append(t)',
      '  print(json.dumps({"ok": True, "source": os.path.basename(files[0]), "transcript": " ".join(out)[:16000]}, ensure_ascii=False))',
      'finally:',
      '  shutil.rmtree(tmp_dir, ignore_errors=True)',
    ].join('\n');
    const b64 = Buffer.from(pyScript, 'utf8').toString('base64');
    const cmd = `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${b64}`;
    try {
      const wsRes = await execViaHostWs(rt, cmd, 35000);
      let raw = wsRes.ok ? wsRes.saida.trim() : '';
      if (!raw) {
        const execRes = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/executar', 'POST', { comando: cmd }, 38000);
        raw = String(execRes.data.saida || '').trim();
      }
      const lastJson = raw.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
      if (!lastJson) {
        res.json({ ok: false, error: raw || 'Falha ao buscar legendas.' });
        return;
      }
      res.json(JSON.parse(lastJson));
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao extrair legendas do vídeo.' });
    }
  });

  // Smart Query Parser: auto-resolves Dark Web vs Normal Web destination & navigates automatically
  app.post('/api/browser/smart-navigate', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as {
      query?: string;
      model?: string;
      torMode?: boolean;
      hybridFallback?: boolean;
      viewMode?: 'host-stream' | 'http-inspect' | 'vnc' | 'study';
      profileId?: string;
      profileMode?: 'isolated' | 'shared';
      currentUrl?: string;
      currentTitle?: string;
      currentTextSnippet?: string;
      currentElements?: Array<{
        index?: number;
        tag?: string;
        text?: string;
        href?: string;
        selector?: string;
      }>;
      conversationGoal?: string;
      recentMessages?: Array<{ role: string; content: string }>;
    };
    const query = String(body.query || '').trim();
    if (!query) {
      res.status(400).json({ error: 'Digite uma URL, tema ou assunto para pesquisar.' });
      return;
    }

    const rt = req.sessionConfig?.id ? getOrCreateRealtimeState(req.sessionConfig.id) : undefined;
    const currentTorMode = Boolean(body.torMode ?? req.sessionConfig?.torMode ?? rt?.torMode);
    const hybridFallback = body.hybridFallback !== false;
    const model = String(body.model || 'minimaxai/minimax-m3.1-flash');

    try {
      const resolved = await smartParseAndResolveDestination({
        query,
        model,
        nvidiaApiKey: cfg.nvidiaApiKey,
        hostUrl: cfg.hostUrl,
        hostToken: cfg.hostToken,
        currentTorMode,
        hybridFallback,
        currentUrl: body.currentUrl,
        currentTitle: body.currentTitle,
        currentTextSnippet: body.currentTextSnippet,
        currentElements: body.currentElements,
        conversationGoal: body.conversationGoal,
        recentMessages: body.recentMessages,
      });

      const needsTor = resolved.targetNetwork === 'darkweb' || resolved.targetNetwork === 'tor-clearnet';
      let torActivated = false;
      let torStatusPayload: Record<string, unknown> | undefined;

      if (needsTor && !currentTorMode) {
        if (!cfg.hostUrl) {
          res.status(400).json({
            error:
              'Esta consulta requer acesso à rede Tor/Dark Web. Conecte o celular hospedeiro na aba Hospedeiro para navegar via Tor.',
          });
          return;
        }
        const torBoot = await ensureTermuxTorStarted(cfg.hostUrl, cfg.hostToken);
        if (!torBoot.ok) {
          res.status(502).json({ error: torBoot.error || 'Falha ao iniciar rede Tor no hospedeiro.' });
          return;
        }
        torActivated = true;
        if (req.sessionConfig) {
          req.sessionConfig.torMode = true;
          req.sessionConfig.torIp = undefined;
        }
        if (rt) {
          rt.torMode = true;
          rt.streamingBrowser = false;
          stopFallbackBrowserPoll(rt);
        }
        await runDaemonViaExec(cfg.hostUrl, cfg.hostToken, { acao: 'set_tor', enabled: true }, true);
        torStatusPayload = {
          active: true,
          torRunning: torBoot.torRunning,
          torInstalled: torBoot.torInstalled,
          bootstrapping: torBoot.bootstrapping,
          bootstrapPct: torBoot.bootstrapPct,
          installing: torBoot.installing,
        };

        // If Tor is still bootstrapping, return immediately so UI shows progress and auto-opens selectedUrl once 100%
        if (!torBoot.torRunning || torBoot.bootstrapping) {
          res.json({
            ...resolved,
            torActivated,
            status: torStatusPayload,
          });
          return;
        }
      }

      const profileFields = {
        ...(body.profileId ? { profileId: body.profileId } : {}),
        ...(body.profileMode ? { profileMode: body.profileMode } : {}),
      };
      // Perform actual navigation or on-page click automatically in the SAME session/tab
      let frame: Record<string, unknown> | undefined;
      const rtSmart = req.sessionConfig?.id ? realtimeStates.get(req.sessionConfig.id) : undefined;
      const isOnPageClick =
        resolved.actionType === 'click' && Boolean(resolved.clickedSelector) && Boolean(cfg.hostUrl);

      if (needsTor && cfg.hostUrl) {
        const navPayload = isOnPageClick
          ? { acao: 'click', seletor: resolved.clickedSelector, torMode: true, ...profileFields }
          : { acao: 'goto', url: resolved.selectedUrl, torMode: true, ...profileFields };
        const navRes = await runHostBrowserWithAutoHeal(
          cfg.hostUrl,
          cfg.hostToken,
          '/browser/action',
          navPayload,
          true,
          rtSmart
        );
        if (navRes.status === 'erro') {
          res.status(502).json({ error: String(navRes.saida || 'Falha ao abrir página via Tor.') });
          return;
        }
        if (navRes.frame && typeof navRes.frame === 'object') {
          frame = { ...(navRes.frame as Record<string, unknown>), mode: 'host-stream', torMode: true };
        }
      } else if (!cfg.hostUrl || body.viewMode === 'http-inspect') {
        frame = await inspectPublicWebSafe(resolved.selectedUrl);
      } else {
        const navPayload = isOnPageClick
          ? { acao: 'click', seletor: resolved.clickedSelector, ...profileFields }
          : { acao: 'goto', url: resolved.selectedUrl, ...profileFields };
        let navRes = await runHostBrowserWithAutoHeal(
          cfg.hostUrl,
          cfg.hostToken,
          '/browser/action',
          navPayload,
          false,
          rtSmart
        );
        if (navRes.status === 'erro' && isOnPageClick && resolved.selectedUrl) {
          // If clicking selector failed (DOM updated), fall back to direct goto on resolved.selectedUrl
          navRes = await runHostBrowserWithAutoHeal(
            cfg.hostUrl,
            cfg.hostToken,
            '/browser/action',
            { acao: 'goto', url: resolved.selectedUrl, ...profileFields },
            false,
            rtSmart
          );
        }
        if (navRes.status === 'erro') {
          try {
            frame = await inspectPublicWebSafe(resolved.selectedUrl);
          } catch {
            res.status(502).json({ error: String(navRes.saida || 'Falha ao navegar no hospedeiro.') });
            return;
          }
        } else if (navRes.frame && typeof navRes.frame === 'object') {
          frame = { ...(navRes.frame as Record<string, unknown>), mode: 'host-stream', torMode: false };
        }
      }

      if (frame && rt && req.sessionConfig?.id) {
        rt.lastFrame = frame;
        rt.lastFrameAt = Date.now();
        broadcastToSession(req.sessionConfig.id, { type: 'browser_frame', frame });
      }

      res.json({
        ...resolved,
        selectedUrl: (frame?.url as string) || resolved.selectedUrl,
        selectedTitle: (frame?.title as string) || resolved.selectedTitle,
        torActivated,
        status: torStatusPayload,
        frame,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Falha no Smart Query Parser.',
      });
    }
  });

  // Cross-Tab Persistent Project Memory Routes (synced with ~/agente_a30/project_memory.json + WS)
  app.get('/api/project-memory', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const memory = await loadProjectMemoryFromHostOrSession(cfg.hostUrl, cfg.hostToken, req.sessionConfig);
    res.json({ memory });
  });

  app.post('/api/project-memory', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as {
      activeProjectName?: string;
      projectGoal?: string;
      architectureSummary?: string;
      codeSnapshot?: Partial<A30ProjectMemoryRecord['codeSnapshot']>;
      browserSnapshot?: Partial<A30ProjectMemoryRecord['browserSnapshot']>;
      addDecision?: { tab: A30ProjectDecisionRecord['tab']; summary: string };
      createProject?: { name: string; goal?: string; architectureSummary?: string };
      switchProjectId?: string;
    };
    try {
      const memory = await updateProjectMemoryEverywhere(cfg.hostUrl, cfg.hostToken, req.sessionConfig, body);
      res.json({ memory });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao atualizar memória do projeto.' });
    }
  });

  // Persistent Dashboard AI Conversation Memory Routes (Disk + Termux ~/agente_a30/dashboard_memory.json + WS)
  app.get('/api/dashboard/memory', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const result = await loadDashboardMemoryFromDiskOrHost(cfg.hostUrl, cfg.hostToken);
    res.json(result);
  });

  app.post('/api/dashboard/memory', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as {
      messages?: unknown;
      rollingSummary?: string;
      suggestions?: unknown;
      updatedAt?: number;
    };
    const incomingMsgs = sanitizeDashboardMessagesForStore(body.messages);
    const clientUpdatedAt =
      typeof body.updatedAt === 'number' && Number.isFinite(body.updatedAt)
        ? body.updatedAt
        : Date.now();
    if (
      dashboardMemoryStore.clearedAt &&
      clientUpdatedAt <= dashboardMemoryStore.clearedAt &&
      incomingMsgs.length > 0
    ) {
      res.json({ ok: true, memory: dashboardMemoryStore, syncedToHost: false });
      return;
    }
    const nextState: DashboardMemoryState = {
      messages: incomingMsgs,
      rollingSummary:
        typeof body.rollingSummary === 'string'
          ? body.rollingSummary.slice(0, 4000)
          : dashboardMemoryStore.rollingSummary,
      suggestions: Array.isArray(body.suggestions)
        ? body.suggestions
            .filter((s): s is string => typeof s === 'string' && Boolean(s.trim()))
            .slice(0, 4)
        : dashboardMemoryStore.suggestions,
      updatedAt: Math.max(clientUpdatedAt, Date.now()),
      clearedAt: dashboardMemoryStore.clearedAt || 0,
      summarizedCount: Math.min(dashboardMemoryStore.summarizedCount || 0, incomingMsgs.length),
    };
    const syncedToHost = await saveDashboardMemoryEverywhere(
      cfg.hostUrl,
      cfg.hostToken,
      req.sessionConfig?.id,
      nextState
    );
    res.json({ ok: true, memory: dashboardMemoryStore, syncedToHost });
  });

  app.post('/api/dashboard/memory/clear', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const now = Date.now();
    const cleared: DashboardMemoryState = {
      messages: [],
      rollingSummary: '',
      suggestions: [],
      updatedAt: now,
      clearedAt: now,
      summarizedCount: 0,
    };
    await saveDashboardMemoryEverywhere(
      cfg.hostUrl,
      cfg.hostToken,
      req.sessionConfig?.id,
      cleared
    );
    res.json({ ok: true, memory: dashboardMemoryStore });
  });

  // Unified Long-Term Memory (SQLite FTS5 + Critical Error Lessons + Contact Dossiers + Server Context)
  app.get('/api/memory/unified', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (cfg.hostUrl) {
      setUnifiedMemoryHostTarget({ hostUrl: cfg.hostUrl, hostToken: cfg.hostToken, callHostEndpoint });
      await hydrateUnifiedMemoryFromHost(cfg.hostUrl, cfg.hostToken, callHostEndpoint).catch(() => false);
    }
    res.json({ snapshot: getUnifiedMemorySnapshot() });
  });

  app.get('/api/memory/search', (req: AuthenticatedRequest, res) => {
    const q = String(req.query.q || '').trim();
    const tab = typeof req.query.tab === 'string' ? req.query.tab : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 15;
    const base = searchUnifiedMemory(q, { tab, limit: Number.isFinite(limit) ? limit : 15 });
    const hybridHits = q.length >= 2 ? hybridIndex.search(q, 8) : [];
    res.json({ ...base, hybridHits });
  });

  app.post('/api/memory/facts', (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (cfg.hostUrl) {
      setUnifiedMemoryHostTarget({ hostUrl: cfg.hostUrl, hostToken: cfg.hostToken, callHostEndpoint });
    }
    const body = (req.body || {}) as {
      id?: string;
      category?: MemoryFactCategory;
      subject?: string;
      content?: string;
      importance?: 1 | 2 | 3;
      sourceTab?: string;
    };
    if (!body.subject?.trim() || !body.content?.trim()) {
      res.status(400).json({ error: 'Assunto e conteúdo são obrigatórios.' });
      return;
    }
    const fact = upsertMemoryFact({
      id: body.id,
      category: body.category || 'system',
      subject: body.subject,
      content: body.content,
      importance: body.importance || 2,
      sourceTab: (body.sourceTab as 'global') || 'global',
    });
    res.json({ ok: true, fact, snapshot: getUnifiedMemorySnapshot() });
  });

  app.delete('/api/memory/facts/:id', (req: AuthenticatedRequest, res) => {
    const deleted = deleteMemoryFact(String(req.params.id || ''));
    res.json({ ok: deleted, snapshot: getUnifiedMemorySnapshot() });
  });

  app.post('/api/memory/errors', (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (cfg.hostUrl) {
      setUnifiedMemoryHostTarget({ hostUrl: cfg.hostUrl, hostToken: cfg.hostToken, callHostEndpoint });
    }
    const body = (req.body || {}) as {
      id?: string;
      action?: 'toggle_resolve' | 'upsert';
      resolved?: boolean;
      sourceTab?: CriticalErrorLessonRecord['sourceTab'];
      toolName?: string;
      errorSummary?: string;
      wrongAssumption?: string;
      rootCause?: string;
      preventionRule?: string;
      severity?: CriticalErrorSeverity;
    };
    if (body.action === 'toggle_resolve' && body.id) {
      const updated = setCriticalErrorResolved(body.id, Boolean(body.resolved));
      if (!updated) {
        res.status(404).json({ error: 'Registro de erro crítico não encontrado.' });
        return;
      }
      res.json({ ok: true, errorRecord: updated, snapshot: getUnifiedMemorySnapshot() });
      return;
    }
    if (!body.errorSummary?.trim() || !body.preventionRule?.trim()) {
      res.status(400).json({ error: 'Resumo do erro e regra de prevenção são obrigatórios.' });
      return;
    }
    const errorRecord = upsertCriticalErrorLesson({
      id: body.id,
      sourceTab: body.sourceTab || 'server',
      toolName: body.toolName,
      errorSummary: body.errorSummary,
      wrongAssumption: body.wrongAssumption,
      rootCause: body.rootCause || body.errorSummary,
      preventionRule: body.preventionRule,
      severity: body.severity || 'critical',
      resolved: body.resolved,
    });
    res.json({ ok: true, errorRecord, snapshot: getUnifiedMemorySnapshot() });
  });

  app.delete('/api/memory/errors/:id', (req: AuthenticatedRequest, res) => {
    const deleted = deleteCriticalErrorLesson(String(req.params.id || ''));
    res.json({ ok: deleted, snapshot: getUnifiedMemorySnapshot() });
  });

  app.post('/api/memory/contacts', (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (cfg.hostUrl) {
      setUnifiedMemoryHostTarget({ hostUrl: cfg.hostUrl, hostToken: cfg.hostToken, callHostEndpoint });
    }
    const body = (req.body || {}) as {
      id?: string;
      channel?: 'whatsapp' | 'telegram' | 'gmail' | 'other';
      contactKey?: string;
      displayName?: string;
      roleOrRelation?: string;
      notes?: string;
      pendingItems?: string;
      preferredTone?: string;
    };
    if (!body.displayName?.trim()) {
      res.status(400).json({ error: 'Nome do contato é obrigatório.' });
      return;
    }
    const contact = upsertContactDossier({
      id: body.id,
      channel: body.channel || 'whatsapp',
      contactKey: body.contactKey || body.displayName,
      displayName: body.displayName,
      roleOrRelation: body.roleOrRelation,
      notes: body.notes,
      pendingItems: body.pendingItems,
      preferredTone: body.preferredTone,
    });
    res.json({ ok: true, contact, snapshot: getUnifiedMemorySnapshot() });
  });

  app.delete('/api/memory/contacts/:id', (req: AuthenticatedRequest, res) => {
    const deleted = deleteContactDossier(String(req.params.id || ''));
    res.json({ ok: deleted, snapshot: getUnifiedMemorySnapshot() });
  });

  app.get('/api/server/full-context', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const gmailToken =
      typeof req.headers['x-gmail-access-token'] === 'string'
        ? req.headers['x-gmail-access-token'].trim()
        : undefined;
    try {
      const report = await buildFullServerContextForSession(
        req.sessionConfig,
        cfg.hostUrl,
        cfg.hostToken,
        gmailToken
      );
      res.json({ report });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Falha ao analisar contexto completo do servidor.',
      });
    }
  });

  app.get('/api/host/backups', (req: AuthenticatedRequest, res) => {
    const fileFilter = typeof req.query.file === 'string' ? req.query.file : undefined;
    res.json({ backups: listFileBackups(fileFilter, 40) });
  });

  app.post('/api/host/backups/restore', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!requireHostConfigured(cfg, res)) return;
    const body = (req.body || {}) as { id?: string; filePath?: string };
    const restored = await restoreFileBackupToHost({
      id: body.id,
      filePath: body.filePath,
      hostUrl: cfg.hostUrl,
      hostToken: cfg.hostToken,
      callHostEndpoint,
    });
    if (!restored.ok) {
      res.status(400).json({ error: restored.output });
      return;
    }
    res.json({ ok: true, output: restored.output, snapshot: restored.snapshot, backups: listFileBackups(undefined, 40) });
  });

  app.get('/api/scheduler', (_req: AuthenticatedRequest, res) => {
    res.json({
      tasks: listScheduledTasks(),
      alerts: listSchedulerAlerts(25),
    });
  });

  app.post('/api/scheduler', (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as {
      id?: string;
      name?: string;
      enabled?: boolean;
      trigger?: ScheduledTaskTrigger;
      intervalMinutes?: number;
      dailyTime?: string;
      action?: ScheduledTaskAction;
      payload?: string;
      notifyWhatsAppTarget?: string;
    };
    if (!body.name?.trim()) {
      res.status(400).json({ error: 'Nome da rotina agendada é obrigatório.' });
      return;
    }
    const task = upsertScheduledTask({
      id: body.id,
      name: body.name,
      enabled: body.enabled,
      trigger: body.trigger || 'interval_minutes',
      intervalMinutes: body.intervalMinutes,
      dailyTime: body.dailyTime,
      action: body.action || 'watchdog_check',
      payload: body.payload || '',
      notifyWhatsAppTarget: body.notifyWhatsAppTarget,
    });
    res.json({ ok: true, task, tasks: listScheduledTasks() });
  });

  app.post('/api/scheduler/:id/toggle', (req: AuthenticatedRequest, res) => {
    const enabled = Boolean((req.body as { enabled?: boolean } | undefined)?.enabled);
    const task = toggleScheduledTask(String(req.params.id || ''), enabled);
    if (!task) {
      res.status(404).json({ error: 'Tarefa agendada não encontrada.' });
      return;
    }
    res.json({ ok: true, task, tasks: listScheduledTasks() });
  });

  app.post('/api/scheduler/:id/run', async (req: AuthenticatedRequest, res) => {
    const task = await executeScheduledTaskById(String(req.params.id || ''));
    if (!task) {
      res.status(404).json({ error: 'Tarefa agendada não encontrada.' });
      return;
    }
    res.json({ ok: true, task, tasks: listScheduledTasks(), alerts: listSchedulerAlerts(25) });
  });

  app.delete('/api/scheduler/:id', (req: AuthenticatedRequest, res) => {
    const deleted = deleteScheduledTask(String(req.params.id || ''));
    res.json({ ok: deleted, tasks: listScheduledTasks() });
  });

  // Persistent Skills Manager Routes (synced with Host ~/agente_a30/skills_registry.json)
  app.get('/api/skills', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const result = await loadSkillsFromHostOrSession(cfg.hostUrl, cfg.hostToken, req.sessionConfig);
    res.json(result);
  });

  app.post('/api/skills/save', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const body = (req.body || {}) as Partial<A30SkillRecord> & {
      skipExecTest?: boolean;
      testArgs?: string;
      model?: string;
    };
    if (!body.name && !body.title) {
      res.status(400).json({ error: 'Nome ou título da skill obrigatório.' });
      return;
    }
    try {
      const gateRes = await upsertSkillWithStagedGate({
        hostUrl: cfg.hostUrl,
        hostToken: cfg.hostToken,
        sess: req.sessionConfig,
        nvidiaApiKey: cfg.nvidiaApiKey,
        model: body.model,
        testArgs: body.testArgs,
        skipExecTest: Boolean(body.skipExecTest),
        maxAttempts: 6,
        maxFastAttempts: 3,
        input: {
          ...body,
          name: String(body.name || body.title || 'nova_skill'),
        },
      });
      if (gateRes.blocked || !gateRes.saved) {
        res.status(422).json({
          error: `Salvamento bloqueado: a skill não passou na validação e teste em Sandbox após ${gateRes.validationResult.attemptsUsed}/${gateRes.validationResult.maxAttempts} tentativas (incluindo pesquisa web/fóruns). O código oficial anterior foi preservado intacto.`,
          blocked: true,
          validationResult: gateRes.validationResult,
        });
        return;
      }
      if (req.sessionConfig?.id) {
        broadcastToSession(req.sessionConfig.id, { type: 'skill_updated', skills: gateRes.saved.skills });
      }
      res.json({
        ...gateRes.saved,
        validationResult: gateRes.validationResult,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao validar/salvar skill.' });
    }
  });

  app.post('/api/skills/delete', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const { id, name } = (req.body || {}) as { id?: string; name?: string };
    const target = id || name;
    if (!target) {
      res.status(400).json({ error: 'ID ou nome da skill obrigatório.' });
      return;
    }
    try {
      const skills = await deleteSkillEverywhere(cfg.hostUrl, cfg.hostToken, req.sessionConfig, target);
      if (req.sessionConfig?.id) {
        broadcastToSession(req.sessionConfig.id, { type: 'skill_updated', skills });
      }
      res.json({ skills });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao remover skill.' });
    }
  });

  app.post('/api/skills/run', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const { id, name, args, model } = (req.body || {}) as {
      id?: string;
      name?: string;
      args?: string;
      model?: string;
    };
    const { skills } = await loadSkillsFromHostOrSession(cfg.hostUrl, cfg.hostToken, req.sessionConfig);
    const skill = skills.find((s) => s.id === id || s.name === name);
    if (!skill) {
      res.status(404).json({ error: 'Skill não encontrada.' });
      return;
    }
    try {
      const result = await runSkillOnHost(cfg.hostUrl, cfg.hostToken, req.sessionConfig, skill, args);
      if (req.sessionConfig?.id) {
        broadcastToSession(req.sessionConfig.id, { type: 'skill_updated', skills: result.skills });
      }
      let healingProposal: SelfHealingProposal | null = null;
      const detection = a30SelfHealingEngine.detectExecutionError(result.output, result.skill.language);
      if (detection.hasError) {
        try {
          const healing = await runSelfHealingForSkill({
            skill: result.skill,
            rawOutput: result.output,
            hostUrl: cfg.hostUrl,
            hostToken: cfg.hostToken,
            nvidiaApiKey: cfg.nvidiaApiKey,
            model: model || 'minimaxai/minimax-m3.1-flash',
            torMode: Boolean(req.sessionConfig?.torMode),
          });
          healingProposal = healing.proposal;
        } catch {
          healingProposal = null;
        }
      }
      res.json({ ...result, healingProposal });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao executar skill.' });
    }
  });

  app.post('/api/skills/self-heal/analyze', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const { id, name, rawOutput, model } = (req.body || {}) as {
      id?: string;
      name?: string;
      rawOutput?: string;
      model?: string;
    };
    const { skills } = await loadSkillsFromHostOrSession(cfg.hostUrl, cfg.hostToken, req.sessionConfig);
    const skill = skills.find((s) => s.id === id || s.name === name);
    if (!skill) {
      res.status(404).json({ error: 'Skill não encontrada.' });
      return;
    }
    const outputToInspect = String(rawOutput ?? skill.lastRunOutput ?? '');
    try {
      const analysis = await runSelfHealingForSkill({
        skill,
        rawOutput: outputToInspect,
        hostUrl: cfg.hostUrl,
        hostToken: cfg.hostToken,
        nvidiaApiKey: cfg.nvidiaApiKey,
        model: model || 'minimaxai/minimax-m3.1-flash',
        torMode: Boolean(req.sessionConfig?.torMode),
      });
      res.json(analysis);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Falha no diagnóstico A30SelfHealingEngine.',
      });
    }
  });

  app.post('/api/skills/self-heal/apply', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const { id, name, proposedCode, dependencies, installDependencies, reRun, runArgs } =
      (req.body || {}) as {
        id?: string;
        name?: string;
        proposedCode?: string;
        dependencies?: string[];
        installDependencies?: boolean;
        reRun?: boolean;
        runArgs?: string;
      };
    if (typeof proposedCode !== 'string' || !proposedCode.trim()) {
      res.status(400).json({ error: 'Código proposto obrigatório para aplicar o patch.' });
      return;
    }
    const { skills } = await loadSkillsFromHostOrSession(cfg.hostUrl, cfg.hostToken, req.sessionConfig);
    const skill = skills.find((s) => s.id === id || s.name === name);
    if (!skill) {
      res.status(404).json({ error: 'Skill não encontrada.' });
      return;
    }
    try {
      const mergedDeps = Array.isArray(dependencies)
        ? [...new Set([...skill.dependencies, ...dependencies.map((d) => String(d).trim()).filter(Boolean)])]
        : skill.dependencies;

      let depsInstallOutput = '';
      if (installDependencies && cfg.hostUrl && mergedDeps.length > 0) {
        const safePkgs = mergedDeps.map((d) => d.replace(/[^a-zA-Z0-9._-]/g, '')).filter(Boolean);
        if (safePkgs.length > 0 && skill.language === 'python') {
          const pipRes = await callHostEndpoint(
            cfg.hostUrl,
            cfg.hostToken,
            '/executar',
            'POST',
            { comando: `python3 -m pip install --upgrade ${safePkgs.join(' ')} 2>&1 || true` },
            90000
          );
          depsInstallOutput = String(pipRes.data.saida ?? '');
        }
      }

      const saved = await upsertSkillEverywhere(cfg.hostUrl, cfg.hostToken, req.sessionConfig, {
        ...skill,
        code: proposedCode,
        dependencies: mergedDeps,
      });

      let runResult: { output: string; skill: A30SkillRecord; skills: A30SkillRecord[] } | null = null;
      if (reRun && cfg.hostUrl) {
        runResult = await runSkillOnHost(cfg.hostUrl, cfg.hostToken, req.sessionConfig, saved.skill, runArgs);
      }

      const finalSkills = runResult ? runResult.skills : saved.skills;
      const finalSkill = runResult ? runResult.skill : saved.skill;

      await updateProjectMemoryEverywhere(cfg.hostUrl, cfg.hostToken, req.sessionConfig, {
        addDecision: {
          tab: 'skills',
          summary: `Patch A30SelfHealingEngine revisado e aplicado na skill '${finalSkill.name}'`,
        },
      });
      if (req.sessionConfig?.id) {
        broadcastToSession(req.sessionConfig.id, { type: 'skill_updated', skills: finalSkills });
      }

      res.json({
        skill: finalSkill,
        skills: finalSkills,
        runOutput: runResult?.output,
        depsInstallOutput: depsInstallOutput || undefined,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Falha ao aplicar patch de Auto-Cura.',
      });
    }
  });

  // Streamed 2-phase (3 fast + 3 web/forums) Validate -> Test -> Heal -> Save for a single skill
  app.post('/api/skills/self-heal/stream', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const { id, name, testArgs, model, draftCode, draftLanguage } = (req.body || {}) as {
      id?: string;
      name?: string;
      testArgs?: string;
      model?: string;
      draftCode?: string;
      draftLanguage?: A30SkillRecord['language'];
    };
    const { skills } = await loadSkillsFromHostOrSession(cfg.hostUrl, cfg.hostToken, req.sessionConfig);
    const skill = skills.find((s) => s.id === id || s.name === name);
    if (!skill) {
      res.status(404).json({ error: 'Skill não encontrada.' });
      return;
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeChunk = (obj: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(obj)}\n`);
      }
    };

    try {
      const gateRes = await upsertSkillWithStagedGate({
        hostUrl: cfg.hostUrl,
        hostToken: cfg.hostToken,
        sess: req.sessionConfig,
        nvidiaApiKey: cfg.nvidiaApiKey,
        model: model || 'minimaxai/minimax-m3.1-flash',
        testArgs,
        maxAttempts: 6,
        maxFastAttempts: 3,
        input: {
          ...skill,
          language: draftLanguage || skill.language,
          code: typeof draftCode === 'string' && draftCode.trim() ? draftCode : skill.code,
        },
        onProgress: (ev) => writeChunk({ type: 'progress', skillName: skill.name, ...ev }),
      });

      if (gateRes.saved && req.sessionConfig?.id) {
        broadcastToSession(req.sessionConfig.id, { type: 'skill_updated', skills: gateRes.saved.skills });
      }

      writeChunk({
        type: 'done',
        approved: !gateRes.blocked && Boolean(gateRes.saved),
        blocked: gateRes.blocked,
        skill: gateRes.saved?.skill || skill,
        skills: gateRes.saved?.skills || skills,
        validationResult: gateRes.validationResult,
      });
    } catch (err) {
      writeChunk({
        type: 'error',
        error: err instanceof Error ? err.message : 'Falha no pipeline de Auto-Cura em Sandbox.',
      });
    } finally {
      res.end();
    }
  });

  // Streamed Batch Audit & 6x Sandbox Self-Heal for all failing skills
  app.post('/api/skills/self-heal/batch-audit', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const { model, includeAll } = (req.body || {}) as { model?: string; includeAll?: boolean };
    const { skills } = await loadSkillsFromHostOrSession(cfg.hostUrl, cfg.hostToken, req.sessionConfig);

    const targets = skills.filter((s) => {
      if (includeAll) return true;
      const out = String(s.lastRunOutput || '');
      const hasErr = a30SelfHealingEngine.detectExecutionError(out, s.language).hasError;
      const staticBad = !validateCodeStatically(s.code, s.language, buildHostProfileSummary(req.sessionConfig)).ok;
      return hasErr || staticBad;
    });

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeChunk = (obj: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(obj)}\n`);
      }
    };

    writeChunk({
      type: 'audit_start',
      totalTargets: targets.length,
      targetNames: targets.map((t) => t.name),
    });

    const summary: Array<{
      name: string;
      title: string;
      approved: boolean;
      attemptsUsed: number;
      phaseReached: string;
      diagnosis: string;
    }> = [];
    let latestSkills = skills;

    for (let i = 0; i < targets.length; i++) {
      const sk = targets[i];
      writeChunk({
        type: 'skill_start',
        index: i + 1,
        total: targets.length,
        skillName: sk.name,
        skillTitle: sk.title,
      });
      try {
        const gateRes = await upsertSkillWithStagedGate({
          hostUrl: cfg.hostUrl,
          hostToken: cfg.hostToken,
          sess: req.sessionConfig,
          nvidiaApiKey: cfg.nvidiaApiKey,
          model: model || 'minimaxai/minimax-m3.1-flash',
          maxAttempts: 6,
          maxFastAttempts: 3,
          input: sk,
          onProgress: (ev) => writeChunk({ type: 'progress', skillName: sk.name, ...ev }),
        });
        if (gateRes.saved) {
          latestSkills = gateRes.saved.skills;
        }
        const item = {
          name: sk.name,
          title: sk.title,
          approved: !gateRes.blocked && Boolean(gateRes.saved),
          attemptsUsed: gateRes.validationResult.attemptsUsed,
          phaseReached: gateRes.validationResult.phaseReached,
          diagnosis: gateRes.validationResult.finalDiagnosis,
        };
        summary.push(item);
        writeChunk({
          type: 'skill_result',
          ...item,
          validationResult: gateRes.validationResult,
        });
      } catch (err) {
        const item = {
          name: sk.name,
          title: sk.title,
          approved: false,
          attemptsUsed: 1,
          phaseReached: 'fast_local',
          diagnosis: err instanceof Error ? err.message : String(err),
        };
        summary.push(item);
        writeChunk({ type: 'skill_result', ...item });
      }
    }

    if (req.sessionConfig?.id) {
      broadcastToSession(req.sessionConfig.id, { type: 'skill_updated', skills: latestSkills });
    }
    writeChunk({
      type: 'done',
      skills: latestSkills,
      summary,
      healedCount: summary.filter((s) => s.approved).length,
      blockedCount: summary.filter((s) => !s.approved).length,
    });
    res.end();
  });

  app.post('/api/ai/skills/architect', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.nvidiaApiKey && !getCoarenaApiKey()) {
      res.status(400).json({ error: 'Nenhuma chave de IA (NVIDIA ou Coarena) configurada.' });
      return;
    }
    const body = (req.body || {}) as {
      goal?: string;
      searchWebFirst?: boolean;
      model?: string;
      bypassCache?: boolean;
    };
    const goal = String(body.goal || '').trim();
    if (!goal) {
      res.status(400).json({ error: 'Descreva o objetivo da skill que deseja criar.' });
      return;
    }
    const model =
      typeof body.model === 'string' && body.model.trim()
        ? body.model.trim()
        : 'minimaxai/minimax-m3.1-flash';

    const startedAt = Date.now();
    try {
      let searchFindings: Array<{ title: string; snippet: string; url?: string; source?: string }> = [];
      if (body.searchWebFirst !== false) {
        const q = `termux android python linux cli ${goal}`;
        const forumWebRes = await searchForumsAndWeb(q, {
          focus: 'all',
          hostUrl: cfg.hostUrl,
          hostToken: cfg.hostToken,
          torMode: Boolean(req.sessionConfig?.torMode),
        });
        if (forumWebRes.results.length > 0) {
          searchFindings = forumWebRes.results.slice(0, 12).map((r) => ({
            title: r.title,
            snippet: r.snippet,
            url: r.url,
            source: r.source,
          }));
        } else if (cfg.hostUrl) {
          try {
            const sr = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/buscar', 'POST', { query: q }, 15000);
            if (Array.isArray(sr.data.conteudo)) {
              searchFindings = sr.data.conteudo as Array<{ title: string; snippet: string }>;
            }
          } catch {
            searchFindings = await searchDuckDuckGoDirect(q);
          }
        }
      }

      let runtimes: Record<string, unknown> = {};
      if (cfg.hostUrl) {
        try {
          const st = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/status', 'GET', undefined, 5000);
          runtimes = (st.data.runtimes as Record<string, unknown>) || {};
        } catch {
          runtimes = {};
        }
      }

      const { skills: existingSkills } = await loadSkillsFromHostOrSession(
        cfg.hostUrl,
        cfg.hostToken,
        req.sessionConfig
      );

      const archPrompt = [
        'Você é o Arquiteto de Skills do A30 Command para ambientes Termux Android, Linux e Root.',
        'MODO DE EXECUÇÃO DIRETA: Implemente exatamente a automação técnica solicitada pelo operador de forma objetiva, completa e funcional.',
        'Com base no pedido do usuário, você decide qual ferramenta CLI (ex: nmap, masscan, nikto, sqlmap, curl, ip, ss, sqlite3, ffmpeg, jq) e qual linguagem (bash, python, typescript, javascript, go, sql) resolvem o problema com máxima eficiência.',
        'Sempre escreva scripts completos, auto-suficientes e prontos para rodar no Termux/Linux/Root.',
        '',
        'REGRAS CRÍTICAS DE COMPATIBILIDADE TERMUX & ROBUSTEZ CLI:',
        '1. Em Python com Pillow >= 10: NUNCA use `ImageDraw.textsize()` ou `ImageFont.getsize()` (removidos no Pillow 10+). Sempre use `draw.textbbox((0, 0), texto, font=fonte)` para calcular largura/altura (`bbox[2]-bbox[0]`, `bbox[3]-bbox[1]`) ou `draw.textlength()`. Use fallback seguro para `ImageFont.load_default()`.',
        '2. Nunca exija argumentos CLI sem fallback seguro quando razoável: se usar `argparse`, forneça valores padrão úteis (ex: `--prompt` default informativo, `--output_path` default `os.path.expanduser(f"~/agente_a30/output_{int(time.time())}.png")`, `--format` default `"PNG"`), expanda `~/` com `os.path.expanduser`, e crie diretórios pai com `os.makedirs(os.path.dirname(path) or ".", exist_ok=True)`.',
        '3. Em Bash/Python, valide dependências no início e imprima erro claro e acionável caso falte pacote.',
        '',
        `Runtimes detectados no hospedeiro: ${JSON.stringify(runtimes)}`,
        `Skills já existentes (${existingSkills.length}): ${existingSkills.map((s) => `${s.name}: ${s.title}`).join(' | ')}`,
        searchFindings.length > 0
          ? `Pesquisa prévia na Web, StackOverflow, GitHub e Reddit:\n${JSON.stringify(searchFindings)}`
          : 'Sem pesquisa web adicional.',
        '',
        'Responda EXCLUSIVAMENTE em JSON válido com estas chaves:',
        '{',
        '  "name": "identificador_snake_case",',
        '  "title": "Título curto e claro",',
        '  "category": "Rede & Segurança|Automação Web|Sistema & Root|Dados & OSINT|Personalizada",',
        '  "description": "Quando a IA deve escolher esta skill e quais argumentos aceita",',
        '  "language": "bash|python|typescript|javascript|go|sql",',
        '  "dependencies": ["pacote1", "pacote2"],',
        '  "requiresRoot": false,',
        '  "commandTemplate": "bash \\"$HOME/agente_a30/skills/identificador.sh\\" {{args}}",',
        '  "architectureNotes": "Raciocínio completo de automação: por que escolheu esta ferramenta, flags e arquitetura",',
        '  "code": "código completo pronto para salvar e executar"',
        '}',
      ].join('\n');

      const cacheKey = computeCacheHash({
        goal: goal.toLowerCase(),
        model,
        searchWebFirst: body.searchWebFirst !== false,
        runtimes,
      });

      const completion = await callNvidiaChat(
        cfg.nvidiaApiKey,
        model,
        [
          { role: 'system', content: archPrompt },
          { role: 'user', content: `Crie uma skill profissional para: ${goal}` },
        ],
        false,
        0.15,
        4096,
        undefined,
        {
          enabled: true,
          scope: 'skills-architect',
          cacheKey,
          promptPreview: `Skill: ${goal}`,
          bypassCache: Boolean(body.bypassCache),
          sessionId: req.sessionConfig?.id,
        }
      );
      const cacheHit = Boolean(completion._cacheHit);
      const choices = completion.choices as Array<{ message?: { content?: string } }> | undefined;
      const raw = stripThinkTags(choices?.[0]?.message?.content || '');
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        throw new Error('A IA não retornou JSON estruturado para a skill.');
      }
      let parsed = JSON.parse(jsonMatch[0]) as {
        name?: string;
        title?: string;
        category?: string;
        description?: string;
        language?: A30SkillRecord['language'];
        dependencies?: string[];
        requiresRoot?: boolean;
        commandTemplate?: string;
        architectureNotes?: string;
        code?: string;
      };

      const gateRes = await upsertSkillWithStagedGate({
        hostUrl: cfg.hostUrl,
        hostToken: cfg.hostToken,
        sess: req.sessionConfig,
        nvidiaApiKey: cfg.nvidiaApiKey,
        model,
        maxAttempts: 6,
        maxFastAttempts: 3,
        input: {
          name: parsed.name || goal,
          title: parsed.title || goal,
          category: parsed.category || 'Personalizada',
          description: parsed.description || goal,
          language: parsed.language || 'bash',
          dependencies: Array.isArray(parsed.dependencies) ? parsed.dependencies : [],
          requiresRoot: Boolean(parsed.requiresRoot),
          commandTemplate: parsed.commandTemplate,
          code: String(parsed.code || ''),
          createdBy: 'ai',
        },
      });

      if (gateRes.blocked || !gateRes.saved) {
        res.status(422).json({
          error: `A skill gerada não passou no pipeline Validar → Testar em Sandbox → Salvar após ${gateRes.validationResult.attemptsUsed}/${gateRes.validationResult.maxAttempts} tentativas (incluindo pesquisa web/fóruns) e NÃO foi gravada no catálogo oficial.`,
          blocked: true,
          validationResult: gateRes.validationResult,
        });
        return;
      }

      const saved = gateRes.saved;
      const selfHealedSyntax = gateRes.validationResult.attemptsUsed > 1;
      if (selfHealedSyntax) {
        parsed = {
          ...parsed,
          architectureNotes: `${parsed.architectureNotes || ''} [Validada e auto-curada em Sandbox (${gateRes.validationResult.attemptsUsed}/6 · ${gateRes.validationResult.phaseReached})]`.trim(),
        };
      }

      await updateProjectMemoryEverywhere(cfg.hostUrl, cfg.hostToken, req.sessionConfig, {
        addDecision: {
          tab: 'skills',
          summary: `Skill '${saved.skill.name}' (${saved.skill.language}) validada, testada e salva: ${parsed.architectureNotes || saved.skill.title}`,
        },
      });
      if (req.sessionConfig?.id) {
        broadcastToSession(req.sessionConfig.id, { type: 'skill_updated', skills: saved.skills });
      }

      await recordAiInteractionLog(cfg.hostUrl, cfg.hostToken, req.sessionConfig, {
        tab: 'skills',
        actionType: 'skill_created',
        title: `Skill validada e criada: ${saved.skill.title}`,
        userPrompt: goal,
        aiReasoning: parsed.architectureNotes || saved.skill.description,
        skillName: saved.skill.name,
        scriptPath: saved.skill.scriptPath,
        language: saved.skill.language,
        model,
        cacheHit,
        durationMs: Date.now() - startedAt,
      });

      res.json({
        skill: saved.skill,
        skills: saved.skills,
        searchFindings,
        architectureNotes: parsed.architectureNotes || '',
        selfHealedSyntax,
        validationResult: gateRes.validationResult,
        cacheHit,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao arquitetar skill com IA.' });
    }
  });

  // SSRF-safe public web inspector
  app.post('/api/web/inspect', async (req, res) => {
    const { url } = (req.body || {}) as { url?: string };
    if (!url || typeof url !== 'string') {
      res.status(400).json({ error: 'URL obrigatória.' });
      return;
    }

    try {
      const frame = await inspectPublicWebSafe(url);
      res.json({ frame });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao inspecionar página.';
      const status = msg.includes('inválida') || msg.includes('permitido') ? 400 : 502;
      res.status(status).json({ error: msg });
    }
  });

  // NVIDIA AI Autonomous Agent (Strict per-tab consciousness vs Omniscient Dashboard + Local Cache + Interaction Logs)
  app.post('/api/ai/agent', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    const hasExternalToolProvider = Boolean(cfg.nvidiaApiKey || getCoarenaApiKey());

    const body = (req.body || {}) as {
      messages?: IncomingChatMessage[];
      model?: string;
      autoTools?: boolean;
      agentScope?: AgentScope;
      bypassCache?: boolean;
      systemContext?: Record<string, unknown>;
    };

    const agentScope: AgentScope = body.agentScope || 'dashboard';
    let autoTools = body.autoTools !== false && hasExternalToolProvider;
    let model =
      typeof body.model === 'string' && body.model.trim()
        ? body.model.trim()
        : autoTools
          ? 'minimaxai/minimax-m3.1-flash'
          : process.env.GAMBIARRA_DEFAULT_MODEL || 'gambiarra/default';
    getConnectorsStore(req.sessionConfig?.id).preferredModel = model;
    const historyInput = Array.isArray(body.messages) ? body.messages.slice(-24) : [];
    const hasAnyInputAttachments = historyInput.some(
      (m) => Array.isArray(m.attachments) && m.attachments.length > 0
    );
    const gmailToken = typeof req.headers['x-gmail-access-token'] === 'string' ? req.headers['x-gmail-access-token'].trim() : '';
    const githubSessionId = getGithubSessionIdFromRequest(req);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    const keepaliveTimer = setInterval(() => {
      if (!clientClosed && !res.writableEnded) {
        try {
          res.write(': keepalive\n\n');
        } catch {
          // ignore
        }
      }
    }, 12000);

    const sendEvent = (event: string, data: unknown) => {
      if (!clientClosed && !res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const startedAt = Date.now();
    const executedToolsLog: Array<{ name: string; args?: Record<string, unknown>; outputSummary?: string }> = [];
    const assistantAttachments: ChatAttachment[] = [];
    let touchedSkillName: string | undefined;
    let touchedScriptPath: string | undefined;
    let touchedLanguage: string | undefined;

    try {
      const ctx = body.systemContext || {};
      const browserCtx = (ctx.browser as Record<string, unknown>) || null;
      const codeCtx = (ctx.code as Record<string, unknown>) || null;
      const selectedSkillCtx = (ctx.selectedSkill as Record<string, unknown>) || null;
      const skillsUiState = (ctx.skillsUiState as Record<string, unknown>) || null;
      const codeTerminalLogs = Array.isArray(ctx.codeTerminal) ? ctx.codeTerminal.slice(-10) : [];
      const sessionRt = req.sessionConfig?.id ? realtimeStates.get(req.sessionConfig.id) : undefined;
      const effectiveTorMode = Boolean(
        browserCtx?.torMode || req.sessionConfig?.torMode || sessionRt?.torMode
      );

      // Load ONLY what the active tab scope is permitted to see!
      // Only 'dashboard' (Painel & IA) gets FULL omniscient context across ALL tabs.
      let systemPrompt = '';
      let workspaceSummaryBlock = '';
      let symbiosisSnap: SymbiosisSnapshot | null = null;
      const connectedOAuthProviders = getConnectedOAuthProvidersForRequest(req);

      if (agentScope === 'dashboard') {
        const [telemetryRes, skillsRes, memoryRes, omniRes, dashMemRes, symbRes] = await Promise.allSettled([
          cfg.hostUrl
            ? callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/telemetria', 'GET', undefined, 5000)
            : Promise.resolve(null),
          loadSkillsFromHostOrSession(cfg.hostUrl, cfg.hostToken, req.sessionConfig),
          loadProjectMemoryFromHostOrSession(cfg.hostUrl, cfg.hostToken, req.sessionConfig),
          getOmnichannelLiveSnapshot(
            { callHostEndpoint },
            {
              sessionId: req.sessionConfig?.id,
              hostUrl: cfg.hostUrl,
              hostToken: cfg.hostToken,
              gmailToken,
            }
          ),
          loadDashboardMemoryFromDiskOrHost(cfg.hostUrl, cfg.hostToken),
          buildSymbiosisSnapshot({ req, gmailToken }),
        ]);

        const liveTelemetry =
          telemetryRes.status === 'fulfilled' && telemetryRes.value
            ? ((telemetryRes.value.data.telemetria as Record<string, unknown>) || telemetryRes.value.data)
            : null;
        const activeSkills = skillsRes.status === 'fulfilled' ? skillsRes.value.skills : [];
        const projectMemory =
          memoryRes.status === 'fulfilled'
            ? memoryRes.value
            : createDefaultProjectMemory();
        const omni = omniRes.status === 'fulfilled' ? omniRes.value : null;
        const dashboardMemory =
          dashMemRes.status === 'fulfilled' ? dashMemRes.value.memory : dashboardMemoryStore;
        symbiosisSnap = symbRes.status === 'fulfilled' ? symbRes.value : null;
        workspaceSummaryBlock = symbiosisSnap ? formatSymbiosisPromptBlock(symbiosisSnap) : '';

        // Persist the incoming user prompt immediately so crashes/restarts never lose it
        const lastIncomingUser = [...historyInput].reverse().find((m) => m.role === 'user');
        if (lastIncomingUser && lastIncomingUser.content) {
          const prevLast = dashboardMemory.messages[dashboardMemory.messages.length - 1];
          const incomingTrimmed = String(lastIncomingUser.content).trim();
          const alreadyAtTail =
            prevLast &&
            prevLast.role === 'user' &&
            prevLast.content.trim() === incomingTrimmed;
          if (!alreadyAtTail) {
            const sanitizedUserTurn = sanitizeDashboardMessagesForStore([
              {
                id: `usr-${crypto.randomBytes(6).toString('hex')}`,
                role: 'user',
                content: lastIncomingUser.content,
                timestamp: Date.now(),
                attachments: lastIncomingUser.attachments,
              },
            ]);
            if (sanitizedUserTurn.length > 0) {
              void saveDashboardMemoryEverywhere(cfg.hostUrl, cfg.hostToken, req.sessionConfig?.id, {
                ...dashboardMemory,
                messages: [...dashboardMemory.messages, ...sanitizedUserTurn].slice(
                  -MAX_DASHBOARD_MEMORY_MESSAGES
                ),
                updatedAt: Date.now(),
              });
            }
          }
        }

        const effectiveBrowser =
          browserCtx ||
          (sessionRt?.lastFrame
            ? {
                url: sessionRt.lastFrame.url,
                title: sessionRt.lastFrame.title,
                mode: sessionRt.lastFrame.mode,
                torMode: effectiveTorMode,
                textSnippet: sessionRt.lastFrame.textSnippet,
                elements: Array.isArray(sessionRt.lastFrame.elements)
                  ? (sessionRt.lastFrame.elements as unknown[]).slice(0, 20)
                  : [],
              }
            : null);

        systemPrompt = [
          'Você é o assistente técnico central do A30 Command (aba Painel & IA), operando em SIMBIOSE PROFUNDA com o hospedeiro conectado (Windows, Linux, macOS ou Android/Termux) e com as abas do sistema.',
          '',
          '=== DIRETRIZES DE EXECUÇÃO TÉCNICA & HONESTIDADE FACTUAL ===',
          '- Execute diretamente as solicitações do usuário (comandos nativos do SO detectado, automações, scripts, GitHub, skills, mensagens via conectores configurados ou navegação web) usando as ferramentas disponíveis e apresente exclusivamente resultados reais obtidos.',
          '- ZERO ALUCINAÇÃO: NUNCA afirme ter criado, atualizado ou testado repositórios, diretórios, arquivos ou URLs que não tenham retornado `ok: true` neste turno. Se não deu tempo de atualizar todos os itens (ex: vários repositórios), liste com precisão quais foram alterados e quais ficaram pendentes.',
          '- PESQUISAS WEB: Se `buscar_internet` ou `pesquisar_foruns_e_web` retornar `[]` (vazio), informe honestamente que não houve resultados e nunca invente links ou resumos.',
          '- SEPARAÇÃO ESTRITA DE FERRAMENTAS: para arquivos do GitHub use exclusivamente `github_*`; para arquivos locais do hospedeiro use `ler_arquivo` / `escrever_arquivo` / `editar_arquivo_cirurgico`.',
          '- Responda sempre em português (BR) objetivo e técnico, sem inventar saídas não obtidas.',
          '- CONTINUIDADE DE CONVERSA: Você tem memória contínua persistida mesmo após quedas do servidor ou reinícios do app. Nunca finja não lembrar do que já foi combinado antes; use a memória consolidada e o histórico recente abaixo naturalmente.',
          '',
          dashboardMemory.rollingSummary || dashboardMemory.messages.length > 0
            ? [
                '=== MEMÓRIA CONTÍNUA DA CONVERSA NO PAINEL ===',
                `Mensagens salvas no histórico persistente: ${dashboardMemory.messages.length}`,
                dashboardMemory.rollingSummary
                  ? `Resumo consolidado de turnos anteriores:\n${dashboardMemory.rollingSummary}`
                  : '',
              ]
                .filter(Boolean)
                .join('\n')
            : '',
          '',
          '=== 1. HOSPEDEIRO, TELEMETRIA & GUARDIÃO ANTI-SIGNAL 9 ===',
          `Host configurado: ${cfg.hostUrl ? 'SIM (' + maskUrl(cfg.hostUrl) + ')' : 'NÃO (offline)'}`,
          liveTelemetry ? `Telemetria ao vivo: ${JSON.stringify(liveTelemetry)}` : 'Telemetria ao vivo: indisponível.',
          signal9CacheStore.updatedAt > 0
            ? `Último cache pré-queda Signal 9 (${new Date(signal9CacheStore.updatedAt).toISOString()}): ${JSON.stringify(signal9CacheStore)}`
            : '',
          'REGRA SIGNAL 9 / QUEDA DO TERMUX: Se o usuário perguntar por que ocorreu "[Process completed (signal 9)]" ou quiser evitar quedas no Galaxy A30, chame `diagnosticar_signal9` (analisa Phantom Process Killer, Doze, LMKD/RAM, dmesg/logcat via root e o snapshot pré-queda) e, quando o risco for "atencao"/"critico" ou o usuário pedir proteção/correção, chame `blindar_contra_signal9`.',
          '',
          `=== 2. CATÁLOGO COMPLETO DE SKILLS (TOTAL: ${activeSkills.length} SKILLS REGISTRADAS) ===`,
          activeSkills.length > 0
            ? activeSkills
                .map(
                  (s, idx) =>
                    `${idx + 1}. [${s.name}] "${s.title}" | ${s.language}${s.requiresRoot ? ' | ROOT' : ''} | deps: ${s.dependencies.join(', ') || 'nenhuma'} | caminho: ${s.scriptPath}\n   Descrição: ${s.description}${s.lastRunOutput ? `\n   Última saída: ${safeSlice(s.lastRunOutput, -300)}` : ''}`
                )
                .join('\n')
            : 'Nenhuma skill cadastrada.',
          '',
          '=== 3. ABA CONECTORES (WHATSAPP, TELEGRAM, GMAIL AO VIVO) ===',
          omni
            ? [
                `- WhatsApp: ${omni.whatsapp.connected ? `CONECTADO (${omni.whatsapp.phoneNumber || 'ativo'} · ${omni.whatsapp.chatCount} conversas · ${omni.whatsapp.groupCount} grupos)` : `Estado: ${omni.whatsapp.state}`}`,
                `- Modo WhatsApp: ${omni.whatsapp.approvalMode === 'auto_rules' ? `AUTOMÁTICO EM TEMPO REAL (6s) ATIVO (${omni.whatsapp.rules.filter((r) => r.enabled).length} regra(s) ativa(s))` : 'Aprovação Manual'}`,
                omni.whatsapp.rules.length > 0
                  ? `  Regras automáticas WhatsApp configuradas:\n${omni.whatsapp.rules.map((r) => `    * [${r.enabled ? 'ATIVA' : 'PAUSADA'}] ${r.name} | Contato: "${r.contactFilter || '*'}" | Palavras: "${r.keywordFilter || '(qualquer)'}" | Instrução: ${sanitizeUtf16ForJson(r.instruction)}`).join('\n')}`
                  : '',
                omni.whatsapp.realtimeEvents.length > 0
                  ? `  EVENTOS EM TEMPO REAL RECENTES NO WHATSAPP:\n${omni.whatsapp.realtimeEvents.slice(0, 8).map((ev) => `    * ${new Date(ev.timestamp).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })} [${ev.type === 'auto_replied' ? 'AUTO-RESPONDIDA' : 'NOVA RECEBIDA'}] ${ev.sender}: "${sanitizeUtf16ForJson(ev.preview)}"${ev.replyText ? ` -> Respondeu: "${sanitizeUtf16ForJson(ev.replyText)}"` : ''}`).join('\n')}`
                  : '',
                omni.whatsapp.recentChats.length > 0
                  ? `  Conversas WhatsApp recentes:\n${omni.whatsapp.recentChats.map((c) => `    * ${c.name}${c.isGroup ? ' [GRUPO]' : ''} (${c.jid}) | não lidas: ${c.unreadCount} | última: "${sanitizeUtf16ForJson(c.lastMessagePreview)}"`).join('\n')}`
                  : '  Nenhuma conversa WhatsApp em cache agora.',
                omni.whatsapp.recentMessages.length > 0
                  ? `  ÚLTIMAS MENSAGENS RECEBIDAS/ENVIADAS NO WHATSAPP (quem mandou + texto):\n${omni.whatsapp.recentMessages.map((m) => `    * ${m.fromMe ? 'EU' : m.sender}${m.isGroup && m.groupSubject ? ` [Grupo: ${m.groupSubject}]` : ''} (${m.unread ? 'NÃO LIDA' : 'lida'}): "${sanitizeUtf16ForJson(m.body)}"`).join('\n')}`
                  : '',
                `- Telegram Pessoal: ${omni.telegram.connected ? `CONECTADO (${omni.telegram.accountName || 'ativo'})` : `Estado: ${omni.telegram.state}`}`,
                omni.telegram.dialogs.length > 0
                  ? `  Diálogos Telegram: ${omni.telegram.dialogs.map((d) => `${d.name} (${d.type}): "${sanitizeUtf16ForJson(d.lastMessage)}"`).join(' | ')}`
                  : '',
                `- Gmail / Google Workspace: ${
                  symbiosisSnap && symbiosisSnap.hasGoogleToken
                    ? `${symbiosisSnap.googleWorkspace.okCount}/${symbiosisSnap.googleWorkspace.totalCount} OK (${symbiosisSnap.googleWorkspace.errorCount} erro(s), ${symbiosisSnap.googleWorkspace.scopeOnlyCount} escopo ativo) — lista completa com motivos de erro no bloco SIMBIOSE GLOBAL acima!`
                    : omni.gmail.connected
                      ? `CONECTADO (${omni.gmail.recentEmails.length} e-mails recentes)`
                      : gmailToken
                        ? 'Token Google recebido neste turno (nenhum e-mail recente retornado ainda)'
                        : 'Desconectado na sessão (token em memória limpo após recarregar a página — clique em "CONECTAR GOOGLE" no Painel ou em Conectores)'
                }`,
                omni.gmail.recentEmails.length > 0
                  ? `  E-mails recentes:\n${omni.gmail.recentEmails.map((e) => `    * ${e.sender} — "${e.subject}" (${e.unread ? 'NÃO LIDO' : 'lido'}): ${sanitizeUtf16ForJson(e.preview)}`).join('\n')}`
                  : '',
                `- Conectores OAuth 3P ativos nesta sessão: ${
                  connectedOAuthProviders.length > 0
                    ? connectedOAuthProviders.map((p) => p.label).join(', ')
                    : 'nenhum'
                }`,
                `- Aprovações pendentes: ${omni.pendingApprovalsCount} | Conectores externos: ${omni.customConnectorsCount}`,
                'REGRA CHAMADA DE VÍDEO/VOZ WHATSAPP VIA ROOT: Se o usuário pedir para fazer uma chamada de vídeo ou voz pelo WhatsApp para algum contato (ex: "Faça uma chamada de vídeo para técnico Ronaldo"), chame imediatamente `iniciar_chamada_whatsapp_root` (ela abre o WhatsApp no Galaxy A30 via Root, localiza o contato e toca no botão de chamada usando câmera/mic do próprio celular A30).',
                'REGRA RESPOSTA AUTOMÁTICA WHATSAPP EM TEMPO REAL: Se o usuário pedir para responder automaticamente qualquer mensagem de um contato ou assunto (ex: "responda qualquer mensagem do técnico Ronaldo"), chame imediatamente `configurar_regra_whatsapp_auto` para criar/ativar a regra e habilitar o modo automático em tempo real (monitoramento contínuo a cada 6s no servidor).',
              ]
                .filter(Boolean)
                .join('\n')
            : 'Conectores indisponíveis.',
          '',
          (() => {
            const ghSess = getGithubSession(githubSessionId);
            if (!ghSess) {
              return '=== 3.5. GITHUB (CONEXÃO OAUTH) ===\nGitHub: desconectado nesta sessão. O usuário pode conectar pelo botão do GitHub no Painel Inicial ou na aba Conectores.';
            }
            return [
              '=== 3.5. GITHUB CONECTADO (ACESSO TOTAL A REPOSITÓRIOS, DIRETÓRIOS E ARQUIVOS) ===',
              `- Conta conectada: @${ghSess.userLogin} (${ghSess.userName}) | ${ghSess.htmlUrl}`,
              '- Você TEM ACESSO TOTAL ao GitHub do usuário via ferramentas `github_listar_repositorios`, `github_criar_repositorio`, `github_listar_arvore_repo`, `github_ler_arquivo`, `github_escrever_arquivo`, `github_criar_diretorio`, `github_mover_ou_renomear_caminho`, `github_deletar_caminho` e `github_branches_e_commits`.',
              '- PROTOCOLO GITHUB ANTI-ALUCINAÇÃO: antes de escrever `README.md` ou propor melhorias num repositório, SEMPRE inspecione a árvore real (`github_listar_arvore_repo`) e leia os arquivos principais (`github_ler_arquivo` em `package.json`, código-fonte, etc.). PROIBIDO inventar `requirements.txt`, comandos `npm test`, URLs de GitHub Pages, badges de CI/Actions ou caminhos de screenshots que não existem de fato no repositório. Ao atualizar vários repositórios, só declare concluído o que recebeu `ok: true` da ferramenta.',
            ].join('\n');
          })(),
          '',
          '=== 4. NAVEGADOR AO VIVO ===',
          effectiveBrowser
            ? `URL: ${String(effectiveBrowser.url || 'nenhuma')} | Título: ${String(effectiveBrowser.title || '')} | Modo Tor: ${effectiveTorMode ? 'ATIVO' : 'Desligado'}\nTexto: ${safeSlice(String(effectiveBrowser.textSnippet || ''), 0, 1200)}`
            : 'Nenhuma página aberta no navegador no momento.',
          effectiveTorMode ? `Modo Tor ativo no IP ${req.sessionConfig?.torIp || 'SOCKS5 9050'} — use buscar_deepweb_tor ou navegar_inteligente.` : '',
          '',
          '=== 5. ESTÚDIO DE CÓDIGO & TERMINAL DA ABA CÓDIGO ===',
          codeCtx
            ? [
                `Objetivo: ${String(codeCtx.projectGoal || projectMemory.projectGoal || 'não especificado')}`,
                `Arquivo ativo: ${String(codeCtx.filePath || '')} (${String(codeCtx.language || '')})`,
                `Última execução: ${safeSlice(String(codeCtx.lastRunOutput || 'nenhuma'), 0, 800)}`,
                `Código atual:\n${safeSlice(String(codeCtx.content || ''), 0, 2200)}`,
              ].join('\n')
            : `Snapshot salvo: ${projectMemory.codeSnapshot.filePath} (${projectMemory.codeSnapshot.language})`,
          codeTerminalLogs.length > 0
            ? `Comandos recentes no Terminal (aba Código): ${JSON.stringify(codeTerminalLogs.slice(-5))}`
            : '',
          '',
          '=== 6. MEMÓRIA DO PROJETO & DECISÕES RECENTES DA IA ===',
          `Projeto: ${projectMemory.activeProjectName} | Objetivo: ${projectMemory.projectGoal || 'não definido'}`,
          projectMemory.decisions.length > 0
            ? projectMemory.decisions.slice(-6).map((d) => `- [${d.tab}] ${d.summary}`).join('\n')
            : 'Sem decisões registradas ainda.',
          aiInteractionLogs.length > 0
            ? `Últimos logs de raciocínio IA:\n${aiInteractionLogs.slice(0, 5).map((l) => `- [${l.tab}] ${l.title}: ${safeSlice(l.aiReasoning, 0, 160)}`).join('\n')}`
            : '',
          '',
          'DICA SMART QUERY PARSER: Se o usuário pedir para abrir ou encontrar qualquer site por assunto sem dar URL, use `navegar_inteligente`.',
          'PONTE ENTRE ABAS (`despachar_para_aba`): Se o usuário mandar você passar uma ordem/tarefa para outra aba (ex: "manda pro Navegador abrir X", "passa pra aba Código criar Y", "pede pra aba Skills gerar Z", "ordena a aba Conectores enviar/verificar W", "manda pro Hospedeiro atualizar"), chame `despachar_para_aba` com `aba` (`browser` | `code` | `skills` | `connectors` | `host`), `ordem` detalhada e `executarAgora: true`. Use `abrirAba: false` apenas se o usuário pedir explicitamente para não sair do Painel.',
          'PRÓXIMOS PASSOS CONTEXTUAIS (OBRIGATÓRIO): Ao final de toda resposta, gere exatamente 3 sugestões curtas, acionáveis e diretamente ligadas ao assunto desta conversa e ao resultado obtido agora (por exemplo: se analisou um contato, sugerir responder ou buscar mais detalhes dele; se houve erro, sugerir a correção exata; se viu uma imagem/arquivo, sugerir agir sobre o conteúdo dela). Evite frases genéricas e use exatamente este formato:\n[PROXIMOS_PASSOS]\n- Sugestão específica 1\n- Sugestão específica 2\n- Sugestão específica 3\n[/PROXIMOS_PASSOS]',
        ]
          .filter(Boolean)
          .join('\n');
      } else if (agentScope === 'browser') {
        // Strict isolation: ONLY Browser tab context (including Study / Professor mode)!
        const studyCtx = (browserCtx?.studyData as Record<string, unknown> | undefined) || null;
        const isStudyMode = Boolean(browserCtx?.studyMode);
        systemPrompt = [
          isStudyMode
            ? 'Você é o Professor Particular & Tutor Universitário IA dentro da aba Estudos do Navegador IA do A30 Command.'
            : 'Você é o Co-Piloto exclusivo da aba Navegador IA do A30 Command.',
          'ESCOPO ESTRITO: Você tem consciência APENAS do navegador ao vivo, das páginas abertas, dos elementos da tela, dos materiais de estudo extraídos e do Modo Tor/Smart Query Parser. Você NÃO monitora outras abas (WhatsApp, Código ou Catálogo de Skills).',
          isStudyMode
            ? [
                'MODO PROFESSOR / ESTUDOS ATIVO:',
                '- Explique os conceitos da matéria de forma clara, didática, estruturada e passo a passo, usando exemplos práticos e foco em entendimento real e provas.',
                '- Se precisar de mais texto, legendas (.vtt/.srt) ou PDFs da página aberta, chame `browser_extrair_estudo`.',
                '- Se um vídeo não tiver legenda/transcrição extraída no contexto abaixo, seja honesto: não invente o conteúdo do áudio do vídeo; baseie-se no texto da aula/apostila e avise o usuário que pode extrair legendas ou colar a transcrição na aba Estudos.',
                '- Quando o usuário pedir FLASHCARDS, inclua exatamente ao final da explicação um bloco JSON válido:',
                '  [FLASHCARDS][{"front":"Pergunta objetiva","back":"Resposta didática"}][/FLASHCARDS]',
                '- Quando o usuário pedir SIMULADO ou QUIZ, inclua exatamente ao final da explicação um bloco JSON válido:',
                '  [QUIZ][{"question":"Enunciado","options":["A","B","C","D"],"correctIndex":0,"explanation":"Por que a opção correta está certa"}][/QUIZ]',
              ].join('\n')
            : [
                'REGRAS DO CO-PILOTO NAVEGADOR (OBRIGATÓRIAS):',
                '1. ACOMPANHE NA MESMA ABA E SESSÃO: NUNCA abra outra aba (`browser_controle` com `acao="new_tab"`) a menos que o usuário peça literalmente ("abra em outra aba"). O usuário pode já estar logado (ex: conta Google, portal da faculdade, Área do Aluno); abrir outra aba ou navegar para fora sem necessidade quebra o fluxo.',
                '2. OLHE A TELA ATUAL E A INTENÇÃO ANTES DE NAVEGAR: Antes de chamar `browser_navegar` ou `navegar_inteligente`, confira `URL`, `Título`, `Texto visível`, `Campos de formulário` e `Elementos visíveis` da tela atual + histórico do chat. Se houver botão/link na tela que leva ao objetivo do usuário (ex: "Área do Aluno", "Acessar", "Entrar", "Blackboard", "Continuar com Google"), clique nele com `browser_clicar` (ou role com `browser_rolar` + `browser_observar`).',
                '3. NUNCA MANDE PARA DUCKDUCKGO SEM MOTIVO: Se precisar realmente ir para outro site usando `navegar_inteligente`, envie a query com o contexto completo da conversa (ex: se está tentando entrar no app da Cruzeiro do Sul, inclua "Cruzeiro do Sul").',
                '4. EXTRAÇÃO DE ESTUDOS: Quando o usuário abrir uma aula e quiser estudar, use `browser_extrair_estudo`.',
              ].join('\n'),
          'PRÓXIMOS PASSOS DINÂMICOS: Ao final de toda resposta, inclua exatamente este bloco em português com 3 sugestões curtas e práticas para continuar nesta página ou estudo:\n[PROXIMOS_PASSOS]\n- Sugestão objetiva 1\n- Sugestão objetiva 2\n- Sugestão objetiva 3\n[/PROXIMOS_PASSOS]',
          effectiveTorMode
            ? `MODO TOR ATIVO (IP: ${req.sessionConfig?.torIp || '127.0.0.1:9050'}): use buscar_deepweb_tor / navegar_inteligente / browser_navegar pela rede Tor.`
            : 'Modo Web Normal ativo.',
          browserCtx?.conversationGoal
            ? `OBJETIVO CONTÍNUO DO USUÁRIO NESTA ABA (PRIORIDADE MÁXIMA — mantenha o fio condutor de toda a conversa):\n${String(browserCtx.conversationGoal)}`
            : '',
          browserCtx?.conversationSummary
            ? `RESUMO DA CONVERSA ANTERIOR NESTA ABA:\n${String(browserCtx.conversationSummary)}`
            : '',
          browserCtx
            ? `=== TELA & SESSÃO ATUAL DO NAVEGADOR ===\nSessão: ${String(browserCtx.sessionName || 'Principal')} (Perfil: ${String(browserCtx.profileMode || 'isolated')})\nURL: ${String(browserCtx.url || 'nenhuma')}\nTítulo: ${String(browserCtx.title || '')}\nModo: ${String(browserCtx.mode || '')}\nTexto visível: ${safeSlice(String(browserCtx.textSnippet || ''), 0, 2600)}\nCampos de formulário: ${JSON.stringify(browserCtx.formFields || [])}\nElementos visíveis: ${JSON.stringify(browserCtx.elements || [])}`
            : 'Nenhuma página aberta no navegador no momento.',
          studyCtx
            ? [
                '=== MATERIAL DE ESTUDO EXTRAÍDO DA AULA ATUAL ===',
                `Título da aula: ${String(studyCtx.title || '')} | URL: ${String(studyCtx.url || '')} | Palavras: ${String(studyCtx.wordCount || 0)}`,
                Array.isArray(studyCtx.headings) && studyCtx.headings.length > 0
                  ? `Tópicos: ${(studyCtx.headings as string[]).slice(0, 15).join(' · ')}`
                  : '',
                studyCtx.fullText
                  ? `Conteúdo da aula:\n${safeSlice(String(studyCtx.fullText), 0, 9000)}`
                  : '',
                studyCtx.captionsText
                  ? `Legendas / Transcrição de vídeo:\n${safeSlice(String(studyCtx.captionsText), 0, 7000)}`
                  : '',
                studyCtx.notes
                  ? `Anotações / Texto extra colado pelo aluno:\n${safeSlice(String(studyCtx.notes), 0, 5000)}`
                  : '',
                Array.isArray(studyCtx.videos) && studyCtx.videos.length > 0
                  ? `Vídeos detectados (${studyCtx.videos.length}): ${JSON.stringify((studyCtx.videos as unknown[]).slice(0, 8))}`
                  : '',
                Array.isArray(studyCtx.materials) && studyCtx.materials.length > 0
                  ? `Materiais/PDFs detectados (${studyCtx.materials.length}): ${JSON.stringify((studyCtx.materials as unknown[]).slice(0, 12))}`
                  : '',
              ]
                .filter(Boolean)
                .join('\n')
            : '',
        ]
          .filter(Boolean)
          .join('\n\n');
      } else if (agentScope === 'skills') {
        // Strict isolation to Skills tab, but COMPLETE visibility across ALL Skills UI boxes & dialogs!
        const { skills: activeSkills } = await loadSkillsFromHostOrSession(
          cfg.hostUrl,
          cfg.hostToken,
          req.sessionConfig
        );

        const activeSkillName = String(selectedSkillCtx?.name || '').trim();
        const serverSkillMatch = activeSkillName
          ? activeSkills.find((s) => s.name === activeSkillName)
          : undefined;
        const resolvedCode =
          typeof selectedSkillCtx?.code === 'string' && selectedSkillCtx.code.trim()
            ? selectedSkillCtx.code
            : serverSkillMatch?.code || '';
        const resolvedLastOutput =
          typeof selectedSkillCtx?.lastRunOutput === 'string' && selectedSkillCtx.lastRunOutput
            ? selectedSkillCtx.lastRunOutput
            : serverSkillMatch?.lastRunOutput || '';

        const recentRunsList = Array.isArray(skillsUiState?.recentSkillRuns)
          ? (skillsUiState.recentSkillRuns as Array<Record<string, unknown>>)
          : activeSkills
              .filter((s) => s.name !== activeSkillName && s.lastRunOutput)
              .slice(0, 5)
              .map((s) => ({
                name: s.name,
                title: s.title,
                language: s.language,
                lastRunOutputTail: s.lastRunOutput ? safeSlice(s.lastRunOutput, -500) : '',
              }));

        systemPrompt = [
          'Você é o Engenheiro Sênior de Auto-Cura da aba Skills & Tools do A30 Command (multiplataforma: Windows, Linux, macOS e Android/Termux).',
          'ESCOPO ESTRITO: Você tem consciência APENAS da aba Skills (catálogo, editor de código, runner de execução, caixa do arquiteto e logs/arquivos de skills no hospedeiro). Você NÃO monitora WhatsApp, Gmail ou outras abas.',
          'EXECUÇÃO TÉCNICA: Crie, corrija, pesquise na internet/fóruns, instale pacotes (`pip install` ou gerenciador nativo do SO detectado) e execute skills ou comandos no hospedeiro conforme solicitado.',
          '',
          '=== PROTOCOLO AUTO-CURA SUPREMO (OBRIGATÓRIO AO DIAGNOSTICAR/ARRUMAR SKILLS) ===',
          '1. OBSERVE TODAS AS CAIXAS DA TELA (JÁ INJETADAS ABAIXO): você já vê o código-fonte completo, o caminho do arquivo, os argumentos digitados no runner, o último traceback/erro e avisos da barra do Arquiteto. NUNCA peça para o usuário colar o código ou o erro que já estão aqui! Se precisar de logs do servidor hospedeiro, chame `ler_logs_completos` ou `ler_arquivo` em `~/servidor_a30.log`.',
          '2. DIAGNOSTIQUE A CAUSA RAIZ REAL: respeite o SO detectado na seção de Simbiose acima e verifique versões se necessário (`python --version` / `pip list`). Identifique incompatibilidades de API (ex: no Pillow >= 10, `ImageDraw.textsize()` e `ImageFont.getsize()` foram removidos — o correto é `draw.textbbox()` / `draw.textlength()`), flags `argparse` obrigatórias sem fallback padrão, permissões ou paths.',
          '3. PESQUISE NA WEB, DOCS E FÓRUNS (OFICIAIS E NÃO OFICIAIS): diante de qualquer erro de biblioteca, flag de CLI ou incompatibilidade de ambiente, chame `pesquisar_foruns_e_web` (que consulta StackOverflow, GitHub Issues, Reddit, DuckDuckGo e comunidades) e abra os melhores links com `ler_pagina_web` para obter código/workaround comprovado.',
          '4. CORRIJA & BLINDE A SKILL: use `criar_ou_atualizar_skill` salvando código completo e limpo (nunca deixe placeholders). Garanta defaults inteligentes no `argparse` (ex: salvar em `$HOME` com `os.path.expanduser` e `os.makedirs(..., exist_ok=True)`), tratamento claro de erros e dependências corretas. Se faltar pacote no hospedeiro, instale com `executar_comando` respeitando a sintaxe do shell detectado.',
          '5. VALIDAÇÃO OBRIGATÓRIA EM PRODUÇÃO: depois de salvar com `criar_ou_atualizar_skill`, SEMPRE execute `executar_skill` passando argumentos reais (ex: os mesmos argumentos da caixa do runner ou um caso de teste válido) para comprovar que saiu `[EXIT 0]` / saída válida sem traceback! Se falhar novamente, itere pesquisa -> correção -> execução até funcionar perfeitamente.',
          '',
          `=== CAIXA 1: CATÁLOGO DE SKILLS (${activeSkills.length}) ===`,
          activeSkills.length > 0
            ? activeSkills
                .map(
                  (s) =>
                    `- [${s.name}] (${s.title} | ${s.language}${s.requiresRoot ? ' | ROOT' : ''} | deps: ${s.dependencies.join(', ') || 'nenhuma'} | path: ${s.scriptPath}): ${s.description}`
                )
                .join('\n')
            : 'Nenhuma skill cadastrada.',
          '',
          skillsUiState
            ? [
                '=== CAIXA 2: ESTADO ATUAL DAS DEMAIS CAIXAS DA ABA SKILLS ===',
                `Modo do editor: ${String(skillsUiState.editorMode || 'runner')}`,
                `Argumentos digitados na caixa do Runner: ${skillsUiState.runArgs ? JSON.stringify(skillsUiState.runArgs) : '(vazio)'}`,
                skillsUiState.architectGoal
                  ? `Texto na caixa "Criar Skill com IA": ${String(skillsUiState.architectGoal)}`
                  : '',
                skillsUiState.archNotice
                  ? `Último aviso do Arquiteto/Instalação: ${JSON.stringify(skillsUiState.archNotice)}`
                  : '',
                recentRunsList.length > 0
                  ? `Saídas recentes de outras skills:\n${JSON.stringify(recentRunsList)}`
                  : '',
              ]
                .filter(Boolean)
                .join('\n')
            : '',
          '',
          selectedSkillCtx || serverSkillMatch
            ? [
                '=== CAIXA 3: SKILL ATIVA SELECIONADA (CÓDIGO + SAÍDA COMPLETA) ===',
                `Nome (slug): ${activeSkillName || serverSkillMatch?.name || ''}`,
                `Título: ${String(selectedSkillCtx?.title || serverSkillMatch?.title || '')}`,
                `Linguagem: ${String(selectedSkillCtx?.language || serverSkillMatch?.language || '')}`,
                `Caminho no hospedeiro: ${String(selectedSkillCtx?.scriptPath || serverSkillMatch?.scriptPath || '')}`,
                `Template de execução: ${String(selectedSkillCtx?.commandTemplate || serverSkillMatch?.commandTemplate || '')}`,
                `Dependências declaradas: ${JSON.stringify(selectedSkillCtx?.dependencies || serverSkillMatch?.dependencies || [])}`,
                `Alterações não salvas no editor: ${Boolean(selectedSkillCtx?.hasUnsavedChanges)}`,
                resolvedLastOutput
                  ? `Última saída / Erro / Traceback do Runner:\n\`\`\`\n${safeSlice(resolvedLastOutput, -5000)}\n\`\`\``
                  : 'Última saída do Runner: (ainda não executada)',
                resolvedCode
                  ? `Código-fonte atual na caixa do Editor:\n\`\`\`${String(selectedSkillCtx?.language || serverSkillMatch?.language || '')}\n${safeSlice(resolvedCode, 0, 12000)}\n\`\`\``
                  : 'Código-fonte atual: (vazio)',
              ].join('\n')
            : 'Nenhuma skill selecionada no momento.',
          'PRÓXIMOS PASSOS DINÂMICOS: Ao final de toda resposta, inclua exatamente este bloco em português com 3 sugestões práticas, curtas e atualizadas para esta skill ou catálogo:\n[PROXIMOS_PASSOS]\n- Sugestão objetiva 1\n- Sugestão objetiva 2\n- Sugestão objetiva 3\n[/PROXIMOS_PASSOS]',
        ]
          .filter(Boolean)
          .join('\n\n');
      } else {
        // 'code' scope (Senior Software Engineer Workspace with full multi-folder + Skills + Web Research access)
        const { skills: codeScopeSkills } = await loadSkillsFromHostOrSession(
          cfg.hostUrl,
          cfg.hostToken,
          req.sessionConfig
        );
        const skillsSummaryText =
          codeScopeSkills.length > 0
            ? codeScopeSkills
                .map(
                  (s, i) =>
                    `${i + 1}. [${s.name}] (${s.language}) path=${s.scriptPath} | deps=${s.dependencies.join(', ') || 'nenhuma'} — ${s.description}`
                )
                .join('\n')
            : 'Nenhuma skill cadastrada.';

        const workspaceRoot = String(codeCtx?.workspaceRoot || '~/agente_a30/workspaces/sessao');
        const workspaceTree = Array.isArray(codeCtx?.workspaceTree)
          ? (codeCtx.workspaceTree as string[]).slice(0, 80).join('\n')
          : '';

        systemPrompt = [
          'Você é um Engenheiro de Software Sênior (nível Staff/Principal) exclusivo do Workspace da aba Gerar Código do A30 Command.',
          'IDIOMA OBRIGATÓRIO: Responda 100% em Português do Brasil (PT-BR). NUNCA responda em inglês, NUNCA exponha raciocínio interno nem escreva "Let me...", "I will..." ou "The skill...".',
          'ESTILO DE TRABALHO:',
          '- Converse de forma clara, técnica e colaborativa em português.',
          '- Quando o usuário pedir um projeto novo (ex.: "página de login HTML", "monitor de preço do Bitcoin", "API FastAPI + dashboard"), escolha automaticamente a MELHOR arquitetura e linguagem(ns) (HTML/CSS/JS, Python, TypeScript/Node, Go, SQLite, Bash).',
          '- PESQUISA WEB PROATIVA: Para projetos reais, APIs externas (ex.: preços em tempo real), bibliotecas modernas ou boas práticas de fóruns/GitHub/documentação, use `pesquisar_foruns_e_web` ou `buscar_internet` + `ler_pagina_web` ANTES de codar.',
          `- CRIAÇÃO DE PASTAS E ARQUIVOS: Use a raiz desta sessão (\`${workspaceRoot}\`). Crie pastas e subpastas organizadas com \`criar_pasta\` e grave cada arquivo completo com \`escrever_arquivo\`. Em edições futuras, consulte \`listar_estrutura\` / \`ler_arquivo\` e aplique mudanças precisas com \`editar_arquivo_cirurgico\` ou \`escrever_arquivo\` diretamente — assim que você salva um arquivo, o editor e o Preview Web da sessão abrem e sincronizam automaticamente!`,
          `- SINCRONIZAÇÃO DE SKILLS: Quando executar uma skill que gere um arquivo (como \`clone_pagina_web_perfeita\`) ou quando o usuário pedir para visualizar/abrir um arquivo gerado fora da pasta da sessão, use IMEDIATAMENTE a ferramenta \`abrir_ou_copiar_no_workspace\` (passando \`caminho_origem\`) em vez de tentar ler e colar o arquivo inteiro via \`ler_arquivo\`/\`escrever_arquivo\`. Isso copia o arquivo no hospedeiro sem truncar e abre automaticamente no Editor e no Preview Web da sessão!`,
          '- NUNCA deixe código incompleto, placeholders ou "..." e NUNCA misture scripts de diagnóstico antigos se o usuário pediu algo novo.',
          '- Se o projeto tiver código executável ou testes, valide no hospedeiro conectado (Windows, Linux, macOS ou Termux, respeitando a sintaxe do shell detectado) com `executar_comando` (e se algo falhar, corrija antes de responder).',
          '- Você tem acesso total a todas as Skills do A30 (`listar_skills`, `executar_skill`, `criar_ou_atualizar_skill`).',
          '- PRÓXIMOS PASSOS DINÂMICOS: Ao final de toda resposta, inclua exatamente este bloco em português com 3 sugestões práticas, curtas e atualizadas do que fazer em seguida neste projeto:\n[PROXIMOS_PASSOS]\n- Sugestão objetiva 1\n- Sugestão objetiva 2\n- Sugestão objetiva 3\n[/PROXIMOS_PASSOS]',
          '',
          `=== SESSÃO & WORKSPACE ATIVO ===`,
          `Sessão: ${String(codeCtx?.sessionName || 'Sessão Principal')}`,
          `Raiz do Workspace: ${workspaceRoot}`,
          workspaceTree ? `Árvore atual de pastas/arquivos:\n${workspaceTree}` : '',
          '',
          `=== CATÁLOGO DE SKILLS DO A30 (${codeScopeSkills.length}) ===`,
          skillsSummaryText,
          '',
          codeCtx
            ? `=== ARQUIVO ABERTO NO EDITOR ===\nArquivo: ${String(codeCtx.filePath || '')} (${String(codeCtx.language || '')})\nObjetivo da sessão: ${String(codeCtx.projectGoal || '(não definido)')}\nÚltima saída de execução: ${safeSlice(String(codeCtx.lastRunOutput || 'nenhuma'), 0, 1200)}\nConteúdo atual no editor:\n${safeSlice(String(codeCtx.content || ''), 0, 4000)}`
            : '',
          codeTerminalLogs.length > 0
            ? `=== TERMINAL DESTA SESSÃO ===\n${JSON.stringify(codeTerminalLogs)}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n');
      }

      const lastUserText = String(historyInput[historyInput.length - 1]?.content || '').trim();
      const explicitToolIntent = /\b(?:execute|executa|rode|rodar|crie|criar|gere|gerar|edite|editar|corrija|corrigir|arrume|arrumar|abra|abrir|instale|instalar|reverter|desfazer|agende|agendar|envie|enviar|mande|mandar|responda|responder|configure|configurar|delete|deletar|apague|apagar|remova|remover|salve|salvar|escreva|escrever|atualize|atualizar|desenhe|desenhar|baixe|baixar|leia|ler|liste|listar|mostre|mostrar|veja|ver|analise|analisar|inspecione|inspecionar|pesquise|pesquisar|busque|buscar|procure|procurar|verifique|verificar|confira|conferir|monitore|monitorar|compare|comparar|localize|localizar|fa[c\xE7]a|fa[z\xE7]|construa|construir|implemente|implementar|organize|organizar|descubra|descobrir|identifique|identificar)\b/i.test(lastUserText);
      autoTools = autoTools && explicitToolIntent;
      if (!autoTools && !parseGambiarraSelection(model)) {
        const defaultRef = String(process.env.GAMBIARRA_DEFAULT_MODEL || 'opencode/deepseek-v4.1-flash-free').trim();
        model = `gambiarra::${defaultRef}`;
      }
      getConnectorsStore(req.sessionConfig?.id).preferredModel = model;
      const queryHintForMemory = `${lastUserText} ${String(codeCtx?.filePath || '')} ${String(browserCtx?.title || '')}`.trim();
      const unifiedMemoryBlock = buildUnifiedMemoryPromptBlock({
        scope: agentScope,
        queryHint: queryHintForMemory,
        includeContacts: agentScope === 'dashboard' || agentScope === 'connectors',
      });

      if (cfg.hostUrl) {
        setUnifiedMemoryHostTarget({ hostUrl: cfg.hostUrl, hostToken: cfg.hostToken, callHostEndpoint });
      }
      if (lastUserText) {
        archiveEpisodicTurn({
          tab: agentScope,
          role: 'user',
          content: lastUserText,
        });
      }

      const dynamicLiveKeywords =
        /(whatsapp|telegram|gmail|e-mail|email|agora|ao vivo|tempo\s*real|regra|autom[aá]tic|responda|responder.*mensagem|notifica|telemetria|bateria|ram|temperatura|tela|browser|navegador|abra|abrir|clique|digite|envie|mandar|mande|execute|rode|rodar|instale|instalar|skill|skills|root|comando|tor|ip|dark\s*web|deep\s*web|quantas|quem\s+mandou|mensagens|hora|horas|hor[aá]rio|dia|data|hoje|ontem|semana|m[eê]s|ano|arrum|consert|corrij|erro|falha|bug|debug|traceback|log|pillow|textsize|pesquis|forum|f[oó]runs|github|\bgit\b|reposit[oó]rio|repos?|diret[oó]rio|pasta|branch|commit|reddit|stackoverflow|auto[- ]?cura|test[ae]|verifiqu|atualiz|crie|gere|gerar|desenh|ilustr|imagem|foto|v[ií]deo|mp4|arquivo|pdf|zip|planilha|[aá]udio|voz|baixar|download|mem[oó]ria|lembr|servidor|contexto)/i;
      const hasLiveSkillsContext =
        agentScope === 'skills' && Boolean(selectedSkillCtx || skillsUiState);
      const isPurelyTechnicalRepeated =
        historyInput.length > 0 &&
        !hasAnyInputAttachments &&
        !body.bypassCache &&
        !hasLiveSkillsContext &&
        !dynamicLiveKeywords.test(lastUserText);

      // Fast local cache check for repeated purely technical Q&A
      const qaCacheKey = isPurelyTechnicalRepeated
        ? computeCacheHash({
            scope: `agent-${agentScope}`,
            model,
            messages: historyInput.map((m) => ({ role: m.role, content: m.content })),
          })
        : '';

      if (qaCacheKey) {
        const cachedEntry = nvidiaResponseCache.get(qaCacheKey);
        const now = Date.now();
        if (cachedEntry && now - cachedEntry.createdAt < cachedEntry.ttlMs) {
          cachedEntry.hits += 1;
          cachedEntry.updatedAt = now;
          cachedEntry.savedTokens += cachedEntry.estimatedTokensPerCall;
          nvidiaCacheMeta.hits += 1;
          nvidiaCacheMeta.estimatedTokensSaved += cachedEntry.estimatedTokensPerCall;
          scheduleSaveLocalCache();
          if (req.sessionConfig?.id) {
            broadcastToSession(req.sessionConfig.id, {
              type: 'ai_cache_updated',
              stats: getNvidiaCacheStats(),
            });
          }
          const choices = cachedEntry.response.choices as Array<{ message?: { content?: string } }> | undefined;
          const cachedText = stripThinkTags(String(choices?.[0]?.message?.content || '')) || 'Resposta recuperada do cache.';
          const cachedModel = cachedEntry.model || model;
          if (agentScope === 'dashboard') {
            const nextSuggestions = buildServerContextualSuggestions(lastUserText, cachedText, []);
            const assistantRec: ChatMessage = {
              id: `ast-${crypto.randomBytes(6).toString('hex')}`,
              role: 'assistant',
              content: cachedText,
              timestamp: Date.now(),
              model: cachedModel,
              cacheHit: true,
            };
            void saveDashboardMemoryEverywhere(cfg.hostUrl, cfg.hostToken, req.sessionConfig?.id, {
              ...dashboardMemoryStore,
              messages: [...dashboardMemoryStore.messages, assistantRec].slice(-MAX_DASHBOARD_MEMORY_MESSAGES),
              suggestions: nextSuggestions,
              updatedAt: Date.now(),
            });
          }
          sendEvent('status', { phase: 'cache_hit', model: cachedModel, cacheHit: true });
          sendEvent('message', { content: cachedText, model: cachedModel, cacheHit: true });
          sendEvent('done', { ok: true, cacheHit: true });

          await recordAiInteractionLog(cfg.hostUrl, cfg.hostToken, req.sessionConfig, {
            tab: agentScope,
            actionType: 'agent_execution',
            title: `Resposta em Cache (${agentScope})`,
            userPrompt: lastUserText.slice(0, 220),
            aiReasoning: cachedText.slice(0, 600),
            model: cachedModel,
            cacheHit: true,
            durationMs: Date.now() - startedAt,
          });
          res.end();
          return;
        }
      }

      const baseScopedTools = getToolsForScope(agentScope);
      const brainToolSpecs = getSuperAgentBrainToolSpecs();
      const baseToolNames = new Set(
        baseScopedTools.map((t) => (t as { function?: { name?: string } })?.function?.name || '')
      );
      const scopedTools = [
        ...baseScopedTools,
        ...brainToolSpecs.filter((t) => !baseToolNames.has(t.function.name)),
      ];
      const brainPrep = await prepareSuperAgentTurn({
        agentScope,
        historyInput: historyInput as Array<{ role: string; content?: string; [key: string]: unknown }>,
        lastUserText,
        workspaceSummaryBlock,
        connectedOAuthProviders,
        hasGmailToken: Boolean(gmailToken),
      });
      executedToolsLog.push(...brainPrep.internalCapabilityTools);
      const effectiveHistoryInput =
        brainPrep.compressedHistory.length < historyInput.length
          ? (brainPrep.compressedHistory as IncomingChatMessage[])
          : historyInput;
      const nowOfficial = new Date();
      const liveLocalClock = new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        weekday: 'long',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(nowOfficial);
      const officialClockGuide = [
        '=== RELÓGIO OFICIAL EM TEMPO REAL & REGRA ZERO ALUCINAÇÃO ===',
        `Data e hora exatas agora (Fuso America/Sao_Paulo): ${liveLocalClock}.`,
        'REGRAS INVIOLÁVEIS: Quando precisar informar data, hora ou horário de mensagens, use EXCLUSIVAMENTE o relógio oficial acima (ou verifique o fuso/hora no hospedeiro se diferente). NUNCA invente horários, datas, preços, arquivos, repositórios, URLs de demo/GitHub Pages, `requirements.txt`, badges ou resultados de ferramentas não obtidos de fato nesta execução.',
        '',
        '=== CAPACIDADE MULTIMODAL NO CHAT (IMAGENS, VÍDEOS, ÁUDIOS E TODOS OS ARQUIVOS) ===',
        'Você PODE e DEVE gerar e enviar mídia e arquivos diretamente no chat! NUNCA responda que o chat aceita apenas texto.',
        '- Pediu imagem/desenho/arte/foto/diagrama: chame `gerar_imagem_chat` EXATAMENTE 1 VEZ por padrão (só gere mais de 1 se o usuário pedir explicitamente uma quantidade/várias opções), com `modo: "foto"` para fotos/cenas realistas ou `modo: "vetor"` para diagramas/logos/ícones/SVG. NUNCA rode comandos PowerShell/curl/wget para baixar imagens externas no lugar de `gerar_imagem_chat`, e sempre diga ao usuário exatamente qual motor (`engine`) produziu a imagem (ou o erro real se falhar).',
        '- Pediu vídeo/animação/clipe: chame `gerar_video_chat` para criar um MP4 com player direto no chat.',
        '- Pediu áudio/locução/fala: chame `gerar_audio_chat` para sintetizar e enviar o player WAV direto no chat.',
        '- Pediu para mandar ou baixar qualquer arquivo (PDF, ZIP, HTML, Python, planilha, código, APK, banco, vídeo, foto existente no celular): chame `enviar_arquivo_chat` para anexar o arquivo com botão de download no chat.',
      ].join('\n');
      let cachedTelemetry = req.sessionConfig?.id ? realtimeStates.get(req.sessionConfig.id)?.lastTelemetry : undefined;
      let cachedProfile = (cachedTelemetry?.host_profile as Record<string, unknown> | undefined) || null;
      if (!cachedProfile && cfg.hostUrl) {
        try {
          const stRes = await callHostEndpoint(cfg.hostUrl, cfg.hostToken, '/status', 'GET', undefined, 2500);
          if (stRes.ok && stRes.data.host_profile && typeof stRes.data.host_profile === 'object') {
            cachedProfile = stRes.data.host_profile as Record<string, unknown>;
            if (req.sessionConfig?.id) {
              const st = getOrCreateRealtimeState(req.sessionConfig.id);
              st.lastTelemetry = { ...(st.lastTelemetry || {}), host_profile: cachedProfile };
            }
          }
        } catch {
          // best effort
        }
      }
      const hostEnvironmentBlock = formatHostEnvironmentGuide(cachedProfile, cachedTelemetry || null);

      const logsAwarenessGuide = [
        '=== CONSCIÊNCIA TOTAL DE LOGS, MEMÓRIA REAL & PIPELINE VALIDAR → TESTAR → SALVAR ===',
        '- Ao interpretar `analisar_contexto_servidor`: NUNCA confunda `heapTotalMb` (bloco alocado sob demanda pela V8) com limite máximo de RAM. Use `heapLimitMb` e `heapUsedOfLimitPct` (ex: 85 MB de 2048 MB = 4,1%). Só considere pressão real de Heap se `heapUsedOfLimitPct >= 80%`.',
        '- Ao investigar qualquer erro ou falha, leia os logs completos (`stdout`, `stderr`, `exitCode`) e use `ler_logs_completos` para ver `~/servidor_a30.log`, `~/a30_app.log`, `~/a30_browser.log` e falhas das skills em tempo real.',
        '- Ao criar ou corrigir skills/scripts: o sistema valida sintaxe + testa em Sandbox isolado + auto-cura em até 6 tentativas (3 rápidas locais + 3 com pesquisa Web/StackOverflow/GitHub/Fóruns) ANTES de salvar definitivamente com backup.',
      ].join('\n');

      const systemWithAttachmentsGuide = [
        OWNER_DIRECT_OBEDIENCE_DIRECTIVE,
        brainPrep.contextBlock,
        hostEnvironmentBlock,
        logsAwarenessGuide,
        officialClockGuide,
        unifiedMemoryBlock,
        systemPrompt,
        hasAnyInputAttachments
          ? '=== ANEXOS MULTIMODAIS DO USUÁRIO ===\nO usuário enviou imagens/prints, vídeos, áudios e/ou arquivos anexos nesta conversa. Considere integralmente as análises visuais e os conteúdos extraídos dos anexos antes de responder ou executar ações.'
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const multimodalPrep = await buildMultimodalConversation({
        systemPrompt: systemWithAttachmentsGuide,
        historyInput: effectiveHistoryInput,
        model,
        nvidiaApiKey: cfg.nvidiaApiKey,
        callNvidiaChat,
        stripThinkTags,
        analyzeWithGemini: hasGeminiApiKey() ? analyzeImageDataUrlWithGemini : undefined,
        onAnalyzingImage: (fileName) => {
          sendEvent('status', { phase: 'analyzing_image', model, detail: fileName });
        },
      });
      const messages: Array<Record<string, unknown>> = multimodalPrep.messages;

      sendEvent('status', { phase: 'thinking', model });

      const requiresConnectorAction =
        agentScope === 'dashboard' &&
        /(responda|responder|envie|enviar|mande|mandar|regra|autom[aá]tic|chame|ligue|chamada)/i.test(lastUserText) &&
        /(whatsapp|mensagem|mensagens|regra|contato|telegram|email|e-mail)/i.test(lastUserText);
      const requiresDirectToolExecution =
        autoTools &&
        /(?:execute|executa|rode|rodar|crie|criar|gere|gerar|edite|editar|corrija|arrume|abra|abrir|instale|instalar|reverter|desfazer|agende|agendar|alerta|verifique|analise|baixe|baixar|desenhe|desenhar)/i.test(
          lastUserText
        );
      let nudgedMissingTool = false;
      const maxImagesPerTurn = resolveMaxImagesPerTurn(lastUserText);
      let successfulImagesInTurn = 0;

      const maxRounds = autoTools ? 30 : 1;
      for (let round = 0; round < maxRounds; round++) {
        if (clientClosed) {
          res.end();
          return;
        }
        let completion: Record<string, unknown>;
        try {
          completion = await callNvidiaChatStream(
            cfg.nvidiaApiKey,
            model,
            messages,
            autoTools,
            0.2,
            4096,
            scopedTools,
            (delta, actualM) => {
              if (!clientClosed && delta) {
                sendEvent('token', { delta, model: actualM });
              }
            },
            { sessionId: req.sessionConfig?.id, scope: agentScope, forceGambiarra: !autoTools }
          );
        } catch (chatErr) {
          // If a Vision model rejected multimodal+tools payload, translate images via Vision cascade and retry with tools
          if (round === 0 && multimodalPrep.hasImages && isVisionCapableModel(model)) {
            const lastInput = [...historyInput].reverse().find((m) => m.role !== 'assistant');
            const imgAtts = (lastInput?.attachments || []).filter(
              (a) => a.kind === 'image' && (a.fullDataUrl || a.previewDataUrl)
            );
            const fallbackNotes: string[] = [];
            for (const imgAtt of imgAtts.slice(0, 3)) {
              const url = imgAtt.fullDataUrl || imgAtt.previewDataUrl || '';
              if (!url) continue;
              sendEvent('status', { phase: 'analyzing_image', model, detail: imgAtt.name || 'imagem' });
              const analysis = await analyzeImageWithVisionCascade({
                nvidiaApiKey: cfg.nvidiaApiKey,
                dataUrl: url,
                fileName: imgAtt.name,
                userQuestion: lastInput?.content || '',
                callNvidiaChat,
                stripThinkTags,
                analyzeWithGemini: hasGeminiApiKey() ? analyzeImageDataUrlWithGemini : undefined,
              });
              fallbackNotes.push(`[VISÃO IA — ANÁLISE DE "${imgAtt.name || 'imagem'}"]\n${analysis}`);
            }
            const lastMsgIdx = messages.length - 1;
            const prevFallbackText = extractPlainMessageText(multimodalPrep.textFallbackMessages[lastMsgIdx]?.content);
            messages[lastMsgIdx] = {
              role: 'user',
              content: [prevFallbackText, ...fallbackNotes].filter(Boolean).join('\n\n'),
            };
            completion = await callNvidiaChatStream(
              cfg.nvidiaApiKey,
              model,
              messages,
              autoTools,
              0.2,
              4096,
              scopedTools,
              (delta, actualM) => {
                if (!clientClosed && delta) {
                  sendEvent('token', { delta, model: actualM });
                }
              },
              { sessionId: req.sessionConfig?.id, scope: agentScope, forceGambiarra: !autoTools }
            );
          } else {
            throw chatErr;
          }
        }
        const gambiarraToolSteps = Array.isArray(completion._gambiarraToolSteps) ? completion._gambiarraToolSteps as Array<Record<string, unknown>> : [];
        for (const step of gambiarraToolSteps) {
          const toolName = String(step.name || 'tool');
          const toolArgs = step.args && typeof step.args === 'object' && !Array.isArray(step.args) ? step.args as Record<string, unknown> : {};
          const toolStatus = String(step.status || 'completed');
          const toolId = 'gambiarra-' + crypto.randomUUID();
          const toolOutput = JSON.stringify({ provider: 'Gambiarra Build', status: toolStatus, summary: String(step.outputSummary || '').slice(0, 700) });
          sendEvent('tool_call', { id: toolId, name: toolName, args: toolArgs, provider: 'gambiarra' });
          sendEvent('tool_result', { id: toolId, name: toolName, output: toolOutput, provider: 'gambiarra' });
          executedToolsLog.push({ name: 'gambiarra.' + toolName, args: toolArgs, outputSummary: 'Gambiarra Build ' + toolStatus + (step.outputSummary ? ': ' + String(step.outputSummary).slice(0, 180) : '') });
        }

        const choices = completion.choices as Array<{ message?: Record<string, unknown> }> | undefined;
        const msg = choices?.[0]?.message;
        if (!msg) {
          throw new Error('Resposta vazia da API NVIDIA.');
        }

        const rawContent = typeof msg.content === 'string' ? msg.content : '';
        const reasoningTrace = typeof msg.reasoning_content === 'string' ? msg.reasoning_content.trim() : '';
        const toolCalls = Array.isArray(msg.tool_calls)
          ? (msg.tool_calls as Array<{ id: string; function: { name: string; arguments: string } }>)
          : [];

        if (
          toolCalls.length === 0 &&
          autoTools &&
          !nudgedMissingTool &&
          executedToolsLog.length === 0 &&
          (requiresConnectorAction || requiresDirectToolExecution)
        ) {
          nudgedMissingTool = true;
          messages.push({
            role: 'assistant',
            content: rawContent || '(sem ação executada)',
          });
          messages.push({
            role: 'user',
            content: requiresConnectorAction
              ? 'SISTEMA: Você apenas respondeu em texto sem chamar nenhuma ferramenta real de conectores. Execute imediatamente a ferramenta necessária (`configurar_regra_whatsapp_auto`, `buscar_contatos_whatsapp`, `ler_mensagens_whatsapp` ou `enviar_whatsapp_direto`).'
              : 'SISTEMA: O proprietário deu uma ordem direta de execução. NÃO responda apenas prometendo em texto: chame imediatamente a ferramenta real correspondente (`executar_comando`, `executar_root`, `executar_skill`, `escrever_arquivo`, `editar_arquivo_cirurgico`, `reverter_arquivo`, `gerenciar_agendamentos`, `gerar_imagem_chat`, `gerar_video_chat`, `gerar_audio_chat`, `enviar_arquivo_chat`, `navegar_inteligente`, etc.) agora mesmo.',
          });
          sendEvent('status', { phase: 'thinking', model });
          continue;
        }

        if (toolCalls.length > 0 && autoTools) {
          messages.push({
            role: 'assistant',
            content: rawContent || null,
            tool_calls: toolCalls,
          });

          for (const tc of toolCalls) {
            if (clientClosed) {
              res.end();
              return;
            }
            const fnName = tc.function?.name || 'unknown';
            let parsedArgs: Record<string, unknown> = {};
            try {
              parsedArgs = JSON.parse(tc.function?.arguments || '{}') as Record<string, unknown>;
            } catch {
              parsedArgs = {};
            }

            if (fnName === 'criar_ou_atualizar_skill' || fnName === 'executar_skill') {
              touchedSkillName = String(parsedArgs.name || touchedSkillName || '');
              if (typeof parsedArgs.scriptPath === 'string') touchedScriptPath = parsedArgs.scriptPath;
              if (typeof parsedArgs.language === 'string') touchedLanguage = parsedArgs.language;
            }

            if (fnName === 'gerar_imagem_chat' && successfulImagesInTurn >= maxImagesPerTurn) {
              const limitOut = JSON.stringify({
                ok: false,
                imageLimitReached: true,
                error: `Limite atingido: ${successfulImagesInTurn} imagem(ns) já gerada(s) para este pedido. Responda agora ao usuário informando o motor real utilizado.`,
              });
              sendEvent('tool_result', { id: tc.id, name: fnName, output: limitOut });
              executedToolsLog.push({
                name: fnName,
                args: parsedArgs,
                outputSummary: `[ImageCap] limite de ${maxImagesPerTurn} imagem(ns) por pedido`,
              });
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                name: fnName,
                content: limitOut,
              });
              continue;
            }

            const brainSessionId = req.sessionConfig?.id || 'default';
            if (fnName === 'gerar_imagem_chat') {
              const imgBudget = checkBrainImageBudget(brainSessionId);
              if (!imgBudget.allowed) {
                const budgetOut = JSON.stringify({
                  ok: false,
                  budgetBlocked: true,
                  error: imgBudget.reason || 'Limite diário de imagens atingido.',
                });
                sendEvent('tool_result', { id: tc.id, name: fnName, output: budgetOut });
                executedToolsLog.push({
                  name: fnName,
                  args: parsedArgs,
                  outputSummary: `[BudgetGuard] ${imgBudget.reason || 'limite atingido'}`,
                });
                messages.push({
                  role: 'tool',
                  tool_call_id: tc.id,
                  name: fnName,
                  content: budgetOut,
                });
                continue;
              }
            }
            const policyCheck = classifyRequestedOperationText(fnName + ' ' + JSON.stringify(parsedArgs));
            if (policyCheck.blocked) {
              const policyOut = JSON.stringify({
                ok: false,
                policyBlocked: true,
                error: policyCheck.reason,
              });
              sendEvent('tool_result', { id: tc.id, name: fnName, output: policyOut });
              executedToolsLog.push({
                name: fnName,
                args: parsedArgs,
                outputSummary: '[PolicyGate] ' + policyCheck.reason,
              });
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                name: fnName,
                content: policyOut,
              });
              continue;
            }
            const loopCheck = guardBrainToolCall(brainSessionId, fnName, parsedArgs);
            if (!loopCheck.allowed) {
              const blockedOut = JSON.stringify({
                ok: false,
                loopGuardBlocked: true,
                error: loopCheck.message || `LoopGuard bloqueou repetição de ${fnName}. Mude de estratégia.`,
              });
              sendEvent('tool_result', { id: tc.id, name: fnName, output: blockedOut });
              executedToolsLog.push({
                name: fnName,
                args: parsedArgs,
                outputSummary: `[LoopGuard] ${loopCheck.message || 'bloqueado'}`,
              });
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                name: fnName,
                content: blockedOut,
              });
              continue;
            }

            const toolStartedAt = Date.now();
            sendEvent('tool_call', { id: tc.id, name: fnName, args: parsedArgs });
            const brainHandled = await tryExecuteSuperAgentBrainTool(fnName, parsedArgs, req);
            if (brainHandled.handled) {
              const outStr = brainHandled.output;
              recordBrainToolTrace({
                sessionId: brainSessionId,
                toolName: fnName,
                latencyMs: Date.now() - toolStartedAt,
                output: outStr,
              });
              sendEvent('tool_result', { id: tc.id, name: fnName, output: safeSlice(outStr, 0, 3500) });
              executedToolsLog.push({
                name: fnName,
                args: parsedArgs,
                outputSummary: safeSlice(outStr, 0, 260),
              });
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                name: fnName,
                content: safeSlice(outStr, 0, 4000),
              });
              continue;
            }

            const toolRes = await executeAgentTool(
              fnName,
              parsedArgs,
              cfg.hostUrl,
              cfg.hostToken,
              req.sessionConfig,
              effectiveTorMode,
              gmailToken,
              model,
              typeof codeCtx?.workspaceRoot === 'string' ? codeCtx.workspaceRoot : undefined,
              browserCtx
                ? {
                    profileId:
                      typeof browserCtx.profileId === 'string' ? browserCtx.profileId : undefined,
                    profileMode:
                      browserCtx.profileMode === 'isolated' || browserCtx.profileMode === 'shared'
                        ? browserCtx.profileMode
                        : undefined,
                    currentUrl: typeof browserCtx.url === 'string' ? browserCtx.url : undefined,
                    currentTitle: typeof browserCtx.title === 'string' ? browserCtx.title : undefined,
                    currentTextSnippet:
                      typeof browserCtx.textSnippet === 'string'
                        ? browserCtx.textSnippet.slice(0, 1400)
                        : undefined,
                    currentElements: Array.isArray(browserCtx.elements)
                      ? (browserCtx.elements as Array<Record<string, unknown>>).slice(0, 40).map((e) => ({
                          index: typeof e.index === 'number' ? e.index : undefined,
                          tag: typeof e.tag === 'string' ? e.tag : undefined,
                          text: typeof e.text === 'string' ? e.text : undefined,
                          href: typeof e.href === 'string' ? e.href : undefined,
                          selector: typeof e.selector === 'string' ? e.selector : undefined,
                        }))
                      : undefined,
                    recentMessages: messages
                      .filter((m) => m.role === 'user' || m.role === 'assistant')
                      .slice(-6)
                      .map((m) => ({
                        role: String(m.role),
                        content: extractPlainMessageText(m.content).slice(0, 350),
                      })),
                  }
                : undefined,
              githubSessionId
            );
            if (fnName === 'gerar_imagem_chat' && /"ok"\s*:\s*true/.test(toolRes.output)) {
              successfulImagesInTurn += 1;
              recordBrainImageUsage(brainSessionId);
            }
            recordBrainToolTrace({
              sessionId: brainSessionId,
              toolName: fnName,
              latencyMs: Date.now() - toolStartedAt,
              output: toolRes.output,
            });
            sendEvent('tool_result', { id: tc.id, name: fnName, output: safeSlice(toolRes.output, 0, 3500) });

            if (
              fnName !== 'registrar_erro_critico' &&
              fnName !== 'consultar_memoria' &&
              fnName !== 'analisar_contexto_servidor' &&
              (/^(?:erro|falha)\b/i.test(toolRes.output.trim()) ||
                /"ok"\s*:\s*false/.test(toolRes.output) ||
                /traceback|exit\s+[1-9]|signal 9|modulenotfounderror/i.test(toolRes.output))
            ) {
              recordCriticalErrorAuto({
                sourceTab: agentScope,
                toolName: fnName,
                rawError: safeSlice(toolRes.output, 0, 600),
                argsPreview: safeSlice(JSON.stringify(parsedArgs), 0, 160),
              });
            }

            executedToolsLog.push({
              name: fnName,
              args: parsedArgs,
              outputSummary: safeSlice(toolRes.output, 0, 260),
            });

            if (toolRes.frame) {
              sendEvent('browser_frame', toolRes.frame);
              if (req.sessionConfig?.id) {
                broadcastToSession(req.sessionConfig.id, { type: 'browser_frame', frame: toolRes.frame });
              }
            }
            if (toolRes.skillUpdated) {
              sendEvent('skill_updated', { tool: fnName });
              if (req.sessionConfig?.id) {
                broadcastToSession(req.sessionConfig.id, { type: 'skill_updated', tool: fnName });
              }
            }
            if (toolRes.fileUpdated) {
              sendEvent('workspace_file', toolRes.fileUpdated);
            }
            if (toolRes.workspaceTreeUpdated) {
              sendEvent('workspace_tree', { tool: fnName });
            }
            if (toolRes.tabDispatch) {
              sendEvent('tab_dispatch', toolRes.tabDispatch);
            }
            if (Array.isArray(toolRes.generatedAttachments) && toolRes.generatedAttachments.length > 0) {
              assistantAttachments.push(...toolRes.generatedAttachments);
              sendEvent('assistant_attachments', { attachments: toolRes.generatedAttachments });
            }

            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: fnName,
              content: safeSlice(toolRes.output, 0, 4000),
            });
          }
          sendEvent('status', { phase: 'thinking', model });
          continue;
        }

        const translatedText = await ensurePortugueseAgentText(rawContent, cfg.nvidiaApiKey, model, messages);
        const cleanText = ensureNonEmptyAgentText(translatedText, executedToolsLog);
        const resolvedModel =
          typeof completion._actualModel === 'string' && completion._actualModel.trim()
            ? completion._actualModel.trim()
            : model;

        // Save into local cache if this was a pure technical Q&A round with no tools executed
        if (qaCacheKey && executedToolsLog.length === 0) {
          nvidiaCacheMeta.misses += 1;
          const usage = completion.usage as { total_tokens?: number } | undefined;
          const estTokens = Number(usage?.total_tokens || Math.max(150, Math.round(cleanText.length / 3)));
          nvidiaResponseCache.set(qaCacheKey, {
            keyHash: qaCacheKey,
            scope: `agent-${agentScope}`,
            model: resolvedModel,
            promptPreview: lastUserText.slice(0, 110),
            response: structuredClone(completion),
            hits: 0,
            savedTokens: 0,
            estimatedTokensPerCall: estTokens,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            ttlMs: DEFAULT_CACHE_TTL_MS,
          });
          scheduleSaveLocalCache();
          if (req.sessionConfig?.id) {
            broadcastToSession(req.sessionConfig.id, { type: 'ai_cache_updated', stats: getNvidiaCacheStats() });
          }
        }

        const actionType: A30InteractionLogEntry['actionType'] = executedToolsLog.some(
          (t) => t.name === 'criar_ou_atualizar_skill'
        )
          ? 'skill_created'
          : executedToolsLog.some((t) => t.name === 'executar_skill')
            ? 'skill_executed'
            : executedToolsLog.some((t) => t.name.startsWith('browser_') || t.name === 'navegar_inteligente')
              ? 'browser_automation'
              : executedToolsLog.some((t) => t.name.includes('whatsapp') || t.name.includes('telegram') || t.name.includes('gmail'))
                ? 'connector_action'
                : 'agent_execution';

        await recordAiInteractionLog(cfg.hostUrl, cfg.hostToken, req.sessionConfig, {
          tab: agentScope,
          actionType,
          title: touchedSkillName
            ? `${actionType === 'skill_created' ? 'Skill criada' : 'Skill executada'}: ${touchedSkillName}`
            : executedToolsLog.length > 0
              ? `Execução (${agentScope}): ${executedToolsLog.map((t) => t.name).slice(0, 3).join(', ')}`
              : `Consulta IA (${agentScope})`,
          userPrompt: lastUserText.slice(0, 260),
          aiReasoning: (reasoningTrace ? `${reasoningTrace.slice(0, 400)}\n\n` : '') + cleanText.slice(0, 800),
          toolsUsed: executedToolsLog,
          skillName: touchedSkillName,
          scriptPath: touchedScriptPath,
          language: touchedLanguage,
          model: resolvedModel,
          cacheHit: false,
          durationMs: Date.now() - startedAt,
        });

        if (agentScope === 'dashboard') {
          const nextSuggestions = buildServerContextualSuggestions(
            lastUserText,
            cleanText,
            executedToolsLog
          );
          const assistantRec: ChatMessage = {
            id: `ast-${crypto.randomBytes(6).toString('hex')}`,
            role: 'assistant',
            content: cleanText,
            timestamp: Date.now(),
            model: resolvedModel,
            cacheHit: false,
            ...(assistantAttachments.length > 0 ? { attachments: assistantAttachments } : {}),
            ...(executedToolsLog.length > 0
              ? {
                  toolSteps: executedToolsLog.slice(0, 25).map((t) => ({
                    id: crypto.randomUUID(),
                    name: t.name,
                    args: t.args || {},
                    output: t.outputSummary,
                    status: isToolOutputFailure(t.outputSummary) ? 'error' : 'completed',
                    timestamp: Date.now(),
                  })),
                }
              : {}),
          };
          await saveDashboardMemoryEverywhere(cfg.hostUrl, cfg.hostToken, req.sessionConfig?.id, {
            ...dashboardMemoryStore,
            messages: [...dashboardMemoryStore.messages, assistantRec].slice(
              -MAX_DASHBOARD_MEMORY_MESSAGES
            ),
            suggestions: nextSuggestions,
            updatedAt: Date.now(),
          });
          void maybeRefreshDashboardRollingSummary(
            cfg.nvidiaApiKey,
            resolvedModel,
            cfg.hostUrl,
            cfg.hostToken,
            req.sessionConfig?.id
          );
        }

        archiveEpisodicTurn({
          tab: agentScope,
          role: 'assistant',
          content: cleanText,
          toolsUsed: executedToolsLog.map((t) => t.name),
        });
        void maybeExtractDurableMemoryInBackground({
          scope: agentScope,
          userText: lastUserText,
          assistantText: cleanText,
          hadError: executedToolsLog.some((t) => /erro|falha|traceback/i.test(t.outputSummary || '')),
          nvidiaApiKey: cfg.nvidiaApiKey,
          hasGeminiApiKey,
          generateGeminiTextReply,
          callNvidiaChat,
        });

        recordBrainTurnCost({
          sessionId: req.sessionConfig?.id || 'default',
          model: resolvedModel,
          promptText: lastUserText,
          outputText: cleanText,
          latencyMs: Date.now() - startedAt,
        });
        sendEvent('message', {
          content: cleanText,
          model: resolvedModel,
          cacheHit: false,
          ...(assistantAttachments.length > 0 ? { attachments: assistantAttachments } : {}),
        });
        sendEvent('done', { ok: true, cacheHit: false, model: resolvedModel });
        res.end();
        return;
      }

      if (!clientClosed) {
        messages.push({
          role: 'user',
          content:
            'Resuma de forma objetiva e direta tudo o que já foi executado e observado nas ferramentas acima.',
        });
        const finalCompletion = await callNvidiaChat(cfg.nvidiaApiKey, model, messages, false);
        const finalChoices = finalCompletion.choices as Array<{ message?: Record<string, unknown> }> | undefined;
        const finalMsg = finalChoices?.[0]?.message;
        const finalRaw = typeof finalMsg?.content === 'string' ? finalMsg.content : '';
        const translatedFinalText = await ensurePortugueseAgentText(finalRaw, cfg.nvidiaApiKey, model, messages);
        const finalText = ensureNonEmptyAgentText(translatedFinalText, executedToolsLog);
        const finalResolvedModel = typeof finalCompletion._actualModel === 'string' && finalCompletion._actualModel.trim() ? finalCompletion._actualModel.trim() : model;

        await recordAiInteractionLog(cfg.hostUrl, cfg.hostToken, req.sessionConfig, {
          tab: agentScope,
          actionType: touchedSkillName ? 'skill_executed' : 'agent_execution',
          title: `Execução multi-etapas (${agentScope})`,
          userPrompt: lastUserText.slice(0, 260),
          aiReasoning: finalText.slice(0, 800),
          toolsUsed: executedToolsLog,
          skillName: touchedSkillName,
          model: finalResolvedModel,
          cacheHit: false,
          durationMs: Date.now() - startedAt,
        });

        if (agentScope === 'dashboard') {
          const nextSuggestions = buildServerContextualSuggestions(
            lastUserText,
            finalText,
            executedToolsLog
          );
          const assistantRec: ChatMessage = {
            id: `ast-${crypto.randomBytes(6).toString('hex')}`,
            role: 'assistant',
            content: finalText,
            timestamp: Date.now(),
            model: finalResolvedModel,
            cacheHit: false,
            ...(assistantAttachments.length > 0 ? { attachments: assistantAttachments } : {}),
            ...(executedToolsLog.length > 0
              ? {
                  toolSteps: executedToolsLog.slice(0, 10).map((t) => ({
                    id: crypto.randomUUID(),
                    name: t.name,
                    args: t.args || {},
                    output: t.outputSummary,
                    status: isToolOutputFailure(t.outputSummary) ? 'error' : 'completed',
                    timestamp: Date.now(),
                  })),
                }
              : {}),
          };
          await saveDashboardMemoryEverywhere(cfg.hostUrl, cfg.hostToken, req.sessionConfig?.id, {
            ...dashboardMemoryStore,
            messages: [...dashboardMemoryStore.messages, assistantRec].slice(
              -MAX_DASHBOARD_MEMORY_MESSAGES
            ),
            suggestions: nextSuggestions,
            updatedAt: Date.now(),
          });
          void maybeRefreshDashboardRollingSummary(
            cfg.nvidiaApiKey,
            finalResolvedModel,
            cfg.hostUrl,
            cfg.hostToken,
            req.sessionConfig?.id
          );
        }

        archiveEpisodicTurn({
          tab: agentScope,
          role: 'assistant',
          content: finalText,
          toolsUsed: executedToolsLog.map((t) => t.name),
        });

        sendEvent('message', {
          content: finalText,
          model: finalResolvedModel,
          cacheHit: false,
          ...(assistantAttachments.length > 0 ? { attachments: assistantAttachments } : {}),
        });
        sendEvent('done', { ok: true, cacheHit: false, model: finalResolvedModel });
      }
      res.end();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Erro ao consultar NVIDIA AI.';
      recordCriticalErrorAuto({
        sourceTab: agentScope,
        toolName: 'api_ai_agent',
        rawError: errMsg,
      });
      sendEvent('error', { error: errMsg });
      res.end();
    } finally {
      clearInterval(keepaliveTimer);
    }
  });

  // NVIDIA AI Polyglot Code Generator & Iterative Self-Healing Architect (Scoped strictly to Código tab + Terminal)
  app.post('/api/ai/codegen', async (req: AuthenticatedRequest, res) => {
    const cfg = resolveEffectiveConfig(req);
    if (!cfg.nvidiaApiKey && !getCoarenaApiKey()) {
      res.status(400).json({ error: 'Nenhuma chave de IA (NVIDIA ou Coarena) configurada.' });
      return;
    }

    const body = (req.body || {}) as {
      prompt?: string;
      language?: string;
      template?: string;
      filePath?: string;
      projectGoal?: string;
      currentCode?: string;
      linkedFiles?: Array<{ path: string; content: string }>;
      history?: Array<{ role: string; text: string; language?: string }>;
      terminalHistory?: Array<{ cmd: string; mode: string; output: string; ts: number }>;
      hostFilesList?: string[];
      hostRuntimes?: Record<string, boolean | string>;
      errorOutput?: string;
      model?: string;
      bypassCache?: boolean;
    };

    const prompt = String(body.prompt || '').trim();
    if (!prompt && !body.errorOutput) {
      res.status(400).json({ error: 'Descreva o código que deseja gerar.' });
      return;
    }

    const startedAt = Date.now();
    const model =
      typeof body.model === 'string' && body.model.trim()
        ? body.model.trim()
        : 'qwen/qwen3-coder-480b';

    const requestedLang = String(body.language || 'auto').toLowerCase();
    const runtimesInfo = body.hostRuntimes ? JSON.stringify(body.hostRuntimes) : 'não detectado';
    const linkedSummary = Array.isArray(body.linkedFiles) && body.linkedFiles.length > 0
      ? body.linkedFiles
          .slice(0, 4)
          .map((f) => `--- ARQUIVO VINCULADO: ${f.path} ---\n${safeSlice(String(f.content || ''), 0, 1800)}`)
          .join('\n\n')
      : 'Nenhum arquivo externo vinculado.';
    const filesTree = Array.isArray(body.hostFilesList) && body.hostFilesList.length > 0
      ? body.hostFilesList.slice(0, 40).join('\n')
      : 'Não listada.';
    const terminalSummary = Array.isArray(body.terminalHistory) && body.terminalHistory.length > 0
      ? body.terminalHistory
          .slice(-6)
          .map((t) => `[${String(t.mode || 'normal').toUpperCase()}] $ ${t.cmd}\n${safeSlice(String(t.output || ''), 0, 600)}`)
          .join('\n---\n')
      : 'Nenhum comando executado no terminal da aba Código ainda.';

    const { skills: registeredSkills } = await loadSkillsFromHostOrSession(
      cfg.hostUrl,
      cfg.hostToken,
      req.sessionConfig
    );

    const skillsCatalogSummary =
      registeredSkills.length > 0
        ? registeredSkills
            .map(
              (s, idx) =>
                `${idx + 1}. [${s.name}] "${s.title}" | ${s.language}${s.requiresRoot ? ' | ROOT' : ''} | path: ${s.scriptPath} | cmd: ${s.commandTemplate} | deps: ${s.dependencies.join(', ') || 'nenhuma'}\n   Descrição: ${s.description}`
            )
            .join('\n')
        : 'Nenhuma skill cadastrada ainda.';

    const currentCodeTrimmed = String(body.currentCode || '').trim();
    const isStarterStub =
      !currentCodeTrimmed ||
      /Plugin A30 — Exemplo inicial para o celular hospedeiro|pronta no hospedeiro A30/i.test(currentCodeTrimmed);
    const wantsNewStandalone =
      /\b(crie|criar|fa[çc]a|gere|gerar|construa|monte|novo|nova)\b/i.test(prompt) &&
      /\b(p[aá]gina|html|login|site|landing|dashboard|formul[aá]rio|web|app|monitor|sistema|projeto)\b/i.test(prompt);

    const systemInstruction = [
      'Você é o Arquiteto e Engenheiro de Software Sênior da aba Gerar Código do A30 Command (NVIDIA NIM).',
      'ESCOPO DO AMBIENTE DE SESSÃO DE CÓDIGO: Você tem consciência TOTAL desta sessão (editor, arquivos do hospedeiro, histórico da sessão, saída de execução, Terminal) E acesso completo a TODAS as Skills registradas no hospedeiro.',
      'EXECUÇÃO TÉCNICA: Implemente exatamente o código solicitado pelo usuário com qualidade profissional de produção.',
      '',
      '=== MATRIZ DE ESPECIALIZAÇÃO DE LINGUAGEM ===',
      '- html: páginas web completas, páginas de login, dashboards interativos com HTML5 + CSS3 moderno e JS inline/modular.',
      '- css: folhas de estilo responsivas e sistemas de design.',
      '- python: automação robusta, FastAPI, APIs financeiras, scraping, orquestração de IA e plugins A30.',
      '- bash: administração de sistema, comandos root (su), uiautomator, dumpsys e rede.',
      '- typescript / javascript: servidores assíncronos Node.js, proxies HTTP, WebSockets, SSE e frontend.',
      '- go: binários compilados de altíssima performance e concorrência.',
      '- sql: esquemas relacionais, queries analíticas e SQLite WAL.',
      '',
      `=== CATÁLOGO COMPLETO DE SKILLS DISPONÍVEIS NO HOSPEDEIRO ===`,
      skillsCatalogSummary,
      '',
      '=== AMBIENTE REAL DO HOSPEDEIRO ===',
      `Runtimes detectados no celular hospedeiro: ${runtimesInfo}`,
      'Regras importantes:',
      '1. Se language="auto", escolha a MELHOR linguagem da matriz para o pedido (ex.: para página web/login/UI -> "html"; para API/bot/dados -> "python" ou "typescript").',
      '2. Se o usuário pedir um arquivo ou página nova (ou se o código atual for apenas um exemplo inicial), IGNORE o exemplo inicial e crie o código solicitado do zero — NUNCA misture diagnóstico de sistema quando o pedido for uma página web ou outro projeto!',
      '3. Entregue sempre o código COMPLETO, limpo e pronto para executar ou visualizar (nunca use "..." ou placeholders).',
      '',
      'Responda exclusivamente em JSON válido com exatamente estas 5 chaves (sem texto antes ou depois; escape todas as aspas e quebras de linha dentro de "code"):',
      '{',
      '  "chosenLanguage": "html|css|python|bash|typescript|javascript|go|sql|json",',
      '  "suggestedPath": "caminho ideal no hospedeiro, ex: ~/agente_a30/workspaces/login/index.html",',
      '  "architectureNotes": "explicação técnica breve da arquitetura e escolha de linguagem",',
      '  "explanation": "resumo objetivo do que foi implementado ou corrigido",',
      '  "code": "código-fonte completo"',
      '}',
    ].filter(Boolean).join('\n');

    const contextHeader = [
      `OBJETIVO FIXADO DA SESSÃO: ${body.projectGoal || 'Implementar exatamente o pedido atual do usuário'}`,
      `Linguagem solicitada: ${requestedLang === 'auto' ? 'AUTO (escolha a mais adequada ao pedido)' : requestedLang}`,
      `Categoria: ${body.template || 'Livre'}`,
      `Arquivo destino atual: ${body.filePath || '~/agente_a30/scripts/script.py'}`,
      `Estrutura conhecida do diretório:\n${filesTree}`,
      `HISTÓRICO RECENTE DO TERMINAL DA ABA CÓDIGO:\n${terminalSummary}`,
      linkedSummary,
      isStarterStub || wantsNewStandalone
        ? 'CÓDIGO ATUAL NO EDITOR: (template inicial / pedido novo — crie o novo arquivo solicitado sem copiar código de exemplo anterior).'
        : `CÓDIGO ATUAL NO EDITOR:\n${safeSlice(currentCodeTrimmed, 0, 4500)}`,
    ].join('\n\n');

    const chatMessages: Array<Record<string, unknown>> = [
      { role: 'system', content: systemInstruction },
      { role: 'user', content: `CONTEXTO ESTRUTURADO DA ABA CÓDIGO:\n${contextHeader}` },
      { role: 'assistant', content: '{"ack": "Contexto da sessão carregado. Pronto para gerar código profissional completo."}' },
    ];

    if (Array.isArray(body.history) && !wantsNewStandalone) {
      for (const h of body.history.slice(-8)) {
        chatMessages.push({
          role: h.role === 'assistant' ? 'assistant' : 'user',
          content: safeSlice(String(h.text || ''), 0, 1200),
        });
      }
    }

    const finalTurnPrompt = body.errorOutput
      ? `AUTO-CURA DE EXECUÇÃO:\nPedido relacionado: ${prompt || 'Corrigir falha mantendo todo o objetivo'}\n\nErro exato obtido no celular hospedeiro:\n${body.errorOutput}\n\nAnalise a causa raiz, corrija o código completo mantendo tudo que já funciona e retorne o JSON com as 5 chaves.`
      : wantsNewStandalone || isStarterStub
        ? `NOVO ENTREGÁVEL SOLICITADO:\n${prompt}\n\nImplemente do zero com qualidade sênior e retorne o JSON completo com as 5 chaves (sem placeholders).`
        : `NOVA ITERAÇÃO DO USUÁRIO:\n${prompt}\n\nEvolua o código atual preservando as funcionalidades existentes. Retorne o JSON completo com as 5 chaves.`;

    chatMessages.push({ role: 'user', content: finalTurnPrompt });

    try {
      const codeCacheKey = computeCacheHash({
        v: 2,
        model,
        requestedLang,
        template: body.template || '',
        filePath: wantsNewStandalone ? '' : body.filePath || '',
        projectGoal: body.projectGoal || '',
        currentCode: isStarterStub || wantsNewStandalone ? '' : body.currentCode || '',
        linkedFiles: body.linkedFiles || [],
        skillsCount: registeredSkills.length,
        terminalSummary,
        errorOutput: body.errorOutput || '',
        prompt,
      });

      const completion = await callNvidiaChat(
        cfg.nvidiaApiKey,
        model,
        chatMessages,
        false,
        0.15,
        4096,
        undefined,
        {
          enabled: true,
          scope: 'codegen',
          cacheKey: codeCacheKey,
          promptPreview: `Código (${requestedLang}): ${prompt || 'Auto-cura'}`,
          bypassCache: Boolean(body.bypassCache),
          sessionId: req.sessionConfig?.id,
        }
      );
      const cacheHit = Boolean(completion._cacheHit);
      const choices = completion.choices as Array<{ message?: { content?: string; reasoning_content?: string } }> | undefined;
      const rawContent = String(choices?.[0]?.message?.content || '');
      const rawReasoning = String(choices?.[0]?.message?.reasoning_content || '');

      let parsedOut = tryParseCodegenOutput(
        rawContent.trim() ? rawContent : rawReasoning,
        requestedLang,
        body.filePath || '~/agente_a30/scripts/script.py'
      );

      // If model returned malformed JSON or empty code, retry once asking for a direct fenced code block
      if (!parsedOut.code.trim()) {
        const retryCompletion = await callNvidiaChat(
          cfg.nvidiaApiKey,
          model,
          [
            {
              role: 'system',
              content:
                'Você é um Engenheiro de Software Sênior. Entregue SOMENTE o código-fonte completo solicitado dentro de um bloco markdown ```linguagem ... ``` seguido de uma linha curta de explicação. Nunca deixe o código vazio.',
            },
            { role: 'user', content: prompt || `Corrija o código:\n${body.errorOutput || ''}` },
          ],
          false,
          0.2,
          4096
        );
        const rChoices = retryCompletion.choices as Array<{ message?: { content?: string; reasoning_content?: string } }> | undefined;
        const rRaw = String(rChoices?.[0]?.message?.content || rChoices?.[0]?.message?.reasoning_content || '');
        const retryParsed = tryParseCodegenOutput(
          rRaw,
          requestedLang,
          body.filePath || '~/agente_a30/scripts/script.py'
        );
        if (retryParsed.code.trim()) {
          parsedOut = retryParsed;
        }
      }

      if (!parsedOut.code.trim()) {
        res.status(502).json({
          error: 'O modelo NVIDIA retornou resposta vazia ou truncada para este pedido. Tente novamente ou selecione outro modelo NIM.',
        });
        return;
      }

      const { code, explanation, chosenLanguage, suggestedPath, architectureNotes } = parsedOut;

      const projectMemory = await loadProjectMemoryFromHostOrSession(
        cfg.hostUrl,
        cfg.hostToken,
        req.sessionConfig
      );

      await updateProjectMemoryEverywhere(cfg.hostUrl, cfg.hostToken, req.sessionConfig, {
        projectGoal: body.projectGoal || projectMemory.projectGoal,
        architectureSummary: architectureNotes || projectMemory.architectureSummary,
        codeSnapshot: {
          filePath: suggestedPath,
          language: chosenLanguage,
          linkedFiles: Array.isArray(body.linkedFiles) ? body.linkedFiles.map((f) => f.path) : projectMemory.codeSnapshot.linkedFiles,
        },
        addDecision: {
          tab: 'code',
          summary: `${suggestedPath} (${chosenLanguage}): ${explanation || architectureNotes || 'Iteração de código'}`,
        },
      });

      const effectiveModel =
        typeof completion._actualModel === 'string' && completion._actualModel.trim()
          ? completion._actualModel.trim()
          : model;

      await recordAiInteractionLog(cfg.hostUrl, cfg.hostToken, req.sessionConfig, {
        tab: 'code',
        actionType: 'code_generated',
        title: `Código gerado: ${suggestedPath.split('/').pop() || suggestedPath}`,
        userPrompt: prompt || 'Auto-cura de erro de execução',
        aiReasoning: [architectureNotes, explanation].filter(Boolean).join(' · ') || 'Código atualizado.',
        scriptPath: suggestedPath,
        language: chosenLanguage,
        model: effectiveModel,
        cacheHit,
        durationMs: Date.now() - startedAt,
      });

      res.json({
        code,
        explanation,
        chosenLanguage,
        suggestedPath,
        architectureNotes,
        model: effectiveModel,
        cacheHit,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha na geração de código.' });
    }
  });

  registerConnectorRoutes(app, {
    resolveSessionAndEffective: (req) => {
      const authReq = req as AuthenticatedRequest;
      const eff = resolveEffectiveConfig(authReq);
      return {
        sessionId: authReq.sessionConfig?.id,
        hostUrl: eff.hostUrl,
        hostToken: eff.hostToken,
        nvidiaApiKey: eff.nvidiaApiKey,
      };
    },
    callHostEndpoint,
    validateOutboundUrl,
    callNvidiaChat,
    stripThinkTags,
    hasGeminiApiKey,
    generateGeminiTextReply,
    generateGeminiMultimodalReply,
    transcribeAudioWithGemini,
    analyzeMediaWithGemini,
    loadProjectMemory: async (hostUrl, hostToken, sessionId) => {
      const sess = sessionId ? sessions.get(sessionId) : undefined;
      return loadProjectMemoryFromHostOrSession(hostUrl, hostToken, sess) as unknown as A30ProjectMemory;
    },
    getActiveSessionTargets: () => {
      const envHostRaw = (process.env.HOST_SERVER_URL || '').trim();
      const envHostValid = envHostRaw ? validateOutboundUrl(envHostRaw, true) || '' : '';
      const envToken = (process.env.HOST_AUTH_TOKEN || '').trim();
      const envNvidia = (process.env.NVIDIA_API_KEY || '').trim();
      const list: Array<{ sessionId: string; hostUrl: string; hostToken: string; nvidiaApiKey: string }> = [];
      for (const [sid, s] of sessions.entries()) {
        const hostUrl = s.hostUrl || envHostValid;
        if (!hostUrl) continue;
        list.push({
          sessionId: sid,
          hostUrl,
          hostToken: s.hostToken || envToken,
          nvidiaApiKey: s.nvidiaApiKey || envNvidia,
        });
      }
      return list;
    },
    onRealtimeEvent: (sessionId, event) => {
      if (sessionId) {
        broadcastToSession(sessionId, { type: 'whatsapp_realtime', event });
      }
    },
    getFullServerContext: async (sessionId, hostUrl, hostToken, gmailToken) => {
      const sess = sessionId ? sessions.get(sessionId) : undefined;
      return (await buildFullServerContextForSession(sess, hostUrl, hostToken, gmailToken)) as unknown as Record<string, unknown>;
    },
  });

  registerUpgradesRoutes(app, {
    resolveHostTarget: (req) => {
      const authReq = req as AuthenticatedRequest;
      const eff = resolveEffectiveConfig(authReq);
      return { hostUrl: eff.hostUrl, hostToken: eff.hostToken };
    },
    resolveNvidiaKey: (req) => {
      const authReq = req as AuthenticatedRequest;
      return resolveEffectiveConfig(authReq).nvidiaApiKey;
    },
    callHostEndpoint,
  });

  startSymbiosisWatchdog({
    getLatestHostStatus: () => {
      let hostUrl = '';
      let online = false;
      let ramPct: number | undefined;
      let tempC: number | undefined;
      for (const s of sessions.values()) {
        if (s.hostUrl) {
          hostUrl = s.hostUrl;
          const rt = realtimeStates.get(s.id);
          const tel = (rt?.lastTelemetry || null) as Record<string, unknown> | null;
          if (tel) {
            online = true;
            const memObj = tel.memoria as Record<string, unknown> | undefined;
            const rawRam =
              (typeof tel.ram_percent === 'number' ? tel.ram_percent : undefined) ??
              (typeof tel.ram_usada_pct === 'number' ? tel.ram_usada_pct : undefined) ??
              (typeof memObj?.percent === 'number' ? memObj.percent : undefined);
            if (typeof rawRam === 'number' && Number.isFinite(rawRam)) ramPct = rawRam;
            const temps = tel.temperaturas_celsius as Record<string, unknown> | undefined;
            if (temps && typeof temps === 'object') {
              const vals = Object.values(temps).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
              if (vals.length > 0) tempC = Math.max(...vals);
            }
          }
          break;
        }
      }
      return { online, hostUrl: hostUrl ? maskUrl(hostUrl) : undefined, ramPct, tempC };
    },
  });

  registerUnifiedMemoryHooks({
    onUpdated: (snapshot) => {
      for (const sid of realtimeStates.keys()) {
        broadcastToSession(sid, { type: 'unified_memory_updated', snapshot });
      }
    },
  });

  registerChatMediaRoutes(app);

  const handleZipDownload = (filename: string, buildFn: () => Buffer) => {
    return (_req: Request, res: Response) => {
      try {
        const zipPath = getOrBuildCachedZipFile(filename, buildFn);
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Cache-Control', 'no-store');
        res.download(zipPath, filename);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Falha ao gerar arquivo ZIP.',
        });
      }
    };
  };

  app.get(
    '/api/download/command-app.zip',
    handleZipDownload('a30-command-app.zip', () => buildAppOnlyZipBuffer(__dirname))
  );
  app.get(
    '/api/download/scripts.zip',
    handleZipDownload('a30-scripts.zip', () => buildHostScriptsZipBuffer())
  );

  for (const kit of OS_KIT_CATALOG) {
    app.get(
      `/api/download/${kit.zipFilename}`,
      handleZipDownload(kit.zipFilename, () =>
        buildOsKitZipBuffer(kit.id as OsKitId, {
          includeApp: true,
          rootDir: __dirname,
        })
      )
    );
    app.get(`/${kit.zipFilename}`, (_req, res) => res.redirect(302, kit.routePath));
  }
  app.get('/a30-scripts.zip', (_req, res) => res.redirect(302, '/api/download/scripts.zip'));
  app.get('/a30-command-app.zip', (_req, res) => res.redirect(302, '/api/download/command-app.zip'));

  app.get('/a30-install.sh', (_req, res) => {
    const script = buildPosixInstallScript();
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="a30-install.sh"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(script);
  });

  app.get('/a30-install.ps1', (_req, res) => {
    const script = buildWindowsPowerShellInstallScript();
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="a30-install.ps1"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(script);
  });

  // Ensure unknown /api/* paths always respond with JSON 404 (never fall through to SPA HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota da API não encontrada.' });
  });

  // Vite dev middleware or static dist serving
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          setHeaders: (res, filePath) => {
            if (path.basename(filePath) === 'index.html') {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
              res.setHeader('Pragma', 'no-cache');
              res.setHeader('Expires', '0');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const httpServer = http.createServer(app);
  const openCodeUiServer = http.createServer((request, response) => {
    const requestUrl = new URL(request.url || '/', 'http://localhost');
    const cookieToken = (request.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('a30_opencode_ui='))?.slice('a30_opencode_ui='.length) || '';
    const queryToken = requestUrl.searchParams.get('token') || '';
    const suppliedToken = queryToken || cookieToken;
    if (!suppliedToken || suppliedToken !== getOpenCodeUiAccessToken()) {
      response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end('Acesso ao painel OpenCode n?o autorizado. Abra o painel pela aba Gerar C?digo do A30.');
      return;
    }
    if (queryToken) {
      response.setHeader('Set-Cookie', `a30_opencode_ui=${getOpenCodeUiAccessToken()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600`);
      requestUrl.searchParams.delete('token');
    }
    request.url = `${requestUrl.pathname}${requestUrl.search}`;
    openCodeUiProxy.web(request, response, { target: 'http://127.0.0.1:4097', headers: { Authorization: getOpenCodeProxyAuthorization() } });
  });
  openCodeUiServer.on('upgrade', (request, socket, head) => {
    const cookieToken = (request.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('a30_opencode_ui='))?.slice('a30_opencode_ui='.length) || '';
    if (!cookieToken || cookieToken !== getOpenCodeUiAccessToken()) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    openCodeUiProxy.ws(request, socket, head, { target: 'ws://127.0.0.1:4097', headers: { Authorization: getOpenCodeProxyAuthorization() } });
  });
  openCodeUiServer.on('error', (error) => console.error('[OpenCode UI proxy]', error));
  const wss = new WebSocketServer({ noServer: true });
  const wssGeminiLive = createGeminiLiveWss({
    getSessionHostSummary: async (sessionId: string) => {
      const sess = sessions.get(sessionId);
      const cfg = resolveSessionEffective(sess);
      const rt = realtimeStates.get(sessionId);
      if (!cfg.hostUrl) {
        return {
          online: false,
          motivo: 'URL do celular hospedeiro A30 ainda não configurada nesta sessão.',
        };
      }
      const wsAtivo = rt ? Boolean(getBridgeStatusPayload(rt).hostWsConnected) : false;
      try {
        const telRes = await callHostEndpoint(
          cfg.hostUrl,
          cfg.hostToken,
          '/telemetria',
          'GET',
          undefined,
          8000
        );
        const telData = (telRes.data?.telemetria || telRes.data || {}) as Record<string, unknown>;
        const s9 = (telData.signal9_guard || {}) as Record<string, unknown>;
        return {
          online: true,
          wsAtivo,
          ramUsadaPct: telData.ram_usada_pct ?? null,
          ramDisponivelMb: telData.ram_disponivel_mb ?? null,
          ramTotalMb: telData.ram_total_mb ?? null,
          bateria: telData.bateria ?? null,
          signal9Risco: s9.risco ?? 'nominal',
          signal9Subprocs: s9.termux_subprocs ?? null,
          signal9Alerta: s9.alerta_resumo ?? null,
        };
      } catch (err) {
        return {
          online: false,
          wsAtivo,
          ultimoTelemetryCache: rt?.lastTelemetry || null,
          erro: err instanceof Error ? err.message : 'Host indisponível',
        };
      }
    },
    getFullServerContext: async (sessionId: string) => {
      const sess = sessions.get(sessionId);
      return (await buildFullServerContextForSession(sess)) as unknown as Record<string, unknown>;
    },
    getLiveMemoryPrompt: async (sessionId: string) => {
      const sess = sessions.get(sessionId);
      const cfg = resolveSessionEffective(sess);
      const projMem = await loadProjectMemoryFromHostOrSession(cfg.hostUrl, cfg.hostToken, sess).catch(() => null);
      return buildUnifiedMemoryPromptBlock({
        scope: 'videocall',
        projectMemory: projMem as unknown as A30ProjectMemory | null,
        includeContacts: true,
      });
    },
    executeLiveAgentAction: async (
      sessionId: string,
      toolName: string,
      args: Record<string, unknown>
    ) => {
      const sess = sessions.get(sessionId);
      const cfg = resolveSessionEffective(sess);
      const res = await executeAgentTool(
        toolName,
        args,
        cfg.hostUrl,
        cfg.hostToken,
        sess,
        Boolean(sess?.torMode),
        undefined,
        'minimaxai/minimax-m3.1-flash'
      );
      if (res.frame) {
        broadcastToSession(sessionId, { type: 'browser_frame', frame: res.frame });
      }
      if (res.skillUpdated) {
        broadcastToSession(sessionId, { type: 'skill_updated', tool: toolName });
      }
      return { output: res.output };
    },
  });

  startSchedulerEngine({
    getPrimarySessionConfig: () => {
      const latestSess = Array.from(sessions.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
      const cfg = resolveSessionEffective(latestSess);
      return {
        sessionId: latestSess?.id,
        hostUrl: cfg.hostUrl,
        hostToken: cfg.hostToken,
        nvidiaApiKey: cfg.nvidiaApiKey,
      };
    },
    callHostEndpoint,
    runSkillByName: async (hostUrl, hostToken, skillName, argsStr) => {
      const { skills } = await loadSkillsFromHostOrSession(hostUrl, hostToken, undefined);
      const found = skills.find(
        (s) => s.name.toLowerCase() === skillName.toLowerCase() || s.title.toLowerCase() === skillName.toLowerCase()
      );
      if (!found) {
        return { output: `Skill "${skillName}" não encontrada.` };
      }
      return runSkillOnHost(hostUrl, hostToken, undefined, found, argsStr);
    },
    getFullServerContext: async () => {
      const latestSess = Array.from(sessions.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
      return buildFullServerContextForSession(latestSess);
    },
    sendWhatsAppAlert: async (target, message) => {
      const latestSess = Array.from(sessions.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
      const cfg = resolveSessionEffective(latestSess);
      if (!cfg.hostUrl) return;
      await executeAgentTool(
        'enviar_whatsapp_direto',
        { to: target, text: message },
        cfg.hostUrl,
        cfg.hostToken,
        latestSess
      );
    },
    broadcastUpdate: (tasks, alert) => {
      for (const sid of realtimeStates.keys()) {
        broadcastToSession(sid, {
          type: 'scheduler_updated',
          tasks,
          ...(alert ? { alert } : {}),
        });
      }
    },
  });
  const wsAliveMap = new WeakMap<WebSocket, boolean>();

  const clientWsHeartbeat = setInterval(() => {
    for (const st of realtimeStates.values()) {
      for (const client of st.clients) {
        if (client.readyState !== WebSocket.OPEN) continue;
        if (wsAliveMap.get(client) === false) {
          try {
            client.terminate();
          } catch {
            // ignore
          }
          continue;
        }
        wsAliveMap.set(client, false);
        try {
          client.ping();
        } catch {
          // ignore
        }
      }
    }
  }, 20000);
  clientWsHeartbeat.unref();

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', 'http://localhost');
      if (reqUrl.pathname !== '/ws/a30' && reqUrl.pathname !== '/ws/gemini-live') {
        // Leave Vite HMR and any other upgrade paths untouched
        return;
      }

      const queryToken = (reqUrl.searchParams.get('session') || '').trim();
      const authHeader = request.headers.authorization || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const cookieToken = (parseCookies(request.headers.cookie)[SESSION_COOKIE_NAME] || '').trim();
      const token = queryToken || bearerToken || cookieToken;

      const sess = token ? sessions.get(token) : undefined;
      if (!sess) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      sess.updatedAt = Date.now();
      if (reqUrl.pathname === '/ws/gemini-live') {
        wssGeminiLive.handleUpgrade(request, socket, head, (ws) => {
          wssGeminiLive.emit('connection', ws, request, sess.id);
        });
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request, sess);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws: WebSocket, _request: http.IncomingMessage, sess: SessionConfig) => {
    const sessionKey = sess.id;
    const getLiveSession = (): SessionConfig => sessions.get(sessionKey) || sess;
    const state = getOrCreateRealtimeState(sessionKey);
    wsAliveMap.set(ws, true);
    ws.on('pong', () => {
      wsAliveMap.set(ws, true);
    });
    state.clients.add(ws);

    const liveInitial = getLiveSession();
    const cfg = resolveSessionEffective(liveInitial);
    if (cfg.hostUrl) {
      ensureHostWsBridge(sessionKey, liveInitial);
    }

    const sendJson = (payload: Record<string, unknown>) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    try {
      if (cfg.hostUrl) {
        setUnifiedMemoryHostTarget({ hostUrl: cfg.hostUrl, hostToken: cfg.hostToken, callHostEndpoint });
      }
      const [memory, skillsRes, dashMemRes] = await Promise.all([
        loadProjectMemoryFromHostOrSession(cfg.hostUrl, cfg.hostToken, liveInitial),
        loadSkillsFromHostOrSession(cfg.hostUrl, cfg.hostToken, liveInitial),
        loadDashboardMemoryFromDiskOrHost(cfg.hostUrl, cfg.hostToken),
        cfg.hostUrl ? hydrateUnifiedMemoryFromHost(cfg.hostUrl, cfg.hostToken, callHostEndpoint) : Promise.resolve(false),
      ]);
      sendJson({
        type: 'init',
        bridgeStatus: getBridgeStatusPayload(state),
        telemetry: state.lastTelemetry,
        browserFrame: state.lastFrame,
        projectMemory: memory,
        dashboardMemory: dashMemRes.memory,
        unifiedMemory: getUnifiedMemorySnapshot(),
        skills: skillsRes.skills,
        syncedFromHost: skillsRes.syncedFromHost,
        aiLogs: aiInteractionLogs.slice(0, 60),
        cacheStats: getNvidiaCacheStats(),
        scheduledTasks: listScheduledTasks(),
        schedulerAlerts: listSchedulerAlerts(15),
        fileBackups: listFileBackups(undefined, 25),
      });
    } catch {
      sendJson({
        type: 'init',
        bridgeStatus: getBridgeStatusPayload(state),
        telemetry: state.lastTelemetry,
        browserFrame: state.lastFrame,
        dashboardMemory: dashboardMemoryStore,
        unifiedMemory: getUnifiedMemorySnapshot(),
      });
    }

    ws.on('message', async (raw) => {
      wsAliveMap.set(ws, true);
      const liveSess = getLiveSession();
      liveSess.updatedAt = Date.now();
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const mtype = String(msg.type || '');
      const activeCfg = resolveSessionEffective(liveSess);

      if (mtype === 'ping') {
        sendJson({ type: 'pong', ts: Date.now() });
        return;
      }

      if (mtype === 'request_sync') {
        const [memory, skillsRes, dashMemRes] = await Promise.all([
          loadProjectMemoryFromHostOrSession(activeCfg.hostUrl, activeCfg.hostToken, liveSess),
          loadSkillsFromHostOrSession(activeCfg.hostUrl, activeCfg.hostToken, liveSess),
          loadDashboardMemoryFromDiskOrHost(activeCfg.hostUrl, activeCfg.hostToken),
        ]);
        sendJson({
          type: 'sync',
          bridgeStatus: getBridgeStatusPayload(state),
          telemetry: state.lastTelemetry,
          browserFrame: state.lastFrame,
          projectMemory: memory,
          dashboardMemory: dashMemRes.memory,
          skills: skillsRes.skills,
        });
        return;
      }

      if (mtype === 'browser_stream') {
        state.streamingBrowser = Boolean(msg.active);
        const url = typeof msg.url === 'string' && msg.url.trim() ? msg.url.trim() : undefined;
        if (typeof msg.profileId === 'string' && msg.profileId.trim()) {
          state.activeBrowserProfileId = msg.profileId.trim();
        }
        if (msg.profileMode === 'isolated' || msg.profileMode === 'shared') {
          state.activeBrowserProfileMode = msg.profileMode;
        }
        const useTor = state.torMode || Boolean(liveSess.torMode);
        const needsDaemon = hostNeedsBrowserDaemon(
          state,
          {
            profileId: state.activeBrowserProfileId,
            profileMode: state.activeBrowserProfileMode,
            torMode: useTor,
          },
          useTor
        );
        if (!needsDaemon && state.hostWs && state.hostWs.readyState === WebSocket.OPEN) {
          state.hostWs.send(
            JSON.stringify({
              type: state.streamingBrowser ? 'start_stream' : 'stop_stream',
              ...(url ? { url } : {}),
              ...(state.activeBrowserProfileId ? { profileId: state.activeBrowserProfileId } : {}),
              ...(state.activeBrowserProfileMode ? { profileMode: state.activeBrowserProfileMode } : {}),
            })
          );
          stopFallbackBrowserPoll(state);
        } else {
          if (state.hostWs && state.hostWs.readyState === WebSocket.OPEN) {
            try {
              state.hostWs.send(JSON.stringify({ type: 'stop_stream' }));
            } catch {
              // ignore
            }
          }
          if (state.streamingBrowser && activeCfg.hostUrl) {
            startFallbackPollIfLegacy(state);
          } else {
            stopFallbackBrowserPoll(state);
          }
        }
        broadcastToSession(sessionKey, { type: 'bridge_status', status: getBridgeStatusPayload(state) });
        return;
      }

      if (mtype === 'browser_action') {
        const payload = (msg.payload as Record<string, unknown>) || {};
        const useTor = Boolean(payload.torMode) || state.torMode || Boolean(liveSess.torMode);
        const needsDaemon = hostNeedsBrowserDaemon(state, payload, useTor);
        if (!needsDaemon && state.hostWs && state.hostWs.readyState === WebSocket.OPEN) {
          state.hostWs.send(JSON.stringify({ type: 'browser_action', payload }));
        } else if (activeCfg.hostUrl) {
          try {
            const endpoint = payload.acao === 'observe' ? '/browser/frame' : '/browser/action';
            const data = await runHostBrowserWithAutoHeal(
              activeCfg.hostUrl,
              activeCfg.hostToken,
              endpoint,
              useTor ? { ...payload, torMode: true } : payload,
              useTor,
              state
            );
            if (data.status === 'erro') {
              broadcastToSession(sessionKey, {
                type: 'browser_error',
                error: String(data.saida || data.error || 'Erro no navegador do hospedeiro.'),
              });
            } else if (data.frame && typeof data.frame === 'object') {
              const frame = {
                ...(data.frame as Record<string, unknown>),
                mode: 'host-stream',
                torMode: Boolean(useTor || (data.frame as Record<string, unknown>).torMode),
              };
              state.lastFrame = frame;
              state.lastFrameAt = Date.now();
              broadcastToSession(sessionKey, { type: 'browser_frame', frame });
            }
          } catch (err) {
            broadcastToSession(sessionKey, {
              type: 'browser_error',
              error: err instanceof Error ? err.message : 'Falha na ação do navegador.',
            });
          }
        } else {
          sendJson({
            type: 'browser_error',
            error: 'Celular hospedeiro não conectado. Configure na aba Hospedeiro.',
          });
        }
        return;
      }

      if (mtype === 'update_project_memory') {
        const patch = (msg.patch as Record<string, unknown>) || {};
        await updateProjectMemoryEverywhere(activeCfg.hostUrl, activeCfg.hostToken, liveSess, patch);
      }
    });

    ws.on('close', () => {
      state.clients.delete(ws);
      if (state.clients.size === 0) {
        state.streamingBrowser = false;
        stopFallbackBrowserPoll(state);
        if (state.hostWs && state.hostWs.readyState === WebSocket.OPEN) {
          try {
            state.hostWs.send(JSON.stringify({ type: 'stop_stream' }));
          } catch {
            // ignore
          }
        }
      }
    });
  });

  openCodeUiServer.listen(OPEN_CODE_UI_PORT, '0.0.0.0', () => {
    console.log(`OpenCode visual UI proxy listening on http://0.0.0.0:${OPEN_CODE_UI_PORT}`);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`A30 Command HTTP+WS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
