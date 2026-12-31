import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildGambiarraProviderAdapterPermissions, buildGambiarraSessionPermissions, classifyRequestedOperationText } from '../../serverSecurity/policyGate.ts';

type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface GambiarraApiEnvelope<T = unknown> {
  data?: T;
  [key: string]: unknown;
}

export interface GambiarraRemoteHostContext {
  sessionId?: string;
  hostUrl: string;
  hostToken?: string;
  callHostEndpoint: (
    hostUrl: string,
    hostToken: string,
    endpoint: string,
    method: 'GET' | 'POST',
    body?: unknown,
    timeoutMs?: number
  ) => Promise<{ ok: boolean; status: number; data: Record<string, unknown> }>;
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

export interface GambiarraAgentInfo {
  id: string;
  name: string;
  description: string;
  mode: string;
  hidden: boolean;
  readOnly: boolean;
  supportsWrite: boolean;
}

export interface GambiarraToolStep {
  name: string;
  status: 'completed' | 'error' | 'running';
  args: Record<string, unknown>;
  outputSummary?: string;
  timestamp: number;
}

export interface GambiarraRuntimeStatus {
  available: boolean;
  transport: 'local' | 'remote';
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
  hostContext?: GambiarraRemoteHostContext;
  permissionProfile?: 'provider-adapter';
  timeoutMs?: number;
}

export interface GambiarraPromptResult {
  sessionId: string;
  model?: string;
  agent: string;
  transport: 'local' | 'remote';
  text: string;
  finish?: string;
  workspaceRoot: string;
  toolSteps: GambiarraToolStep[];
}

const MAX_PROMPT_LENGTH = 16_000;
const MAX_CLI_ARGUMENT_CHARS = 24_000;
const CLI_TIMEOUT_MS = 120_000;
const CLI_WAIT_TIMEOUT_MS = 15 * 60_000;
const API_MAX_BUFFER = 12 * 1024 * 1024;
const SESSION_MAP_FILE = path.resolve(process.cwd(), '.a30_gambiarra_sessions.json');
const WORKSPACE_BASE = path.resolve(
  process.env.A30_GAMBIARRA_WORKSPACE_ROOT || path.join(os.homedir(), 'Documents', 'A30-Gambiarra-Workspaces')
);
const READ_ONLY_AGENT_IDS = new Set(['plan', 'explore', 'ask']);
const ALLOWED_API_METHODS = new Set<ApiMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const SAFE_ENDPOINT_RE = /^\/api\/[a-zA-Z0-9._~/%:-]+$/;
const SECRET_KEY_RE = /(authorization|api[_-]?key|token|password|secret|cookie|credential)/i;

// Per-session remote host contexts, workspace bindings, baseline message IDs, and serialized prompt execution queues
const remoteHostContexts = new Map<string, GambiarraRemoteHostContext>();
const sessionWorkspaceBindings = new Map<string, string>();
const sessionBaselineIds = new Map<string, Set<string>>();
const sessionProgressState = new Map<string, { signature: string; lastChangedAt: number }>();
const sessionPromptTails = new Map<string, Promise<void>>();
const inFlightSessionPrompts = new Map<string, Promise<GambiarraPromptResult>>();

const MAX_TRACKED_SESSIONS = 120;
const EMPTY_TOOL_STEP_IDLE_GRACE_MS = 30_000;
const EMPTY_TEXT_TERMINAL_GRACE_MS = 10_000;
const STALLED_TOOL_CALLS_GRACE_MS = 90_000;

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, maxSize = MAX_TRACKED_SESSIONS): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function parseOpenCodeSessionStatus(rawInfo: Record<string, unknown> | undefined): string {
  if (!rawInfo) return '';
  if (rawInfo.busy === true) return 'busy';
  const rawStatus = rawInfo.status;
  if (typeof rawStatus === 'string' && rawStatus.trim()) {
    return rawStatus.trim().toLowerCase();
  }
  if (rawStatus && typeof rawStatus === 'object') {
    const nested = (rawStatus as Record<string, unknown>).type;
    if (typeof nested === 'string' && nested.trim()) {
      return nested.trim().toLowerCase();
    }
  }
  return typeof rawInfo.state === 'string' ? rawInfo.state.trim().toLowerCase() : '';
}

export function filterNewAssistantMessages(
  rawList: unknown[],
  baselineIds: Set<string> | null,
  sinceTimestamp = 0
): Array<Record<string, unknown>> {
  const assistants = rawList.filter(
    (m) => m && typeof m === 'object' && (m as Record<string, unknown>).type === 'assistant'
  ) as Array<Record<string, unknown>>;

  const filtered = assistants.filter((m, idx) => {
    const id = String(m.id || '').trim();
    if (baselineIds && id) {
      return !baselineIds.has(id);
    }
    if (baselineIds && baselineIds.size > 0 && !id) {
      // If API omitted message IDs, fall back to timestamp when available
      const created = Number((m.time as Record<string, unknown> | undefined)?.created || 0);
      return sinceTimestamp > 0 ? created >= sinceTimestamp : idx >= baselineIds.size;
    }
    if (sinceTimestamp > 0) {
      const created = Number((m.time as Record<string, unknown> | undefined)?.created || 0);
      return created === 0 || created >= sinceTimestamp;
    }
    return true;
  });

  // Sort chronologically ascending so the last element is guaranteed to be the newest turn
  return filtered.sort((a, b) => {
    const ta = Number((a.time as Record<string, unknown> | undefined)?.created || 0);
    const tb = Number((b.time as Record<string, unknown> | undefined)?.created || 0);
    return ta - tb;
  });
}

export function isDegenerateAssistantReply(
  text: string,
  toolStepsCount: number
): boolean {
  const clean = String(text || '').trim();
  if (!clean) return toolStepsCount > 0;
  if (toolStepsCount === 0) return false;
  return /^(hi|hello|hey|ol[aá]|oi)[!,.?\s]*(what would you like to ask|how can i help(?: you)?|como posso ajudar|em que posso ajudar)[!,.?\s]*$/i.test(
    clean
  );
}

function redactSensitiveValues(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactSensitiveValues(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY_RE.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = redactSensitiveValues(val, depth + 1);
    }
  }
  return out;
}

export function registerGambiarraHostContext(ctx: GambiarraRemoteHostContext): void {
  if (!ctx.hostUrl) return;
  remoteHostContexts.set(ctx.sessionId || '__default__', ctx);
}

export function getGambiarraHostContext(sessionId?: string): GambiarraRemoteHostContext | undefined {
  if (sessionId && remoteHostContexts.has(sessionId)) {
    return remoteHostContexts.get(sessionId);
  }
  return remoteHostContexts.get('__default__');
}

export function clearGambiarraHostContext(sessionId?: string): void {
  if (!sessionId) {
    remoteHostContexts.clear();
    return;
  }
  remoteHostContexts.delete(sessionId);
}

function loadSessionMap(): Record<string, string> {
  try {
    const parsed = JSON.parse(fs.readFileSync(SESSION_MAP_FILE, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (key.length <= 160 && typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)) {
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

export function tryResolveLocalGambiarraCliPath(): string | undefined {
  const configured = String(process.env.GAMBIARRA_CLI_PATH || '').trim();
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    configured,
    path.resolve(process.cwd(), '..', 'GambiarraFree', 'package', 'engine', 'opencode-cli.exe'),
    path.resolve(process.cwd(), 'GambiarraFree', 'package', 'engine', 'opencode-cli.exe'),
    path.resolve(process.cwd(), '..', '..', 'GambiarraFree', 'package', 'engine', 'opencode-cli.exe'),
    path.join(localAppData, 'GambiarraFree', 'engine', 'opencode-cli.exe'),
  ].filter(Boolean);
  return candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate) && fs.statSync(candidate).size > 1024;
    } catch {
      return false;
    }
  });
}

