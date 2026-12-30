import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type ApiMethod = 'GET' | 'POST';

interface GambiarraApiEnvelope<T = unknown> {
  data?: T;
  [key: string]: unknown;
}

export interface GambiarraModel {
  id: string;
  providerID: string;
  name: string;
  enabled: boolean;
  status: string;
  capabilities: Record<string, unknown>;
  limit?: Record<string, unknown>;
}

export interface GambiarraRuntimeStatus {
  available: boolean;
  version?: string;
  modelCount: number;
  agentCount: number;
  skillCount: number;
  integrationCount: number;
  mcpServerCount: number;
  cliPath?: string;
  error?: string;
}

export interface GambiarraPromptInput {
  text: string;
  a30SessionId: string;
  model?: string;
  title?: string;
  agent?: string;
  scope?: string;
  workspaceRoot?: string;
}

export interface GambiarraToolStep {
  name: string;
  status: 'completed' | 'error' | 'running';
  args: Record<string, unknown>;
  outputSummary?: string;
  timestamp: number;
}

export interface GambiarraPromptResult {
  sessionId: string;
  model?: string;
  text: string;
  finish?: string;
  workspaceRoot: string;
  toolSteps: GambiarraToolStep[];
}

// Windows CreateProcess has a ~32K command-line limit. Keep JSON-encoded CLI payloads safely below it.
const MAX_PROMPT_LENGTH = 12_000;
const MAX_CLI_ARGUMENT_CHARS = 24_000;
const CLI_TIMEOUT_MS = 120_000;
// Agent execution can outlive short metadata/API calls.
const CLI_WAIT_TIMEOUT_MS = 15 * 60_000;
const API_MAX_BUFFER = 12 * 1024 * 1024;
const SESSION_MAP_FILE = path.resolve(process.cwd(), '.a30_gambiarra_sessions.json');
const PENDING_SESSION_FILE = SESSION_MAP_FILE + '.pending.json';
const WORKSPACE_BASE = path.resolve(process.env.A30_GAMBIARRA_WORKSPACE_ROOT || path.join(os.homedir(), 'Documents', 'A30-Gambiarra-Workspaces'));

// Serialize transactions per provider session and coalesce identical in-flight requests.
const sessionPromptTails = new Map<string, Promise<void>>();
const inFlightSessionPrompts = new Map<string, Promise<GambiarraPromptResult>>();
const pendingSessionPrompts = new Map<string, { requestFingerprint: string; promptStartedAt: number }>(Object.entries(loadPendingSessionPrompts()));

function buildGambiarraSessionPermissions() {
  return [
    { action: '*', resource: '*', effect: 'deny' },
    { action: 'read', resource: '*', effect: 'allow' },
    { action: 'edit', resource: '*', effect: 'allow' },
    { action: 'glob', resource: '*', effect: 'allow' },
    { action: 'grep', resource: '*', effect: 'allow' },
    { action: 'list', resource: '*', effect: 'allow' },
    { action: 'shell', resource: '*', effect: 'allow' },
    { action: 'websearch', resource: '*', effect: 'allow' },
    { action: 'webfetch', resource: '*', effect: 'allow' },
    { action: 'question', resource: '*', effect: 'allow' },
    { action: 'read', resource: '*.env', effect: 'ask' },
    { action: 'read', resource: '*.env.*', effect: 'ask' },
    { action: 'read', resource: '*.env.example', effect: 'allow' },
    { action: 'external_directory', resource: '*', effect: 'deny' },
    { action: 'desktop_screenshot', resource: '*', effect: 'deny' },
    { action: 'desktop_control', resource: '*', effect: 'deny' },
    { action: 'browser', resource: '*', effect: 'deny' },
    { action: 'subagent', resource: '*', effect: 'deny' },
    { action: 'shell', resource: 'rm *', effect: 'deny' },
    { action: 'shell', resource: 'del *', effect: 'deny' },
    { action: 'shell', resource: 'Remove-Item *', effect: 'deny' },
    { action: 'shell', resource: 'rmdir *', effect: 'deny' },
    { action: 'shell', resource: 'format *', effect: 'deny' },
    { action: 'shell', resource: 'diskpart *', effect: 'deny' },
    { action: 'shell', resource: 'shutdown *', effect: 'deny' },
    { action: 'shell', resource: 'Restart-Computer*', effect: 'deny' },
    { action: 'shell', resource: 'Stop-Computer*', effect: 'deny' },
    { action: 'shell', resource: 'git push --force*', effect: 'deny' },
    { action: 'shell', resource: 'git reset --hard*', effect: 'deny' },
    { action: 'shell', resource: 'git clean -fd*', effect: 'deny' },
  ];
}