export function resolveGambiarraCliPath(): string {
  const found = tryResolveLocalGambiarraCliPath();
  if (!found) {
    throw new Error(
      'Gambiarra CLI local não encontrado e nenhum hospedeiro Windows remoto está conectado. Conecte o PC na aba Hospedeiro ou configure GAMBIARRA_CLI_PATH.'
    );
  }
  return found;
}

export function resolveGambiarraTransport(
  hostContext?: GambiarraRemoteHostContext
): { mode: 'local'; cliPath: string } | { mode: 'remote'; hostContext: GambiarraRemoteHostContext } {
  const localCli = tryResolveLocalGambiarraCliPath();
  if (localCli) return { mode: 'local', cliPath: localCli };
  const ctx = hostContext?.hostUrl ? hostContext : getGambiarraHostContext(hostContext?.sessionId);
  if (ctx?.hostUrl) return { mode: 'remote', hostContext: ctx };
  throw new Error(
    'Gambiarra CLI não encontrado localmente e nenhum hospedeiro Windows remoto está conectado. Conecte seu PC Windows na aba Hospedeiro para usar os modelos do Gambiarra.'
  );
}

export function parseGambiarraModelRef(raw: string): { providerID: string; id: string } | null {
  const value = String(raw || '').trim();
  const slash = value.indexOf('/');
  if (slash <= 0 || slash === value.length - 1 || /[\s\r\n]/.test(value)) return null;
  return { providerID: value.slice(0, slash), id: value.slice(slash + 1) };
}

/**
 * Prevents Linux cloud-container paths (e.g. /home/appuser/...) from leaking to a remote Windows host,
 * where they cause OpenCode/Gambiarra session creation or prompts to fail with HTTP 500.
 */
export function sanitizeRemoteWorkspaceRoot(raw?: string): string | undefined {
  const value = String(raw || '').trim();
  if (!value) return undefined;
  if (/^\/(home|app|tmp|root|usr|var|opt|etc)(\/|$)/i.test(value)) {
    return undefined;
  }
  return value;
}

export function extractGambiarraAssistantText(
  response: unknown,
  sinceTimestamp = 0
): { text: string; finish?: string; error?: string; toolSteps: GambiarraToolStep[] } {
  const envelope = response && typeof response === 'object' ? (response as GambiarraApiEnvelope) : {};
  const messages = Array.isArray(envelope.data) ? envelope.data : [];
  const allAssistantMessages = messages.filter(
    (message) =>
      message && typeof message === 'object' && (message as Record<string, unknown>).type === 'assistant'
  ) as Array<Record<string, unknown>>;

  const assistantMessages =
    sinceTimestamp > 0
      ? allAssistantMessages.filter((message) => {
          const createdAt = Number((message.time as Record<string, unknown> | undefined)?.created || 0);
          return createdAt === 0 || createdAt >= sinceTimestamp;
        })
      : allAssistantMessages;

  const latest = assistantMessages.reduce<Record<string, unknown> | undefined>((selected, candidate) => {
    const candidateTime = Number((candidate.time as Record<string, unknown> | undefined)?.created || 0);
    const selectedTime = Number((selected?.time as Record<string, unknown> | undefined)?.created || 0);
    if (!selected) return candidate;
    if (candidateTime > 0 && (selectedTime <= 0 || candidateTime > selectedTime)) return candidate;
    if (candidateTime <= 0 && selectedTime <= 0) return candidate;
    return selected;
  }, undefined);

  const extractMessageText = (msg: Record<string, unknown> | undefined): string =>
    (Array.isArray(msg?.content) ? msg.content : [])
      .filter((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text')
      .map((part) => String((part as Record<string, unknown>).text || ''))
      .filter(Boolean)
      .join('\n\n')
      .trim();

  let text = extractMessageText(latest);
  // If the newest assistant message only contains tool calls (empty text), keep the newest non-empty text
  if (!text && assistantMessages.length > 1) {
    for (let i = assistantMessages.length - 1; i >= 0; i--) {
      const candidate = extractMessageText(assistantMessages[i]);
      if (candidate) {
        text = candidate;
        break;
      }
    }
  }

  const toolSteps: GambiarraToolStep[] = assistantMessages
    .flatMap((message) => {
      const createdAt = Number((message.time as Record<string, unknown> | undefined)?.created || 0);
      const parts = Array.isArray(message.content) ? message.content : [];
      return parts
        .filter((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'tool')
        .map((part) => {
          const rec = part as Record<string, unknown>;
          const state = (rec.state && typeof rec.state === 'object' ? rec.state : {}) as Record<string, unknown>;
          const rawStatus = String(state.status || 'completed').toLowerCase();
          const status: GambiarraToolStep['status'] =
            rawStatus === 'error' || rawStatus === 'failed'
              ? 'error'
              : rawStatus === 'running' || rawStatus === 'pending'
                ? 'running'
                : 'completed';
          const safeArgs = redactSensitiveValues(
            state.input && typeof state.input === 'object' ? state.input : {}
          ) as Record<string, unknown>;
          let outputRaw = '';
          if (typeof state.output === 'string') {
            outputRaw = state.output;
          } else if (state.output !== undefined && state.output !== null) {
            try {
              outputRaw = JSON.stringify(redactSensitiveValues(state.output));
            } catch {
              outputRaw = String(state.output);
            }
          } else if (state.error !== undefined && state.error !== null) {
            outputRaw = typeof state.error === 'string' ? state.error : JSON.stringify(redactSensitiveValues(state.error));
          }
          return {
            name: String(rec.name || 'tool'),
            status,
            args: safeArgs,
            ...(outputRaw ? { outputSummary: outputRaw.slice(0, 700) } : {}),
            timestamp: createdAt || Date.now(),
          };
        });
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  const rawError = latest?.error && typeof latest.error === 'object'
    ? latest.error as Record<string, unknown>
    : undefined;
  const errorMessage = String(rawError?.message || (typeof latest?.error === 'string' ? latest.error : '')).trim();
  return {
    text,
    finish: typeof latest?.finish === 'string' ? latest.finish : undefined,
    ...(errorMessage ? { error: errorMessage.slice(0, 1200) } : {}),
    toolSteps,
  };
}

function validateApiRequest(method: ApiMethod, endpoint: string): void {
  if (!ALLOWED_API_METHODS.has(method)) {
    throw new Error(`Método Gambiarra inválido: ${method}`);
  }
  if (!SAFE_ENDPOINT_RE.test(endpoint) || endpoint.includes('..')) {
    throw new Error(`Endpoint Gambiarra inválido: ${endpoint}`);
  }
}

function runLocalCli(cliPath: string, args: string[], timeoutMs = CLI_TIMEOUT_MS): Promise<string> {
  const argumentChars = args.reduce((total, arg) => total + String(arg).length + 1, 0);
  if (argumentChars > MAX_CLI_ARGUMENT_CHARS) {
    return Promise.reject(
      new Error(
        `GAMBIARRA_PAYLOAD_TOO_LARGE: solicitação com ${argumentChars} caracteres excede o limite seguro do processo Windows.`
      )
    );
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
          const procErr = error as NodeJS.ErrnoException & { killed?: boolean };
          const timedOut = procErr.killed === true || procErr.code === 'ETIMEDOUT';
          const detail = String(stderr || stdout || error.message || 'Falha ao executar Gambiarra CLI.').trim();
          reject(
            new Error(
              timedOut
                ? `GAMBIARRA_CLI_TIMEOUT: operação excedeu ${Math.ceil(timeoutMs / 1000)}s.`
                : detail.slice(0, 1200)
            )
          );
          return;
        }
        resolve(String(stdout || '').trim());
      }
    );
  });
}

const PYTHON_CLI_LOCATOR = [
  'local_app = os.environ.get("LOCALAPPDATA", "")',
  'cands = [',
  '  os.environ.get("GAMBIARRA_CLI_PATH", "").strip(),',
  '  os.path.join(local_app, "GambiarraFree", "engine", "opencode-cli.exe") if local_app else "",',
  '  os.path.expanduser(r"~\\Documents\\A30-GambiarraFusion\\GambiarraFree\\package\\engine\\opencode-cli.exe"),',
  '  os.path.expanduser(r"~\\A30-26\\GambiarraFree\\package\\engine\\opencode-cli.exe"),',
  '  os.path.expanduser(r"~\\GambiarraFree\\package\\engine\\opencode-cli.exe"),',
  ']',
  'cli = next((p for p in cands if p and os.path.isfile(p) and os.path.getsize(p) > 1024), "")',
];

async function executeRemotePythonSpec(
  hostContext: GambiarraRemoteHostContext,
  spec: Record<string, unknown>,
  pyBody: string[],
  timeoutMs = CLI_TIMEOUT_MS
): Promise<string> {
  const reqId = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const relTmpPath = `~/agente_a30/.tmp_gb_${reqId}.json`;

  // Transfer JSON payload over HTTP body to avoid Windows WinError 206 command-line limits
  const writeRes = await hostContext.callHostEndpoint(
    hostContext.hostUrl,
    hostContext.hostToken || '',
    '/escrever_arquivo',
    'POST',
    { caminho: relTmpPath, conteudo: JSON.stringify(spec) },
    20_000
  );
  if (!writeRes.ok || writeRes.data.status === 'erro') {
    throw new Error(
      typeof writeRes.data.saida === 'string' && writeRes.data.saida.trim()
        ? writeRes.data.saida.trim().slice(0, 500)
        : `Falha ao gravar payload temporário no hospedeiro Windows (HTTP ${writeRes.status}).`
    );
  }

  const pyCode = [
    'import json, os, subprocess, sys',
    `tmp = os.path.expanduser("${relTmpPath}")`,
    'try:',
    '  with open(tmp, "r", encoding="utf-8") as f:',
    '    spec = json.load(f)',
    'finally:',
    '  try:',
    '    if os.path.exists(tmp): os.remove(tmp)',
    '  except Exception: pass',
    ...PYTHON_CLI_LOCATOR,
    'if not cli:',
    '  print(json.dumps({"__a30_err__": "Gambiarra opencode-cli.exe não encontrado no PC Windows conectado."}))',
    '  sys.exit(0)',
    ...pyBody,
  ].join('\n');

  const pyB64 = Buffer.from(pyCode, 'utf8').toString('base64');
  const cmd = `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${pyB64}`;
  const res = await hostContext.callHostEndpoint(
    hostContext.hostUrl,
    hostContext.hostToken || '',
    '/executar',
    'POST',
    { comando: cmd },
    Math.min(timeoutMs + 35_000, 240_000)
  );
  if (!res.ok || res.data.status === 'erro') {
    throw new Error(
      typeof res.data.saida === 'string' && res.data.saida.trim()
        ? res.data.saida.trim().slice(0, 600)
        : `Falha ao contactar hospedeiro Windows (HTTP ${res.status}).`
    );
  }
  const out = typeof res.data.saida === 'string' ? res.data.saida.trim() : '';
  if (out.startsWith('{') && out.includes('"__a30_err__"')) {
    let errMsg = '';
    try {
      const parsed = JSON.parse(out) as { __a30_err__?: string };
      errMsg = String(parsed.__a30_err__ || '');
    } catch {
      errMsg = out.slice(0, 500);
    }
    if (errMsg) throw new Error(errMsg);
  }
  return out;
}

async function runRemoteCli(
  hostContext: GambiarraRemoteHostContext,
  args: string[],
  timeoutMs = CLI_TIMEOUT_MS
): Promise<string> {
  return executeRemotePythonSpec(
    hostContext,
    { args, timeout: Math.ceil(timeoutMs / 1000) },
    [
      'args = spec.get("args", [])',
      'timeout = min(int(spec.get("timeout", 90)), 180)',
      'try:',
      '  proc = subprocess.run([cli] + [str(a) for a in args], capture_output=True, text=True, timeout=timeout, shell=False, encoding="utf-8", errors="replace")',
      '  if proc.returncode != 0:',
      '    detail = (proc.stderr or proc.stdout or f"exit {proc.returncode}").strip()[:1200]',
      '    print(json.dumps({"__a30_err__": detail}))',
      '  else:',
      '    print((proc.stdout or "").strip())',
      'except Exception as exc:',
      '  print(json.dumps({"__a30_err__": str(exc)[:1000]}))',
    ],
    timeoutMs
  );
}

/**
 * Single round-trip remote prompt execution on Windows host:
 * creates/reuses session, switches model, sends prompt, waits, and returns messages in 1 tunnel call.
 */
async function runRemotePromptTurn(
  hostContext: GambiarraRemoteHostContext,
  params: {
    sessionId?: string;
    title: string;
    agent: string;
    modelRef: { providerID: string; id: string } | null;
    permissions: ReturnType<typeof buildGambiarraSessionPermissions>;
    text: string;
    workspaceDir?: string;
    timeoutMs?: number;
  }
): Promise<{ sessionId: string; workspaceRoot: string; messagesPayload: unknown }> {
  const timeoutMs = params.timeoutMs ?? 150_000;
  const safeWorkspaceDir = sanitizeRemoteWorkspaceRoot(params.workspaceDir) || '';
  const raw = await executeRemotePythonSpec(
    hostContext,
    {
      sessionId: params.sessionId || '',
      title: params.title,
      agent: params.agent,
      model: params.modelRef,
      permissions: params.permissions,
      text: params.text,
      workspaceDir: safeWorkspaceDir,
      timeout: Math.ceil(timeoutMs / 1000),
    },
    [
      'import time, urllib.parse',
      'def resolve_ws(raw_ws):',
      '  r = str(raw_ws or "").strip()',
      '  low = r.lower()',
      '  is_posix_container = low.startswith(("/home/", "/app/", "/tmp/", "/root/", "/usr/", "/var/", "/opt/", "/etc/"))',
      '  if not r or (os.name == "nt" and is_posix_container):',
      '    return os.path.normpath(os.path.expanduser(r"~\\Documents\\A30-OpenCode-Workspaces"))',
      '  if r.startswith("~/") or r.startswith("~\\\\"):',
      '    return os.path.normpath(os.path.expanduser(r))',
      '  return os.path.normpath(r) if os.name == "nt" else r',
      'def is_retryable_session_err(msg):',
      '  m = str(msg or "").lower()',
      '  return any(k in m for k in ("404", "not found", "não encontrad", "500", "internal server error", "closed", "stale", "bad gateway", "502", "503"))',
      'def run_api(method, ep, body=None, tout=45):',
      '  cmd = [cli, "api", method, ep]',
      '  if body is not None: cmd += ["--data", json.dumps(body, ensure_ascii=False)]',
      '  p = subprocess.run(cmd, capture_output=True, text=True, timeout=tout, shell=False, encoding="utf-8", errors="replace")',
      '  if p.returncode != 0:',
      '    detail = (p.stderr or p.stdout or f"exit {p.returncode}").strip()[:1000]',
      '    raise RuntimeError(f"{method} {ep} -> {detail}")',
      '  s = (p.stdout or "").strip()',
      '  return json.loads(s) if s else None',
      'def interrupt_and_confirm(session_id):',
      '  response = run_api("POST", f"/api/session/{urllib.parse.quote(session_id)}/interrupt", None, 8)',
      '  payload = response.get("data") if isinstance(response, dict) and isinstance(response.get("data"), dict) else response',
      '  if not isinstance(payload, dict) or not isinstance(payload.get("interrupted"), bool):',
      '    raise RuntimeError("OpenCode retornou confirmação de interrupção inválida")',
      '  active_response = run_api("GET", "/api/session/active", None, 8)',
      '  active = active_response.get("data") if isinstance(active_response, dict) and isinstance(active_response.get("data"), dict) else active_response',
      '  if isinstance(active, dict) and session_id in active:',
      '    raise RuntimeError(f"sessão {session_id} continua ativa após interrupt")',
      'model = spec.get("model")',
      'm_prov = str(model.get("providerID", "")) if isinstance(model, dict) else ""',
      'm_id = str(model.get("id", "")) if isinstance(model, dict) else ""',
      'model_label = (m_prov + "/" + m_id) if (m_prov or m_id) else "padrão"',
      'try:',
      '  ws = resolve_ws(spec.get("workspaceDir"))',
      '  try: os.makedirs(ws, exist_ok=True)',
      '  except Exception: ws = os.path.normpath(os.path.expanduser(r"~\\Documents\\A30-OpenCode-Workspaces")); os.makedirs(ws, exist_ok=True)',
      '  sid = str(spec.get("sessionId") or "").strip()',
      '  def create_sess(include_location=True):',
      '    sb = {"title": str(spec.get("title") or "A30 + Gambiarra")[:120], "agent": str(spec.get("agent") or "build"), "permissions": spec.get("permissions") or []}',
      '    if include_location and ws: sb["location"] = {"directory": ws}',
      '    if model: sb["model"] = model',
      '    try:',
      '      created = run_api("POST", "/api/session", sb, 30) or {}',
      '    except Exception as ce:',
      '      if include_location and ("location" in str(ce).lower() or "schema" in str(ce).lower() or "validation" in str(ce).lower()):',
      '        sb.pop("location", None)',
      '        created = run_api("POST", "/api/session", sb, 30) or {}',
      '      else:',
      '        raise',
      '    data = created.get("data") if isinstance(created.get("data"), dict) else created',
      '    nsid = str((data or {}).get("id") or "")',
      '    if not nsid: raise RuntimeError("Gambiarra não retornou session ID")',
      '    return nsid',
      '  if sid and model:',
      '    try: run_api("POST", f"/api/session/{urllib.parse.quote(sid)}/model", {"model": model}, 25)',
      '    except Exception as e:',
      '      if is_retryable_session_err(e): sid = ""',
      '      else: raise',
      '  if not sid: sid = create_sess()',
      '  safe_sid = urllib.parse.quote(sid)',
      '  attempt_timeout = max(1, min(int(spec.get("timeout", 120)), 180))',
      '  attempt_started = time.monotonic()',
      '  last_err = None',
      '  for attempt in range(2):',
      '    try:',
      '      try:',
      '        run_api("POST", f"/api/session/{safe_sid}/prompt", {"text": spec.get("text", "")}, min(attempt_timeout, 45))',
      '      except subprocess.TimeoutExpired as prompt_exc:',
      '        try:',
      '          interrupt_and_confirm(sid)',
      '        except Exception as abort_exc:',
      '          raise RuntimeError(f"GAMBIARRA_TIMEOUT_ABORT_UNCONFIRMED: {prompt_exc}; interrupt: {abort_exc}")',
      '        raise RuntimeError(f"GAMBIARRA_MODEL_TIMEOUT: {prompt_exc}; session {sid} aborted")',
      '      last_err = None',
      '      break',
      '    except Exception as e:',
      '      last_err = e',
      '      if attempt == 0 and is_retryable_session_err(e):',
      '        time.sleep(0.8)',
      '        sid = create_sess(include_location=("500" not in str(e).lower()))',
      '        safe_sid = urllib.parse.quote(sid)',
      '        continue',
      '      raise',
      '  if last_err is not None:',
      '    raise RuntimeError(f"Modelo {model_label}: {last_err}")',
      '  wait_tout = max(1, attempt_timeout - int(time.monotonic() - attempt_started))',
      '  try:',
      '    run_api("POST", f"/api/experimental/session/{safe_sid}/wait", None, wait_tout)',
      '  except subprocess.TimeoutExpired as wait_exc:',
      '    try:',
      '      interrupt_and_confirm(sid)',
      '    except Exception as abort_exc:',
      '      raise RuntimeError(f"GAMBIARRA_TIMEOUT_ABORT_UNCONFIRMED: {wait_exc}; interrupt: {abort_exc}")',
      '    raise RuntimeError(f"GAMBIARRA_MODEL_TIMEOUT: {wait_exc}; session {sid} aborted")',
      '  msgs = run_api("GET", f"/api/session/{safe_sid}/message", None, 30)',
      '  print(json.dumps({"sessionId": sid, "workspaceRoot": ws, "messages": msgs}))',
      'except Exception as exc:',
      '  msg = str(exc)[:1200]',
      '  if "500" in msg and model:',
      '    msg = f"O provedor/modelo {model_label} retornou erro interno no GambiarraFree ({msg}). Troque o modelo ou tente novamente."',
      '  print(json.dumps({"__a30_err__": msg}))',
    ],
    timeoutMs
  );
  const parsed = JSON.parse(raw) as {
    sessionId: string;
    workspaceRoot: string;
    messages: unknown;
  };
  return {
    sessionId: parsed.sessionId,
    workspaceRoot: parsed.workspaceRoot,
    messagesPayload: parsed.messages,
  };
}

async function apiRequest<T = unknown>(
  method: ApiMethod,
  endpoint: string,
  body?: unknown,
  hostContext?: GambiarraRemoteHostContext,
  timeoutMs = CLI_TIMEOUT_MS
): Promise<{ data: T; transport: 'local' | 'remote' }> {
  validateApiRequest(method, endpoint);
  const args = ['api', method, endpoint];
  if (body !== undefined) args.push('--data', JSON.stringify(body));

  const transport = resolveGambiarraTransport(hostContext);
  const raw =
    transport.mode === 'local'
      ? await runLocalCli(transport.cliPath, args, timeoutMs)
      : await runRemoteCli(transport.hostContext, args, timeoutMs);

  if (!raw) return { data: null as T, transport: transport.mode };
  try {
    return { data: JSON.parse(raw) as T, transport: transport.mode };
  } catch {
    const preview = raw.replace(/\s+/g, ' ').slice(0, 200);
    throw new Error(`Gambiarra retornou uma resposta não JSON para ${method} ${endpoint}: ${preview}`);
  }
}

function unwrapOpenCodeApiData(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  return Object.prototype.hasOwnProperty.call(record, 'data') ? record.data : value;
}

export function parseOpenCodeInterruptResponse(value: unknown): boolean | undefined {
  const payload = unwrapOpenCodeApiData(value);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const interrupted = (payload as Record<string, unknown>).interrupted;
  return typeof interrupted === 'boolean' ? interrupted : undefined;
}

export function isOpenCodeSessionActive(value: unknown, sessionId: string): boolean {
  const payload = unwrapOpenCodeApiData(value);
  return Boolean(payload && typeof payload === 'object' && !Array.isArray(payload) && Object.prototype.hasOwnProperty.call(payload, sessionId));
}

async function interruptAndConfirmSession(sessionId: string, hostContext?: GambiarraRemoteHostContext): Promise<void> {
  const interruptResponse = await apiRequest<Record<string, unknown>>('POST', `/api/session/${encodeURIComponent(sessionId)}/interrupt`, undefined, hostContext, 8_000);
  const interrupted = parseOpenCodeInterruptResponse(interruptResponse.data);
  if (interrupted === undefined) throw new Error('OpenCode retornou uma confirmação de interrupção inválida.');
  const activeResponse = await apiRequest<Record<string, unknown>>('GET', '/api/session/active', undefined, hostContext, 8_000);
  if (isOpenCodeSessionActive(activeResponse.data, sessionId)) {
    throw new Error(`A sessão ${sessionId} continua ativa após a solicitação de interrupção (interrupted=${interrupted}).`);
  }
}

function dataArray<T>(value: unknown): T[] {
  if (!value || typeof value !== 'object') return [];
  const data = (value as GambiarraApiEnvelope).data;
  return Array.isArray(data) ? (data as T[]) : [];
}

export async function getGambiarraModels(hostContext?: GambiarraRemoteHostContext): Promise<GambiarraModel[]> {
  const { data: response } = await apiRequest('GET', '/api/model', undefined, hostContext);
  return dataArray<Record<string, unknown>>(response)
    .map((model) => ({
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
    }))
    .filter((model) => model.id && model.providerID);
}

export async function getGambiarraAgents(hostContext?: GambiarraRemoteHostContext): Promise<GambiarraAgentInfo[]> {
  const { data: response } = await apiRequest('GET', '/api/agent', undefined, hostContext);
  return dataArray<Record<string, unknown>>(response)
    .map((agent) => {
      const id = String(agent.id || '').trim();
      const readOnly = READ_ONLY_AGENT_IDS.has(id.toLowerCase());
      return {
        id,
        name: String(agent.name || id || 'Agente'),
        description: String(agent.description || ''),
        mode: String(agent.mode || (readOnly ? 'read' : 'build')),
        hidden: Boolean(agent.hidden),
        readOnly,
        supportsWrite: !readOnly,
      };
    })
    .filter((agent) => agent.id && !agent.hidden);
}

export async function getGambiarraRuntimeStatus(
  hostContext?: GambiarraRemoteHostContext
): Promise<GambiarraRuntimeStatus> {
  const transport = resolveGambiarraTransport(hostContext);
  const [info, models, agents, skills, integrations, mcp] = await Promise.all([
    apiRequest<Record<string, unknown>>('GET', '/api/info', undefined, hostContext),
    apiRequest('GET', '/api/model', undefined, hostContext),
    apiRequest('GET', '/api/agent', undefined, hostContext),
    apiRequest('GET', '/api/skill', undefined, hostContext),
    apiRequest('GET', '/api/integration', undefined, hostContext),
    apiRequest('GET', '/api/mcp', undefined, hostContext),
  ]);
  const infoData = (
    info.data && typeof info.data === 'object' && 'data' in info.data
      ? (info.data as GambiarraApiEnvelope).data
      : info.data
  ) as Record<string, unknown> | undefined;
  return {
    available: true,
    transport: transport.mode,
    version: typeof infoData?.version === 'string' ? infoData.version : 'unknown',
    modelCount: dataArray(models.data).length,
    agentCount: dataArray(agents.data).length,
    skillCount: dataArray(skills.data).length,
    integrationCount: dataArray(integrations.data).length,
    mcpServerCount: dataArray(mcp.data).length,
    cliPath: transport.mode === 'local' ? transport.cliPath : 'remote-host',
  };
}

async function runGambiarraPromptInternal(input: GambiarraPromptInput): Promise<GambiarraPromptResult> {
  const text = String(input.text || '').trim();
  if (!text) throw new Error('Informe uma mensagem para o Gambiarra.');
  if (text.length > MAX_PROMPT_LENGTH) {
    throw new Error(`A mensagem excede o limite de ${MAX_PROMPT_LENGTH} caracteres.`);
  }
  const policy = classifyRequestedOperationText(text);
  if (policy.blocked) {
    throw new Error(`POLICY_BLOCKED: ${policy.reason || 'Ação bloqueada pela política de segurança.'}`);
  }

  const modelRef = input.model ? parseGambiarraModelRef(input.model) : null;
  if (input.model && !modelRef) {
    throw new Error('Modelo inválido. Use o formato provider/model.');
  }
  const a30SessionId = String(input.a30SessionId || '').trim();
  if (!a30SessionId || a30SessionId.length > 128) {
    throw new Error('Sessão A30 inválida para vincular ao Gambiarra.');
  }

  const selectedAgent = String(input.agent || process.env.GAMBIARRA_AGENT || 'build').trim() || 'build';
  const safeScope = String(input.scope || 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 32) || 'default';
  const sessionFingerprint = createHash('sha256').update(`${a30SessionId}:${safeScope}`).digest('hex').slice(0, 16);
  const permissions = input.permissionProfile === 'provider-adapter'
    ? buildGambiarraProviderAdapterPermissions()
    : buildGambiarraSessionPermissions();
  const permissionFingerprint = createHash('sha256').update(JSON.stringify(permissions)).digest('hex').slice(0, 10);
  const sessionKey = `${sessionFingerprint}:${safeScope}:${selectedAgent}:${permissionFingerprint}:rw-v3`;
  const sessionMap = loadSessionMap();
  let sessionId = sessionMap[sessionKey] || '';
  const promptStartedAt = Date.now() - 2_000;
  const transport = resolveGambiarraTransport(input.hostContext);

  // Remote single round-trip fast path (cloud preview -> Windows PC host)
  if (transport.mode === 'remote') {
    let turn: Awaited<ReturnType<typeof runRemotePromptTurn>>;
    try {
      turn = await runRemotePromptTurn(transport.hostContext, {
      sessionId,
      title: String(input.title || 'A30 + Gambiarra').slice(0, 120),
      agent: selectedAgent,
      modelRef,
      permissions,
      text,
      workspaceDir: input.workspaceRoot,
      timeoutMs: Math.max(5_000, Math.min(Number(input.timeoutMs) || CLI_WAIT_TIMEOUT_MS, CLI_WAIT_TIMEOUT_MS)),
      });
    } catch (remoteError) {
      const remoteMessage = remoteError instanceof Error ? remoteError.message : String(remoteError);
      if (/GAMBIARRA_MODEL_TIMEOUT/.test(remoteMessage)) { delete sessionMap[sessionKey]; saveSessionMap(sessionMap); }
      throw remoteError;
    }
    if (turn.sessionId && turn.sessionId !== sessionId) {
      sessionMap[sessionKey] = turn.sessionId;
      saveSessionMap(sessionMap);
    }
    const result = extractGambiarraAssistantText(turn.messagesPayload, promptStartedAt);
    if (!result.text) {
      if (result.error) throw new Error(`GAMBIARRA_PROVIDER_ERROR: ${result.error}`);
      throw new Error('A sessão do Gambiarra terminou sem uma resposta textual do agente.');
    }
    return {
      sessionId: turn.sessionId,
      model: input.model,
      agent: selectedAgent,
      transport: 'remote',
      text: result.text,
      finish: result.finish,
      workspaceRoot: turn.workspaceRoot,
      toolSteps: result.toolSteps,
    };
  }

  // Local Windows CLI path with isolated workspace + the PolicyGate profile selected above
  const defaultWorkspaceRoot = path.join(WORKSPACE_BASE, safeScope, sessionFingerprint);
  const workspaceRoot = input.workspaceRoot ? path.resolve(input.workspaceRoot) : defaultWorkspaceRoot;
  fs.mkdirSync(workspaceRoot, { recursive: true });

  const createSession = async (): Promise<string> => {
    const sessionBody: Record<string, unknown> = {
      title: String(input.title || 'A30 + Gambiarra').slice(0, 120),
      agent: selectedAgent,
      location: { directory: workspaceRoot },
      permissions,
    };
    if (modelRef) sessionBody.model = modelRef;
    const created = await apiRequest<Record<string, unknown>>('POST', '/api/session', sessionBody, input.hostContext);
    const createdData = (
      created.data?.data && typeof created.data.data === 'object' ? created.data.data : created.data
    ) as Record<string, unknown> | undefined;
    const nextId = String(createdData?.id || '');
    if (!nextId) throw new Error('Gambiarra não retornou o identificador da sessão.');
    sessionMap[sessionKey] = nextId;
    saveSessionMap(sessionMap);
    return nextId;
  };

  if (sessionId && modelRef) {
    try {
      await apiRequest('POST', `/api/session/${encodeURIComponent(sessionId)}/model`, { model: modelRef }, input.hostContext);
    } catch (err) {
      if (/404|not found|não encontrad/i.test(err instanceof Error ? err.message : '')) sessionId = '';
      else throw err;
    }
  }
  if (!sessionId) sessionId = await createSession();

  const attemptTimeoutMs = Math.max(1_000, Math.min(Number(input.timeoutMs) || CLI_WAIT_TIMEOUT_MS, CLI_WAIT_TIMEOUT_MS));
  const attemptStartedAt = Date.now();
  const sendPrompt = async (): Promise<void> => {
    await apiRequest('POST', '/api/session/' + encodeURIComponent(sessionId) + '/prompt', { text }, input.hostContext, Math.max(1_000, attemptTimeoutMs - (Date.now() - attemptStartedAt)));
  };
  const abortTimedOutSession = async (error: unknown): Promise<never> => {
    const message = error instanceof Error ? error.message : String(error);
    try { await interruptAndConfirmSession(sessionId, input.hostContext); }
    catch (abortError) { throw new Error('GAMBIARRA_TIMEOUT_ABORT_UNCONFIRMED: ' + message + '; abort: ' + (abortError instanceof Error ? abortError.message : String(abortError))); }
    delete sessionMap[sessionKey]; saveSessionMap(sessionMap);
    throw new Error('GAMBIARRA_MODEL_TIMEOUT: ' + message + '; sess?o ' + sessionId + ' interrompida.');
  };
  try { await sendPrompt(); } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/404|not found|n?o encontrad/i.test(message)) {
      sessionId = await createSession();
      try { await sendPrompt(); } catch (retryError) {
        const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
        if (/timeout|timed out|ETIMEDOUT|GAMBIARRA_CLI_TIMEOUT/i.test(retryMessage)) await abortTimedOutSession(retryError);
        throw retryError;
      }
    } else if (/timeout|timed out|ETIMEDOUT|GAMBIARRA_CLI_TIMEOUT/i.test(message)) {
      await abortTimedOutSession(err);
    } else throw err;
  }
  const activeSafeId = encodeURIComponent(sessionId);
  const waitTimeoutMs = Math.max(1_000, attemptTimeoutMs - (Date.now() - attemptStartedAt));
  try { await apiRequest('POST', `/api/experimental/session/${activeSafeId}/wait`, undefined, input.hostContext, waitTimeoutMs); }
  catch (waitError) {
    const message = waitError instanceof Error ? waitError.message : String(waitError);
    if (/timeout|timed out|ETIMEDOUT|SIGTERM/i.test(message)) {
      try { await interruptAndConfirmSession(sessionId, input.hostContext); }
      catch (abortError) { throw new Error(`GAMBIARRA_TIMEOUT_ABORT_UNCONFIRMED: ${message}; abort: ${abortError instanceof Error ? abortError.message : String(abortError)}`); }
      delete sessionMap[sessionKey]; saveSessionMap(sessionMap);
      throw new Error(`GAMBIARRA_MODEL_TIMEOUT: ${message}; sess?o ${sessionId} interrompida.`);
    }
    throw waitError;
  }
  const messages = await apiRequest('GET', `/api/session/${activeSafeId}/message`, undefined, input.hostContext);
  const result = extractGambiarraAssistantText(messages.data, promptStartedAt);
  if (!result.text) {
    if (result.error) throw new Error(`GAMBIARRA_PROVIDER_ERROR: ${result.error}`);
    throw new Error('A sessão do Gambiarra terminou sem uma resposta textual do agente.');
  }
  return {
    sessionId,
    model: input.model,
    agent: selectedAgent,
    transport: 'local',
    text: result.text,
    finish: result.finish,
    workspaceRoot,
    toolSteps: result.toolSteps,
  };
}