function loadSessionMap(): Record<string, string> {
  try {
    const parsed = JSON.parse(fs.readFileSync(SESSION_MAP_FILE, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (key.length <= 128 && typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function saveSessionMap(map: Record<string, string>): void {
  const tempPath = SESSION_MAP_FILE + '.tmp';
  fs.writeFileSync(tempPath, JSON.stringify(map, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tempPath, SESSION_MAP_FILE);
}

export function resolveGambiarraCliPath(): string {
  const configured = String(process.env.GAMBIARRA_CLI_PATH || '').trim();
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    configured,
    path.resolve(process.cwd(), '..', 'GambiarraFree', 'package', 'engine', 'opencode-cli.exe'),
    path.resolve(process.cwd(), 'GambiarraFree', 'package', 'engine', 'opencode-cli.exe'),
    path.resolve(process.cwd(), '..', '..', 'GambiarraFree', 'package', 'engine', 'opencode-cli.exe'),
    path.join(localAppData, 'GambiarraFree', 'engine', 'opencode-cli.exe'),
  ].filter(Boolean);

  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error(
      'Gambiarra CLI não encontrado. Configure GAMBIARRA_CLI_PATH ou instale GambiarraFree com engine/opencode-cli.exe.'
    );
  }
  return found;
}

function loadPendingSessionPrompts(): Record<string, { requestFingerprint: string; promptStartedAt: number }> {
  try {
    const parsed = JSON.parse(fs.readFileSync(PENDING_SESSION_FILE, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, { requestFingerprint: string; promptStartedAt: number }> = {};
    for (const [sessionId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId) || !value || typeof value !== 'object') continue;
      const item = value as Record<string, unknown>;
      const requestFingerprint = String(item.requestFingerprint || '');
      const promptStartedAt = Number(item.promptStartedAt || 0);
      if (/^[a-f0-9]{64}$/.test(requestFingerprint) && Number.isFinite(promptStartedAt) && promptStartedAt > 0) {
        result[sessionId] = { requestFingerprint, promptStartedAt };
      }
    }
    return result;
  } catch {
    return {};
  }
}

function persistPendingSessionPrompts(): void {
  const tempPath = PENDING_SESSION_FILE + '.tmp';
  fs.writeFileSync(tempPath, JSON.stringify(Object.fromEntries(pendingSessionPrompts), null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tempPath, PENDING_SESSION_FILE);
}
export function parseGambiarraModelRef(raw: string): { providerID: string; id: string } | null {
  const value = String(raw || '').trim();
  const slash = value.indexOf('/');
  if (slash <= 0 || slash === value.length - 1) return null;
  return { providerID: value.slice(0, slash), id: value.slice(slash + 1) };
}

function sanitizeGambiarraToolTraceValue(value: unknown, key = '', depth = 0): unknown {
  if (/password|secret|token|api.?key|authorization|cookie|credential|private.?key/i.test(key)) return '[REDACTED]';
  if (typeof value === 'string') return value.length > 500 ? value.slice(0, 500) + '…' : value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitizeGambiarraToolTraceValue(item, '', depth + 1));
  if (value && typeof value === 'object') {
    if (depth >= 4) return '[object]';
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 30).map(([childKey, childValue]) => [childKey, sanitizeGambiarraToolTraceValue(childValue, childKey, depth + 1)]));
  }
  return value;
}

export function extractGambiarraAssistantText(response: unknown, sinceTimestamp = 0): { text: string; finish?: string; toolSteps: GambiarraToolStep[] } {
  const envelope = response && typeof response === 'object' ? (response as GambiarraApiEnvelope) : {};
  const messages = Array.isArray(envelope.data) ? envelope.data : [];
  const assistantMessages = messages.filter((message) => {
    if (!message || typeof message !== 'object') return false;
    const item = message as Record<string, unknown>;
    if (item.type !== 'assistant') return false;
    if (sinceTimestamp <= 0) return true;
    const createdAt = Number((item.time as Record<string, unknown> | undefined)?.created || 0);
    return createdAt >= sinceTimestamp;
  }) as Array<Record<string, unknown>>;

  // Gambiarra's /message endpoint returns items newest-first. Select by the
  // provider timestamp, not array position, because API ordering can vary.
  const latest = assistantMessages.reduce<Record<string, unknown> | undefined>((selected, candidate) => {
    const candidateTime = Number((candidate.time as Record<string, unknown> | undefined)?.created || 0);
    const selectedTime = Number((selected?.time as Record<string, unknown> | undefined)?.created || 0);
    if (!selected) return candidate;
    if (candidateTime > 0 && (selectedTime <= 0 || candidateTime > selectedTime)) return candidate;
    if (candidateTime <= 0 && selectedTime <= 0) return candidate;
    return selected;
  }, undefined);
  const last = latest;
  const text = (Array.isArray(last?.content) ? last.content : [])
    .filter((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text')
    .map((part) => String((part as Record<string, unknown>).text || ''))
    .filter(Boolean)
    .join('\n\n')
    .trim();
  const toolSteps = assistantMessages.flatMap((message) => {
    const createdAt = Number((message.time as Record<string, unknown> | undefined)?.created || 0);
    if (sinceTimestamp > 0 && (!createdAt || createdAt < sinceTimestamp)) return [];
    const parts = Array.isArray(message.content) ? message.content : [];
    return parts.filter((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'tool')
      .map((part) => {
        const tool = part as Record<string, unknown>;
        const state = tool.state && typeof tool.state === 'object' ? tool.state as Record<string, unknown> : {};
        const rawInput = state.input && typeof state.input === 'object' && !Array.isArray(state.input) ? state.input as Record<string, unknown> : {};
        const input = sanitizeGambiarraToolTraceValue(rawInput) as Record<string, unknown>;
        const error = state.error && typeof state.error === 'object' ? state.error as Record<string, unknown> : {};
        const outputSummary = typeof error.message === 'string' ? error.message.slice(0, 500) : '';
        const rawStatus = String(state.status || 'running');
        return { name: String(tool.name || 'tool'), status: (rawStatus === 'error' ? 'error' : rawStatus === 'completed' ? 'completed' : 'running') as GambiarraToolStep['status'], args: input, ...(outputSummary ? { outputSummary: outputSummary.slice(0, 700) } : {}), timestamp: createdAt || Date.now() };
      });
  }).sort((a, b) => a.timestamp - b.timestamp);
  return { text, finish: typeof last?.finish === 'string' ? last.finish : undefined, toolSteps };
}

function runCli(args: string[], timeoutMs = CLI_TIMEOUT_MS): Promise<string> {
  const cliPath = resolveGambiarraCliPath();
  const argumentChars = args.reduce((total, arg) => total + String(arg).length + 1, 0);
  if (argumentChars > MAX_CLI_ARGUMENT_CHARS) {
    return Promise.reject(new Error(
      `GAMBIARRA_PAYLOAD_TOO_LARGE: solicitação com ${argumentChars} caracteres excede o limite seguro do processo Windows. Reduza o contexto da conversa e tente novamente.`
    ));
  }
  return new Promise((resolve, reject) => {
    execFile(
      cliPath,
      args,
      {
        cwd: process.cwd(),
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: API_MAX_BUFFER,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (error) {
          const processError = error as NodeJS.ErrnoException & { killed?: boolean; signal?: NodeJS.Signals | null };
          const timedOut = processError.killed === true || processError.code === 'ETIMEDOUT';
          const detail = String(stderr || stdout || error.message || 'Falha ao executar Gambiarra CLI.').trim();
          const message = timedOut
            ? 'GAMBIARRA_CLI_TIMEOUT: a operação ' + args.slice(0, 3).join(' ') + ' excedeu ' + Math.ceil(timeoutMs / 1000) + ' segundos. A sessão foi preservada; verifique a execução antes de reenviar.'
            : detail.slice(0, 1200);
          reject(new Error(message, { cause: error }));
          return;
        }
        resolve(String(stdout || '').trim());
      }
    );
  });
}

async function apiRequest<T = unknown>(method: ApiMethod, endpoint: string, body?: unknown, timeoutMs = CLI_TIMEOUT_MS): Promise<T> {
  const args = ['api', method, endpoint];
  if (body !== undefined) args.push('--data', JSON.stringify(body));
  const raw = await runCli(args, timeoutMs);
  if (!raw) return null as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error('Gambiarra retornou uma resposta não JSON para ' + method + ' ' + endpoint + '.');
  }
}

function dataArray<T>(value: unknown): T[] {
  if (!value || typeof value !== 'object') return [];
  const data = (value as GambiarraApiEnvelope).data;
  return Array.isArray(data) ? (data as T[]) : [];
}

export async function getGambiarraModels(): Promise<GambiarraModel[]> {
  const response = await apiRequest('GET', '/api/model');
  return dataArray<Record<string, unknown>>(response).map((model) => ({
    id: String(model.id || model.modelID || ''),
    providerID: String(model.providerID || ''),
    name: String(model.name || model.id || model.modelID || 'Modelo sem nome'),
    enabled: model.enabled !== false,
    status: String(model.status || 'unknown'),
    capabilities:
      model.capabilities && typeof model.capabilities === 'object'
        ? (model.capabilities as Record<string, unknown>)
        : {},
    limit: model.limit && typeof model.limit === 'object' ? (model.limit as Record<string, unknown>) : undefined,
  })).filter((model) => model.id && model.providerID);
}

export async function getGambiarraAgents(): Promise<Array<{ id: string; name: string; description: string; mode: string; hidden: boolean }>> {
  const response = await apiRequest('GET', '/api/agent');
  return dataArray<Record<string, unknown>>(response)
    .map((agent) => ({
      id: String(agent.id || ''),
      name: String(agent.name || agent.id || 'Agente'),
      description: String(agent.description || ''),
      mode: String(agent.mode || 'unknown'),
      hidden: Boolean(agent.hidden),
    }))
    .filter((agent) => agent.id && !agent.hidden && (agent.id === 'build' || agent.id === 'plan' || agent.id === 'explore'));
}

export async function getGambiarraRuntimeStatus(): Promise<GambiarraRuntimeStatus> {
  const cliPath = resolveGambiarraCliPath();
  const [info, models, agents, skills, integrations, mcp] = await Promise.all([
    apiRequest<Record<string, unknown>>('GET', '/api/info'),
    apiRequest('GET', '/api/model'),
    apiRequest('GET', '/api/agent'),
    apiRequest('GET', '/api/skill'),
    apiRequest('GET', '/api/integration'),
    apiRequest('GET', '/api/mcp'),
  ]);
  const infoData = (info && typeof info === 'object' && 'data' in info ? (info as GambiarraApiEnvelope).data : info) as
    | Record<string, unknown>
    | undefined;
  return {
    available: true,
    version: typeof infoData?.version === 'string' ? infoData.version : 'unknown',
    modelCount: dataArray(models).length,
    agentCount: dataArray(agents).length,
    skillCount: dataArray(skills).length,
    integrationCount: dataArray(integrations).length,
    mcpServerCount: dataArray(mcp).length,
    cliPath,
  };
}

async function runGambiarraPromptInternal(input: GambiarraPromptInput): Promise<GambiarraPromptResult> {
  const text = String(input.text || '').trim();
  if (!text) throw new Error('Informe uma mensagem para o Gambiarra.');
  if (text.length > MAX_PROMPT_LENGTH) throw new Error(`A mensagem excede o limite de ${MAX_PROMPT_LENGTH} caracteres.`);

  const modelRef = input.model ? parseGambiarraModelRef(input.model) : null;
  if (input.model && !modelRef) {
    throw new Error('Modelo inválido. Use o formato provider/model.');
  }

  const a30SessionId = String(input.a30SessionId || '').trim();
  if (!a30SessionId || a30SessionId.length > 128) throw new Error('Sessão A30 inválida para vincular ao Gambiarra.');
  const sessionMap = loadSessionMap();
  const safeScope = String(input.scope || 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 32) || 'default';
  const sessionFingerprint = createHash('sha256').update(a30SessionId + ':' + safeScope).digest('hex').slice(0, 16);
  const defaultWorkspaceRoot = path.join(WORKSPACE_BASE, safeScope, sessionFingerprint);
  const openCodeWorkspaceBase = path.resolve(os.homedir(), 'Documents', 'A30-OpenCode-Workspaces');
  const workspaceRoot = input.workspaceRoot ? path.resolve(input.workspaceRoot) : defaultWorkspaceRoot;
  if (input.workspaceRoot) {
    const relative = path.relative(openCodeWorkspaceBase, workspaceRoot);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('Workspace externo ao diretório autorizado do OpenCode.');
    }
  }
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const sessionKey = sessionFingerprint + ':' + safeScope + ':rw-build-v1';
  let sessionId = sessionMap[sessionKey] || '';

  if (!sessionId) {
    const sessionBody: Record<string, unknown> = {
      title: String(input.title || 'A30 + Gambiarra').slice(0, 120),
      agent: input.agent || 'build',
      location: { directory: workspaceRoot },
      permissions: buildGambiarraSessionPermissions(),
    };
    if (modelRef) sessionBody.model = modelRef;
    const created = await apiRequest<Record<string, unknown>>('POST', '/api/session', sessionBody);
    const createdData = (created?.data && typeof created.data === 'object' ? created.data : created) as
      | Record<string, unknown>
      | undefined;
    sessionId = String(createdData?.id || '');
    if (!sessionId) throw new Error('Gambiarra não retornou o identificador da sessão.');
    sessionMap[sessionKey] = sessionId;
    saveSessionMap(sessionMap);
  }

  const safeSessionId = encodeURIComponent(sessionId);
  const requestFingerprint = createHash('sha256').update(JSON.stringify([
    text,
    String(input.model || ''),
    String(input.workspaceRoot || ''),
  ])).digest('hex');
  const pendingPrompt = pendingSessionPrompts.get(sessionId);
  let promptStartedAt: number;
  if (pendingPrompt) {
    if (pendingPrompt.requestFingerprint !== requestFingerprint) {
      throw new Error('GAMBIARRA_SESSION_BUSY: existe uma tarefa anterior cuja conclusão ainda não foi confirmada. Aguarde ou recupere a sessão antes de enviar outra solicitação.');
    }
    // The prompt was already accepted; resume waiting instead of submitting it twice.
    promptStartedAt = pendingPrompt.promptStartedAt;
  } else {
    if (modelRef) {
      await apiRequest('POST', '/api/session/' + safeSessionId + '/model', { model: modelRef });
    }
    promptStartedAt = Date.now();
    // Record before submission: a client-side timeout must never trigger a blind duplicate.
    pendingSessionPrompts.set(sessionId, { requestFingerprint, promptStartedAt });
    persistPendingSessionPrompts();
    await apiRequest('POST', '/api/session/' + safeSessionId + '/prompt', { text });
  }
  await apiRequest('POST', '/api/experimental/session/' + safeSessionId + '/wait', undefined, CLI_WAIT_TIMEOUT_MS);
  const messages = await apiRequest(`GET` as ApiMethod, `/api/session/${safeSessionId}/message`);
  const result = extractGambiarraAssistantText(messages, promptStartedAt - 1000);
  if (!result.text) throw new Error('A sessão do Gambiarra terminou sem uma resposta textual do agente.');
  pendingSessionPrompts.delete(sessionId);
  persistPendingSessionPrompts();

  return {
    sessionId,
    model: input.model,
    text: result.text,
    finish: result.finish,
    workspaceRoot,
    toolSteps: result.toolSteps,
  };
}
/**
 * Treat model selection, prompt submission, completion wait and response
 * retrieval as one serialized transaction for each Gambiarra session.
 * Identical concurrent retries share one promise and cannot submit twice.
 */
export function runGambiarraPrompt(input: GambiarraPromptInput): Promise<GambiarraPromptResult> {
  const a30SessionId = String(input.a30SessionId || '').trim();
  const safeScope = String(input.scope || 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 32) || 'default';
  const sessionKey = createHash('sha256').update(a30SessionId + ':' + safeScope).digest('hex');
  const requestFingerprint = createHash('sha256').update(JSON.stringify([
    String(input.text || '').trim(),
    String(input.model || ''),
    String(input.workspaceRoot || ''),
  ])).digest('hex');
  const requestKey = sessionKey + ':' + requestFingerprint;
  const existing = inFlightSessionPrompts.get(requestKey);
  if (existing) return existing;
  const previous = sessionPromptTails.get(sessionKey) || Promise.resolve();
  const execution = previous.catch(() => undefined).then(() => runGambiarraPromptInternal(input));
  let tracked!: Promise<GambiarraPromptResult>;
  tracked = execution.finally(() => {
    if (inFlightSessionPrompts.get(requestKey) === tracked) inFlightSessionPrompts.delete(requestKey);
  });
  inFlightSessionPrompts.set(requestKey, tracked);
  const tail = tracked.then(() => undefined, () => undefined);
  sessionPromptTails.set(sessionKey, tail);
  void tracked.then(
    () => { if (sessionPromptTails.get(sessionKey) === tail) sessionPromptTails.delete(sessionKey); },
    () => { if (sessionPromptTails.get(sessionKey) === tail) sessionPromptTails.delete(sessionKey); },
  );
  return tracked;
}