export function runGambiarraPrompt(input: GambiarraPromptInput): Promise<GambiarraPromptResult> {
  const queueKey = `${input.a30SessionId}:${input.scope || 'default'}`;
  const dedupeKey = `${queueKey}:${createHash('sha256').update(JSON.stringify([input.text, input.model, input.agent, input.permissionProfile])).digest('hex').slice(0, 12)}`;
  const existing = inFlightSessionPrompts.get(dedupeKey);
  if (existing) return existing;

  const prev = sessionPromptTails.get(queueKey) || Promise.resolve();
  const nextPromise = prev.then(() => runGambiarraPromptInternal(input));
  inFlightSessionPrompts.set(dedupeKey, nextPromise);
  sessionPromptTails.set(
    queueKey,
    nextPromise.then(
      () => undefined,
      () => undefined
    )
  );
  // Avoid creating an unobserved rejected promise: finally() mirrors rejection
  // into a new promise, which can become an unhandled rejection even when callers
  // correctly catch nextPromise (and prevents the model fallback loop from recovering).
  void nextPromise.then(
    () => { inFlightSessionPrompts.delete(dedupeKey); },
    () => { inFlightSessionPrompts.delete(dedupeKey); }
  );
  return nextPromise;
}

export interface GambiarraAsyncStartResult {
  sessionId: string;
  model?: string;
  agent: string;
  transport: 'remote';
  workspaceRoot: string;
  startedAt: number;
  baselineCount: number;
}

export interface GambiarraAsyncPollResult {
  sessionId: string;
  workspaceRoot: string;
  done: boolean;
  waitingForModel: boolean;
  text: string;
  finish?: string;
  toolSteps: GambiarraToolStep[];
  degradedResponse: boolean;
  sessionError?: string;
}

export function evaluateGambiarraPollState(input: {
  sessionStatusStr: string;
  newAssistantCount: number;
  hasRunningTool: boolean;
  latestCompleted: boolean;
  latestFinish?: string;
  latestHasTools?: boolean;
  latestText?: string;
  extractedText: string;
  idleSinceLastChangeMs?: number;
}): { done: boolean; waitingForModel: boolean; sessionError?: string } {
  const status = String(input.sessionStatusStr || '').toLowerCase();
  const isBusy =
    status === 'running' ||
    status === 'busy' ||
    status === 'working' ||
    input.hasRunningTool;

  if (status === 'error') {
    return {
      done: true,
      waitingForModel: false,
      sessionError: 'A sessão do OpenCode/GambiarraFree retornou estado de erro.',
    };
  }

  // CRITICAL: Do NOT treat an initial "idle" status as finished before the new assistant turn even exists!
  if (input.newAssistantCount === 0) {
    return { done: false, waitingForModel: true };
  }

  if (isBusy) {
    return { done: false, waitingForModel: false };
  }

  const finishLower = String(input.latestFinish || '').toLowerCase();
  const finishIsToolCalls = finishLower === 'tool-calls' || finishLower === 'tool_calls';
  const idleMs = Number(input.idleSinceLastChangeMs || 0);
  const explicitlyIdle = status === 'idle' || status === 'completed';

  // CRITICAL: An intermediate tool-call step finishes with time.completed set and text="" while the agent
  // is about to start the next assistant message. Never cut it off prematurely!
  if (finishIsToolCalls) {
    if (explicitlyIdle && idleMs >= STALLED_TOOL_CALLS_GRACE_MS) {
      return { done: true, waitingForModel: false };
    }
    return { done: false, waitingForModel: false };
  }

  const latestText = String(input.latestText ?? input.extractedText ?? '').trim();
  const hasAnyText = Boolean(String(input.extractedText || '').trim());
  const finishIsTerminal = Boolean(finishLower && !finishIsToolCalls && finishLower !== 'pending');

  if (latestText) {
    const done = input.latestCompleted || finishIsTerminal || explicitlyIdle;
    return { done, waitingForModel: false };
  }

  // Latest assistant message has NO text yet (e.g. just completed 5 `read` tool calls before step #2).
  // Wait for either the next message with text OR a sustained grace period with zero progress updates.
  if (input.latestHasTools || !finishIsTerminal) {
    return { done: idleMs >= EMPTY_TOOL_STEP_IDLE_GRACE_MS, waitingForModel: false };
  }

  if (hasAnyText) {
    return { done: true, waitingForModel: false };
  }

  return { done: idleMs >= EMPTY_TEXT_TERMINAL_GRACE_MS, waitingForModel: false };
}

/**
 * Starts a prompt turn on the remote Windows host and returns immediately (2-5s)
 * WITHOUT blocking for the model to finish — preventing Cloudflare HTTP 524 timeouts.
 */
export async function startGambiarraPromptAsync(
  input: GambiarraPromptInput
): Promise<GambiarraAsyncStartResult> {
  const text = String(input.text || '').trim();
  if (!text) throw new Error('Informe uma mensagem para o Gambiarra.');
  if (text.length > MAX_PROMPT_LENGTH) {
    throw new Error(`A mensagem excede o limite de ${MAX_PROMPT_LENGTH} caracteres.`);
  }
  const policy = classifyRequestedOperationText(text);
  if (policy.blocked) {
    throw new Error(`POLICY_BLOCKED: ${policy.reason || 'Ação bloqueada pela política de segurança.'}`);
  }
  const transport = resolveGambiarraTransport(input.hostContext);
  if (transport.mode !== 'remote') {
    throw new Error('Modo assíncrono remoto requer PC Windows conectado.');
  }

  const modelRef = input.model ? parseGambiarraModelRef(input.model) : null;
  if (input.model && !modelRef) {
    throw new Error('Modelo inválido. Use o formato provider/model.');
  }

  const selectedAgent = String(input.agent || process.env.GAMBIARRA_AGENT || 'build').trim() || 'build';
  const safeScope = String(input.scope || 'code-workbench').toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 32) || 'code-workbench';
  const safeWorkspaceDir = sanitizeRemoteWorkspaceRoot(input.workspaceRoot) || '~/Documents/A30-OpenCode-Workspaces';
  const modelKey = modelRef ? `${modelRef.providerID}/${modelRef.id}` : 'default';
  const sessionFingerprint = createHash('sha256')
    .update(`${input.a30SessionId}:${safeScope}:${safeWorkspaceDir.toLowerCase()}:${modelKey}`)
    .digest('hex')
    .slice(0, 16);
  // Scope session by model so switching models always starts a clean session (context comes from Graphify)
  const sessionKey = `${sessionFingerprint}:${safeScope}:${selectedAgent}:rw-v4`;
  const sessionMap = loadSessionMap();
  const prevSid = sessionMap[sessionKey] || '';
  const boundWs = prevSid ? sessionWorkspaceBindings.get(prevSid) : '';
  const sessionId = prevSid && (!boundWs || boundWs === safeWorkspaceDir.toLowerCase()) ? prevSid : '';
  const permissions = buildGambiarraSessionPermissions();
  const startedAt = Date.now() - 2_000;

  const raw = await executeRemotePythonSpec(
    transport.hostContext,
    {
      sessionId,
      title: String(input.title || 'OpenCode').slice(0, 120),
      agent: selectedAgent,
      model: modelRef,
      permissions,
      text,
      workspaceDir: safeWorkspaceDir,
    },
    [
      'import time, urllib.parse',
      'def resolve_ws(raw_ws):',
      '  r = str(raw_ws or "").strip()',
      '  low = r.lower()',
      '  is_posix = low.startswith(("/home/", "/app/", "/tmp/", "/root/", "/usr/", "/var/", "/opt/", "/etc/"))',
      '  if not r or (os.name == "nt" and is_posix):',
      '    return os.path.normpath(os.path.expanduser(r"~\\Documents\\A30-OpenCode-Workspaces"))',
      '  if r.startswith("~/") or r.startswith("~\\\\"):',
      '    return os.path.normpath(os.path.expanduser(r))',
      '  return os.path.normpath(r) if os.name == "nt" else r',
      'def is_retryable(msg):',
      '  m = str(msg or "").lower()',
      '  return any(k in m for k in ("404", "not found", "não encontrad", "500", "internal server error", "closed", "stale", "bad gateway", "502", "503"))',
      'def run_api(method, ep, body=None, tout=35):',
      '  cmd = [cli, "api", method, ep]',
      '  if body is not None: cmd += ["--data", json.dumps(body, ensure_ascii=False)]',
      '  p = subprocess.run(cmd, capture_output=True, text=True, timeout=tout, shell=False, encoding="utf-8", errors="replace")',
      '  if p.returncode != 0:',
      '    detail = (p.stderr or p.stdout or f"exit {p.returncode}").strip()[:900]',
      '    raise RuntimeError(f"{method} {ep} -> {detail}")',
      '  s = (p.stdout or "").strip()',
      '  return json.loads(s) if s else None',
      'def interrupt_and_confirm(session_id):',
      '  response = run_api("POST", f"/api/session/{urllib.parse.quote(session_id)}/interrupt", None, 8)',
      '  payload = response.get("data") if isinstance(response, dict) and isinstance(response.get("data"), dict) else response',
      '  if not isinstance(payload, dict) or not isinstance(payload.get("interrupted"), bool):',
      '    raise RuntimeError("OpenCode retornou confirmação de interrupção inválida")',
      '  for _ in range(4):',
      '    active_response = run_api("GET", "/api/session/active", None, 8)',
      '    active = active_response.get("data") if isinstance(active_response, dict) and isinstance(active_response.get("data"), dict) else active_response',
      '    if not isinstance(active, dict) or session_id not in active: return',
      '    time.sleep(0.25)',
      '  raise RuntimeError(f"sessão {session_id} continua ativa após interrupt")',
      'model = spec.get("model")',
      'm_label = (str(model.get("providerID","")) + "/" + str(model.get("id",""))) if isinstance(model, dict) else "padrão"',
      'try:',
      '  ws = resolve_ws(spec.get("workspaceDir"))',
      '  os.makedirs(ws, exist_ok=True)',
      '  sid = str(spec.get("sessionId") or "").strip()',
      '  def create_sess(include_location=True):',
      '    sb = {"title": str(spec.get("title") or "OpenCode")[:120], "agent": str(spec.get("agent") or "build"), "permissions": spec.get("permissions") or []}',
      '    if include_location and ws: sb["location"] = {"directory": ws}',
      '    if model: sb["model"] = model',
      '    try:',
      '      created = run_api("POST", "/api/session", sb, 25) or {}',
      '    except Exception as ce:',
      '      if include_location and ("location" in str(ce).lower() or "schema" in str(ce).lower() or "validation" in str(ce).lower()):',
      '        sb.pop("location", None)',
      '        created = run_api("POST", "/api/session", sb, 25) or {}',
      '      else:',
      '        raise',
      '    data = created.get("data") if isinstance(created.get("data"), dict) else created',
      '    nsid = str((data or {}).get("id") or "")',
      '    if not nsid: raise RuntimeError("Gambiarra não retornou session ID")',
      '    return nsid',
      '  if sid and model:',
      '    try: run_api("POST", f"/api/session/{urllib.parse.quote(sid)}/model", {"model": model}, 20)',
      '    except Exception as e:',
      '      if is_retryable(e): sid = ""',
      '      else: raise',
      '  if not sid: sid = create_sess()',
      '  safe_sid = urllib.parse.quote(sid)',
      '  baseline_count = 0',
      '  baseline_ids = []',
      '  try:',
      '    prev_msgs = run_api("GET", f"/api/session/{safe_sid}/message", None, 20) or {}',
      '    p_data = prev_msgs.get("data") if isinstance(prev_msgs, dict) else []',
      '    if isinstance(p_data, list):',
      '      for m in p_data:',
      '        if isinstance(m, dict) and m.get("type") == "assistant":',
      '          baseline_count += 1',
      '          mid = str(m.get("id") or "").strip()',
      '          if mid: baseline_ids.append(mid)',
      '  except Exception:',
      '    baseline_count = 0',
      '    baseline_ids = []',
      '  last_err = None',
      '  for attempt in range(2):',
      '    try:',
      '      run_api("POST", f"/api/session/{safe_sid}/prompt", {"text": spec.get("text", "")}, 35)',
      '      last_err = None',
      '      break',
      '    except Exception as e:',
      '      last_err = e',
      '      if attempt == 0 and is_retryable(e):',
      '        time.sleep(0.5)',
      '        sid = create_sess(include_location=True)',
      '        safe_sid = urllib.parse.quote(sid)',
      '        baseline_count = 0',
      '        baseline_ids = []',
      '        continue',
      '      raise',
      '  if last_err is not None:',
      '    raise RuntimeError(f"Modelo {m_label}: {last_err}")',
      '  print(json.dumps({"sessionId": sid, "workspaceRoot": ws, "baselineCount": baseline_count, "baselineIds": baseline_ids[-300:]}))',
      'except Exception as exc:',
      '  print(json.dumps({"__a30_err__": str(exc)[:1000]}))',
    ],
    55_000
  );

  const parsed = JSON.parse(raw) as {
    sessionId: string;
    workspaceRoot: string;
    baselineCount?: number;
    baselineIds?: string[];
  };
  if (parsed.sessionId) {
    sessionMap[sessionKey] = parsed.sessionId;
    saveSessionMap(sessionMap);
    setBoundedMap(sessionWorkspaceBindings, parsed.sessionId, safeWorkspaceDir.toLowerCase());
    setBoundedMap(
      sessionBaselineIds,
      parsed.sessionId,
      new Set(Array.isArray(parsed.baselineIds) ? parsed.baselineIds.filter((id) => typeof id === 'string' && id.trim()) : [])
    );
    sessionProgressState.delete(parsed.sessionId);
  }
  return {
    sessionId: parsed.sessionId,
    model: input.model,
    agent: selectedAgent,
    transport: 'remote',
    workspaceRoot: parsed.workspaceRoot,
    startedAt,
    baselineCount: Number(parsed.baselineCount || 0),
  };
}

/**
 * Lightweight poll for an active remote Gambiarra/OpenCode session.
 * Filters strictly by unseen assistant message IDs (immune to array order and Windows/Linux clock skew)
 * so switching models or reusing sessions never replays stale tool calls.
 */
export async function pollGambiarraSessionProgress(params: {
  sessionId: string;
  sinceTimestamp?: number;
  baselineCount?: number;
  hostContext: GambiarraRemoteHostContext;
}): Promise<GambiarraAsyncPollResult> {
  const sid = String(params.sessionId || '').trim();
  if (!sid || !/^[a-zA-Z0-9._:-]+$/.test(sid)) {
    throw new Error('sessionId inválido para consulta de progresso.');
  }
  const since = Number(params.sinceTimestamp || 0);
  const safeSid = encodeURIComponent(sid);
  const knownBaselineIds = sessionBaselineIds.get(sid) || null;

  const [sessionInfo, msgs] = await Promise.all([
    apiRequest<Record<string, unknown>>('GET', `/api/session/${safeSid}`, undefined, params.hostContext, 20_000).catch(
      () => ({ data: {} as Record<string, unknown> })
    ),
    apiRequest<Record<string, unknown>>('GET', `/api/session/${safeSid}/message`, undefined, params.hostContext, 25_000),
  ]);

  const rawInfo = (
    sessionInfo.data && typeof sessionInfo.data === 'object' && 'data' in sessionInfo.data
      ? (sessionInfo.data as GambiarraApiEnvelope).data
      : sessionInfo.data
  ) as Record<string, unknown> | undefined;
  const sessionStatusStr = parseOpenCodeSessionStatus(rawInfo);

  const envelope = msgs.data && typeof msgs.data === 'object' ? (msgs.data as GambiarraApiEnvelope) : {};
  const rawList = Array.isArray(envelope.data) ? envelope.data : [];

  const newAssistants = filterNewAssistantMessages(rawList, knownBaselineIds, since);
  const extracted = extractGambiarraAssistantText({ data: newAssistants }, 0);
  const hasRunningTool = extracted.toolSteps.some((t) => t.status === 'running');
  const latestAssistant = newAssistants.length > 0 ? newAssistants[newAssistants.length - 1] : undefined;
  const latestTimeObj = latestAssistant?.time as Record<string, unknown> | undefined;
  const latestCompleted = Boolean(latestTimeObj?.completed);
  const latestFinish = typeof latestAssistant?.finish === 'string' ? latestAssistant.finish : extracted.finish;
  const latestParts = Array.isArray(latestAssistant?.content) ? latestAssistant.content : [];
  const latestHasTools = latestParts.some(
    (part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'tool'
  );
  const latestText = latestParts
    .filter((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text')
    .map((part) => String((part as Record<string, unknown>).text || ''))
    .filter(Boolean)
    .join('\n\n')
    .trim();

  const now = Date.now();
  const toolSig = extracted.toolSteps.map((t) => `${t.name}:${t.status}`).join(',');
  const progressSig = [
    newAssistants.length,
    extracted.toolSteps.length,
    toolSig,
    String(latestAssistant?.id || ''),
    latestText.length,
    extracted.text.length,
    latestCompleted ? 1 : 0,
    String(latestFinish || ''),
    sessionStatusStr,
  ].join('|');
  const prevProgress = sessionProgressState.get(sid);
  const lastChangedAt = prevProgress && prevProgress.signature === progressSig ? prevProgress.lastChangedAt : now;
  setBoundedMap(sessionProgressState, sid, { signature: progressSig, lastChangedAt });
  const idleSinceLastChangeMs = Math.max(0, now - lastChangedAt);

  const state = evaluateGambiarraPollState({
    sessionStatusStr,
    newAssistantCount: newAssistants.length,
    hasRunningTool,
    latestCompleted,
    latestFinish,
    latestHasTools,
    latestText,
    extractedText: extracted.text,
    idleSinceLastChangeMs,
  });

  const degradedResponse = state.done && !state.sessionError && isDegenerateAssistantReply(extracted.text, extracted.toolSteps.length);
  const finalText = state.sessionError
    ? extracted.text || state.sessionError
    : degradedResponse
      ? [
          `O modelo concluiu ${extracted.toolSteps.length} etapa(s) no workspace, mas retornou uma resposta genérica/vazia ("${extracted.text || 'sem texto'}").`,
          'Recomendo trocar para outro modelo no seletor acima (ou pedir novamente) para obter uma resposta completa.',
        ].join('\n\n')
      : extracted.text;

  return {
    sessionId: sid,
    workspaceRoot: sessionWorkspaceBindings.get(sid) || '~/Documents/A30-OpenCode-Workspaces',
    done: state.done,
    waitingForModel: state.waitingForModel,
    text: finalText,
    finish: latestFinish,
    toolSteps: extracted.toolSteps,
    degradedResponse,
    ...(state.sessionError ? { sessionError: state.sessionError } : {}),
  };
}
