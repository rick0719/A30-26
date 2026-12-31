import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  buildMultimodalConversation,
  type IncomingChatMessage,
} from './serverAttachments.ts';
import {
  createDefaultCatchAllWhatsAppRule,
  isWildcardContactFilter,
  isWildcardKeywordFilter,
  sanitizeWhatsAppRule,
} from './server/modules/whatsappRules.ts';
import {
  TELEGRAM_PERSONAL_BRIDGE_PY,
  WHATSAPP_BRIDGE_MJS,
  WHATSAPP_BRIDGE_PACKAGE_JSON,
} from './src/lib/connectorBridgesTemplate.ts';
import { safeSlice } from './src/lib/skillHelpers.ts';
import {
  generateSpeechWavWithGemini,
  generateVisualPromptAndSvgWithGemini,
  hasGeminiApiKey,
} from './serverGeminiLive.ts';
import {
  attachAnyFileForChat,
  generateChatAudio,
  generateChatImage,
  generateChatVideo,
} from './serverMedia.ts';
import {
  archiveEpisodicTurn,
  buildUnifiedMemoryPromptBlock,
  findMatchingContactDossiers,
  maybeExtractDurableMemoryInBackground,
  recordCriticalErrorAuto,
  searchUnifiedMemory,
  upsertContactDossier,
  upsertCriticalErrorLesson,
  upsertMemoryFact,
} from './serverMemory.ts';
import type {
  A30ProjectMemory,
  ChatAttachment,
  ConnectorAiSummary,
  ConnectorMessage,
  CriticalErrorLessonRecord,
  CriticalErrorSeverity,
  CustomConnectorRecord,
  GoogleWorkspaceOverview,
  MemoryFactCategory,
  PendingApprovalDraft,
  TelegramConnectorStatus,
  WhatsAppAutoRule,
  WhatsAppConnectorStatus,
  WhatsAppRealtimeEvent,
} from './src/types/a30.ts';

export const CURRENT_WHATSAPP_BRIDGE_VERSION = '2.4.0';

export interface ConnectorsStateStore {
  whatsappApprovalMode: 'approval' | 'auto_rules';
  whatsappRules: WhatsAppAutoRule[];
  customConnectors: CustomConnectorRecord[];
  pendingApprovals: PendingApprovalDraft[];
  lastSummary: ConnectorAiSummary | null;
  autoRepliedIds: Set<string>;
  seenIncomingIds: Set<string>;
  watcherInitialized: boolean;
  hydratedFromHost: boolean;
  autoReplyInFlight: boolean;
  lastAutoReplyAt: number;
  lastWatcherCheckAt: number;
  lastWatcherBackoffUntil: number;
  lastAutoReplyError?: string;
  preferredModel?: string;
  userTimezone?: string;
  timezoneFetchedAt?: number;
  mediaAnalysisCache: Map<string, string>;
  realtimeEvents: WhatsAppRealtimeEvent[];
  lastHostUrl?: string;
  lastHostToken?: string;
  lastNvidiaApiKey?: string;
}

export interface ConnectorHostDeps {
  resolveSessionAndEffective: (req: Request) => {
    sessionId?: string;
    hostUrl: string;
    hostToken: string;
    nvidiaApiKey: string;
  };
  callHostEndpoint: (
    hostUrl: string,
    hostToken: string,
    endpoint: string,
    method: 'GET' | 'POST',
    body?: unknown,
    timeoutMs?: number
  ) => Promise<{ ok: boolean; status: number; data: Record<string, unknown>; latencyMs: number }>;
  validateOutboundUrl: (raw: string, allowPrivateLan: boolean) => string | null;
  callNvidiaChat: (
    apiKey: string,
    model: string,
    messages: Array<Record<string, unknown>>,
    withTools: boolean,
    temperature?: number,
    maxTokens?: number,
    customTools?: Array<Record<string, unknown>>
  ) => Promise<Record<string, unknown>>;
  stripThinkTags: (text: string) => string;
  hasGeminiApiKey?: () => boolean;
  generateGeminiTextReply?: (systemInstruction: string, userPrompt: string) => Promise<string>;
  generateGeminiMultimodalReply?: (
    systemInstruction: string,
    userPrompt: string,
    media?: { base64: string; mimeType: string }
  ) => Promise<string>;
  transcribeAudioWithGemini?: (base64: string, mimeType: string) => Promise<string>;
  analyzeMediaWithGemini?: (
    base64: string,
    mimeType: string,
    kind: 'image' | 'video' | 'document',
    caption?: string,
    fileName?: string
  ) => Promise<string>;
  loadProjectMemory: (
    hostUrl: string,
    hostToken: string,
    sessionId?: string
  ) => Promise<A30ProjectMemory>;
  getActiveSessionTargets?: () => Array<{
    sessionId: string;
    hostUrl: string;
    hostToken: string;
    nvidiaApiKey: string;
  }>;
  onRealtimeEvent?: (sessionId: string | undefined, event: WhatsAppRealtimeEvent) => void;
  getFullServerContext?: (
    sessionId: string | undefined,
    hostUrl: string,
    hostToken: string,
    gmailToken?: string
  ) => Promise<Record<string, unknown>>;
}

const CONNECTORS_CONFIG_PATH = '~/agente_a30/connectors_config.json';
const sessionStores = new Map<string, ConnectorsStateStore>();
const defaultStore: ConnectorsStateStore = createDefaultStore();
let globalRealtimeEventCb: ((sessionId: string | undefined, event: WhatsAppRealtimeEvent) => void) | undefined;
let watcherStarted = false;

function createDefaultStore(): ConnectorsStateStore {
  return {
    whatsappApprovalMode: 'auto_rules',
    whatsappRules: [createDefaultCatchAllWhatsAppRule()],
    customConnectors: [],
    pendingApprovals: [],
    lastSummary: null,
    autoRepliedIds: new Set<string>(),
    seenIncomingIds: new Set<string>(),
    watcherInitialized: false,
    hydratedFromHost: false,
    autoReplyInFlight: false,
    lastAutoReplyAt: 0,
    lastWatcherCheckAt: 0,
    lastWatcherBackoffUntil: 0,
    mediaAnalysisCache: new Map<string, string>(),
    realtimeEvents: [],
  };
}

export function getConnectorsStore(sessionId?: string): ConnectorsStateStore {
  if (!sessionId) return defaultStore;
  let s = sessionStores.get(sessionId);
  if (!s) {
    s = createDefaultStore();
    sessionStores.set(sessionId, s);
  }
  return s;
}

export function registerConnectorSessionContext(params: {
  sessionId?: string;
  hostUrl?: string;
  hostToken?: string;
  nvidiaApiKey?: string;
}): void {
  const store = getConnectorsStore(params.sessionId);
  if (params.hostUrl) store.lastHostUrl = params.hostUrl;
  if (params.hostToken !== undefined) store.lastHostToken = params.hostToken;
  if (params.nvidiaApiKey) store.lastNvidiaApiKey = params.nvidiaApiKey;
}

async function persistConnectorsConfigToHost(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint'>,
  hostUrl: string,
  hostToken: string,
  store: ConnectorsStateStore
): Promise<void> {
  if (!hostUrl) return;
  try {
    const serialized = JSON.stringify(
      {
        whatsappApprovalMode: store.whatsappApprovalMode,
        whatsappRules: store.whatsappRules,
        customConnectors: store.customConnectors,
        pendingApprovals: store.pendingApprovals.slice(0, 30),
        lastSummary: store.lastSummary,
        autoRepliedIds: Array.from(store.autoRepliedIds).slice(-120),
      },
      null,
      2
    );
    await deps.callHostEndpoint(
      hostUrl,
      hostToken,
      '/escrever_arquivo',
      'POST',
      {
        caminho: CONNECTORS_CONFIG_PATH,
        conteudo: serialized,
      },
      12000
    );
  } catch {
    // ignore host persistence errors
  }
}

function maskCustomConnectorsForClient(list: CustomConnectorRecord[]): CustomConnectorRecord[] {
  return list.map((conn) => {
    const safeMeta = conn.meta ? { ...conn.meta } : undefined;
    if (safeMeta && 'password' in safeMeta) {
      safeMeta.password = safeMeta.password ? '••••••' : '';
    }
    return {
      ...conn,
      authHeader: undefined,
      hasAuthHeader: Boolean(conn.authHeader),
      meta: safeMeta,
    };
  });
}

async function hydrateConnectorsConfigFromHost(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint'>,
  hostUrl: string,
  hostToken: string,
  store: ConnectorsStateStore
): Promise<void> {
  if (!hostUrl) return;
  try {
    const r = await deps.callHostEndpoint(
      hostUrl,
      hostToken,
      '/ler_arquivo',
      'POST',
      { caminho: CONNECTORS_CONFIG_PATH },
      8000
    );
    const raw = typeof r.data.conteudo === 'string' ? r.data.conteudo.trim() : '';
    if (!raw || !raw.startsWith('{')) {
      store.hydratedFromHost = true;
      return;
    }
    const parsed = JSON.parse(raw) as Partial<{
      whatsappApprovalMode: 'approval' | 'auto_rules';
      whatsappRules: WhatsAppAutoRule[];
      customConnectors: CustomConnectorRecord[];
      pendingApprovals: PendingApprovalDraft[];
      lastSummary: ConnectorAiSummary | null;
      autoRepliedIds: string[];
    }>;
    if (parsed.whatsappApprovalMode === 'approval' || parsed.whatsappApprovalMode === 'auto_rules') {
      store.whatsappApprovalMode = parsed.whatsappApprovalMode;
    }
    if (Array.isArray(parsed.whatsappRules)) {
      store.whatsappRules = parsed.whatsappRules.map((rule) => sanitizeWhatsAppRule(rule));
    }
    if (Array.isArray(parsed.customConnectors)) {
      store.customConnectors = parsed.customConnectors;
    }
    if (Array.isArray(parsed.pendingApprovals) && store.pendingApprovals.length === 0) {
      store.pendingApprovals = parsed.pendingApprovals;
    }
    if (parsed.lastSummary && !store.lastSummary) {
      store.lastSummary = parsed.lastSummary;
    }
    if (Array.isArray(parsed.autoRepliedIds)) {
      for (const id of parsed.autoRepliedIds) {
        if (typeof id === 'string' && id) store.autoRepliedIds.add(id);
      }
    }
    store.hydratedFromHost = true;
  } catch {
    // ignore if file does not exist yet
  }
}

function buildConnectorPythonCmd(pyCode: string): string {
  const pyB64 = Buffer.from(pyCode, 'utf8').toString('base64');
  return `python3 -c "import base64,sys;exec(base64.b64decode(sys.argv[1]))" ${pyB64}`;
}

async function callHostLocalBridge(
  deps: ConnectorHostDeps,
  hostUrl: string,
  hostToken: string,
  port: number,
  path: string,
  method: 'GET' | 'POST',
  body?: unknown,
  timeoutMs = 20000
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  if (!hostUrl) {
    throw new Error('Hospedeiro não conectado. Configure na aba Hospedeiro.');
  }
  const reqPayload = {
    url: `http://127.0.0.1:${port}${path}`,
    method,
    body: body ?? null,
    timeout: Math.max(5, Math.floor(timeoutMs / 1000) - 2),
  };
  const b64 = Buffer.from(JSON.stringify(reqPayload), 'utf8').toString('base64');
  const pyCode = [
    'import base64,json,urllib.request,urllib.error',
    `cfg=json.loads(base64.b64decode("${b64}").decode())`,
    'data=json.dumps(cfg["body"]).encode() if cfg["method"]=="POST" else None',
    'req=urllib.request.Request(cfg["url"],data=data,method=cfg["method"],headers={"Content-Type":"application/json"})',
    'try:',
    '  with urllib.request.urlopen(req,timeout=cfg["timeout"]) as r:',
    '    print(json.dumps({"ok":True,"status":r.status,"data":json.loads(r.read().decode("utf-8","replace") or "{}")}))',
    'except urllib.error.HTTPError as e:',
    '  raw=e.read().decode("utf-8","replace")',
    '  try: parsed=json.loads(raw)',
    '  except Exception: parsed={"error":raw}',
    '  print(json.dumps({"ok":False,"status":e.code,"data":parsed}))',
    'except Exception as e:',
    '  print(json.dumps({"ok":False,"status":0,"data":{"error":str(e)}}))',
  ].join('\n');
  const cmd = buildConnectorPythonCmd(pyCode);
  const r = await deps.callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: cmd }, timeoutMs);
  const rawOut = String(r.data.saida || '').trim();
  const lines = rawOut.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line.startsWith('{')) {
      try {
        return JSON.parse(line) as { ok: boolean; status: number; data: Record<string, unknown> };
      } catch {
        // continue
      }
    }
  }
  return { ok: false, status: 0, data: { error: rawOut || 'Bridge local offline no hospedeiro.' } };
}

function buildBridgeStopShellCmd(bridgeRelDir: string, port: number, scriptFilename: string): string {
  const stopPy = [
    'import glob, os, signal, socket, subprocess, time, urllib.request',
    `port = ${port}`,
    `script_name = "${scriptFilename}"`,
    `base = os.path.expanduser("${bridgeRelDir}")`,
    'try:',
    '  req = urllib.request.Request(f"http://127.0.0.1:{port}/shutdown", data=b"{}", method="POST")',
    '  urllib.request.urlopen(req, timeout=1.5).read()',
    'except Exception:',
    '  pass',
    'pids = set()',
    'pid_file = os.path.join(base, "bridge.pid")',
    'if os.path.exists(pid_file):',
    '  try:',
    '    val = int(open(pid_file).read().strip())',
    '    if val > 1: pids.add(val)',
    '  except Exception:',
    '    pass',
    'self_pid = os.getpid()',
    'parent_pid = os.getppid()',
    'if os.name == "nt":',
    '  try:',
    '    ps = f"Get-CimInstance Win32_Process | Where-Object {{ $_.ProcessId -ne {self_pid} -and $_.ProcessId -ne {parent_pid} -and $_.CommandLine -like \'*{script_name}*\' }} | Select-Object -ExpandProperty ProcessId"',
    '    r = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True, timeout=6)',
    '    for ln in (r.stdout or "").splitlines():',
    '      if ln.strip().isdigit(): pids.add(int(ln.strip()))',
    '  except Exception:',
    '    pass',
    '  for pid in list(pids):',
    '    subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)',
    'else:',
    '  for cmd_path in glob.glob("/proc/[0-9]*/cmdline"):',
    '    try:',
    '      pid = int(cmd_path.split("/")[2])',
    '      if pid in (self_pid, parent_pid) or pid <= 1: continue',
    '      raw = open(cmd_path, "rb").read().replace(b"\\x00", b" ").decode("utf-8", "ignore")',
    '      if script_name in raw:',
    '        pids.add(pid)',
    '    except Exception:',
    '      pass',
    '  for pid in list(pids):',
    '    try: os.kill(pid, signal.SIGTERM)',
    '    except Exception: pass',
    '  deadline = time.time() + 2.5',
    '  while time.time() < deadline:',
    '    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)',
    '    in_use = s.connect_ex(("127.0.0.1", port)) == 0',
    '    s.close()',
    '    if not in_use: break',
    '    time.sleep(0.2)',
    '  for pid in list(pids):',
    '    try:',
    '      os.kill(pid, 0)',
    '      os.kill(pid, signal.SIGKILL)',
    '    except Exception: pass',
    'try:',
    '  if os.path.exists(pid_file): os.remove(pid_file)',
    'except Exception: pass',
    'print("BRIDGE_STOPPED")',
  ].join('\n');
  return buildConnectorPythonCmd(stopPy);
}

function buildWhatsAppChatsFallbackFromMessages(messages: ConnectorMessage[], search: string, limit: number) {
  const byJid = new Map<
    string,
    { jid: string; name: string; unreadCount: number; lastTimestamp: number; lastMessagePreview: string; storedMessages: number }
  >();
  for (const m of messages) {
    const jid = m.threadId || m.senderAddress || m.sender;
    if (!jid) continue;
    const cleanName = String(m.sender || jid).replace(/^Você → /, '');
    const cur = byJid.get(jid) || {
      jid,
      name: cleanName,
      unreadCount: 0,
      lastTimestamp: 0,
      lastMessagePreview: '',
      storedMessages: 0,
    };
    cur.storedMessages += 1;
    if (!m.fromMe && cleanName && cur.name === jid) {
      cur.name = cleanName;
    }
    if ((m.timestamp || 0) >= cur.lastTimestamp) {
      cur.lastTimestamp = m.timestamp || 0;
      cur.lastMessagePreview = safeSlice(m.preview || m.body || '', 0, 140);
    }
    if (m.unread && !m.fromMe) {
      cur.unreadCount += 1;
    }
    byJid.set(jid, cur);
  }
  const q = search.trim().toLowerCase();
  let list = Array.from(byJid.values());
  if (q) {
    list = list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.jid.toLowerCase().includes(q) ||
        c.lastMessagePreview.toLowerCase().includes(q)
    );
  }
  list.sort((a, b) => b.lastTimestamp - a.lastTimestamp);
  return list.slice(0, limit);
}

function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + '='.repeat(4 - pad);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractGmailBody(payload: Record<string, unknown> | undefined): string {
  if (!payload) return '';
  const bodyObj = payload.body as { data?: string } | undefined;
  const mimeType = String(payload.mimeType || '');
  const parts = Array.isArray(payload.parts) ? (payload.parts as Array<Record<string, unknown>>) : [];

  if (mimeType === 'text/plain' && bodyObj?.data) {
    return decodeBase64Url(bodyObj.data);
  }
  for (const part of parts) {
    if (String(part.mimeType || '') === 'text/plain') {
      const pBody = part.body as { data?: string } | undefined;
      if (pBody?.data) return decodeBase64Url(pBody.data);
    }
  }
  for (const part of parts) {
    const nested = extractGmailBody(part);
    if (nested) return nested;
  }
  if (mimeType === 'text/html' && bodyObj?.data) {
    return stripHtmlTags(decodeBase64Url(bodyObj.data));
  }
  if (bodyObj?.data) {
    return stripHtmlTags(decodeBase64Url(bodyObj.data));
  }
  return '';
}

function headerValue(headers: Array<{ name?: string; value?: string }> | undefined, key: string): string {
  if (!Array.isArray(headers)) return '';
  const found = headers.find((h) => String(h.name || '').toLowerCase() === key.toLowerCase());
  return String(found?.value || '');
}

function getGmailHeaderToken(req: Request): string {
  const token = req.headers['x-gmail-access-token'];
  return typeof token === 'string' ? token.trim() : '';
}

async function fetchGmailMessagesLive(
  accessToken: string,
  maxResults = 15,
  query = 'in:inbox'
): Promise<ConnectorMessage[]> {
  if (!accessToken) return [];
  const listResp = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${Math.min(maxResults, 30)}&q=${encodeURIComponent(query || 'in:inbox')}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!listResp.ok) {
    const errText = await listResp.text();
    throw new Error(`Gmail API (${listResp.status}): ${errText.slice(0, 220)}`);
  }
  const listData = (await listResp.json()) as { messages?: Array<{ id: string; threadId?: string }> };
  const ids = (listData.messages || []).slice(0, Math.min(maxResults, 30));
  if (ids.length === 0) return [];

  const detailed = await Promise.all(
    ids.map(async (item): Promise<ConnectorMessage | null> => {
      try {
        const msgResp = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(item.id)}?format=full`,
          {
            headers: { Authorization: `Bearer ${accessToken}` },
          }
        );
        if (!msgResp.ok) return null;
        const msg = (await msgResp.json()) as {
          id: string;
          threadId?: string;
          labelIds?: string[];
          snippet?: string;
          internalDate?: string;
          payload?: Record<string, unknown>;
        };
        const headers = msg.payload?.headers as Array<{ name?: string; value?: string }> | undefined;
        const fromRaw = headerValue(headers, 'From');
        const subject = headerValue(headers, 'Subject') || '(Sem assunto)';
        const messageIdHeader = headerValue(headers, 'Message-ID');
        const referencesHeader = headerValue(headers, 'References');
        const emailMatch = fromRaw.match(/<([^>]+)>/);
        const senderAddress = emailMatch ? emailMatch[1].trim() : fromRaw.trim();
        const senderName = fromRaw.replace(/<[^>]+>/g, '').replace(/"/g, '').trim() || senderAddress || 'Remetente';
        const body = (extractGmailBody(msg.payload) || msg.snippet || '').trim().slice(0, 6000);
        return {
          id: `gmail-${msg.id}`,
          channel: 'gmail',
          externalId: msg.id,
          threadId: msg.threadId,
          sender: senderName,
          senderAddress,
          subject,
          preview: (msg.snippet || body).slice(0, 150),
          body,
          timestamp: Number(msg.internalDate || Date.now()),
          unread: Array.isArray(msg.labelIds) ? msg.labelIds.includes('UNREAD') : false,
          mediaType: 'none',
          rawHeaders: {
            messageId: messageIdHeader || undefined,
            references: referencesHeader || undefined,
          },
          sourceLabel: 'Gmail',
        };
      } catch {
        return null;
      }
    })
  );

  return detailed.filter((m): m is ConnectorMessage => Boolean(m));
}

async function fetchGmailMessageFullLive(
  accessToken: string,
  messageId: string
): Promise<Record<string, unknown>> {
  if (!accessToken) throw new Error('Gmail não conectado.');
  const cleanId = messageId.replace(/^gmail-/, '').trim();
  const msgResp = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(cleanId)}?format=full`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!msgResp.ok) {
    const errText = await msgResp.text();
    throw new Error(`Gmail API (${msgResp.status}): ${errText.slice(0, 220)}`);
  }
  const msg = (await msgResp.json()) as {
    id: string;
    threadId?: string;
    labelIds?: string[];
    snippet?: string;
    internalDate?: string;
    payload?: Record<string, unknown>;
  };
  const headers = msg.payload?.headers as Array<{ name?: string; value?: string }> | undefined;
  const body = (extractGmailBody(msg.payload) || msg.snippet || '').trim().slice(0, 12000);
  const parts = Array.isArray(msg.payload?.parts) ? (msg.payload?.parts as Array<Record<string, unknown>>) : [];
  const attachments = parts
    .map((p) => String(p.filename || '').trim())
    .filter(Boolean);
  return {
    externalId: msg.id,
    threadId: msg.threadId,
    from: headerValue(headers, 'From'),
    to: headerValue(headers, 'To'),
    date: headerValue(headers, 'Date'),
    subject: headerValue(headers, 'Subject') || '(Sem assunto)',
    unread: Array.isArray(msg.labelIds) ? msg.labelIds.includes('UNREAD') : false,
    attachments,
    body,
  };
}

async function sendGmailMessageLive(
  accessToken: string,
  params: {
    to: string;
    subject: string;
    body: string;
    threadId?: string;
    inReplyTo?: string;
    references?: string;
  }
): Promise<{ id: string; threadId?: string }> {
  const safeTo = params.to.replace(/[\r\n]+/g, ' ').trim();
  const safeSubject = params.subject.replace(/[\r\n]+/g, ' ').trim();
  if (!safeTo || !safeTo.includes('@')) {
    throw new Error('Destinatário de e-mail inválido.');
  }

  const encodedSubject = `=?UTF-8?B?${Buffer.from(safeSubject, 'utf8').toString('base64')}?=`;
  const lines = [
    `To: ${safeTo}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
  ];
  if (params.inReplyTo) {
    const cleanReplyId = params.inReplyTo.replace(/[\r\n]+/g, '').trim();
    lines.push(`In-Reply-To: ${cleanReplyId}`);
    lines.push(`References: ${(params.references ? `${params.references} ` : '') + cleanReplyId}`.trim());
  }
  lines.push('', params.body);

  const raw = encodeBase64Url(lines.join('\r\n'));
  const payload: Record<string, string> = { raw };
  if (params.threadId) {
    payload.threadId = params.threadId;
  }

  const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Falha ao enviar Gmail (${resp.status}): ${errText.slice(0, 240)}`);
  }
  return (await resp.json()) as { id: string; threadId?: string };
}

function parseRssOrAtomFeed(xml: string, sourceName: string): ConnectorMessage[] {
  const items: ConnectorMessage[] = [];
  const itemMatches = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];
  for (const block of itemMatches.slice(0, 10)) {
    const title = stripHtmlTags((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || 'Atualização');
    const summaryRaw =
      (block.match(/<description[^>]*>([\s\S]*?)<\/description>/i) || [])[1] ||
      (block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i) || [])[1] ||
      (block.match(/<content[^>]*>([\s\S]*?)<\/content>/i) || [])[1] ||
      '';
    const body = stripHtmlTags(summaryRaw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).slice(0, 1200);
    const linkMatch =
      block.match(/<link[^>]*href=["']([^"']+)["']/i) || block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const link = linkMatch ? stripHtmlTags(linkMatch[1]) : '';
    const pubRaw =
      (block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] ||
      (block.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i) || [])[1] ||
      '';
    const ts = pubRaw ? Date.parse(stripHtmlTags(pubRaw)) || Date.now() : Date.now();
    items.push({
      id: `custom-${crypto.createHash('sha1').update(`${sourceName}-${title}-${link}`).digest('hex').slice(0, 12)}`,
      channel: 'custom',
      externalId: link || title,
      sender: sourceName,
      senderAddress: link,
      subject: title,
      preview: (body || title).slice(0, 150),
      body: link ? `${body}\nLink: ${link}`.trim() : body || title,
      timestamp: ts,
      unread: true,
      mediaType: 'none',
      sourceLabel: sourceName,
    });
  }
  return items;
}

async function fetchGoogleWorkspaceOverviewLive(
  accessToken: string
): Promise<GoogleWorkspaceOverview> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const nowIso = new Date().toISOString();

  const [calRes, driveRes, tasksRes, contactsRes] = await Promise.allSettled([
    fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(
        nowIso
      )}&singleEvents=true&orderBy=startTime&maxResults=8`,
      { headers }
    ),
    fetch(
      'https://www.googleapis.com/drive/v3/files?pageSize=8&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType,modifiedTime,webViewLink)',
      { headers }
    ),
    fetch(
      'https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?showCompleted=false&maxResults=10',
      { headers }
    ),
    fetch(
      'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers&pageSize=8',
      { headers }
    ),
  ]);

  const overview: GoogleWorkspaceOverview = {
    calendarEvents: [],
    driveFiles: [],
    tasks: [],
    contacts: [],
    errors: {},
  };

  if (calRes.status === 'fulfilled') {
    if (calRes.value.ok) {
      const json = (await calRes.value.json()) as {
        items?: Array<{
          id: string;
          summary?: string;
          location?: string;
          htmlLink?: string;
          start?: { dateTime?: string; date?: string };
          end?: { dateTime?: string; date?: string };
        }>;
      };
      overview.calendarEvents = (json.items || []).map((ev) => ({
        id: ev.id,
        summary: ev.summary || '(Sem título)',
        start: ev.start?.dateTime || ev.start?.date || '',
        end: ev.end?.dateTime || ev.end?.date,
        location: ev.location,
        htmlLink: ev.htmlLink,
      }));
    } else {
      overview.errors!.calendar = `Calendar HTTP ${calRes.value.status}`;
    }
  } else {
    overview.errors!.calendar = 'Falha ao consultar Google Agenda.';
  }

  if (driveRes.status === 'fulfilled') {
    if (driveRes.value.ok) {
      const json = (await driveRes.value.json()) as {
        files?: Array<{
          id: string;
          name: string;
          mimeType: string;
          modifiedTime?: string;
          webViewLink?: string;
        }>;
      };
      overview.driveFiles = json.files || [];
    } else {
      overview.errors!.drive = `Drive HTTP ${driveRes.value.status}`;
    }
  } else {
    overview.errors!.drive = 'Falha ao consultar Google Drive.';
  }

  if (tasksRes.status === 'fulfilled') {
    if (tasksRes.value.ok) {
      const json = (await tasksRes.value.json()) as {
        items?: Array<{
          id: string;
          title?: string;
          due?: string;
          status?: string;
          notes?: string;
        }>;
      };
      overview.tasks = (json.items || []).map((t) => ({
        id: t.id,
        title: t.title || '(Sem título)',
        due: t.due,
        status: t.status || 'needsAction',
        notes: t.notes,
      }));
    } else {
      overview.errors!.tasks = `Tasks HTTP ${tasksRes.value.status}`;
    }
  } else {
    overview.errors!.tasks = 'Falha ao consultar Google Tarefas.';
  }

  if (contactsRes.status === 'fulfilled') {
    if (contactsRes.value.ok) {
      const json = (await contactsRes.value.json()) as {
        connections?: Array<{
          resourceName: string;
          names?: Array<{ displayName?: string }>;
          emailAddresses?: Array<{ value?: string }>;
          phoneNumbers?: Array<{ value?: string }>;
        }>;
      };
      overview.contacts = (json.connections || []).map((c) => ({
        resourceName: c.resourceName,
        name: c.names?.[0]?.displayName || c.emailAddresses?.[0]?.value || 'Contato',
        email: c.emailAddresses?.[0]?.value,
        phone: c.phoneNumbers?.[0]?.value,
      }));
    } else {
      overview.errors!.contacts = `Contacts HTTP ${contactsRes.value.status}`;
    }
  } else {
    overview.errors!.contacts = 'Falha ao consultar Google Contatos.';
  }

  return overview;
}

async function createCalendarEventLive(
  accessToken: string,
  params: {
    summary: string;
    startIso: string;
    endIso?: string;
    description?: string;
    location?: string;
  }
): Promise<{ id: string; htmlLink?: string }> {
  const startDate = new Date(params.startIso);
  if (Number.isNaN(startDate.getTime())) {
    throw new Error('Data/hora inicial inválida.');
  }
  const endDate = params.endIso
    ? new Date(params.endIso)
    : new Date(startDate.getTime() + 60 * 60 * 1000);
  const resp = await fetch(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        summary: params.summary.trim(),
        description: params.description?.trim() || undefined,
        location: params.location?.trim() || undefined,
        start: { dateTime: startDate.toISOString() },
        end: { dateTime: endDate.toISOString() },
      }),
    }
  );
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Google Calendar (${resp.status}): ${errText.slice(0, 220)}`);
  }
  return (await resp.json()) as { id: string; htmlLink?: string };
}

async function createGoogleTaskLive(
  accessToken: string,
  params: { title: string; notes?: string; dueIso?: string }
): Promise<{ id: string; title: string }> {
  const payload: Record<string, string> = { title: params.title.trim() };
  if (params.notes?.trim()) payload.notes = params.notes.trim();
  if (params.dueIso?.trim()) {
    const d = new Date(params.dueIso);
    if (!Number.isNaN(d.getTime())) {
      payload.due = d.toISOString();
    }
  }
  const resp = await fetch('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Google Tasks (${resp.status}): ${errText.slice(0, 220)}`);
  }
  return (await resp.json()) as { id: string; title: string };
}

async function pullImapEmailsViaHost(
  deps: ConnectorHostDeps,
  hostUrl: string,
  hostToken: string,
  conn: CustomConnectorRecord
): Promise<ConnectorMessage[]> {
  if (!hostUrl) {
    conn.lastError = 'Conecte o celular hospedeiro para sincronizar E-mail IMAP.';
    return [];
  }
  const imapHost = String(conn.meta?.imapHost || '').trim();
  const imapPort = Number(conn.meta?.imapPort || 993);
  const emailUser = String(conn.meta?.email || '').trim();
  const appPassword = String(conn.meta?.password || '').trim();
  if (!imapHost || !emailUser || !appPassword) {
    conn.lastError = 'Configuração IMAP incompleta.';
    return [];
  }
  const cfgB64 = Buffer.from(
    JSON.stringify({ host: imapHost, port: imapPort, user: emailUser, password: appPassword }),
    'utf8'
  ).toString('base64');
  const pyScript = [
    'import base64,email,imaplib,json',
    'from email.header import decode_header',
    `cfg=json.loads(base64.b64decode("${cfgB64}").decode())`,
    'def dec(v):',
    '  if not v: return ""',
    '  out=[]',
    '  for part,enc in decode_header(v):',
    '    if isinstance(part,bytes): out.append(part.decode(enc or "utf-8","replace"))',
    '    else: out.append(str(part))',
    '  return "".join(out)',
    'try:',
    '  M=imaplib.IMAP4_SSL(cfg["host"], int(cfg["port"]), timeout=12)',
    '  M.login(cfg["user"], cfg["password"])',
    '  M.select("INBOX", readonly=True)',
    '  typ,data=M.search(None,"ALL")',
    '  ids=(data[0] or b"").split()[-10:]',
    '  items=[]',
    '  for mid in reversed(ids):',
    '    t,msg_data=M.fetch(mid,"(RFC822.HEADER TEXT)")',
    '    raw=b"".join(x[1] for x in msg_data if isinstance(x,tuple) and len(x)>1)',
    '    msg=email.message_from_bytes(raw)',
    '    subj=dec(msg.get("Subject","(Sem assunto)"))',
    '    frm=dec(msg.get("From","Remetente"))',
    '    body=""',
    '    if msg.is_multipart():',
    '      for p in msg.walk():',
    '        if p.get_content_type()=="text/plain":',
    '          body=(p.get_payload(decode=True) or b"").decode("utf-8","replace")',
    '          break',
    '    else:',
    '      body=(msg.get_payload(decode=True) or b"").decode("utf-8","replace")',
    '    items.append({"id":mid.decode(),"sender":frm[:120],"subject":subj[:180],"body":body[:1200]})',
    '  M.logout()',
    '  print(json.dumps({"ok":True,"items":items}))',
    'except Exception as e:',
    '  print(json.dumps({"ok":False,"error":str(e)}))',
  ].join('\n');
  const r = await deps.callHostEndpoint(
    hostUrl,
    hostToken,
    '/executar',
    'POST',
    { comando: buildConnectorPythonCmd(pyScript) },
    20000
  );
  const rawOut = String(r.data.saida || '').trim();
  const lines = rawOut.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim().startsWith('{')) {
      const parsed = JSON.parse(lines[i].trim()) as {
        ok?: boolean;
        error?: string;
        items?: Array<{ id: string; sender: string; subject: string; body: string }>;
      };
      if (!parsed.ok) {
        conn.lastError = parsed.error || 'Erro IMAP';
        return [];
      }
      conn.lastSyncedAt = Date.now();
      conn.lastError = undefined;
      return (parsed.items || []).map((item) => ({
        id: `imap-${conn.id}-${item.id}`,
        channel: 'custom' as const,
        externalId: item.id,
        sender: item.sender || conn.name,
        subject: item.subject || '(Sem assunto)',
        preview: (item.body || item.subject).slice(0, 150),
        body: item.body || item.subject,
        timestamp: Date.now(),
        unread: true,
        mediaType: 'none' as const,
        sourceLabel: `${conn.name} (IMAP)`,
      }));
    }
  }
  return [];
}

async function pullCustomConnectorMessages(
  deps: ConnectorHostDeps,
  connectors: CustomConnectorRecord[],
  hostCtx?: { hostUrl: string; hostToken: string }
): Promise<ConnectorMessage[]> {
  const results: ConnectorMessage[] = [];
  for (const conn of connectors) {
    if (!conn.enabled || !conn.pullEnabled) continue;
    if (conn.kind === 'imap_smtp') {
      const imapMsgs = await pullImapEmailsViaHost(
        deps,
        hostCtx?.hostUrl || '',
        hostCtx?.hostToken || '',
        conn
      );
      results.push(...imapMsgs);
      continue;
    }
    const safeUrl = deps.validateOutboundUrl(conn.url, false);
    if (!safeUrl) {
      conn.lastError = 'URL inválida ou endereço privado bloqueado.';
      continue;
    }
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json, application/xml, text/xml, */*',
        'User-Agent': 'A30-Command/1.0',
      };
      if (conn.authHeader?.trim()) {
        headers['Authorization'] = conn.authHeader.trim();
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const resp = await fetch(safeUrl, { headers, signal: ctrl.signal, redirect: 'manual' });
      clearTimeout(timer);
      if (!resp.ok) {
        conn.lastError = `HTTP ${resp.status}`;
        continue;
      }
      const text = (await resp.text()).slice(0, 200_000);
      conn.lastSyncedAt = Date.now();
      conn.lastError = undefined;
      if (conn.kind === 'rss' || text.trim().startsWith('<')) {
        results.push(...parseRssOrAtomFeed(text, conn.name));
      } else {
        const parsed = JSON.parse(text) as unknown;
        const arr = Array.isArray(parsed)
          ? parsed
          : Array.isArray((parsed as { items?: unknown[] })?.items)
            ? (parsed as { items: unknown[] }).items
            : Array.isArray((parsed as { results?: unknown[] })?.results)
              ? (parsed as { results: unknown[] }).results
              : Array.isArray((parsed as { messages?: unknown[] })?.messages)
                ? (parsed as { messages: unknown[] }).messages
                : [parsed];
        for (const row of arr.slice(0, 10)) {
          if (!row || typeof row !== 'object') continue;
          const obj = row as Record<string, unknown>;
          const title = String(
            obj.title || obj.subject || obj.name || obj.event || (obj.repository as { full_name?: string } | undefined)?.full_name || conn.name
          );
          const body = String(
            obj.body || obj.message || obj.description || obj.text || obj.reason || JSON.stringify(obj)
          ).slice(0, 1200);
          results.push({
            id: `custom-${crypto.randomBytes(5).toString('hex')}`,
            channel: 'custom',
            externalId: String(obj.id || Date.now()),
            sender: String(obj.sender || obj.author || (obj.user as { login?: string } | undefined)?.login || conn.name),
            subject: title,
            preview: body.slice(0, 150),
            body,
            timestamp: Number(obj.timestamp || Date.now()),
            unread: true,
            mediaType: 'none',
            sourceLabel: conn.name,
          });
        }
      }
    } catch (err) {
      conn.lastError = err instanceof Error ? err.message : 'Falha ao sincronizar';
    }
  }
  return results;
}

async function analyzeImageWithNvidia(
  deps: ConnectorHostDeps,
  nvidiaApiKey: string,
  base64: string,
  mime: string,
  caption?: string
): Promise<string> {
  if (!nvidiaApiKey) {
    throw new Error('Configure sua NVIDIA_API_KEY na aba Hospedeiro para analisar imagens.');
  }
  const visionModels = [
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'meta/llama-3.2-90b-vision-instruct',
    'nvidia/neva-22b',
  ];
  const dataUrl = `data:${mime || 'image/jpeg'};base64,${base64}`;
  const messages = [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: `Analise esta imagem recebida em uma mensagem (${caption ? `legenda: "${caption}"` : 'sem legenda'}). Descreva objetivamente em português o que aparece e transcreva qualquer texto, valor financeiro, código PIX, data ou informação importante visível.`,
        },
        {
          type: 'image_url',
          image_url: { url: dataUrl },
        },
      ],
    },
  ];
  let lastErr = '';
  for (const model of visionModels) {
    try {
      const resp = await deps.callNvidiaChat(nvidiaApiKey, model, messages, false, 0.2, 800);
      const choices = resp.choices as Array<{ message?: { content?: string } }> | undefined;
      const content = deps.stripThinkTags(String(choices?.[0]?.message?.content || ''));
      if (content) return content;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastErr || 'Modelo de visão NVIDIA não respondeu para esta imagem.');
}

async function transcribeAudioOnHost(
  deps: ConnectorHostDeps,
  hostUrl: string,
  hostToken: string,
  base64: string,
  mime: string
): Promise<{ transcript: string; installedEngine: boolean }> {
  if (!hostUrl) {
    throw new Error('Celular hospedeiro offline para transcrição de áudio local.');
  }
  const safeB64 = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const ext = mime.includes('webm')
    ? 'webm'
    : mime.includes('wav')
      ? 'wav'
      : mime.includes('ogg') || mime.includes('opus')
        ? 'ogg'
        : mime.includes('mp3')
          ? 'mp3'
          : 'm4a';
  const pyScript = [
    'import base64,json,os,shutil,subprocess,tempfile',
    'from pathlib import Path',
    `raw = base64.b64decode("${safeB64}")`,
    'with tempfile.TemporaryDirectory() as td:',
    `  src = Path(td) / "voice.${ext}"`,
    '  src.write_bytes(raw)',
    '  wav = Path(td) / "voice.wav"',
    '  target = src',
    '  if shutil.which("ffmpeg"):',
    '    subprocess.run(["ffmpeg","-y","-i",str(src),"-ar","16000","-ac","1",str(wav)],capture_output=True)',
    '    if wav.exists(): target = wav',
    '  try:',
    '    from faster_whisper import WhisperModel',
    '    m = WhisperModel("tiny", device="cpu", compute_type="int8")',
    '    segs, _ = m.transcribe(str(target), language="pt")',
    '    txt = " ".join(s.text.strip() for s in segs).strip()',
    '    print(json.dumps({"ok": True, "engine": "faster-whisper", "transcript": txt}))',
    '    raise SystemExit(0)',
    '  except ImportError:',
    '    pass',
    '  if shutil.which("whisper"):',
    '    out_dir = Path(td) / "out"',
    '    out_dir.mkdir(exist_ok=True)',
    '    subprocess.run(["whisper", str(target), "--model", "tiny", "--language", "pt", "--output_format", "txt", "--output_dir", str(out_dir)], capture_output=True, timeout=75)',
    '    txts = list(out_dir.glob("*.txt"))',
    '    if txts:',
    '      print(json.dumps({"ok": True, "engine": "whisper-cli", "transcript": txts[0].read_text(encoding="utf-8", errors="ignore").strip()}))',
    '      raise SystemExit(0)',
    '  print(json.dumps({"ok": False, "installedEngine": False, "error": "Motor Whisper não encontrado no hospedeiro. Instale com: pip install faster-whisper e garanta o ffmpeg no PATH"}))',
  ].join('\n');
  const r = await deps.callHostEndpoint(
    hostUrl,
    hostToken,
    '/executar',
    'POST',
    { comando: buildConnectorPythonCmd(pyScript) },
    85000
  );
  const rawOut = String(r.data.saida || '').trim();
  const lines = rawOut.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim().startsWith('{')) {
      const parsed = JSON.parse(lines[i].trim()) as {
        ok?: boolean;
        transcript?: string;
        installedEngine?: boolean;
        error?: string;
      };
      if (parsed.ok) {
        return { transcript: parsed.transcript || '(áudio sem fala detectável)', installedEngine: true };
      }
      return {
        transcript: parsed.error || 'Transcritor não disponível no hospedeiro.',
        installedEngine: parsed.installedEngine ?? false,
      };
    }
  }
  return { transcript: rawOut || 'Não foi possível transcrever o áudio.', installedEngine: false };
}

async function resolveUserTimezone(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint'>,
  hostUrl: string,
  hostToken: string,
  store?: ConnectorsStateStore
): Promise<string> {
  const now = Date.now();
  if (store?.userTimezone && store.timezoneFetchedAt && now - store.timezoneFetchedAt < 30 * 60_000) {
    return store.userTimezone;
  }
  let detected = store?.userTimezone || 'America/Sao_Paulo';
  if (hostUrl) {
    try {
      const r = await deps.callHostEndpoint(
        hostUrl,
        hostToken,
        '/executar',
        'POST',
        { comando: 'getprop persist.sys.timezone 2>/dev/null || date +%Z', timeout: 5 },
        4500
      );
      if (r.ok) {
        const candidate = String(r.data.saida || '').trim().split(/\r?\n/)[0]?.trim() || '';
        if (candidate.includes('/')) {
          try {
            new Intl.DateTimeFormat('pt-BR', { timeZone: candidate }).format(new Date());
            detected = candidate;
          } catch {
            // fallback to America/Sao_Paulo
          }
        }
      }
    } catch {
      // keep fallback timezone
    }
  }
  if (store) {
    store.userTimezone = detected;
    store.timezoneFetchedAt = now;
  }
  return detected;
}

function formatDateTimeInTz(ts: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString('pt-BR');
  }
}

function formatOfficialDateTime(timeZone: string): {
  timeStr: string;
  dateStr: string;
  weekday: string;
  period: string;
  timeBlock: string;
} {
  const now = new Date();
  const tz = timeZone || 'America/Sao_Paulo';
  let timeStr = '';
  let dateStr = '';
  let weekday = '';
  let hourNum = 12;
  try {
    timeStr = new Intl.DateTimeFormat('pt-BR', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(now);
    dateStr = new Intl.DateTimeFormat('pt-BR', {
      timeZone: tz,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(now);
    weekday = new Intl.DateTimeFormat('pt-BR', {
      timeZone: tz,
      weekday: 'long',
    }).format(now);
    hourNum = Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hour: '2-digit',
        hour12: false,
      }).format(now)
    );
  } catch {
    timeStr = now.toISOString().slice(11, 19);
    dateStr = now.toISOString().slice(0, 10);
    weekday = 'hoje';
  }
  const period =
    hourNum < 6 ? 'madrugada' : hourNum < 12 ? 'manhã' : hourNum < 18 ? 'tarde' : 'noite';
  const timeBlock = [
    '=== RELÓGIO OFICIAL EM TEMPO REAL ===',
    `Agora são exatamente ${timeStr} (${period}) — ${weekday}, ${dateStr} (Fuso horário do usuário: ${tz}).`,
    'REGRA OBRIGATÓRIA DE PRECISÃO: Se perguntarem as horas, dia da semana ou data atual, use EXCLUSIVAMENTE este horário e data oficiais. JAMAIS invente, chute ou use outro horário.',
  ].join('\n');
  return { timeStr, dateStr, weekday, period, timeBlock };
}

async function analyzeSingleMediaContent(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint' | 'callNvidiaChat' | 'stripThinkTags'> &
    Partial<
      Pick<
        ConnectorHostDeps,
        'hasGeminiApiKey' | 'transcribeAudioWithGemini' | 'analyzeMediaWithGemini'
      >
    >,
  hostUrl: string,
  hostToken: string,
  nvidiaApiKey: string,
  params: {
    mediaType: 'image' | 'audio' | 'video' | 'document';
    mediaBase64: string;
    mediaMime?: string;
    caption?: string;
    fileName?: string;
  }
): Promise<{ analysis: string; kind: 'vision' | 'audio' | 'document'; installedEngine?: boolean }> {
  const { mediaType, mediaBase64, mediaMime, caption, fileName } = params;

  if (mediaType === 'audio') {
    if (deps.hasGeminiApiKey?.() && deps.transcribeAudioWithGemini) {
      try {
        const transcript = await deps.transcribeAudioWithGemini(
          mediaBase64,
          mediaMime || 'audio/ogg'
        );
        if (transcript) {
          return { analysis: transcript, kind: 'audio', installedEngine: true };
        }
      } catch {
        // fallback to host Whisper below
      }
    }
    const tr = await transcribeAudioOnHost(
      deps as ConnectorHostDeps,
      hostUrl,
      hostToken,
      mediaBase64,
      mediaMime || 'audio/ogg'
    );
    return {
      analysis: tr.transcript,
      kind: 'audio',
      installedEngine: tr.installedEngine,
    };
  }

  if (mediaType === 'image') {
    if (deps.hasGeminiApiKey?.() && deps.analyzeMediaWithGemini) {
      try {
        const gRes = await deps.analyzeMediaWithGemini(
          mediaBase64,
          mediaMime || 'image/jpeg',
          'image',
          caption,
          fileName
        );
        if (gRes) return { analysis: gRes, kind: 'vision' };
      } catch {
        // fallback to NVIDIA Vision below
      }
    }
    if (nvidiaApiKey) {
      const nvRes = await analyzeImageWithNvidia(
        deps as ConnectorHostDeps,
        nvidiaApiKey,
        mediaBase64,
        mediaMime || 'image/jpeg',
        caption
      );
      return { analysis: nvRes, kind: 'vision' };
    }
    throw new Error('Nenhuma chave Gemini ou NVIDIA configurada para analisar imagem.');
  }

  if (mediaType === 'video' || mediaType === 'document') {
    if (mediaType === 'document' && mediaMime && /^(text\/|application\/(json|csv|xml))/.test(mediaMime)) {
      const decoded = Buffer.from(mediaBase64, 'base64').toString('utf8').slice(0, 6000).trim();
      if (decoded && !deps.hasGeminiApiKey?.()) {
        return { analysis: decoded, kind: 'document' };
      }
    }
    if (deps.hasGeminiApiKey?.() && deps.analyzeMediaWithGemini) {
      const gRes = await deps.analyzeMediaWithGemini(
        mediaBase64,
        mediaMime || (mediaType === 'video' ? 'video/mp4' : 'application/pdf'),
        mediaType,
        caption,
        fileName
      );
      if (gRes) {
        return {
          analysis: gRes,
          kind: mediaType === 'video' ? 'vision' : 'document',
        };
      }
    }
    throw new Error(
      `Análise automática de ${mediaType === 'video' ? 'vídeo' : 'documento'} requer GEMINI_API_KEY ativa no servidor.`
    );
  }

  throw new Error('Tipo de mídia não suportado.');
}

async function enrichMessagesMedia(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint' | 'callNvidiaChat' | 'stripThinkTags'> &
    Partial<
      Pick<
        ConnectorHostDeps,
        'hasGeminiApiKey' | 'transcribeAudioWithGemini' | 'analyzeMediaWithGemini'
      >
    >,
  hostUrl: string,
  hostToken: string,
  nvidiaApiKey: string,
  store: ConnectorsStateStore,
  messages: ConnectorMessage[],
  maxNewToAnalyze = 3
): Promise<void> {
  // 1. Apply already cached analyses first
  for (const m of messages) {
    if (!m.mediaAnalysis && m.externalId) {
      const cached = store.mediaAnalysisCache.get(m.externalId);
      if (cached) m.mediaAnalysis = cached;
    }
  }
  if (maxNewToAnalyze <= 0) return;

  let analyzedNow = 0;
  for (const m of messages) {
    if (analyzedNow >= maxNewToAnalyze) break;
    if (m.fromMe || !m.externalId || !m.mediaBase64) continue;
    if (m.mediaAnalysis) continue;
    if (
      m.mediaType !== 'image' &&
      m.mediaType !== 'audio' &&
      m.mediaType !== 'video' &&
      m.mediaType !== 'document'
    ) {
      continue;
    }
    analyzedNow += 1;
    try {
      const res = await analyzeSingleMediaContent(deps, hostUrl, hostToken, nvidiaApiKey, {
        mediaType: m.mediaType,
        mediaBase64: m.mediaBase64,
        mediaMime: m.mediaMime,
        caption: m.body,
        fileName: m.mediaFileName,
      });
      if (res.analysis) {
        const prefix =
          m.mediaType === 'audio'
            ? '[Áudio transcrito]: '
            : m.mediaType === 'image'
              ? '[Imagem analisada]: '
              : m.mediaType === 'video'
                ? '[Vídeo analisado]: '
                : `[Documento${m.mediaFileName ? ` (${m.mediaFileName})` : ''}]: `;
        const fullText = `${prefix}${res.analysis}`;
        m.mediaAnalysis = fullText;
        store.mediaAnalysisCache.set(m.externalId, fullText);
        if (store.mediaAnalysisCache.size > 400) {
          const oldestKey = store.mediaAnalysisCache.keys().next().value;
          if (oldestKey) store.mediaAnalysisCache.delete(oldestKey);
        }
      }
    } catch {
      // Do not block flow if one media fails to analyze
    }
  }
}

function pushRealtimeEvent(
  store: ConnectorsStateStore,
  sessionId: string | undefined,
  event: WhatsAppRealtimeEvent
): void {
  const dup = store.realtimeEvents.some(
    (e) =>
      e.type === event.type &&
      e.externalId === event.externalId &&
      (event.type !== 'auto_reply_error' || e.error === event.error)
  );
  if (dup) return;
  store.realtimeEvents.unshift(event);
  if (store.realtimeEvents.length > 40) {
    store.realtimeEvents.length = 40;
  }
  globalRealtimeEventCb?.(sessionId, event);
}

const CONTACT_ROLE_WORDS = new Set([
  'tecnico',
  'dr',
  'dra',
  'sr',
  'sra',
  'prof',
  'tio',
  'tia',
  'primo',
  'prima',
  'amigo',
  'chefe',
  'seu',
  'dona',
  'irma',
  'irmao',
  'contato',
]);


function matchesWhatsAppContactFilter(
  ruleOrFilter: WhatsAppAutoRule | string,
  msg: ConnectorMessage,
  androidPhoneMap?: Map<string, string>
): boolean {
  const ruleObj =
    typeof ruleOrFilter === 'string'
      ? ({ contactFilter: ruleOrFilter } as Partial<WhatsAppAutoRule>)
      : ruleOrFilter;
  const filterRaw = String(ruleObj.contactFilter || '').trim();
  const isWildcard = isWildcardContactFilter(filterRaw);
  const resolvedPhone = isWildcard ? '' : String(ruleObj.resolvedPhone || '').replace(/\D/g, '');
  const resolvedJid = isWildcard ? '' : String(ruleObj.resolvedJid || '').trim().toLowerCase();

  if (isWildcard) {
    // Catch-all rules reply to all direct/private chats and skip groups by default to avoid spam
    return !msg.isGroup;
  }

  const msgThread = String(msg.threadId || '').trim().toLowerCase();
  const msgAddr = String(msg.senderAddress || '').trim().toLowerCase();
  const addrDigits = [msg.senderAddress, msg.threadId].filter(Boolean).join(' ').replace(/\D/g, '');

  // 1. Exact JID / phone match (works even when WhatsApp shows pushName or @lid alias)
  if (resolvedJid && !resolvedJid.endsWith('@g.us')) {
    if (msgThread === resolvedJid || msgAddr === resolvedJid) return true;
  }
  if (resolvedPhone.length >= 8 && addrDigits.length >= 8) {
    const tail = resolvedPhone.slice(-8);
    if (addrDigits.endsWith(tail) || addrDigits.includes(tail)) return true;
  }

  // Group guard for person-specific rules
  const filterNorm = normalizeWhatsAppMatchText(filterRaw);
  if (
    msg.isGroup &&
    !filterRaw.includes('@g.us') &&
    !resolvedJid.endsWith('@g.us') &&
    !filterNorm.includes('grupo') &&
    (!filterNorm || !normalizeWhatsAppMatchText(msg.groupSubject || '').includes(filterNorm))
  ) {
    return false;
  }

  const androidAlias =
    androidPhoneMap && addrDigits.length >= 8 ? androidPhoneMap.get(addrDigits.slice(-8)) || '' : '';

  const haystack = normalizeWhatsAppMatchText(
    [msg.sender, msg.chatName, msg.groupSubject, msg.senderAddress, msg.threadId, androidAlias]
      .filter(Boolean)
      .join(' ')
  );
  const filterDigits = filterRaw.replace(/\D/g, '');

  if (filterNorm && haystack.includes(filterNorm)) return true;
  if (filterDigits.length >= 6 && addrDigits.includes(filterDigits)) return true;

  const stopWords = new Set(['de', 'da', 'do', 'dos', 'das', 'para', 'com', 'no', 'na']);
  const tokens = filterNorm
    .split(' ')
    .filter((t) => t.length >= 2 && !stopWords.has(t));
  if (tokens.length > 0 && tokens.every((tk) => haystack.includes(tk))) {
    return true;
  }

  // Smart relaxation: if user wrote "tecnico ronaldo" and WhatsApp only exposed pushName "Ronaldo"
  // while phonebook wasn't resolved to another number yet, match strong core name token
  if (!resolvedPhone && tokens.length >= 2) {
    const coreTokens = tokens.filter((tk) => !CONTACT_ROLE_WORDS.has(tk) && tk.length >= 3);
    if (coreTokens.length > 0 && coreTokens.every((tk) => haystack.includes(tk))) {
      return true;
    }
  }
  return false;
}

async function generateAutoReplyWithFallback(
  deps: Pick<ConnectorHostDeps, 'callNvidiaChat' | 'stripThinkTags'> &
    Partial<
      Pick<
        ConnectorHostDeps,
        'hasGeminiApiKey' | 'generateGeminiTextReply' | 'generateGeminiMultimodalReply'
      >
    >,
  nvidiaApiKey: string,
  store: ConnectorsStateStore,
  systemPrompt: string,
  userPrompt: string,
  media?: { base64: string; mimeType: string }
): Promise<{ reply: string; modelUsed: string; errors: string[] }> {
  const errors: string[] = [];

  // If the incoming message carries raw visual/audio/document media, try Gemini multimodal first
  // so the AI literally sees the image / hears the audio / reads the PDF while crafting the reply!
  if (media?.base64 && deps.hasGeminiApiKey?.() && deps.generateGeminiMultimodalReply) {
    try {
      const mmReply = deps.stripThinkTags(
        await deps.generateGeminiMultimodalReply(systemPrompt, userPrompt, media)
      ).trim();
      if (mmReply) {
        return { reply: mmReply, modelUsed: 'gemini-4-hydrogen (multimodal)', errors };
      }
      errors.push('gemini-4-hydrogen (multimodal): resposta vazia');
    } catch (err) {
      errors.push(`gemini-4-hydrogen (multimodal): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const preferred = String(store.preferredModel || '').trim();
  const isGambiarraSelected = preferred.startsWith('gambiarra::');
  if (isGambiarraSelected || (!nvidiaApiKey && !deps.hasGeminiApiKey?.())) {
    const targetModel = isGambiarraSelected
      ? preferred
      : `gambiarra::${String(process.env.GAMBIARRA_DEFAULT_MODEL || 'opencode/deepseek-v4.1-flash-free').trim()}`;
    try {
      const completion = await deps.callNvidiaChat(
        '',
        targetModel,
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        false,
        0.15,
        900
      );
      const choices = completion.choices as Array<{ message?: { content?: string } }> | undefined;
      const reply = deps.stripThinkTags(String(choices?.[0]?.message?.content || '')).trim();
      if (reply) {
        return { reply, modelUsed: String(completion._actualModel || targetModel), errors };
      }
      errors.push(`${targetModel}: resposta vazia`);
    } catch (err) {
      errors.push(`${targetModel}: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { reply: '', modelUsed: '', errors };
  }

  const candidateModels = Array.from(
    new Set(
      [
        preferred,
        'nvidia/nemotron-3.5-lightning-30b-a3b',
        'nvidia/nemotron-3.5-bolt-e4b',
        'minimaxai/minimax-m3.1-flash',
        'qwen/qwen3.5-397b-a17b',
        'mistralai/mistral-large-4',
        'qwen/qwen3-coder-480b',
        'poolside/laguna-xs-2.1',
        'moonshotai/kimi-k3.1-pro',
      ].filter(Boolean)
    )
  );

  if (nvidiaApiKey) {
    for (const model of candidateModels) {
      try {
        const completion = await deps.callNvidiaChat(
          nvidiaApiKey,
          model,
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          false,
          0.15,
          900
        );
        const choices = completion.choices as Array<{ message?: { content?: string } }> | undefined;
        const reply = deps.stripThinkTags(String(choices?.[0]?.message?.content || '')).trim();
        if (reply) {
          return { reply, modelUsed: model, errors };
        }
        errors.push(`${model}: resposta vazia`);
      } catch (err) {
        errors.push(`${model}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } else {
    errors.push('NVIDIA_API_KEY ausente');
  }

  if (deps.hasGeminiApiKey?.() && deps.generateGeminiTextReply) {
    try {
      const geminiReply = deps.stripThinkTags(
        await deps.generateGeminiTextReply(systemPrompt, userPrompt)
      ).trim();
      if (geminiReply) {
        return { reply: geminiReply, modelUsed: 'gemini-4-hydrogen', errors };
      }
      errors.push('gemini-4-hydrogen: resposta vazia');
    } catch (err) {
      errors.push(`gemini-4-hydrogen: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { reply: '', modelUsed: '', errors };
}

async function runWhatsAppAutoRules(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint' | 'callNvidiaChat' | 'stripThinkTags'> &
    Partial<
      Pick<
        ConnectorHostDeps,
        | 'hasGeminiApiKey'
        | 'generateGeminiTextReply'
        | 'generateGeminiMultimodalReply'
        | 'transcribeAudioWithGemini'
        | 'analyzeMediaWithGemini'
        | 'loadProjectMemory'
      >
    >,
  hostUrl: string,
  hostToken: string,
  nvidiaApiKey: string,
  store: ConnectorsStateStore,
  messages: ConnectorMessage[],
  sessionId?: string
): Promise<Array<{ sender: string; reply: string; ruleName?: string }>> {
  if (store.whatsappApprovalMode !== 'auto_rules' || !hostUrl) return [];
  const activeRules = store.whatsappRules.filter((r) => r.enabled);
  if (activeRules.length === 0) return [];
  // Gambiarra runs locally or via the connected Windows host without requiring external API keys.
  const canUseGambiarra = Boolean(
    String(store.preferredModel || '').startsWith('gambiarra::') || (!nvidiaApiKey && !deps.hasGeminiApiKey?.())
  );
  if (!canUseGambiarra && !nvidiaApiKey && !deps.hasGeminiApiKey?.()) {
    const errMsg = 'Nenhum modelo ou provedor de IA disponível para responder automaticamente.';
    store.lastAutoReplyError = errMsg;
    return [];
  }
  if (store.autoReplyInFlight) return [];
  if (Date.now() - store.lastAutoReplyAt < 1200) return [];

  store.autoReplyInFlight = true;
  const sentNow: Array<{ sender: string; reply: string; ruleName?: string }> = [];
  try {
    const [androidContacts, userTz, projectMemory] = await Promise.all([
      queryAndroidPhonebookContacts(deps as ConnectorHostDeps, hostUrl, hostToken).catch(() => []),
      resolveUserTimezone(deps, hostUrl, hostToken, store),
      deps.loadProjectMemory ? deps.loadProjectMemory(hostUrl, hostToken, sessionId).catch(() => null) : Promise.resolve(null),
    ]);
    const androidPhoneMap = new Map<string, string>();
    for (const ac of androidContacts) {
      if (ac.digits.length >= 8 && ac.name) {
        androidPhoneMap.set(ac.digits.slice(-8), ac.name);
      }
    }

    // Track per-thread message ordering & latest outgoing timestamp (immune to small clock skew)
    const messagesByThread = new Map<string, ConnectorMessage[]>();
    const latestFromMeByThread = new Map<string, number>();
    for (const m of messages) {
      const tid = m.threadId || m.senderAddress || '';
      if (!tid) continue;
      const list = messagesByThread.get(tid) || [];
      list.push(m);
      messagesByThread.set(tid, list);
      if (m.fromMe) {
        const ts = Number(m.timestamp || 0);
        if (ts > (latestFromMeByThread.get(tid) || 0)) {
          latestFromMeByThread.set(tid, ts);
        }
      }
    }

    const nowMs = Date.now();
    // Pick incoming messages not yet auto-replied and not already answered by a newer outgoing message
    const candidates = [...messages]
      .filter((msg) => {
        if (msg.fromMe || !msg.externalId) return false;
        if (store.autoRepliedIds.has(msg.externalId)) return false;

        const tid = msg.threadId || msg.senderAddress || '';
        const threadList = messagesByThread.get(tid) || [];
        // Thread messages are sorted newest-first; if the newest message is fromMe, we already replied!
        const firstFromMeIdx = threadList.findIndex((x) => x.fromMe);
        const msgIdx = threadList.findIndex((x) => x.externalId === msg.externalId);
        const appearsBeforeLatestOut =
          firstFromMeIdx === -1 || (msgIdx !== -1 && msgIdx < firstFromMeIdx);

        const msgTime = Number(msg.receivedAt || msg.timestamp || 0);
        const lastOut = latestFromMeByThread.get(tid) || 0;
        const isRecent = nowMs - msgTime < 45 * 60_000;
        const newerThanOutWithSkew = msgTime + 25_000 >= lastOut;

        if (!appearsBeforeLatestOut && !msg.unread) return false;
        return Boolean(msg.unread || (isRecent && newerThanOutWithSkew));
      })
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

    // Pre-analyze audio / image / video / document attachments for contact-matched candidates
    // so both keyword filtering and reply generation have complete understanding!
    const contactMatchedCandidates = candidates.filter((msg) =>
      activeRules.some((rule) => matchesWhatsAppContactFilter(rule, msg, androidPhoneMap))
    );
    await enrichMessagesMedia(
      deps,
      hostUrl,
      hostToken,
      nvidiaApiKey,
      store,
      contactMatchedCandidates,
      5
    );

    const officialClock = formatOfficialDateTime(userTz);

    for (const msg of candidates) {
      const matchedRule = activeRules.find((rule) => {
        if (!matchesWhatsAppContactFilter(rule, msg, androidPhoneMap)) return false;
        if (isWildcardKeywordFilter(rule.keywordFilter)) return true;
        const kwRaw = rule.keywordFilter.trim().toLowerCase();
        const kwNorm = normalizeWhatsAppMatchText(kwRaw);
        const searchableNorm = normalizeWhatsAppMatchText(
          [msg.body, msg.mediaAnalysis].filter(Boolean).join(' ')
        );
        const keywords = kwNorm
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean);
        return keywords.some((kw) => searchableNorm.includes(kw));
      });

      if (!matchedRule) continue;

      const tid = msg.threadId || msg.senderAddress || '';
      const resolvedLabel =
        (!isWildcardContactFilter(matchedRule.contactFilter) && matchedRule.resolvedName) ||
        androidPhoneMap.get(String(msg.senderAddress || tid).replace(/\D/g, '').slice(-8)) ||
        msg.sender;

      try {
        const recentThreadContext = messages
          .filter((m) => (m.threadId || m.senderAddress) === tid)
          .slice(0, 12)
          .reverse()
          .map((m) => {
            const who = m.fromMe ? 'Você' : resolvedLabel;
            const when = m.timestamp ? `[${formatDateTimeInTz(m.timestamp, userTz)}] ` : '';
            const quote = m.replyingTo ? ` [Em resp. a: "${safeSlice(m.replyingTo, 0, 80)}"]` : '';
            const mediaNote = m.mediaAnalysis
              ? ` | ${safeSlice(m.mediaAnalysis, 0, 320)}`
              : '';
            return `${when}${who}: ${safeSlice(m.body || '', 0, 320)}${quote}${mediaNote}`;
          })
          .join('\n');

        const matchingDossiers = findMatchingContactDossiers(
          `${resolvedLabel} ${msg.senderAddress || ''} ${tid}`,
          2
        );
        const dossierBlock =
          matchingDossiers.length > 0
            ? [
                'DOSSIÊ DE MEMÓRIA SOBRE ESTE CONTATO:',
                ...matchingDossiers.map(
                  (d) =>
                    `- ${d.displayName} (${d.roleOrRelation || 'contato'}): ${d.notes}${d.pendingItems ? ` | Pendências: ${d.pendingItems}` : ''}${d.preferredTone ? ` | Tom preferido: ${d.preferredTone}` : ''}`
                ),
              ].join('\n')
            : '';

        const unifiedAutoBlock = buildUnifiedMemoryPromptBlock({
          scope: 'auto_reply',
          queryHint: `${resolvedLabel} ${msg.body || ''} ${msg.mediaAnalysis || ''}`,
          includeContacts: false,
        });

        const sysInst = [
          'Você é a Assistente Pessoal Executiva do usuário respondendo em tempo real no WhatsApp pessoal dele — em primeira pessoa como o próprio usuário (ou seguindo fielmente a persona/instrução da regra ativa), com nível profissional, inteligente, cordial e extremamente preciso.',
          '',
          officialClock.timeBlock,
          '',
          unifiedAutoBlock,
          dossierBlock,
          'DIRETRIZES RÍGIDAS DE INTELIGÊNCIA & CONFIABILIDADE:',
          '1. NUNCA invente horários, datas, valores financeiros, endereços, prazos, status de pagamento ou confirmações que não estejam nos fatos fornecidos ou no RELÓGIO OFICIAL.',
          '2. Se perguntarem as horas, que dia é hoje ou quanto tempo falta, use EXCLUSIVAMENTE o RELÓGIO OFICIAL acima.',
          '3. Se a pessoa enviou ÁUDIO, FOTO/COMPROVANTE, VÍDEO ou DOCUMENTO, leia atentamente [CONTEÚDO DA MÍDIA] e/ou a mídia anexada para responder exatamente sobre o conteúdo real dela.',
          '4. Se não for possível ter 100% de certeza sobre uma informação pessoal/externa (ex: senha, confirmação de pagamento bancário não visível, agenda externa offline), responda de forma educada e transparente dizendo que vai confirmar e já retorna — JAMAIS fabrique uma resposta falsa.',
          '5. Escreva em Português do Brasil claro, natural, direto e pronto para envio (retorne APENAS o texto da mensagem de WhatsApp, sem marcadores extras).',
        ]
          .filter(Boolean)
          .join('\n');

        const usrPrompt = [
          `Regra aplicada: ${matchedRule.name}`,
          `Instrução específica da regra: ${matchedRule.instruction}`,
          projectMemory?.activeProjectName
            ? `Contexto do usuário/projeto ativo: ${projectMemory.activeProjectName}${projectMemory.projectGoal ? ` (${projectMemory.projectGoal})` : ''}`
            : '',
          `Contato: ${resolvedLabel} (${msg.senderAddress || tid})${msg.isGroup && msg.groupSubject ? ` [Grupo: ${msg.groupSubject}]` : ''}`,
          recentThreadContext ? `Histórico recente da conversa (${userTz}):\n${recentThreadContext}` : '',
          msg.replyingTo ? `Mensagem citada pela pessoa: "${msg.replyingTo}"` : '',
          `Nova mensagem recebida agora (${msg.timestamp ? formatDateTimeInTz(msg.timestamp, userTz) : officialClock.timeStr}): ${msg.body}`,
          msg.mediaType && msg.mediaType !== 'none'
            ? `Tipo de mídia recebida: ${msg.mediaType}${msg.mediaFileName ? ` (${msg.mediaFileName})` : ''}`
            : '',
          msg.mediaAnalysis ? `CONTEÚDO DA MÍDIA ANALISADA/TRANSCRITA:\n${msg.mediaAnalysis}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');

        const rawMediaForReply =
          msg.mediaBase64 &&
          (msg.mediaType === 'image' ||
            msg.mediaType === 'audio' ||
            msg.mediaType === 'video' ||
            msg.mediaType === 'document')
            ? {
                base64: msg.mediaBase64,
                mimeType:
                  msg.mediaMime ||
                  (msg.mediaType === 'audio'
                    ? 'audio/ogg'
                    : msg.mediaType === 'video'
                      ? 'video/mp4'
                      : msg.mediaType === 'document'
                        ? 'application/pdf'
                        : 'image/jpeg'),
              }
            : undefined;

        const gen = await generateAutoReplyWithFallback(
          deps,
          nvidiaApiKey,
          store,
          sysInst,
          usrPrompt,
          rawMediaForReply
        );
        const reply = gen.reply;
        if (!reply) {
          const errDetail = gen.errors.join(' | ') || 'Modelo retornou resposta vazia.';
          matchedRule.lastError = errDetail;
          store.lastAutoReplyError = errDetail;
          recordCriticalErrorAuto({
            sourceTab: 'connectors',
            toolName: 'whatsapp_auto_reply',
            rawError: errDetail,
            argsPreview: `contato=${resolvedLabel}`,
          });
          pushRealtimeEvent(store, sessionId, {
            id: `waevt-${crypto.randomBytes(4).toString('hex')}`,
            type: 'auto_reply_error',
            externalId: msg.externalId,
            threadId: tid,
            sender: resolvedLabel,
            preview: safeSlice(msg.mediaAnalysis || msg.body || '', 0, 140),
            ruleName: matchedRule.name,
            error: errDetail,
            timestamp: Date.now(),
          });
          continue;
        }

        const preferredTarget =
          (msg.senderAddress && msg.senderAddress.endsWith('@s.whatsapp.net') ? msg.senderAddress : '') ||
          (matchedRule.resolvedJid ? matchedRule.resolvedJid : '') ||
          (matchedRule.resolvedPhone ? `${matchedRule.resolvedPhone}@s.whatsapp.net` : '') ||
          msg.senderAddress ||
          msg.threadId;

        const sendRes = await callHostLocalBridge(
          deps as ConnectorHostDeps,
          hostUrl,
          hostToken,
          8781,
          '/send',
          'POST',
          {
            to: preferredTarget,
            text: reply,
          },
          18000
        );
        if (sendRes.ok) {
          store.autoRepliedIds.add(msg.externalId);
          store.seenIncomingIds.add(msg.externalId);
          store.lastAutoReplyAt = Date.now();
          store.lastAutoReplyError = undefined;
          matchedRule.lastTriggeredAt = Date.now();
          matchedRule.lastReplyPreview = safeSlice(reply, 0, 140);
          matchedRule.lastError = undefined;
          matchedRule.repliedCount = (matchedRule.repliedCount || 0) + 1;
          sentNow.push({ sender: resolvedLabel, reply, ruleName: matchedRule.name });
          archiveEpisodicTurn({
            tab: 'connectors',
            role: 'assistant',
            content: `[WhatsApp Auto-Reply p/ ${resolvedLabel}] Perguntou: "${safeSlice(msg.mediaAnalysis || msg.body || '', 0, 220)}" -> Respondi: "${reply}"`,
            toolsUsed: ['whatsapp_auto_reply'],
          });
          upsertContactDossier({
            channel: 'whatsapp',
            contactKey: preferredTarget || resolvedLabel,
            displayName: resolvedLabel,
            lastInteractionAt: Date.now(),
          });
          pushRealtimeEvent(store, sessionId, {
            id: `waevt-${crypto.randomBytes(4).toString('hex')}`,
            type: 'auto_replied',
            externalId: msg.externalId,
            threadId: tid,
            sender: resolvedLabel,
            preview: safeSlice(msg.mediaAnalysis || msg.body || '', 0, 140),
            replyText: safeSlice(reply, 0, 220),
            ruleName: matchedRule.name,
            timestamp: Date.now(),
          });
          await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
          if (sentNow.length >= 3) break;
        } else {
          const sendErr = String(sendRes.data.error || `HTTP ${sendRes.status} ao enviar pela bridge`);
          matchedRule.lastError = sendErr;
          store.lastAutoReplyError = sendErr;
          pushRealtimeEvent(store, sessionId, {
            id: `waevt-${crypto.randomBytes(4).toString('hex')}`,
            type: 'auto_reply_error',
            externalId: msg.externalId,
            threadId: tid,
            sender: resolvedLabel,
            preview: safeSlice(msg.mediaAnalysis || msg.body || '', 0, 140),
            ruleName: matchedRule.name,
            error: sendErr,
            timestamp: Date.now(),
          });
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        matchedRule.lastError = errMsg;
        store.lastAutoReplyError = errMsg;
        pushRealtimeEvent(store, sessionId, {
          id: `waevt-${crypto.randomBytes(4).toString('hex')}`,
          type: 'auto_reply_error',
          externalId: msg.externalId,
          threadId: tid,
          sender: resolvedLabel,
          preview: safeSlice(msg.mediaAnalysis || msg.body || '', 0, 140),
          ruleName: matchedRule.name,
          error: errMsg,
          timestamp: Date.now(),
        });
      }
    }
  } finally {
    store.autoReplyInFlight = false;
  }
  return sentNow;
}

async function resolveRulesContactBindings(
  deps: ConnectorHostDeps,
  hostUrl: string,
  hostToken: string,
  rules: WhatsAppAutoRule[]
): Promise<boolean> {
  if (!hostUrl) return false;
  let changed = false;
  for (const rule of rules) {
    const cf = String(rule.contactFilter || '').trim();
    if (isWildcardContactFilter(cf)) {
      const sanitized = sanitizeWhatsAppRule(rule);
      if (
        sanitized.contactFilter !== rule.contactFilter ||
        sanitized.keywordFilter !== rule.keywordFilter ||
        sanitized.resolvedName !== rule.resolvedName ||
        sanitized.resolvedPhone !== rule.resolvedPhone ||
        sanitized.resolvedJid !== rule.resolvedJid
      ) {
        Object.assign(rule, sanitized);
        changed = true;
      }
      continue;
    }
    if (rule.resolvedPhone && rule.resolvedJid) continue;
    try {
      const resolved = await resolveWhatsAppContactTarget(deps, hostUrl, hostToken, cf);
      if (resolved.digits) {
        rule.resolvedName = resolved.resolvedName || rule.resolvedName || cf;
        rule.resolvedPhone = resolved.digits;
        rule.resolvedJid = resolved.jid || `${resolved.digits}@s.whatsapp.net`;
        changed = true;
      }
    } catch {
      // ignore offline bridge during resolution
    }
  }
  return changed;
}

async function pollSessionWhatsAppRealtime(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint' | 'callNvidiaChat' | 'stripThinkTags'> &
    Partial<
      Pick<
        ConnectorHostDeps,
        | 'hasGeminiApiKey'
        | 'generateGeminiTextReply'
        | 'generateGeminiMultimodalReply'
        | 'transcribeAudioWithGemini'
        | 'analyzeMediaWithGemini'
        | 'loadProjectMemory'
      >
    >,
  params: {
    sessionId?: string;
    hostUrl: string;
    hostToken: string;
    nvidiaApiKey: string;
    force?: boolean;
  }
): Promise<{
  incomingCount: number;
  messageCount: number;
  autoReplied: Array<{ sender: string; reply: string; ruleName?: string }>;
  error?: string;
}> {
  const { sessionId, hostUrl, hostToken, nvidiaApiKey, force } = params;
  const store = getConnectorsStore(sessionId);
  if (!hostUrl) return { incomingCount: 0, messageCount: 0, autoReplied: [], error: 'Host offline' };
  if (!force && Date.now() < store.lastWatcherBackoffUntil) {
    return { incomingCount: 0, messageCount: 0, autoReplied: [] };
  }

  if (!store.hydratedFromHost) {
    await hydrateConnectorsConfigFromHost(deps, hostUrl, hostToken, store);
  }

  const r = await callHostLocalBridge(
    deps as ConnectorHostDeps,
    hostUrl,
    hostToken,
    8781,
    '/messages?limit=35&includeFromMe=1',
    'GET',
    undefined,
    5500
  ).catch(() => ({ ok: false, status: 0, data: {} as Record<string, unknown> }));

  if (!r.ok) {
    store.lastWatcherBackoffUntil = Date.now() + 20_000;
    const bridgeErr = String(r.data.error || 'Bridge WhatsApp offline no A30');
    return { incomingCount: 0, messageCount: 0, autoReplied: [], error: bridgeErr };
  }

  store.lastWatcherCheckAt = Date.now();
  const messages = Array.isArray(r.data.messages) ? (r.data.messages as ConnectorMessage[]) : [];
  let incomingCount = 0;

  // Apply cached media transcriptions/analyses & enrich up to 2 newly arrived media messages
  const newlyIncoming: ConnectorMessage[] = [];
  if (!store.watcherInitialized) {
    for (const m of messages) {
      if (!m.fromMe && m.externalId) {
        store.seenIncomingIds.add(m.externalId);
      }
    }
    store.watcherInitialized = true;
  } else {
    for (const m of messages) {
      if (m.fromMe || !m.externalId) continue;
      if (!store.seenIncomingIds.has(m.externalId)) {
        store.seenIncomingIds.add(m.externalId);
        incomingCount += 1;
        newlyIncoming.push(m);
      }
    }
  }

  await enrichMessagesMedia(
    deps,
    hostUrl,
    hostToken,
    nvidiaApiKey,
    store,
    newlyIncoming.length > 0 ? newlyIncoming : messages,
    newlyIncoming.length > 0 ? 3 : 0
  );

  for (const m of newlyIncoming) {
    pushRealtimeEvent(store, sessionId, {
      id: `waevt-${crypto.randomBytes(4).toString('hex')}`,
      type: 'incoming',
      externalId: m.externalId,
      threadId: m.threadId || m.senderAddress || '',
      sender: m.sender,
      preview: safeSlice(m.mediaAnalysis || m.body || m.preview || '', 0, 140),
      timestamp: m.receivedAt || m.timestamp || Date.now(),
    });
  }

  if (store.whatsappRules.some((rl) => rl.enabled && rl.contactFilter.trim() !== '*' && !rl.resolvedPhone)) {
    const updated = await resolveRulesContactBindings(deps as ConnectorHostDeps, hostUrl, hostToken, store.whatsappRules);
    if (updated) {
      await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
    }
  }

  const autoReplied = await runWhatsAppAutoRules(
    deps,
    hostUrl,
    hostToken,
    nvidiaApiKey,
    store,
    messages,
    sessionId
  );
  return { incomingCount, messageCount: messages.length, autoReplied, error: store.lastAutoReplyError };
}

async function manageWhatsAppAutoRuleAction(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint'> &
    Partial<
      Pick<
        ConnectorHostDeps,
        | 'callNvidiaChat'
        | 'stripThinkTags'
        | 'hasGeminiApiKey'
        | 'generateGeminiTextReply'
        | 'generateGeminiMultimodalReply'
        | 'transcribeAudioWithGemini'
        | 'analyzeMediaWithGemini'
      >
    >,
  params: {
    sessionId?: string;
    hostUrl: string;
    hostToken: string;
    nvidiaApiKey?: string;
    args: Record<string, unknown>;
  }
): Promise<string> {
  const { sessionId, hostUrl, hostToken, nvidiaApiKey, args } = params;
  const store = getConnectorsStore(sessionId);
  registerConnectorSessionContext({ sessionId, hostUrl, hostToken, nvidiaApiKey });
  if (hostUrl && !store.hydratedFromHost) {
    await hydrateConnectorsConfigFromHost(deps, hostUrl, hostToken, store);
  }

  const acao = String(args.acao || 'criar_ou_atualizar').trim();

  if (acao === 'listar') {
    return JSON.stringify({
      ok: true,
      approvalMode: store.whatsappApprovalMode,
      activeRulesCount: store.whatsappRules.filter((r) => r.enabled).length,
      rules: store.whatsappRules,
      lastAutoReplyError: store.lastAutoReplyError,
      recentRealtimeEvents: store.realtimeEvents.slice(0, 10),
    });
  }

  if (acao === 'definir_modo') {
    const modo = args.modo === 'approval' ? 'approval' : 'auto_rules';
    store.whatsappApprovalMode = modo;
    await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
    let autoRepliedNow: Array<{ sender: string; reply: string; ruleName?: string }> = [];
    if (modo === 'auto_rules' && hostUrl && deps.callNvidiaChat && deps.stripThinkTags) {
      const pollRes = await pollSessionWhatsAppRealtime(
        {
          callHostEndpoint: deps.callHostEndpoint,
          callNvidiaChat: deps.callNvidiaChat,
          stripThinkTags: deps.stripThinkTags,
          hasGeminiApiKey: deps.hasGeminiApiKey,
          generateGeminiTextReply: deps.generateGeminiTextReply,
          generateGeminiMultimodalReply: deps.generateGeminiMultimodalReply,
          transcribeAudioWithGemini: deps.transcribeAudioWithGemini,
          analyzeMediaWithGemini: deps.analyzeMediaWithGemini,
        },
        { sessionId, hostUrl, hostToken, nvidiaApiKey: nvidiaApiKey || '', force: true }
      );
      autoRepliedNow = pollRes.autoReplied;
    }
    return JSON.stringify({
      ok: true,
      approvalMode: store.whatsappApprovalMode,
      activeRulesCount: store.whatsappRules.filter((r) => r.enabled).length,
      autoRepliedNow,
    });
  }

  if (acao === 'remover') {
    const ruleId = String(args.ruleId || '').trim();
    const matchText = normalizeWhatsAppMatchText(String(args.contato || args.nomeRegra || ''));
    const before = store.whatsappRules.length;
    store.whatsappRules = store.whatsappRules.filter((r) => {
      if (ruleId && r.id === ruleId) return false;
      if (matchText) {
        const nameNorm = normalizeWhatsAppMatchText(r.name);
        const contactNorm = normalizeWhatsAppMatchText(r.contactFilter);
        if (nameNorm === matchText || contactNorm === matchText || contactNorm.includes(matchText)) {
          return false;
        }
      }
      return true;
    });
    await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
    return JSON.stringify({
      ok: true,
      removedCount: before - store.whatsappRules.length,
      approvalMode: store.whatsappApprovalMode,
      rules: store.whatsappRules,
    });
  }

  if (acao === 'ativar_desativar') {
    const ruleId = String(args.ruleId || '').trim();
    const matchText = normalizeWhatsAppMatchText(String(args.contato || args.nomeRegra || ''));
    const ativa = args.ativa !== false;
    let updatedRule: WhatsAppAutoRule | null = null;
    for (const r of store.whatsappRules) {
      const nameNorm = normalizeWhatsAppMatchText(r.name);
      const contactNorm = normalizeWhatsAppMatchText(r.contactFilter);
      if (
        (ruleId && r.id === ruleId) ||
        (matchText && (nameNorm.includes(matchText) || contactNorm.includes(matchText)))
      ) {
        r.enabled = ativa;
        updatedRule = r;
      }
    }
    if (!updatedRule) {
      return JSON.stringify({ ok: false, error: 'Regra não encontrada para ativar/desativar.', rules: store.whatsappRules });
    }
    if (ativa && args.ativarModoAutomatico !== false) {
      store.whatsappApprovalMode = 'auto_rules';
    }
    await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
    let autoRepliedNow: Array<{ sender: string; reply: string; ruleName?: string }> = [];
    if (ativa && store.whatsappApprovalMode === 'auto_rules' && hostUrl && deps.callNvidiaChat && deps.stripThinkTags) {
      const pollRes = await pollSessionWhatsAppRealtime(
        {
          callHostEndpoint: deps.callHostEndpoint,
          callNvidiaChat: deps.callNvidiaChat,
          stripThinkTags: deps.stripThinkTags,
          hasGeminiApiKey: deps.hasGeminiApiKey,
          generateGeminiTextReply: deps.generateGeminiTextReply,
          generateGeminiMultimodalReply: deps.generateGeminiMultimodalReply,
          transcribeAudioWithGemini: deps.transcribeAudioWithGemini,
          analyzeMediaWithGemini: deps.analyzeMediaWithGemini,
        },
        { sessionId, hostUrl, hostToken, nvidiaApiKey: nvidiaApiKey || '', force: true }
      );
      autoRepliedNow = pollRes.autoReplied;
    }
    return JSON.stringify({
      ok: true,
      updatedRule,
      approvalMode: store.whatsappApprovalMode,
      autoRepliedNow,
      rules: store.whatsappRules,
    });
  }

  // Default: criar_ou_atualizar
  const rawContact = String(args.contato || args.contactFilter || args.destinatario || '*').trim() || '*';
  const keywordFilter = String(args.palavrasChave || args.keywordFilter || '').trim();
  const instruction =
    String(args.instrucao || args.instruction || '').trim() ||
    'Responda de forma natural, educada e direta em português como o próprio usuário, respondendo ao que o contato perguntar ou solicitar.';

  let resolvedContactFilter = rawContact;
  let resolvedInfo: { resolvedName?: string; digits?: string; jid?: string; source?: string } | undefined;

  if (hostUrl && rawContact !== '*') {
    try {
      const fullDeps = { callHostEndpoint: deps.callHostEndpoint } as ConnectorHostDeps;
      const resolved = await resolveWhatsAppContactTarget(fullDeps, hostUrl, hostToken, rawContact);
      if (resolved.source !== 'unresolved' && resolved.resolvedName) {
        resolvedContactFilter = resolved.resolvedName;
        resolvedInfo = {
          resolvedName: resolved.resolvedName,
          digits: resolved.digits,
          jid: resolved.jid || (resolved.digits ? `${resolved.digits}@s.whatsapp.net` : undefined),
          source: resolved.source,
        };
      }
    } catch {
      // keep rawContact if bridge is offline
    }
  }

  const ruleName =
    String(args.nomeRegra || '').trim() ||
    (resolvedContactFilter === '*' ? 'Resposta Automática Geral' : `Auto-resposta: ${resolvedContactFilter}`);

  const targetTokens = normalizeWhatsAppMatchText(resolvedContactFilter)
    .split(' ')
    .filter((t) => t.length >= 2);
  const rawTokens = normalizeWhatsAppMatchText(rawContact)
    .split(' ')
    .filter((t) => t.length >= 2);

  const existing = store.whatsappRules.find((r) => {
    if (args.ruleId && r.id === String(args.ruleId)) return true;
    if (resolvedContactFilter === '*' && r.contactFilter.trim() === '*') return true;
    if (resolvedInfo?.digits && r.resolvedPhone && r.resolvedPhone.endsWith(resolvedInfo.digits.slice(-8))) {
      return true;
    }
    const normExisting = normalizeWhatsAppMatchText(r.contactFilter);
    if (!normExisting || normExisting === '*') return false;
    if (targetTokens.length > 0 && targetTokens.every((tk) => normExisting.includes(tk))) return true;
    if (rawTokens.length > 0 && rawTokens.every((tk) => normExisting.includes(tk))) return true;
    return false;
  });

  let savedRule: WhatsAppAutoRule;
  if (existing) {
    existing.name = ruleName;
    existing.enabled = true;
    existing.contactFilter = resolvedContactFilter;
    existing.keywordFilter = keywordFilter;
    existing.instruction = instruction;
    if (resolvedInfo?.resolvedName) existing.resolvedName = resolvedInfo.resolvedName;
    if (resolvedInfo?.digits) existing.resolvedPhone = resolvedInfo.digits;
    if (resolvedInfo?.jid) existing.resolvedJid = resolvedInfo.jid;
    savedRule = existing;
  } else {
    savedRule = {
      id: `rule-${crypto.randomBytes(3).toString('hex')}`,
      name: ruleName,
      enabled: true,
      contactFilter: resolvedContactFilter,
      keywordFilter,
      instruction,
      ...(resolvedInfo?.resolvedName ? { resolvedName: resolvedInfo.resolvedName } : {}),
      ...(resolvedInfo?.digits ? { resolvedPhone: resolvedInfo.digits } : {}),
      ...(resolvedInfo?.jid ? { resolvedJid: resolvedInfo.jid } : {}),
      repliedCount: 0,
    };
    store.whatsappRules.unshift(savedRule);
  }

  if (args.ativarModoAutomatico !== false) {
    store.whatsappApprovalMode = 'auto_rules';
  }

  await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);

  let autoRepliedNow: Array<{ sender: string; reply: string; ruleName?: string }> = [];
  if (
    args.responderPendenteAgora !== false &&
    store.whatsappApprovalMode === 'auto_rules' &&
    hostUrl &&
    deps.callNvidiaChat &&
    deps.stripThinkTags
  ) {
    const pollRes = await pollSessionWhatsAppRealtime(
      {
        callHostEndpoint: deps.callHostEndpoint,
        callNvidiaChat: deps.callNvidiaChat,
        stripThinkTags: deps.stripThinkTags,
        hasGeminiApiKey: deps.hasGeminiApiKey,
        generateGeminiTextReply: deps.generateGeminiTextReply,
        generateGeminiMultimodalReply: deps.generateGeminiMultimodalReply,
        transcribeAudioWithGemini: deps.transcribeAudioWithGemini,
        analyzeMediaWithGemini: deps.analyzeMediaWithGemini,
      },
      { sessionId, hostUrl, hostToken, nvidiaApiKey: nvidiaApiKey || '', force: true }
    );
    autoRepliedNow = pollRes.autoReplied;
  }

  return JSON.stringify({
    ok: true,
    action: existing ? 'updated' : 'created',
    rule: savedRule,
    resolvedContact: resolvedInfo,
    approvalMode: store.whatsappApprovalMode,
    realtimeWatcherSeconds: 6,
    autoRepliedNow,
    lastAutoReplyError: store.lastAutoReplyError,
    rulesCount: store.whatsappRules.length,
  });
}

function startWhatsAppRealtimeWatcher(deps: ConnectorHostDeps): void {
  if (watcherStarted) return;
  watcherStarted = true;
  const timer = setInterval(async () => {
    try {
      const targets = new Map<
        string,
        { sessionId?: string; hostUrl: string; hostToken: string; nvidiaApiKey: string }
      >();

      if (deps.getActiveSessionTargets) {
        for (const t of deps.getActiveSessionTargets()) {
          if (t.hostUrl) {
            registerConnectorSessionContext(t);
            targets.set(t.sessionId, t);
          }
        }
      }
      for (const [sid, st] of sessionStores.entries()) {
        if (st.lastHostUrl && !targets.has(sid)) {
          targets.set(sid, {
            sessionId: sid,
            hostUrl: st.lastHostUrl,
            hostToken: st.lastHostToken || '',
            nvidiaApiKey: st.lastNvidiaApiKey || '',
          });
        }
      }
      if (defaultStore.lastHostUrl && targets.size === 0) {
        targets.set('__default__', {
          sessionId: undefined,
          hostUrl: defaultStore.lastHostUrl,
          hostToken: defaultStore.lastHostToken || '',
          nvidiaApiKey: defaultStore.lastNvidiaApiKey || '',
        });
      }

      for (const t of targets.values()) {
        await pollSessionWhatsAppRealtime(deps, t);
      }
    } catch {
      // keep background watcher alive
    }
  }, 6000);
  timer.unref?.();
}

export function registerConnectorRoutes(app: Express, deps: ConnectorHostDeps): void {
  globalRealtimeEventCb = deps.onRealtimeEvent;
  startWhatsAppRealtimeWatcher(deps);

  // Overview & persisted config
  app.get('/api/connectors/state', async (req, res) => {
    const { sessionId, hostUrl, hostToken, nvidiaApiKey } = deps.resolveSessionAndEffective(req);
    registerConnectorSessionContext({ sessionId, hostUrl, hostToken, nvidiaApiKey });
    const store = getConnectorsStore(sessionId);
    await hydrateConnectorsConfigFromHost(deps, hostUrl, hostToken, store);
    res.json({
      whatsappApprovalMode: store.whatsappApprovalMode,
      whatsappRules: store.whatsappRules,
      customConnectors: maskCustomConnectorsForClient(store.customConnectors),
      pendingApprovals: store.pendingApprovals,
      lastSummary: store.lastSummary,
    });
  });

  // ---------------- GOOGLE WORKSPACE (token kept in client memory only, forwarded per-request) ----------------
  app.get('/api/connectors/workspace/overview', async (req, res) => {
    const token = getGmailHeaderToken(req);
    if (!token) {
      res.status(401).json({ error: 'Conecte sua conta Google Workspace primeiro.' });
      return;
    }
    try {
      const overview = await fetchGoogleWorkspaceOverviewLive(token);
      res.json({ overview });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Falha ao consultar Google Workspace.',
      });
    }
  });

  app.post('/api/connectors/workspace/calendar/create', async (req, res) => {
    const token = getGmailHeaderToken(req);
    if (!token) {
      res.status(401).json({ error: 'Conecte sua conta Google Workspace primeiro.' });
      return;
    }
    const body = (req.body || {}) as {
      summary?: string;
      startIso?: string;
      endIso?: string;
      description?: string;
      location?: string;
    };
    if (!body.summary?.trim() || !body.startIso?.trim()) {
      res.status(400).json({ error: 'Título e data/hora do evento são obrigatórios.' });
      return;
    }
    try {
      const created = await createCalendarEventLive(token, {
        summary: body.summary,
        startIso: body.startIso,
        endIso: body.endIso,
        description: body.description,
        location: body.location,
      });
      res.json({ ok: true, event: created });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Falha ao criar evento no Google Calendar.',
      });
    }
  });

  app.post('/api/connectors/workspace/tasks/create', async (req, res) => {
    const token = getGmailHeaderToken(req);
    if (!token) {
      res.status(401).json({ error: 'Conecte sua conta Google Workspace primeiro.' });
      return;
    }
    const body = (req.body || {}) as { title?: string; notes?: string; dueIso?: string };
    if (!body.title?.trim()) {
      res.status(400).json({ error: 'Título da tarefa é obrigatório.' });
      return;
    }
    try {
      const created = await createGoogleTaskLive(token, {
        title: body.title,
        notes: body.notes,
        dueIso: body.dueIso,
      });
      res.json({ ok: true, task: created });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Falha ao criar tarefa no Google Tasks.',
      });
    }
  });

  app.get('/api/connectors/gmail/messages', async (req, res) => {
    const token = getGmailHeaderToken(req);
    if (!token) {
      res.status(401).json({ error: 'Conecte sua conta Google Gmail primeiro.' });
      return;
    }
    try {
      const messages = await fetchGmailMessagesLive(token, 15);
      res.json({ messages });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao ler Gmail.' });
    }
  });

  app.post('/api/connectors/gmail/send', async (req, res) => {
    const token = getGmailHeaderToken(req);
    if (!token) {
      res.status(401).json({ error: 'Conecte sua conta Google Gmail primeiro.' });
      return;
    }
    const body = (req.body || {}) as {
      to?: string;
      subject?: string;
      body?: string;
      threadId?: string;
      inReplyTo?: string;
      references?: string;
      approvalId?: string;
    };
    if (!body.to || !body.body) {
      res.status(400).json({ error: 'Destinatário e texto do e-mail são obrigatórios.' });
      return;
    }
    try {
      const result = await sendGmailMessageLive(token, {
        to: body.to,
        subject: body.subject || 'Re: Contato',
        body: body.body,
        threadId: body.threadId,
        inReplyTo: body.inReplyTo,
        references: body.references,
      });
      if (body.approvalId) {
        const { sessionId, hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
        const store = getConnectorsStore(sessionId);
        const item = store.pendingApprovals.find((a) => a.id === body.approvalId);
        if (item) {
          item.status = 'sent';
          item.draftText = body.body;
        }
        await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
      }
      res.json({ ok: true, id: result.id, threadId: result.threadId });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao enviar e-mail.' });
    }
  });

  // ---------------- WHATSAPP HOST BRIDGE ----------------
  app.get('/api/connectors/whatsapp/status', async (req, res) => {
    const { sessionId, hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    await hydrateConnectorsConfigFromHost(deps, hostUrl, hostToken, store);
    if (!hostUrl) {
      const offlineStatus: WhatsAppConnectorStatus = {
        bridgeInstalled: false,
        bridgeRunning: false,
        connected: false,
        state: 'stopped',
        approvalMode: store.whatsappApprovalMode,
        rules: store.whatsappRules,
        lastError: 'Celular hospedeiro offline.',
      };
      res.json(offlineStatus);
      return;
    }
    try {
      const bridgeRes = await callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/status', 'GET', undefined, 10000);
      if (bridgeRes.ok) {
        let liveLog: string | undefined;
        if (!bridgeRes.data.connected) {
          try {
            const logCmd = buildConnectorPythonCmd([
              'import os',
              'p = os.path.expanduser("~/agente_a30/bridges/whatsapp/bridge.log")',
              'if os.path.isfile(p):',
              '  lines = open(p, "r", encoding="utf-8", errors="ignore").read().splitlines()',
              '  print("\\n".join(lines[-30:]))',
            ].join('\n'));
            const logChk = await deps.callHostEndpoint(
              hostUrl,
              hostToken,
              '/executar',
              'POST',
              { comando: logCmd },
              5000
            );
            const txt = String(logChk.data.saida || '').trim();
            if (txt) liveLog = txt;
          } catch {
            // optional live log
          }
        }
        const bridgeVersion =
          typeof bridgeRes.data.bridgeVersion === 'string' ? bridgeRes.data.bridgeVersion : undefined;
        const bridgeOutdated =
          Boolean(bridgeRes.data.bridgeRunning || bridgeRes.data.connected) &&
          bridgeVersion !== CURRENT_WHATSAPP_BRIDGE_VERSION;
        res.json({
          ...bridgeRes.data,
          ...(liveLog ? { bridgeLog: liveLog } : {}),
          bridgeOutdated,
          approvalMode: store.whatsappApprovalMode,
          rules: store.whatsappRules,
          autoReplyActive: store.whatsappApprovalMode === 'auto_rules',
          activeRulesCount: store.whatsappRules.filter((r) => r.enabled).length,
          lastWatcherCheckAt: store.lastWatcherCheckAt || undefined,
          lastAutoReplyError: store.lastAutoReplyError,
          realtimeEvents: store.realtimeEvents.slice(0, 20),
        });
        return;
      }
      const chkCmd = buildConnectorPythonCmd([
        'import os',
        'base = os.path.expanduser("~/agente_a30/bridges/whatsapp")',
        'print("INSTALLED" if os.path.isfile(os.path.join(base, "whatsapp_bridge.mjs")) else "MISSING")',
        'print("---LOG---")',
        'log_p = os.path.join(base, "bridge.log")',
        'if os.path.isfile(log_p):',
        '  print("\\n".join(open(log_p, "r", encoding="utf-8", errors="ignore").read().splitlines()[-25:]))',
      ].join('\n'));
      const chk = await deps.callHostEndpoint(
        hostUrl,
        hostToken,
        '/executar',
        'POST',
        { comando: chkCmd },
        8000
      );
      const rawChk = String(chk.data.saida || '');
      const execFailed = !chk.ok || chk.data.status === 'erro';
      const installed = rawChk.includes('INSTALLED');
      const logPart = rawChk.split('---LOG---')[1]?.trim() || '';
      res.json({
        bridgeInstalled: installed,
        bridgeRunning: false,
        connected: false,
        state: execFailed ? 'error' : installed ? 'stopped' : 'uninstalled',
        approvalMode: store.whatsappApprovalMode,
        rules: store.whatsappRules,
        bridgeLog: !execFailed ? logPart || undefined : undefined,
        lastError: execFailed
          ? rawChk || `Falha ao consultar hospedeiro (HTTP ${chk.status}).`
          : undefined,
      } satisfies WhatsAppConnectorStatus);
    } catch (err) {
      res.json({
        bridgeInstalled: false,
        bridgeRunning: false,
        connected: false,
        state: 'error',
        approvalMode: store.whatsappApprovalMode,
        rules: store.whatsappRules,
        lastError: err instanceof Error ? err.message : 'Erro ao consultar bridge WhatsApp.',
      } satisfies WhatsAppConnectorStatus);
    }
  });

  app.post('/api/connectors/whatsapp/install', async (req, res) => {
    const { sessionId, hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    const resetAuth = Boolean((req.body as { resetAuth?: boolean } | undefined)?.resetAuth);
    if (!hostUrl) {
      res.status(400).json({ error: 'Conecte o Hospedeiro na aba Hospedeiro primeiro.' });
      return;
    }
    try {
      await deps.callHostEndpoint(hostUrl, hostToken, '/escrever_arquivo', 'POST', {
        caminho: '~/agente_a30/bridges/whatsapp/package.json',
        conteudo: WHATSAPP_BRIDGE_PACKAGE_JSON,
      });
      await deps.callHostEndpoint(hostUrl, hostToken, '/escrever_arquivo', 'POST', {
        caminho: '~/agente_a30/bridges/whatsapp/whatsapp_bridge.mjs',
        conteudo: WHATSAPP_BRIDGE_MJS,
      });

      const bootCmd = buildConnectorPythonCmd([
        'import glob, json, os, shutil, signal, socket, subprocess, sys, time, urllib.request',
        'IS_WIN = os.name == "nt"',
        'base = os.path.expanduser("~/agente_a30/bridges/whatsapp")',
        'os.makedirs(base, exist_ok=True)',
        'def _extra_path():',
        '  parts = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p]',
        '  if IS_WIN:',
        '    pf = os.environ.get("ProgramFiles", r"C:\\\\Program Files")',
        '    lad = os.environ.get("LocalAppData", os.path.join(os.path.expanduser("~"), "AppData", "Local"))',
        '    for c in [os.path.join(pf, "nodejs"), os.path.join(lad, "Programs", "nodejs"), os.path.join(lad, "Microsoft", "WinGet", "Links")]:',
        '      if os.path.isdir(c) and c not in parts: parts.insert(0, c)',
        '  else:',
        '    for c in ["/data/data/com.termux/files/usr/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]:',
        '      if os.path.isdir(c) and c not in parts: parts.insert(0, c)',
        '  return os.pathsep.join(parts)',
        'sp = _extra_path()',
        'os.environ["PATH"] = sp',
        'node_bin = shutil.which("node.exe" if IS_WIN else "node", path=sp) or shutil.which("node")',
        'npm_bin = shutil.which("npm.cmd" if IS_WIN else "npm", path=sp) or shutil.which("npm")',
        'if (not node_bin or not npm_bin) and not IS_WIN and shutil.which("pkg"):',
        '  subprocess.run(["pkg", "install", "-y", "nodejs-lts"], check=False)',
        '  node_bin = shutil.which("node", path=sp) or shutil.which("node")',
        '  npm_bin = shutil.which("npm", path=sp) or shutil.which("npm")',
        'if not node_bin or not npm_bin:',
        '  print("NODE_NOT_FOUND")',
        '  sys.exit(1)',
        'ver_r = subprocess.run([node_bin, "-p", "process.versions.node.split(\'.\')[0]"], capture_output=True, text=True)',
        'maj = int(ver_r.stdout.strip()) if ver_r.returncode == 0 and ver_r.stdout.strip().isdigit() else 0',
        'if maj < 20 and not IS_WIN and shutil.which("pkg"):',
        '  subprocess.run(["pkg", "install", "-y", "nodejs-lts"], check=False)',
        '  ver_r = subprocess.run([node_bin, "-p", "process.versions.node.split(\'.\')[0]"], capture_output=True, text=True)',
        '  maj = int(ver_r.stdout.strip()) if ver_r.returncode == 0 and ver_r.stdout.strip().isdigit() else 0',
        'if maj < 20:',
        '  print(f"NODE_VERSION_TOO_OLD_{maj}")',
        '  sys.exit(1)',
        'baileys_pkg = os.path.join(base, "node_modules", "@whiskeysockets", "baileys", "package.json")',
        'need_npm = True',
        'if os.path.isfile(baileys_pkg):',
        '  try:',
        '    cur_v = str(json.loads(open(baileys_pkg, "r", encoding="utf-8").read()).get("version", ""))',
        '    if cur_v.startswith("7.1."): need_npm = False',
        '  except Exception:',
        '    pass',
        'if need_npm:',
        '  lock_f = os.path.join(base, "package-lock.json")',
        '  if os.path.isfile(lock_f):',
        '    try: os.remove(lock_f)',
        '    except Exception: pass',
        '  nr = subprocess.run([npm_bin, "install", "--omit=dev", "--no-package-lock", "--no-audit", "--no-fund"], cwd=base)',
        '  if nr.returncode != 0:',
        '    print("NPM_INSTALL_FAILED")',
        '    sys.exit(1)',
        'try:',
        '  urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:8781/shutdown", data=b"{}", method="POST"), timeout=1.5).read()',
        'except Exception: pass',
        'pids = set()',
        'pid_file = os.path.join(base, "bridge.pid")',
        'if os.path.isfile(pid_file):',
        '  try:',
        '    pv = int(open(pid_file).read().strip())',
        '    if pv > 1: pids.add(pv)',
        '  except Exception: pass',
        'self_pid, parent_pid = os.getpid(), os.getppid()',
        'if IS_WIN:',
        '  ps = f"Get-CimInstance Win32_Process | Where-Object {{ $_.ProcessId -ne {self_pid} -and $_.ProcessId -ne {parent_pid} -and $_.CommandLine -like \'*whatsapp_bridge.mjs*\' }} | Select-Object -ExpandProperty ProcessId"',
        '  pr = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True)',
        '  for ln in (pr.stdout or "").splitlines():',
        '    if ln.strip().isdigit(): pids.add(int(ln.strip()))',
        '  for pid in pids:',
        '    subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)',
        'else:',
        '  for cp in glob.glob("/proc/[0-9]*/cmdline"):',
        '    try:',
        '      pid = int(cp.split("/")[2])',
        '      if pid in (self_pid, parent_pid) or pid <= 1: continue',
        '      raw = open(cp, "rb").read().replace(b"\\x00", b" ").decode("utf-8", "ignore")',
        '      if "whatsapp_bridge.mjs" in raw: pids.add(pid)',
        '    except Exception: pass',
        '  for pid in pids:',
        '    try: os.kill(pid, signal.SIGTERM)',
        '    except Exception: pass',
        '  time.sleep(0.8)',
        '  for pid in pids:',
        '    try: os.kill(pid, signal.SIGKILL)',
        '    except Exception: pass',
        ...(resetAuth ? [
          'shutil.rmtree(os.path.join(base, "auth_info"), ignore_errors=True)',
          'hs = os.path.join(base, "history_store.json")',
          'if os.path.isfile(hs):',
          '  try: os.remove(hs)',
          '  except Exception: pass',
          'os.makedirs(os.path.join(base, "auth_info"), exist_ok=True)',
        ] : []),
        'log_path = os.path.join(base, "bridge.log")',
        'logf = open(log_path, "wb")',
        'kw = {"creationflags": (getattr(subprocess, "DETACHED_PROCESS", 8) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 512) | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000))} if IS_WIN else {"start_new_session": True, "close_fds": True}',
        'p = subprocess.Popen([node_bin, os.path.join(base, "whatsapp_bridge.mjs")], cwd=base, stdin=subprocess.DEVNULL, stdout=logf, stderr=subprocess.STDOUT, **kw)',
        'open(pid_file, "w").write(str(p.pid))',
        'print(f"SPAWNED_PID={p.pid}")',
        'for _ in range(14):',
        '  try:',
        '    d = json.loads(urllib.request.urlopen("http://127.0.0.1:8781/status", timeout=1.5).read().decode("utf-8", "ignore"))',
        '    if d.get("qrCodeDataUrl") or d.get("connected") or d.get("state") == "error": break',
        '  except Exception: pass',
        '  time.sleep(1)',
        'print("BRIDGE_STARTED")',
        'if os.path.isfile(log_path):',
        '  print("\\n".join(open(log_path, "r", encoding="utf-8", errors="ignore").read().splitlines()[-25:]))',
      ].join('\n'));

      const execRes = await deps.callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: bootCmd }, 180000);
      const installLog = String(execRes.data.saida || '');
      const execFailed = !execRes.ok || execRes.data.status === 'erro';
      const bridgeRes = await callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/status', 'GET', undefined, 10000);
      res.json({
        ok: !execFailed || bridgeRes.ok,
        installLog,
        status: bridgeRes.ok
          ? {
              ...bridgeRes.data,
              approvalMode: store.whatsappApprovalMode,
              rules: store.whatsappRules,
              bridgeLog: installLog,
            }
          : {
              bridgeInstalled: !execFailed,
              bridgeRunning: false,
              connected: false,
              state:
                execFailed || installLog.includes('NPM_INSTALL_FAILED')
                  ? 'error'
                  : 'connecting',
              approvalMode: store.whatsappApprovalMode,
              rules: store.whatsappRules,
              lastError: installLog.includes('NPM_INSTALL_FAILED')
                ? 'Falha no npm install do Baileys no Termux.'
                : execFailed
                ? installLog || 'Falha ao iniciar bridge WhatsApp no hospedeiro.'
                : String(bridgeRes.data.error || ''),
              bridgeLog: installLog,
            },
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao instalar bridge WhatsApp.' });
    }
  });

  app.post('/api/connectors/whatsapp/pairing-code', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const { phone } = (req.body || {}) as { phone?: string };
    if (!hostUrl) {
      res.status(400).json({ error: 'Hospedeiro offline.' });
      return;
    }
    try {
      const r = await callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/pairing-code', 'POST', { phone }, 20000);
      if (!r.ok) {
        res.status(r.status || 400).json({ error: String(r.data.error || 'Falha ao gerar código de pareamento.') });
        return;
      }
      res.json({ ok: true, code: r.data.code });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao solicitar código.' });
    }
  });

  app.post('/api/connectors/whatsapp/stop', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.status(400).json({ error: 'Hospedeiro offline.' });
      return;
    }
    try {
      const stopCmd = buildBridgeStopShellCmd('~/agente_a30/bridges/whatsapp', 8781, 'whatsapp_bridge.mjs');
      await deps.callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', {
        comando: stopCmd,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao parar bridge WhatsApp.' });
    }
  });

  app.post('/api/connectors/whatsapp/logout', async (req, res) => {
    const { sessionId, hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    if (!hostUrl) {
      res.status(400).json({ error: 'Hospedeiro offline.' });
      return;
    }
    try {
      const r = await callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/logout', 'POST', {}, 12000);
      if (!r.ok) {
        const stopCmd = buildBridgeStopShellCmd('~/agente_a30/bridges/whatsapp', 8781, 'whatsapp_bridge.mjs');
        await deps.callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: stopCmd }, 10000);
        const cleanCmd = buildConnectorPythonCmd([
          'import os, shutil',
          'base = os.path.expanduser("~/agente_a30/bridges/whatsapp")',
          'shutil.rmtree(os.path.join(base, "auth_info"), ignore_errors=True)',
          'hs = os.path.join(base, "history_store.json")',
          'if os.path.isfile(hs):',
          '  try: os.remove(hs)',
          '  except Exception: pass',
          'os.makedirs(os.path.join(base, "auth_info"), exist_ok=True)',
          'print("CLEANED")',
        ].join('\n'));
        await deps.callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: cleanCmd }, 15000);
      }
      const nextStatus = await callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/status', 'GET', undefined, 6000);
      res.json({
        ok: true,
        status: nextStatus.ok
          ? {
              ...nextStatus.data,
              approvalMode: store.whatsappApprovalMode,
              rules: store.whatsappRules,
            }
          : undefined,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao desconectar WhatsApp.' });
    }
  });

  app.post('/api/connectors/whatsapp/call-root', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const body = (req.body || {}) as {
      contato?: string;
      tipo?: 'video' | 'voz';
      confirmarAutomaticamente?: boolean;
    };
    if (!hostUrl) {
      res.status(400).json({ ok: false, error: 'Celular hospedeiro Galaxy A30 offline.' });
      return;
    }
    try {
      const raw = await iniciarChamadaWhatsAppViaRoot(deps, {
        hostUrl,
        hostToken,
        contato: String(body.contato || ''),
        tipo: body.tipo === 'voz' ? 'voz' : 'video',
        confirmarAutomaticamente: body.confirmarAutomaticamente !== false,
      });
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      res.status(parsed.ok ? 200 : 400).json(parsed);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Falha ao iniciar chamada no WhatsApp.',
      });
    }
  });

  app.post('/api/connectors/whatsapp/hangup-root', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.status(400).json({ ok: false, error: 'Celular hospedeiro offline.' });
      return;
    }
    try {
      const result = await encerrarChamadaWhatsAppViaRoot(deps, { hostUrl, hostToken });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Falha ao encerrar chamada no A30.',
      });
    }
  });

  app.get('/api/host/android-screen', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.status(400).json({ ok: false, error: 'Celular hospedeiro offline.' });
      return;
    }
    try {
      const capPy = Buffer.from(
        [
          'import base64, io',
          'p = "/data/local/tmp/a30_scr.png"',
          'try:',
          '    from PIL import Image',
          '    im = Image.open(p).convert("RGB")',
          '    w, h = im.size',
          '    if w > 540:',
          '        im = im.resize((540, max(1, int(h * 540 / w))))',
          '    buf = io.BytesIO()',
          '    im.save(buf, format="JPEG", quality=68)',
          '    print("A30SCR|image/jpeg|" + str(w) + "x" + str(h) + "|" + base64.b64encode(buf.getvalue()).decode())',
          'except Exception:',
          '    raw = open(p, "rb").read()',
          '    print("A30SCR|image/png|0x0|" + base64.b64encode(raw).decode())',
        ].join('\n'),
        'utf8'
      ).toString('base64');

      const cmd = `screencap -p /data/local/tmp/a30_scr.png 2>/dev/null && python3 -c 'import base64;exec(base64.b64decode("${capPy}").decode())'`;
      const r = await deps.callHostEndpoint(
        hostUrl,
        hostToken,
        '/executar_root',
        'POST',
        { comando: cmd, timeout: 12 },
        15000
      );
      if (!r.ok || r.data.status === 'erro') {
        res.status(502).json({
          ok: false,
          error: String(r.data.saida || r.data.error || 'Root indisponível para capturar tela do A30.'),
        });
        return;
      }
      const out = String(r.data.saida || '');
      const line = out
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.startsWith('A30SCR|'));
      if (!line) {
        res.status(502).json({ ok: false, error: 'Tela do A30 retornou vazia.' });
        return;
      }
      const [, mime, dims, b64] = line.split('|');
      const [dw, dh] = (dims || '1080x2340').split('x').map((n) => Number(n) || 0);
      res.json({
        ok: true,
        mime: mime || 'image/jpeg',
        base64: b64 || '',
        width: dw || 1080,
        height: dh || 2340,
        capturedAt: Date.now(),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao capturar tela do Galaxy A30.',
      });
    }
  });

  app.post('/api/host/android-tap', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.status(400).json({ ok: false, error: 'Celular hospedeiro offline.' });
      return;
    }
    const body = (req.body || {}) as { normX?: number; normY?: number; width?: number; height?: number };
    const nx = Math.max(0, Math.min(1, Number(body.normX ?? 0.5)));
    const ny = Math.max(0, Math.min(1, Number(body.normY ?? 0.5)));
    const screenW = Math.max(240, Math.min(4096, Number(body.width) || 1080));
    const screenH = Math.max(320, Math.min(4096, Number(body.height) || 2340));
    const x = Math.round(nx * screenW);
    const y = Math.round(ny * screenH);
    try {
      const r = await deps.callHostEndpoint(
        hostUrl,
        hostToken,
        '/interagir_tela',
        'POST',
        { acao: 'tap', x, y },
        12000
      );
      res.json({ ok: r.ok, x, y, saida: r.data.saida });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Falha no toque remoto.' });
    }
  });

  app.get('/api/connectors/whatsapp/chats', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.json({ chats: [] });
      return;
    }
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const limit = Math.min(Number(req.query.limit || 40), 100);
      const r = await callHostLocalBridge(
        deps,
        hostUrl,
        hostToken,
        8781,
        `/chats?limit=${limit}&search=${encodeURIComponent(search)}`,
        'GET'
      );
      if (!r.ok && (r.status === 404 || String(r.data.error || '').toLowerCase().includes('not found'))) {
        const msgRes = await callHostLocalBridge(
          deps,
          hostUrl,
          hostToken,
          8781,
          '/messages?limit=150&includeFromMe=1',
          'GET'
        );
        const msgs = Array.isArray(msgRes.data.messages) ? (msgRes.data.messages as ConnectorMessage[]) : [];
        res.json({ chats: buildWhatsAppChatsFallbackFromMessages(msgs, search, limit) });
        return;
      }
      res.json({ chats: Array.isArray(r.data.chats) ? r.data.chats : [] });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao listar conversas WhatsApp.' });
    }
  });

  app.get('/api/connectors/whatsapp/groups', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.json({ groups: [], total: 0 });
      return;
    }
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const limit = Math.min(Math.max(Number(req.query.limit || 60), 1), 150);
      const refresh = req.query.refresh === '1' ? '1' : '0';
      const includeParticipants = req.query.includeParticipants === '1' ? '1' : '0';
      const r = await callHostLocalBridge(
        deps,
        hostUrl,
        hostToken,
        8781,
        `/groups?limit=${limit}&search=${encodeURIComponent(search)}&refresh=${refresh}&includeParticipants=${includeParticipants}`,
        'GET',
        undefined,
        15000
      );
      if (!r.ok) {
        if (r.status === 404 || String(r.data.error || '').toLowerCase().includes('not found')) {
          res.json({ groups: [], total: 0, bridgeUpdateRecommended: true });
          return;
        }
        res.status(r.status || 502).json({ error: String(r.data.error || 'Erro ao listar grupos WhatsApp.') });
        return;
      }
      const groups = Array.isArray(r.data.groups) ? r.data.groups : [];
      res.json({ groups, total: Number(r.data.total ?? groups.length) });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao listar grupos WhatsApp.' });
    }
  });

  app.get('/api/connectors/whatsapp/contacts', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.json({ contacts: [], total: 0 });
      return;
    }
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const limit = Math.min(Math.max(Number(req.query.limit || 80), 1), 250);
      const r = await callHostLocalBridge(
        deps,
        hostUrl,
        hostToken,
        8781,
        `/contacts?limit=${limit}&search=${encodeURIComponent(search)}`,
        'GET'
      );
      if (!r.ok) {
        if (r.status === 404 || String(r.data.error || '').toLowerCase().includes('not found')) {
          res.json({ contacts: [], total: 0, bridgeUpdateRecommended: true });
          return;
        }
        res.status(r.status || 502).json({ error: String(r.data.error || 'Erro ao buscar contatos WhatsApp.') });
        return;
      }
      const contacts = Array.isArray(r.data.contacts) ? r.data.contacts : [];
      res.json({ contacts, total: Number(r.data.total ?? contacts.length) });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao buscar contatos WhatsApp.' });
    }
  });

  app.get('/api/connectors/whatsapp/messages', async (req, res) => {
    const { sessionId, hostUrl, hostToken, nvidiaApiKey } = deps.resolveSessionAndEffective(req);
    registerConnectorSessionContext({ sessionId, hostUrl, hostToken, nvidiaApiKey });
    const store = getConnectorsStore(sessionId);
    if (!hostUrl) {
      res.json({ messages: [], autoReplied: [] });
      return;
    }
    try {
      const limit = Math.min(Number(req.query.limit || 80), 250);
      const includeFromMe = req.query.includeFromMe === '0' ? '0' : '1';
      const jid = typeof req.query.jid === 'string' ? req.query.jid : '';
      const query = typeof req.query.query === 'string' ? req.query.query : '';
      const path = `/messages?limit=${limit}&includeFromMe=${includeFromMe}&jid=${encodeURIComponent(jid)}&query=${encodeURIComponent(query)}`;
      const bridgeRes = await callHostLocalBridge(deps, hostUrl, hostToken, 8781, path, 'GET');
      const messages = Array.isArray(bridgeRes.data.messages)
        ? (bridgeRes.data.messages as ConnectorMessage[])
        : [];
      await enrichMessagesMedia(deps, hostUrl, hostToken, nvidiaApiKey, store, messages, 3);
      const autoReplied = await runWhatsAppAutoRules(deps, hostUrl, hostToken, nvidiaApiKey, store, messages, sessionId);
      res.json({ messages, autoReplied, totalStored: Number(bridgeRes.data.totalStored || messages.length) });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao ler mensagens WhatsApp.' });
    }
  });

  app.get('/api/connectors/whatsapp/realtime-feed', async (req, res) => {
    const { sessionId, hostUrl, hostToken, nvidiaApiKey } = deps.resolveSessionAndEffective(req);
    registerConnectorSessionContext({ sessionId, hostUrl, hostToken, nvidiaApiKey });
    const store = getConnectorsStore(sessionId);
    const since = Number(req.query.since || 0);
    const doPoll = req.query.poll === '1';
    if (doPoll && hostUrl) {
      await pollSessionWhatsAppRealtime(deps, {
        sessionId,
        hostUrl,
        hostToken,
        nvidiaApiKey,
        force: true,
      });
    }
    const events = since > 0
      ? store.realtimeEvents.filter((e) => e.timestamp > since)
      : store.realtimeEvents.slice(0, 25);
    res.json({
      events,
      whatsappApprovalMode: store.whatsappApprovalMode,
      activeRulesCount: store.whatsappRules.filter((r) => r.enabled).length,
      lastCheckedAt: store.lastWatcherCheckAt,
      lastAutoReplyError: store.lastAutoReplyError,
      rules: store.whatsappRules,
    });
  });

  app.post('/api/connectors/whatsapp/test-rules', async (req, res) => {
    const { sessionId, hostUrl, hostToken, nvidiaApiKey } = deps.resolveSessionAndEffective(req);
    registerConnectorSessionContext({ sessionId, hostUrl, hostToken, nvidiaApiKey });
    const store = getConnectorsStore(sessionId);
    if (!hostUrl) {
      res.status(400).json({ ok: false, error: 'Celular hospedeiro Galaxy A30 offline.' });
      return;
    }
    await hydrateConnectorsConfigFromHost(deps, hostUrl, hostToken, store);
    await resolveRulesContactBindings(deps, hostUrl, hostToken, store.whatsappRules);
    await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);

    const prevMode = store.whatsappApprovalMode;
    const pollStartedAt = Date.now();
    const pollRes = await pollSessionWhatsAppRealtime(deps, {
      sessionId,
      hostUrl,
      hostToken,
      nvidiaApiKey,
      force: true,
    });

    const recentErrors = store.realtimeEvents
      .filter((e) => e.type === 'auto_reply_error' && e.timestamp >= pollStartedAt - 1000)
      .map((e) => ({
        ruleName: e.ruleName || 'regra',
        sender: e.sender,
        error: e.error || 'Erro desconhecido',
      }));
    if (recentErrors.length === 0 && (pollRes.error || store.lastAutoReplyError)) {
      recentErrors.push({
        ruleName: 'watcher',
        sender: 'WhatsApp',
        error: String(pollRes.error || store.lastAutoReplyError),
      });
    }

    res.json({
      ok: !pollRes.error && recentErrors.length === 0,
      approvalMode: prevMode,
      activeRulesCount: store.whatsappRules.filter((r) => r.enabled).length,
      checkedAt: store.lastWatcherCheckAt || Date.now(),
      checkedMessages: pollRes.messageCount,
      messageCount: pollRes.messageCount,
      incomingCount: pollRes.incomingCount,
      autoReplied: pollRes.autoReplied,
      errors: recentErrors,
      lastError: pollRes.error || store.lastAutoReplyError,
      rules: store.whatsappRules,
      realtimeEvents: store.realtimeEvents.slice(0, 25),
    });
  });

  app.post('/api/connectors/whatsapp/send', async (req, res) => {
    const { sessionId, hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    const body = (req.body || {}) as { to?: string; text?: string; approvalId?: string };
    if (!body.to || !body.text) {
      res.status(400).json({ error: 'Destinatário e texto são obrigatórios.' });
      return;
    }
    try {
      let targetTo = body.to.trim();
      if (hostUrl && !targetTo.includes('@')) {
        const resolved = await resolveWhatsAppContactTarget(deps, hostUrl, hostToken, targetTo);
        if (resolved.jid) {
          targetTo = resolved.jid;
        } else if (resolved.digits) {
          targetTo = `${resolved.digits}@s.whatsapp.net`;
        }
      }
      const r = await callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/send', 'POST', {
        to: targetTo,
        text: body.text,
      });
      if (!r.ok) {
        throw new Error(String(r.data.error || 'Falha ao enviar WhatsApp.'));
      }
      if (body.approvalId) {
        const item = store.pendingApprovals.find((a) => a.id === body.approvalId);
        if (item) {
          item.status = 'sent';
          item.draftText = body.text;
        }
        await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
      }
      res.json({ ok: true, id: r.data.id, resolvedTo: r.data.resolvedTo || targetTo });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao enviar WhatsApp.' });
    }
  });

  app.post('/api/connectors/whatsapp/rules', async (req, res) => {
    const { sessionId, hostUrl, hostToken, nvidiaApiKey } = deps.resolveSessionAndEffective(req);
    registerConnectorSessionContext({ sessionId, hostUrl, hostToken, nvidiaApiKey });
    const store = getConnectorsStore(sessionId);
    const body = (req.body || {}) as {
      approvalMode?: 'approval' | 'auto_rules';
      rules?: WhatsAppAutoRule[];
    };
    if (body.approvalMode === 'approval' || body.approvalMode === 'auto_rules') {
      store.whatsappApprovalMode = body.approvalMode;
    }
    if (Array.isArray(body.rules)) {
      store.whatsappRules = body.rules;
      if (hostUrl) {
        await resolveRulesContactBindings(deps, hostUrl, hostToken, store.whatsappRules);
      }
    }
    await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
    if (store.whatsappApprovalMode === 'auto_rules' && hostUrl) {
      void pollSessionWhatsAppRealtime(deps, { sessionId, hostUrl, hostToken, nvidiaApiKey, force: true });
    }
    res.json({
      approvalMode: store.whatsappApprovalMode,
      rules: store.whatsappRules,
    });
  });

  // ---------------- TELEGRAM PERSONAL ACCOUNT BRIDGE (Telethon) ----------------
  app.get('/api/connectors/telegram/status', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.json({
        bridgeInstalled: false,
        bridgeRunning: false,
        connected: false,
        state: 'stopped',
        hasApiConfig: false,
        lastError: 'Celular hospedeiro offline.',
      } satisfies TelegramConnectorStatus);
      return;
    }
    try {
      const r = await callHostLocalBridge(deps, hostUrl, hostToken, 8782, '/status', 'GET', undefined, 10000);
      if (r.ok) {
        res.json(r.data);
        return;
      }
      const chk = await deps.callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', {
        comando: buildConnectorPythonCmd([
          'import os',
          'p = os.path.expanduser("~/agente_a30/bridges/telegram/telegram_personal_bridge.py")',
          'print("INSTALLED" if os.path.isfile(p) else "MISSING")',
        ].join('\n')),
      });
      const execFailed = !chk.ok || chk.data.status === 'erro';
      const installed = !execFailed && String(chk.data.saida || '').includes('INSTALLED');
      res.json({
        bridgeInstalled: installed,
        bridgeRunning: false,
        connected: false,
        state: execFailed ? 'error' : installed ? 'stopped' : 'uninstalled',
        hasApiConfig: false,
        lastError: execFailed
          ? String(chk.data.saida || `Erro HTTP ${chk.status} ao consultar hospedeiro.`)
          : undefined,
      } satisfies TelegramConnectorStatus);
    } catch (err) {
      res.json({
        bridgeInstalled: false,
        bridgeRunning: false,
        connected: false,
        state: 'error',
        hasApiConfig: false,
        lastError: err instanceof Error ? err.message : 'Erro ao consultar Telegram pessoal.',
      } satisfies TelegramConnectorStatus);
    }
  });

  app.post('/api/connectors/telegram/install', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.status(400).json({ error: 'Conecte o Hospedeiro primeiro.' });
      return;
    }
    try {
      await deps.callHostEndpoint(hostUrl, hostToken, '/escrever_arquivo', 'POST', {
        caminho: '~/agente_a30/bridges/telegram/telegram_personal_bridge.py',
        conteudo: TELEGRAM_PERSONAL_BRIDGE_PY,
      });

      const stopTgCmd = buildBridgeStopShellCmd('~/agente_a30/bridges/telegram', 8782, 'telegram_personal_bridge.py');
      await deps.callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: stopTgCmd }, 15000);

      const cmd = buildConnectorPythonCmd([
        'import os, subprocess, sys, time',
        'IS_WIN = os.name == "nt"',
        'base = os.path.expanduser("~/agente_a30/bridges/telegram")',
        'os.makedirs(base, exist_ok=True)',
        'try:',
        '  import telethon, aiohttp  # noqa: F401',
        'except Exception:',
        '  subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "telethon", "aiohttp"], check=False)',
        'logf = open(os.path.join(base, "bridge.log"), "wb")',
        'kw = {"creationflags": (getattr(subprocess, "DETACHED_PROCESS", 8) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 512) | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000))} if IS_WIN else {"start_new_session": True, "close_fds": True}',
        'p = subprocess.Popen([sys.executable, os.path.join(base, "telegram_personal_bridge.py")], cwd=base, stdin=subprocess.DEVNULL, stdout=logf, stderr=subprocess.STDOUT, **kw)',
        'open(os.path.join(base, "bridge.pid"), "w").write(str(p.pid))',
        'print(f"SPAWNED_PID={p.pid}")',
        'time.sleep(2)',
        'print("TG_BRIDGE_STARTED")',
      ].join('\n'));
      const execRes = await deps.callHostEndpoint(hostUrl, hostToken, '/executar', 'POST', { comando: cmd }, 95000);
      const execFailed = !execRes.ok || execRes.data.status === 'erro';
      const installLog = String(execRes.data.saida || '');
      const st = execFailed
        ? { ok: false, status: 500, data: {} }
        : await callHostLocalBridge(deps, hostUrl, hostToken, 8782, '/status', 'GET', undefined, 10000);
      res.json({
        ok: !execFailed,
        installLog,
        status: st.ok
          ? st.data
          : {
              bridgeInstalled: !execFailed,
              bridgeRunning: false,
              connected: false,
              state: execFailed ? 'error' : 'needs_config',
              hasApiConfig: false,
              lastError: execFailed ? installLog : undefined,
            },
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao instalar bridge Telegram.' });
    }
  });

  app.post('/api/connectors/telegram/auth/start', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const body = (req.body || {}) as { apiId?: string | number; apiHash?: string; phone?: string };
    try {
      const r = await callHostLocalBridge(deps, hostUrl, hostToken, 8782, '/auth/start', 'POST', body, 25000);
      if (!r.ok) {
        res.status(r.status || 400).json({ error: String(r.data.error || 'Falha ao solicitar código Telegram.') });
        return;
      }
      res.json(r.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao conectar Telegram.' });
    }
  });

  app.post('/api/connectors/telegram/auth/verify', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const body = (req.body || {}) as { code?: string; password?: string };
    try {
      const r = await callHostLocalBridge(deps, hostUrl, hostToken, 8782, '/auth/verify', 'POST', body, 25000);
      if (!r.ok) {
        res.status(r.status || 400).json({ error: String(r.data.error || 'Código ou senha inválida.') });
        return;
      }
      res.json(r.data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao verificar código Telegram.' });
    }
  });

  app.get('/api/connectors/telegram/dialogs', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.json({ dialogs: [] });
      return;
    }
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const limit = Math.min(Number(req.query.limit || 35), 60);
      const r = await callHostLocalBridge(
        deps,
        hostUrl,
        hostToken,
        8782,
        `/dialogs?limit=${limit}&search=${encodeURIComponent(search)}`,
        'GET',
        undefined,
        25000
      );
      res.json({ dialogs: Array.isArray(r.data.dialogs) ? r.data.dialogs : [] });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao listar diálogos Telegram.' });
    }
  });

  app.get('/api/connectors/telegram/messages', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    if (!hostUrl) {
      res.json({ messages: [] });
      return;
    }
    try {
      const limit = Math.min(Number(req.query.limit || 35), 80);
      const target = typeof req.query.target === 'string' ? req.query.target : '';
      const query = typeof req.query.query === 'string' ? req.query.query : '';
      const r = await callHostLocalBridge(
        deps,
        hostUrl,
        hostToken,
        8782,
        `/messages?limit=${limit}&target=${encodeURIComponent(target)}&query=${encodeURIComponent(query)}`,
        'GET',
        undefined,
        25000
      );
      res.json({ messages: Array.isArray(r.data.messages) ? r.data.messages : [] });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao ler Telegram pessoal.' });
    }
  });

  app.post('/api/connectors/telegram/send', async (req, res) => {
    const { sessionId, hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    const body = (req.body || {}) as { target?: string; text?: string; replyTo?: string; approvalId?: string };
    if (!body.text) {
      res.status(400).json({ error: 'Texto obrigatório.' });
      return;
    }
    try {
      const r = await callHostLocalBridge(deps, hostUrl, hostToken, 8782, '/send', 'POST', {
        target: body.target || 'me',
        text: body.text,
        replyTo: body.replyTo,
      });
      if (!r.ok) {
        throw new Error(String(r.data.error || 'Falha ao enviar no Telegram.'));
      }
      if (body.approvalId) {
        const item = store.pendingApprovals.find((a) => a.id === body.approvalId);
        if (item) {
          item.status = 'sent';
          item.draftText = body.text;
        }
        await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
      }
      res.json({ ok: true, id: r.data.id });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao enviar Telegram.' });
    }
  });

  app.post('/api/connectors/telegram/logout', async (req, res) => {
    const { hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    try {
      await callHostLocalBridge(deps, hostUrl, hostToken, 8782, '/logout', 'POST', {});
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Erro ao desconectar Telegram.' });
    }
  });

  // ---------------- CUSTOM CONNECTORS ("OUTROS SERVICOS & CATALOGO") ----------------
  app.post('/api/connectors/custom/save', async (req, res) => {
    const { sessionId, hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    const body = (req.body || {}) as Partial<CustomConnectorRecord>;
    const kind = body.kind || 'webhook';
    const rawUrl = String(body.url || '').trim();

    let safeUrl = rawUrl;
    if (kind === 'imap_smtp') {
      const imapHost = String(body.meta?.imapHost || '').trim();
      const emailUser = String(body.meta?.email || '').trim();
      if (!imapHost || !emailUser) {
        res.status(400).json({ error: 'Servidor IMAP e e-mail são obrigatórios para conector IMAP.' });
        return;
      }
      safeUrl = `imaps://${imapHost}:${Number(body.meta?.imapPort || 993)}`;
    } else {
      const checked = deps.validateOutboundUrl(rawUrl, false);
      if (!checked) {
        res.status(400).json({
          error: 'URL externa inválida. Use https:// público (endereços privados são bloqueados).',
        });
        return;
      }
      safeUrl = checked;
    }

    const id = body.id || `conn-${crypto.randomBytes(4).toString('hex')}`;
    const existing = store.customConnectors.find((c) => c.id === id);
    const record: CustomConnectorRecord = {
      id,
      name: String(body.name || 'Serviço Externo').trim(),
      kind,
      url: safeUrl,
      authHeader: body.authHeader ? String(body.authHeader).trim() : existing?.authHeader,
      meta: body.meta
        ? {
            ...existing?.meta,
            ...body.meta,
            ...(body.meta.password === '••••••' && existing?.meta?.password
              ? { password: existing.meta.password }
              : {}),
          }
        : existing?.meta,
      enabled: body.enabled !== false,
      sendSummaries: Boolean(body.sendSummaries),
      pullEnabled: Boolean(body.pullEnabled),
    };
    const idx = store.customConnectors.findIndex((c) => c.id === id);
    if (idx >= 0) store.customConnectors[idx] = record;
    else store.customConnectors.unshift(record);
    await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
    res.json({
      connector: maskCustomConnectorsForClient([record])[0],
      customConnectors: maskCustomConnectorsForClient(store.customConnectors),
    });
  });

  app.post('/api/connectors/custom/delete', async (req, res) => {
    const { sessionId, hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    const { id } = (req.body || {}) as { id?: string };
    store.customConnectors = store.customConnectors.filter((c) => c.id !== id);
    await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
    res.json({ customConnectors: maskCustomConnectorsForClient(store.customConnectors) });
  });

  app.get('/api/connectors/custom/messages', async (req, res) => {
    const { sessionId, hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    await hydrateConnectorsConfigFromHost(deps, hostUrl, hostToken, store);
    const messages = await pullCustomConnectorMessages(deps, store.customConnectors, {
      hostUrl,
      hostToken,
    });
    res.json({
      messages,
      customConnectors: maskCustomConnectorsForClient(store.customConnectors),
    });
  });

  app.post('/api/connectors/custom/dispatch', async (req, res) => {
    const { sessionId } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    const { connectorId, text, title } = (req.body || {}) as {
      connectorId?: string;
      text?: string;
      title?: string;
    };
    if (!text) {
      res.status(400).json({ error: 'Texto obrigatório.' });
      return;
    }
    const targets = connectorId
      ? store.customConnectors.filter((c) => c.id === connectorId && c.enabled && c.kind !== 'imap_smtp')
      : store.customConnectors.filter((c) => c.enabled && c.sendSummaries && c.kind !== 'imap_smtp');
    if (targets.length === 0) {
      res.status(400).json({ error: 'Nenhum conector de saída configurado para receber resumos.' });
      return;
    }
    const results: Array<{ id: string; name: string; ok: boolean; error?: string }> = [];
    for (const conn of targets) {
      const safeUrl = deps.validateOutboundUrl(conn.url, false);
      if (!safeUrl) {
        results.push({ id: conn.id, name: conn.name, ok: false, error: 'URL inválida' });
        continue;
      }
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (conn.authHeader?.trim()) headers['Authorization'] = conn.authHeader.trim();
        let payload: Record<string, unknown>;
        if (conn.kind === 'discord') {
          payload = { content: `**${title || 'Resumo A30 Command'}**\n${text.slice(0, 1900)}` };
        } else if (conn.kind === 'slack') {
          payload = { text: `*${title || 'Resumo A30 Command'}*\n${text}` };
        } else if (conn.kind === 'teams') {
          payload = {
            '@type': 'MessageCard',
            '@context': 'http://schema.org/extensions',
            summary: title || 'Resumo A30 Command',
            title: title || 'Resumo A30 Command',
            text,
          };
        } else {
          payload = {
            source: 'A30 Command',
            kind: conn.kind,
            title: title || 'Resumo A30 Command',
            summary: text,
            timestamp: Date.now(),
          };
        }
        const resp = await fetch(safeUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          redirect: 'manual',
        });
        results.push({ id: conn.id, name: conn.name, ok: resp.ok, error: resp.ok ? undefined : `HTTP ${resp.status}` });
      } catch (err) {
        results.push({ id: conn.id, name: conn.name, ok: false, error: err instanceof Error ? err.message : 'Erro' });
      }
    }
    res.json({ results });
  });

  // ---------------- MEDIA VISION + GEMINI / HOST AUDIO TRANSCRIPTION ----------------
  app.post('/api/connectors/analyze-media', async (req, res) => {
    const { hostUrl, hostToken, nvidiaApiKey } = deps.resolveSessionAndEffective(req);
    const body = (req.body || {}) as {
      mediaType?: 'image' | 'audio' | 'video' | 'document';
      mediaBase64?: string;
      mediaMime?: string;
      caption?: string;
      fileName?: string;
    };
    if (!body.mediaBase64 || !body.mediaType) {
      res.status(400).json({ error: 'Mídia base64 e tipo são obrigatórios.' });
      return;
    }
    try {
      const result = await analyzeSingleMediaContent(deps, hostUrl, hostToken, nvidiaApiKey, {
        mediaType: body.mediaType,
        mediaBase64: body.mediaBase64,
        mediaMime: body.mediaMime,
        caption: body.caption,
        fileName: body.fileName,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao analisar mídia.' });
    }
  });

  // ---------------- AI EXECUTIVE SUMMARY & APPROVAL QUEUE ----------------
  app.post('/api/connectors/summarize', async (req, res) => {
    const { sessionId, hostUrl, hostToken, nvidiaApiKey } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    if (!nvidiaApiKey) {
      res.status(400).json({ error: 'Chave NVIDIA não configurada. Adicione na aba Hospedeiro.' });
      return;
    }

    const body = (req.body || {}) as {
      messages?: ConnectorMessage[];
      model?: string;
    };
    const messages = Array.isArray(body.messages) ? body.messages.slice(0, 75) : [];
    const model = body.model?.trim() || 'deepseek-ai/deepseek-v4.1-flash';
    const memory = await deps.loadProjectMemory(hostUrl, hostToken, sessionId);

    const counts = {
      gmail: messages.filter((m) => m.channel === 'gmail').length,
      whatsapp: messages.filter((m) => m.channel === 'whatsapp').length,
      telegram: messages.filter((m) => m.channel === 'telegram').length,
      custom: messages.filter((m) => m.channel === 'custom').length,
      pendingApprovals: store.pendingApprovals.filter((a) => a.status === 'pending').length,
    };

    if (messages.length === 0) {
      const emptySummary: ConnectorAiSummary = {
        generatedAt: Date.now(),
        summaryText: 'Nenhuma mensagem recebida nos conectores ainda. Conecte Gmail, WhatsApp ou Telegram e clique em Atualizar Tudo.',
        priorities: [],
        counts,
      };
      store.lastSummary = emptySummary;
      res.json({ summary: emptySummary, pendingApprovals: store.pendingApprovals });
      return;
    }

    const digestLines = messages.map((m, idx) => {
      const mediaNote = m.mediaAnalysis
        ? ` [Análise de Mídia: ${m.mediaAnalysis.slice(0, 300)}]`
        : m.mediaType && m.mediaType !== 'none'
          ? ` [Contém ${m.mediaType}]`
          : '';
      const statusTag = m.fromMe ? 'ENVIADA POR VOCÊ' : m.unread ? 'NÃO LIDA' : 'Lida';
      const groupTag = m.isGroup && m.groupSubject ? ` [Grupo: ${m.groupSubject}]` : '';
      const quoteTag = m.replyingTo ? ` [Respondendo a: "${m.replyingTo.slice(0, 90)}"]` : '';
      return `[${idx}] (${m.channel.toUpperCase()}${groupTag}) De: ${m.sender} <${m.senderAddress || ''}> | ${statusTag} | ${m.subject ? `Assunto: ${m.subject} | ` : ''}Texto: ${m.body.slice(0, 340)}${quoteTag}${mediaNote}`;
    });

    const userTz = await resolveUserTimezone(deps, hostUrl, hostToken, store);
    const officialClock = formatOfficialDateTime(userTz);
    const summarizeMemoryBlock = buildUnifiedMemoryPromptBlock({
      scope: 'connectors',
      projectMemory: memory,
      includeContacts: true,
    });
    const prompt = [
      'Você é a secretária executiva e assistente pessoal inteligente do usuário no A30 Command.',
      officialClock.timeBlock,
      summarizeMemoryBlock,
      `Contexto do projeto ativo do usuário: ${memory.activeProjectName} — Objetivo: ${memory.projectGoal || 'não especificado'}.`,
      '',
      'Analise todas as mensagens abaixo vindas de Gmail, WhatsApp, Telegram Pessoal e Serviços Externos e retorne EXCLUSIVAMENTE um JSON válido com estas 3 chaves:',
      '{',
      '  "summaryText": "Resumo executivo completo em português estruturado por seções (Urgências, E-mails, WhatsApp/Telegram, Outros Serviços) citando remetentes, valores, datas e próximos passos reais.",',
      '  "priorities": [',
      '    { "urgency": "alta|media|baixa", "channel": "gmail|whatsapp|telegram|custom", "title": "título curto", "detail": "o que precisa ser feito", "messageIndex": 0 }',
      '  ],',
      '  "suggestedDrafts": [',
      '    { "messageIndex": 0, "draftText": "rascunho natural de resposta em primeira pessoa como se fosse o usuário" }',
      '  ]',
      '}',
      '',
      'Regras:',
      '- Nunca invente mensagens ou remetentes que não estejam na lista.',
      '- Sugira rascunhos de resposta (máx 4) apenas para mensagens que realmente pedem resposta.',
      '',
      'MENSAGENS RECEBIDAS:',
      digestLines.join('\n'),
    ].join('\n');

    try {
      const resp = await deps.callNvidiaChat(
        nvidiaApiKey,
        model,
        [
          { role: 'system', content: 'Responda apenas com JSON válido e fiel às mensagens fornecidas.' },
          { role: 'user', content: prompt },
        ],
        false,
        0.2,
        2400
      );
      const choices = resp.choices as Array<{ message?: { content?: string } }> | undefined;
      const raw = deps.stripThinkTags(String(choices?.[0]?.message?.content || ''));
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      let summaryText = raw;
      let priorities: ConnectorAiSummary['priorities'] = [];
      let suggestedDrafts: Array<{ messageIndex?: number; draftText?: string }> = [];

      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          summaryText?: string;
          priorities?: Array<{
            urgency?: 'alta' | 'media' | 'baixa';
            channel?: ConnectorMessage['channel'];
            title?: string;
            detail?: string;
            messageIndex?: number;
          }>;
          suggestedDrafts?: Array<{ messageIndex?: number; draftText?: string }>;
        };
        summaryText = parsed.summaryText || raw;
        if (Array.isArray(parsed.priorities)) {
          priorities = parsed.priorities.map((p) => ({
            urgency: p.urgency || 'media',
            channel: p.channel || 'gmail',
            title: String(p.title || 'Item'),
            detail: String(p.detail || ''),
            messageId: typeof p.messageIndex === 'number' ? messages[p.messageIndex]?.id : undefined,
          }));
        }
        if (Array.isArray(parsed.suggestedDrafts)) {
          suggestedDrafts = parsed.suggestedDrafts;
        }
      }

      for (const sd of suggestedDrafts.slice(0, 4)) {
        if (typeof sd.messageIndex !== 'number' || !sd.draftText) continue;
        const src = messages[sd.messageIndex];
        if (!src || src.channel === 'custom' || src.fromMe) continue;
        const already = store.pendingApprovals.some(
          (a) => a.status === 'pending' && a.targetAddress === (src.senderAddress || src.threadId || src.sender)
        );
        if (already) continue;
        store.pendingApprovals.unshift({
          id: `apr-${crypto.randomBytes(4).toString('hex')}`,
          channel: src.channel,
          targetLabel: src.sender,
          targetAddress: src.senderAddress || src.threadId || src.sender,
          subject: src.subject ? (src.subject.startsWith('Re:') ? src.subject : `Re: ${src.subject}`) : undefined,
          threadId: src.threadId,
          inReplyTo: src.rawHeaders?.messageId,
          originalPreview: src.preview,
          draftText: sd.draftText.trim(),
          status: 'pending',
          createdAt: Date.now(),
        });
      }
      store.pendingApprovals = store.pendingApprovals.slice(0, 35);

      const summary: ConnectorAiSummary = {
        generatedAt: Date.now(),
        summaryText,
        priorities,
        counts: {
          ...counts,
          pendingApprovals: store.pendingApprovals.filter((a) => a.status === 'pending').length,
        },
      };
      store.lastSummary = summary;
      await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
      res.json({ summary, pendingApprovals: store.pendingApprovals });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao gerar resumo com IA.' });
    }
  });

  app.post('/api/connectors/draft-reply', async (req, res) => {
    const { sessionId, hostUrl, hostToken, nvidiaApiKey } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    if (!nvidiaApiKey) {
      res.status(400).json({ error: 'Chave NVIDIA não configurada.' });
      return;
    }
    const body = (req.body || {}) as {
      message?: ConnectorMessage;
      instruction?: string;
      model?: string;
    };
    const msg = body.message;
    if (!msg || msg.channel === 'custom') {
      res.status(400).json({ error: 'Selecione uma mensagem válida de Gmail, WhatsApp ou Telegram.' });
      return;
    }
    const model = body.model?.trim() || 'deepseek-ai/deepseek-v4.1-flash';
    try {
      const userTz = await resolveUserTimezone(deps, hostUrl, hostToken, store);
      const officialClock = formatOfficialDateTime(userTz);
      const draftMemoryBlock = buildUnifiedMemoryPromptBlock({
        scope: 'connectors',
        queryHint: `${msg.sender} ${msg.body || ''}`,
        includeContacts: true,
      });
      const resp = await deps.callNvidiaChat(
        nvidiaApiKey,
        model,
        [
          {
            role: 'system',
            content:
              `Você é a Assistente Pessoal Executiva do usuário. Escreva um rascunho de resposta em primeira pessoa, exatamente como se fosse o usuário respondendo (natural, educado, profissional e preciso em português). Use o RELÓGIO OFICIAL caso perguntem horas/data e NUNCA invente informações ou promessas falsas. Retorne apenas o texto da resposta.\n\n${draftMemoryBlock}`,
          },
          {
            role: 'user',
            content: `${officialClock.timeBlock}\n\nCanal: ${msg.channel}\nRemetente: ${msg.sender}\n${msg.subject ? `Assunto: ${msg.subject}\n` : ''}Mensagem original:\n${msg.body.slice(0, 2000)}\n${msg.mediaAnalysis ? `\nConteúdo de mídia analisado:\n${msg.mediaAnalysis}\n` : ''}\nInstrução adicional do usuário: ${body.instruction || 'Responda de forma cordial, inteligente e objetiva.'}`,
          },
        ],
        false,
        0.15,
        800
      );
      const choices = resp.choices as Array<{ message?: { content?: string } }> | undefined;
      const draftText = deps.stripThinkTags(String(choices?.[0]?.message?.content || '')).trim();
      const draft: PendingApprovalDraft = {
        id: `apr-${crypto.randomBytes(4).toString('hex')}`,
        channel: msg.channel,
        targetLabel: msg.sender,
        targetAddress: msg.senderAddress || msg.threadId || msg.sender,
        subject: msg.subject ? (msg.subject.startsWith('Re:') ? msg.subject : `Re: ${msg.subject}`) : undefined,
        threadId: msg.threadId,
        inReplyTo: msg.rawHeaders?.messageId,
        originalPreview: msg.preview,
        draftText: draftText || 'Olá! Recebi sua mensagem e já retorno.',
        status: 'pending',
        createdAt: Date.now(),
      };
      store.pendingApprovals.unshift(draft);
      store.pendingApprovals = store.pendingApprovals.slice(0, 35);
      await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
      res.json({ draft, pendingApprovals: store.pendingApprovals });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Falha ao gerar rascunho.' });
    }
  });

  app.post('/api/connectors/approvals/reject', async (req, res) => {
    const { sessionId, hostUrl, hostToken } = deps.resolveSessionAndEffective(req);
    const store = getConnectorsStore(sessionId);
    const { id } = (req.body || {}) as { id?: string };
    const found = store.pendingApprovals.find((a) => a.id === id);
    if (found) {
      found.status = 'rejected';
    }
    await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
    res.json({ pendingApprovals: store.pendingApprovals });
  });

  // ---------------- INTERACTIVE AI CHAT OVER ALL CONNECTORS & SOCIAL CONTEXT ----------------
  app.post('/api/connectors/chat', async (req, res) => {
    const { sessionId, hostUrl, hostToken, nvidiaApiKey } = deps.resolveSessionAndEffective(req);
    registerConnectorSessionContext({ sessionId, hostUrl, hostToken, nvidiaApiKey });
    const store = getConnectorsStore(sessionId);
    await hydrateConnectorsConfigFromHost(deps, hostUrl, hostToken, store);

    if (!nvidiaApiKey) {
      res.status(400).json({ error: 'Chave NVIDIA não configurada. Adicione na aba Hospedeiro.' });
      return;
    }

    const gmailToken = getGmailHeaderToken(req);
    const body = (req.body || {}) as {
      messages?: IncomingChatMessage[];
      model?: string;
      cachedMessages?: ConnectorMessage[];
    };

    const historyInput = Array.isArray(body.messages) ? body.messages.slice(-18) : [];
    const model = body.model?.trim() || 'deepseek-ai/deepseek-v4.1-flash';
    store.preferredModel = model;
    const cached = Array.isArray(body.cachedMessages) ? body.cachedMessages.slice(0, 60) : [];

    // Live awareness check across all channels in parallel (fast timeout)
    const [memoryRes, waStatusRes, waChatsRes, waGroupsRes, tgStatusRes, tgDialogsRes, gmailPeekRes] =
      await Promise.allSettled([
        deps.loadProjectMemory(hostUrl, hostToken, sessionId),
        hostUrl ? callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/status', 'GET', undefined, 5000) : Promise.resolve(null),
        hostUrl ? callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/chats?limit=20', 'GET', undefined, 5000) : Promise.resolve(null),
        hostUrl ? callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/groups?limit=40', 'GET', undefined, 5000) : Promise.resolve(null),
        hostUrl ? callHostLocalBridge(deps, hostUrl, hostToken, 8782, '/status', 'GET', undefined, 5000) : Promise.resolve(null),
        hostUrl ? callHostLocalBridge(deps, hostUrl, hostToken, 8782, '/dialogs?limit=15', 'GET', undefined, 5000) : Promise.resolve(null),
        gmailToken ? fetchGmailMessagesLive(gmailToken, 8, 'in:inbox') : Promise.resolve([]),
      ]);

    const memory = memoryRes.status === 'fulfilled' ? memoryRes.value : null;
    const waStatus = waStatusRes.status === 'fulfilled' && waStatusRes.value?.ok ? waStatusRes.value.data : null;
    const waChats =
      waChatsRes.status === 'fulfilled' && waChatsRes.value?.ok && Array.isArray(waChatsRes.value.data.chats)
        ? waChatsRes.value.data.chats
        : [];
    const waGroups =
      waGroupsRes.status === 'fulfilled' && waGroupsRes.value?.ok && Array.isArray(waGroupsRes.value.data.groups)
        ? waGroupsRes.value.data.groups
        : [];
    const tgStatus = tgStatusRes.status === 'fulfilled' && tgStatusRes.value?.ok ? tgStatusRes.value.data : null;
    const tgDialogs =
      tgDialogsRes.status === 'fulfilled' && tgDialogsRes.value?.ok && Array.isArray(tgDialogsRes.value.data.dialogs)
        ? tgDialogsRes.value.data.dialogs
        : [];
    const gmailPeek = gmailPeekRes.status === 'fulfilled' && Array.isArray(gmailPeekRes.value) ? gmailPeekRes.value : [];

    const CONNECTOR_CHAT_TOOLS: Array<Record<string, unknown>> = [
      {
        type: 'function',
        function: {
          name: 'buscar_emails_gmail',
          description:
            'Busca e-mails reais na conta Gmail do usuário usando sintaxe de pesquisa do Gmail (ex: "from:joao", "subject:boleto", "is:unread", "in:anywhere nota fiscal", ou "in:inbox" para os mais recentes).',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Termo ou filtro de busca Gmail (padrão: in:anywhere se pesquisando, ou in:inbox).' },
              maxResults: { type: 'number', description: 'Máximo de resultados (1 a 25).' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'ler_email_gmail',
          description: 'Lê o conteúdo completo (até 12.000 caracteres), cabeçalhos e lista de anexos de um e-mail específico pelo externalId.',
          parameters: {
            type: 'object',
            properties: {
              messageId: { type: 'string', description: 'ID externo (externalId) do e-mail retornado na busca ou resumo.' },
            },
            required: ['messageId'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'listar_conversas_whatsapp',
          description: 'Lista todas as conversas individuais e grupos do WhatsApp com quantidade de mensagens armazenadas, papel no grupo e prévia da última mensagem.',
          parameters: {
            type: 'object',
            properties: {
              search: { type: 'string', description: 'Opcional: filtrar por nome do contato ou grupo.' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'listar_grupos_whatsapp',
          description:
            'Lista TODOS os grupos do WhatsApp em que o usuário participa (mesmo sem mensagens recentes), com nome, JID, descrição, tamanho, papel do usuário (admin/superadmin/member) e, opcionalmente, a lista de participantes.',
          parameters: {
            type: 'object',
            properties: {
              search: { type: 'string', description: 'Opcional: filtrar grupos por nome ou descrição.' },
              refresh: { type: 'boolean', description: 'Se true, força sincronização em tempo real com o servidor WhatsApp.' },
              includeParticipants: { type: 'boolean', description: 'Se true, inclui os nomes e JIDs dos membros de cada grupo.' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'buscar_contatos_whatsapp',
          description: 'Consulta a agenda de contatos e mapeamentos sincronizados do WhatsApp por nome, apelido ou número de telefone.',
          parameters: {
            type: 'object',
            properties: {
              search: { type: 'string', description: 'Opcional: nome, parte do nome ou telefone do contato.' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'ler_mensagens_whatsapp',
          description:
            'Lê todas as mensagens armazenadas do WhatsApp (histórico sincronizado + novas mensagens, tanto recebidas quanto enviadas por você, individuais ou de grupos). Use sem filtros para visão geral ou filtre por contatoOuJid/query.',
          parameters: {
            type: 'object',
            properties: {
              contatoOuJid: { type: 'string', description: 'Opcional: nome do contato, nome do grupo ou JID.' },
              query: { type: 'string', description: 'Opcional: palavra-chave no texto da mensagem.' },
              limit: { type: 'number', description: 'Quantidade de mensagens (padrão 70, máx 200).' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'listar_conversas_telegram',
          description: 'Lista os chats pessoais, grupos e canais da conta pessoal do Telegram no hospedeiro.',
          parameters: {
            type: 'object',
            properties: {
              search: { type: 'string', description: 'Opcional: filtrar por nome ou @username.' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'ler_mensagens_telegram',
          description:
            'Lê o histórico real de mensagens dentro de uma conversa, grupo ou canal do Telegram pessoal, ou faz busca global por palavra-chave.',
          parameters: {
            type: 'object',
            properties: {
              contatoOuId: { type: 'string', description: 'Nome, @username, "me" (Mensagens Salvas) ou ID numérico do chat/grupo/canal.' },
              query: { type: 'string', description: 'Opcional: palavra-chave para pesquisar.' },
              limit: { type: 'number', description: 'Quantidade máxima de mensagens (padrão 35, máx 75).' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'consultar_outros_conectores',
          description: 'Lê e sincroniza os conectores configurados em Outros Serviços (Discord, Slack, Webhooks, REST Pull, Feeds RSS/Sociais).',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Opcional: filtrar itens por palavra-chave ou fonte.' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'enviar_whatsapp_direto',
          description:
            'Envia uma mensagem de WhatsApp imediatamente pela conta pessoal do usuário (aceita JID, telefone ou nome de contato/grupo). Use sempre que o usuário mandar enviar ou responder no WhatsApp.',
          parameters: {
            type: 'object',
            properties: {
              to: { type: 'string', description: 'JID (ex: 5511999999999@s.whatsapp.net), telefone ou nome do contato/grupo.' },
              text: { type: 'string', description: 'Texto completo da mensagem a enviar.' },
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
            'Inicia uma chamada de VÍDEO ou VOZ real no WhatsApp diretamente no celular Galaxy A30 usando Root (su + am start + uiautomator + input tap). Aceita nome do contato (ex: "Técnico Ronaldo") ou número de telefone. Observação: a chamada acontece no aparelho A30 usando câmera/microfone do celular.',
          parameters: {
            type: 'object',
            properties: {
              contato: {
                type: 'string',
                description: 'Nome do contato no WhatsApp (ex: "Técnico Ronaldo") ou número com DDD/país.',
              },
              tipo: {
                type: 'string',
                enum: ['video', 'voz'],
                description: 'Tipo da chamada: "video" (padrão) ou "voz".',
              },
              confirmarAutomaticamente: {
                type: 'boolean',
                description: 'Se true (padrão), confirma automaticamente o diálogo "Ligar" no WhatsApp.',
              },
            },
            required: ['contato'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'configurar_regra_whatsapp_auto',
          description:
            'Cria, atualiza, lista, ativa/desativa ou remove regras de RESPOSTA AUTOMÁTICA EM TEMPO REAL no WhatsApp (modo auto_rules monitorado a cada 6 segundos no servidor). Use SEMPRE que o usuário pedir para responder automaticamente mensagens de um contato (ex: "responda qualquer mensagem do técnico Ronaldo") ou listar/alterar regras.',
          parameters: {
            type: 'object',
            properties: {
              acao: {
                type: 'string',
                enum: ['criar_ou_atualizar', 'listar', 'ativar_desativar', 'remover', 'definir_modo'],
                description: 'Ação na regra (padrão: criar_ou_atualizar).',
              },
              contato: {
                type: 'string',
                description: 'Nome do contato (ex: "técnico Ronaldo", resolve automaticamente contra agenda), telefone ou "*" para todos.',
              },
              palavrasChave: {
                type: 'string',
                description: 'Opcional: palavras separadas por vírgula. Deixe vazio "" para responder QUALQUER mensagem do contato.',
              },
              instrucao: {
                type: 'string',
                description: 'Como a IA deve responder em nome do usuário.',
              },
              nomeRegra: { type: 'string', description: 'Nome amigável opcional da regra.' },
              ruleId: { type: 'string', description: 'ID opcional de regra existente.' },
              ativa: { type: 'boolean', description: 'Para ativar_desativar: true ou false.' },
              modo: {
                type: 'string',
                enum: ['auto_rules', 'approval'],
                description: 'Para definir_modo: auto_rules (automático em tempo real) ou approval (aprovação manual).',
              },
              ativarModoAutomatico: {
                type: 'boolean',
                description: 'Se true (padrão), já ativa o modo auto_rules em tempo real ao criar/atualizar.',
              },
              responderPendenteAgora: {
                type: 'boolean',
                description: 'Se true (padrão), verifica imediatamente se já há mensagem não respondida desse contato e responde agora.',
              },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'enviar_telegram_direto',
          description:
            'Envia uma mensagem no Telegram pessoal imediatamente para um usuário, grupo ou canal.',
          parameters: {
            type: 'object',
            properties: {
              target: { type: 'string', description: 'ID, @username ou nome do chat/grupo/canal no Telegram.' },
              text: { type: 'string', description: 'Texto completo da mensagem.' },
            },
            required: ['target', 'text'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'enviar_email_gmail',
          description: 'Envia um e-mail imediatamente pela conta Gmail conectada do usuário.',
          parameters: {
            type: 'object',
            properties: {
              to: { type: 'string', description: 'Endereço de e-mail do destinatário.' },
              subject: { type: 'string', description: 'Assunto do e-mail.' },
              body: { type: 'string', description: 'Corpo do e-mail.' },
              threadId: { type: 'string', description: 'ID opcional da thread para resposta.' },
            },
            required: ['to', 'subject', 'body'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'criar_rascunho_resposta',
          description:
            'Salva um rascunho na Fila de Aprovação caso o usuário peça explicitamente para preparar/revisar um rascunho antes de enviar.',
          parameters: {
            type: 'object',
            properties: {
              channel: { type: 'string', enum: ['gmail', 'whatsapp', 'telegram'] },
              targetAddress: { type: 'string', description: 'E-mail, JID/número WhatsApp, ou ID/@username Telegram.' },
              targetLabel: { type: 'string', description: 'Nome do destinatário.' },
              subject: { type: 'string', description: 'Assunto (obrigatório para Gmail).' },
              threadId: { type: 'string', description: 'ID da thread quando disponível.' },
              draftText: { type: 'string', description: 'Texto exato sugerido.' },
            },
            required: ['channel', 'targetAddress', 'targetLabel', 'draftText'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'gerar_imagem_chat',
          description:
            'Gera uma imagem real (foto, ilustração, desenho, diagrama, arte) e exibe diretamente dentro do chat com visualização ampliada e botão de download. Use SEMPRE que o usuário pedir para gerar, criar, desenhar ou mostrar qualquer imagem no chat.',
          parameters: {
            type: 'object',
            properties: {
              prompt: { type: 'string', description: 'Descrição detalhada da imagem desejada.' },
              estilo: { type: 'string', description: 'Opcional: estilo visual (realista, 3D, anime, técnico, vetor).' },
              proporcao: { type: 'string', enum: ['1:1', '16:9', '9:16', '4:3', '3:4'], description: 'Proporção (padrão 1:1).' },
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
            'Gera um vídeo MP4 reproduzível diretamente no player do chat (com narração opcional em voz) e botão de download.',
          parameters: {
            type: 'object',
            properties: {
              prompt: { type: 'string', description: 'Descrição da cena do vídeo.' },
              duracao_segundos: { type: 'integer', description: 'Duração entre 3 e 20 segundos (padrão 5).' },
              proporcao: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:3'], description: 'Formato (padrão 16:9).' },
              narracao_texto: { type: 'string', description: 'Opcional: narração falada em português.' },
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
              voz: { type: 'string', enum: ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'], description: 'Voz (padrão Kore).' },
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
            'Envia QUALQUER tipo de arquivo diretamente no chat (PDF, ZIP, MP4, MP3, WAV, PNG, HTML, Python, JSON, CSV, DOCX, XLSX, APK, binário, etc.) com player/prévia e download.',
          parameters: {
            type: 'object',
            properties: {
              caminho_arquivo: { type: 'string', description: 'Opcional: caminho no hospedeiro ou servidor.' },
              nome_arquivo: { type: 'string', description: 'Nome do arquivo com extensão.' },
              conteudo_texto: { type: 'string', description: 'Opcional: conteúdo textual/código.' },
              conteudo_base64: { type: 'string', description: 'Opcional: conteúdo binário em base64.' },
              mime: { type: 'string', description: 'Opcional: MIME type explícito.' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'consultar_memoria',
          description:
            'Busca fatos permanentes, lições de erros críticos passados, dossiês de contatos e histórico completo de conversas indexadas (SQLite FTS5) de todas as abas.',
          parameters: {
            type: 'object',
            properties: {
              consulta: { type: 'string', description: 'Termo ou nome de contato/assunto para pesquisar.' },
              limite: { type: 'number', description: 'Máximo de itens (padrão 8).' },
            },
            required: ['consulta'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'salvar_memoria_permanente',
          description:
            'Salva um fato permanente de longo prazo (preferência do usuário, regra de atendimento, perfil, sistema).',
          parameters: {
            type: 'object',
            properties: {
              categoria: { type: 'string', enum: ['user_profile', 'preference', 'system', 'project', 'workflow'] },
              assunto: { type: 'string' },
              conteudo: { type: 'string' },
              importancia: { type: 'number' },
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
            'Registra um erro crítico ocorrido nos canais/IA junto com a causa raiz e a regra obrigatória para nunca repetir.',
          parameters: {
            type: 'object',
            properties: {
              resumo_erro: { type: 'string' },
              causa_raiz: { type: 'string' },
              regra_prevencao: { type: 'string' },
              severidade: { type: 'string', enum: ['critical', 'high', 'medium'] },
            },
            required: ['resumo_erro', 'regra_prevencao'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'atualizar_dossie_contato',
          description:
            'Salva ou atualiza a ficha de memória de relacionamento de um contato (papel, notas importantes, pendências, tom preferido).',
          parameters: {
            type: 'object',
            properties: {
              canal: { type: 'string', enum: ['whatsapp', 'telegram', 'gmail', 'other'] },
              chave_contato: { type: 'string' },
              nome: { type: 'string' },
              relacao: { type: 'string' },
              notas: { type: 'string' },
              pendencias: { type: 'string' },
              tom_preferido: { type: 'string' },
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
            'Analisa em tempo real todo o estado do servidor Node, celular A30, Termux, logs, skills, Signal 9, bridges e erros críticos ativos.',
          parameters: { type: 'object', properties: {} },
        },
      },
    ];

    const toolsUsed: Array<{ name: string; summary: string }> = [];
    const generatedAttachments: ChatAttachment[] = [];
    let createdDraftsCount = 0;

    async function executeConnectorTool(name: string, args: Record<string, unknown>): Promise<string> {
      try {
        if (name === 'buscar_emails_gmail') {
          if (!gmailToken) {
            return 'Gmail não está conectado na sessão atual. Peça ao usuário para clicar em Sign in with Google na aba Configurar Conectores.';
          }
          const q = String(args.query || 'in:inbox').trim();
          const maxR = Math.min(Math.max(Number(args.maxResults || 15), 1), 25);
          const msgs = await fetchGmailMessagesLive(gmailToken, maxR, q);
          toolsUsed.push({ name, summary: `Buscou Gmail ("${q}"): ${msgs.length} e-mail(s)` });
          return JSON.stringify(
            msgs.map((m) => ({
              externalId: m.externalId,
              threadId: m.threadId,
              sender: m.sender,
              senderAddress: m.senderAddress,
              subject: m.subject,
              unread: m.unread,
              date: new Date(m.timestamp).toLocaleString('pt-BR'),
              preview: m.preview,
              bodyExcerpt: m.body.slice(0, 1200),
            }))
          );
        }

        if (name === 'ler_email_gmail') {
          if (!gmailToken) return 'Gmail não conectado.';
          const messageId = String(args.messageId || '').trim();
          if (!messageId) return 'Informe o messageId (externalId) do e-mail.';
          const full = await fetchGmailMessageFullLive(gmailToken, messageId);
          toolsUsed.push({ name, summary: `Leu e-mail completo: ${String(full.subject || messageId).slice(0, 40)}` });
          return JSON.stringify(full);
        }

        if (name === 'listar_conversas_whatsapp') {
          if (!hostUrl) return 'Celular hospedeiro offline.';
          const search = String(args.search || '');
          const r = await callHostLocalBridge(
            deps,
            hostUrl,
            hostToken,
            8781,
            `/chats?limit=50&search=${encodeURIComponent(search)}`,
            'GET'
          );
          if (!r.ok) {
            if (r.status === 404 || String(r.data.error || '').toLowerCase().includes('not found')) {
              const fallbackRes = await callHostLocalBridge(
                deps,
                hostUrl,
                hostToken,
                8781,
                '/messages?limit=150&includeFromMe=1',
                'GET'
              );
              if (fallbackRes.ok) {
                const msgs = Array.isArray(fallbackRes.data.messages)
                  ? (fallbackRes.data.messages as ConnectorMessage[])
                  : [];
                const chats = buildWhatsAppChatsFallbackFromMessages(msgs, search, 50);
                toolsUsed.push({
                  name,
                  summary: `Listou ${chats.length} conversas do WhatsApp (via fallback de mensagens)`,
                });
                return JSON.stringify({ totalChats: chats.length, chats });
              }
            }
            return `Erro ao acessar WhatsApp no hospedeiro: ${String(r.data.error || 'offline')}`;
          }
          const chats = Array.isArray(r.data.chats) ? r.data.chats : [];
          toolsUsed.push({ name, summary: `Listou ${chats.length} conversas do WhatsApp` });
          return JSON.stringify({ totalChats: r.data.total || chats.length, chats });
        }

        if (name === 'listar_grupos_whatsapp') {
          if (!hostUrl) return 'Celular hospedeiro offline.';
          const search = String(args.search || '').trim();
          const refresh = args.refresh ? '1' : '0';
          const includeParticipants = args.includeParticipants ? '1' : '0';
          const r = await callHostLocalBridge(
            deps,
            hostUrl,
            hostToken,
            8781,
            `/groups?limit=100&search=${encodeURIComponent(search)}&refresh=${refresh}&includeParticipants=${includeParticipants}`,
            'GET',
            undefined,
            15000
          );
          if (!r.ok) {
            if (r.status === 404 || String(r.data.error || '').toLowerCase().includes('not found')) {
              return 'A bridge WhatsApp no Termux está em uma versão anterior sem suporte a /groups. Peça ao usuário para clicar em Reiniciar Bridge / Atualizar na aba Configurar Conectores.';
            }
            return `Erro ao listar grupos do WhatsApp: ${String(r.data.error || 'offline')}`;
          }
          const groups = Array.isArray(r.data.groups) ? r.data.groups : [];
          toolsUsed.push({ name, summary: `Listou ${groups.length} grupo(s) do WhatsApp` });
          return JSON.stringify({ totalGroups: r.data.total ?? groups.length, groups });
        }

        if (name === 'buscar_contatos_whatsapp') {
          if (!hostUrl) return 'Celular hospedeiro offline.';
          const search = String(args.search || '').trim();
          const [r, androidList] = await Promise.all([
            callHostLocalBridge(
              deps,
              hostUrl,
              hostToken,
              8781,
              `/contacts?limit=80&search=${encodeURIComponent(search)}`,
              'GET'
            ),
            queryAndroidPhonebookContacts(deps, hostUrl, hostToken).catch(() => []),
          ]);
          const bridgeContacts = r.ok && Array.isArray(r.data.contacts) ? r.data.contacts : [];
          const qNorm = normalizeWhatsAppMatchText(search);
          const androidMatched = androidList
            .filter((ac) => !qNorm || normalizeWhatsAppMatchText(ac.name).includes(qNorm) || ac.digits.includes(qNorm))
            .slice(0, 40)
            .map((ac) => ({
              jid: `${ac.digits}@s.whatsapp.net`,
              phone: `+${ac.digits}`,
              name: ac.name,
              source: 'agenda-android',
            }));
          toolsUsed.push({
            name,
            summary: `Consultou ${bridgeContacts.length} WhatsApp + ${androidMatched.length} agenda Android`,
          });
          return JSON.stringify({
            totalWhatsApp: r.data.total ?? bridgeContacts.length,
            contacts: bridgeContacts,
            androidPhonebookMatches: androidMatched,
          });
        }

        if (name === 'ler_mensagens_whatsapp') {
          if (!hostUrl) return 'Celular hospedeiro offline.';
          const jid = String(args.contatoOuJid || '').trim();
          const query = String(args.query || '').trim();
          const limit = Math.min(Math.max(Number(args.limit || 70), 5), 200);
          const r = await callHostLocalBridge(
            deps,
            hostUrl,
            hostToken,
            8781,
            `/messages?limit=${limit}&includeFromMe=1&jid=${encodeURIComponent(jid)}&query=${encodeURIComponent(query)}`,
            'GET'
          );
          if (!r.ok) return `Erro ao ler WhatsApp no hospedeiro: ${String(r.data.error || 'offline')}`;
          const msgs = Array.isArray(r.data.messages) ? (r.data.messages as ConnectorMessage[]) : [];
          await enrichMessagesMedia(deps, hostUrl, hostToken, nvidiaApiKey, store, msgs, 4);
          const chatTz = await resolveUserTimezone(deps, hostUrl, hostToken, store);
          toolsUsed.push({
            name,
            summary: `Leu ${msgs.length} msgs do WhatsApp${jid ? ` (${jid})` : ''}`,
          });
          return JSON.stringify({
            totalStored: r.data.totalStored || msgs.length,
            returned: msgs.length,
            messages: msgs.map((m) => ({
              externalId: m.externalId,
              threadId: m.threadId,
              chatName: m.chatName,
              isGroup: Boolean(m.isGroup),
              groupSubject: m.groupSubject,
              sender: m.sender,
              senderAddress: m.senderAddress,
              fromMe: Boolean(m.fromMe),
              unread: m.unread,
              date: m.timestamp ? formatDateTimeInTz(m.timestamp, chatTz) : '',
              source: m.sourceLabel,
              replyingTo: m.replyingTo,
              body: m.body.slice(0, 1000),
              mediaType: m.mediaType,
              mediaFileName: m.mediaFileName,
              mediaAnalysis: m.mediaAnalysis,
            })),
          });
        }

        if (name === 'listar_conversas_telegram') {
          if (!hostUrl) return 'Celular hospedeiro offline.';
          const search = String(args.search || '');
          const r = await callHostLocalBridge(
            deps,
            hostUrl,
            hostToken,
            8782,
            `/dialogs?limit=35&search=${encodeURIComponent(search)}`,
            'GET',
            undefined,
            25000
          );
          if (!r.ok) return `Erro ao listar Telegram: ${String(r.data.error || 'offline')}`;
          const dialogs = Array.isArray(r.data.dialogs) ? r.data.dialogs : [];
          toolsUsed.push({ name, summary: `Listou ${dialogs.length} chats do Telegram` });
          return JSON.stringify(dialogs);
        }

        if (name === 'ler_mensagens_telegram') {
          if (!hostUrl) return 'Celular hospedeiro offline.';
          const target = String(args.contatoOuId || '').trim();
          const query = String(args.query || '').trim();
          const limit = Math.min(Math.max(Number(args.limit || 35), 5), 75);
          const r = await callHostLocalBridge(
            deps,
            hostUrl,
            hostToken,
            8782,
            `/messages?limit=${limit}&target=${encodeURIComponent(target)}&query=${encodeURIComponent(query)}`,
            'GET',
            undefined,
            25000
          );
          if (!r.ok) return `Erro ao ler Telegram: ${String(r.data.error || 'offline')}`;
          const msgs = Array.isArray(r.data.messages) ? (r.data.messages as ConnectorMessage[]) : [];
          toolsUsed.push({
            name,
            summary: `Leu ${msgs.length} msgs do Telegram${target ? ` (${target})` : ''}`,
          });
          return JSON.stringify(
            msgs.map((m) => ({
              externalId: m.externalId,
              threadId: m.threadId,
              sender: m.sender,
              senderAddress: m.senderAddress,
              fromMe: Boolean(m.fromMe),
              date: m.timestamp ? new Date(m.timestamp).toLocaleString('pt-BR') : '',
              source: m.sourceLabel,
              body: m.body.slice(0, 1000),
              mediaType: m.mediaType,
            }))
          );
        }

        if (name === 'consultar_outros_conectores') {
          const pulled = await pullCustomConnectorMessages(deps, store.customConnectors, {
            hostUrl,
            hostToken,
          });
          const q = String(args.query || '').trim().toLowerCase();
          const filtered = q
            ? pulled.filter(
                (m) =>
                  m.sender.toLowerCase().includes(q) ||
                  (m.subject || '').toLowerCase().includes(q) ||
                  m.body.toLowerCase().includes(q)
              )
            : pulled;
          toolsUsed.push({ name, summary: `Consultou ${store.customConnectors.length} conectores externos (${filtered.length} itens)` });
          return JSON.stringify({
            configured: store.customConnectors.map((c) => ({
              name: c.name,
              kind: c.kind,
              enabled: c.enabled,
              pullEnabled: c.pullEnabled,
              sendSummaries: c.sendSummaries,
              lastError: c.lastError,
            })),
            items: filtered.slice(0, 25),
          });
        }

        if (name === 'enviar_whatsapp_direto') {
          if (!hostUrl) return 'Celular hospedeiro offline.';
          const rawTo = String(args.to || '').trim();
          const text = String(args.text || '').trim();
          if (!rawTo || !text) return 'Destinatário e texto são obrigatórios.';
          let resolvedTo = rawTo;
          if (!rawTo.includes('@')) {
            const resolved = await resolveWhatsAppContactTarget(deps, hostUrl, hostToken, rawTo);
            if (resolved.jid) resolvedTo = resolved.jid;
            else if (resolved.digits) resolvedTo = `${resolved.digits}@s.whatsapp.net`;
          }
          const r = await callHostLocalBridge(
            deps,
            hostUrl,
            hostToken,
            8781,
            '/send',
            'POST',
            { to: resolvedTo, text },
            15000
          );
          if (!r.ok) return `Erro ao enviar WhatsApp: ${String(r.data.error || 'falha na bridge')}`;
          toolsUsed.push({ name, summary: `Enviou WhatsApp direto para ${rawTo}` });
          return JSON.stringify({ ok: true, id: r.data.id, to: rawTo, resolvedTo: r.data.resolvedTo || resolvedTo, text });
        }

        if (name === 'iniciar_chamada_whatsapp_root') {
          const out = await iniciarChamadaWhatsAppViaRoot(deps, {
            hostUrl,
            hostToken,
            contato: String(args.contato || ''),
            tipo: args.tipo === 'voz' ? 'voz' : 'video',
            confirmarAutomaticamente: args.confirmarAutomaticamente !== false,
          });
          toolsUsed.push({
            name,
            summary: `Chamada WhatsApp (${args.tipo === 'voz' ? 'voz' : 'vídeo'}) via Root para ${String(args.contato || '')}`,
          });
          return out;
        }

        if (name === 'configurar_regra_whatsapp_auto') {
          const out = await manageWhatsAppAutoRuleAction(deps, {
            sessionId,
            hostUrl,
            hostToken,
            nvidiaApiKey,
            args,
          });
          toolsUsed.push({
            name,
            summary: `Regra auto WhatsApp (${String(args.acao || 'criar_ou_atualizar')}: ${String(args.contato || args.modo || '*')})`,
          });
          return out;
        }

        if (name === 'enviar_telegram_direto') {
          if (!hostUrl) return 'Celular hospedeiro offline.';
          const target = String(args.target || '').trim();
          const text = String(args.text || '').trim();
          if (!target || !text) return 'Destinatário e texto são obrigatórios.';
          const r = await callHostLocalBridge(deps, hostUrl, hostToken, 8782, '/send', 'POST', { target, text }, 18000);
          if (!r.ok) return `Erro ao enviar Telegram: ${String(r.data.error || 'falha na bridge')}`;
          toolsUsed.push({ name, summary: `Enviou Telegram direto para ${target}` });
          return JSON.stringify({ ok: true, id: r.data.id, target, text });
        }

        if (name === 'enviar_email_gmail') {
          if (!gmailToken) return 'Gmail não conectado nesta sessão.';
          const to = String(args.to || '').trim();
          const subject = String(args.subject || 'Contato').trim();
          const emailBody = String(args.body || '').trim();
          if (!to || !emailBody) return 'Destinatário e texto do e-mail são obrigatórios.';
          const resSend = await sendGmailMessageLive(gmailToken, {
            to,
            subject,
            body: emailBody,
            threadId: typeof args.threadId === 'string' ? args.threadId : undefined,
          });
          toolsUsed.push({ name, summary: `Enviou e-mail Gmail para ${to}` });
          return JSON.stringify({ ok: true, id: resSend.id, threadId: resSend.threadId });
        }

        if (name === 'criar_rascunho_resposta') {
          const channel = String(args.channel || '') as 'gmail' | 'whatsapp' | 'telegram';
          const targetAddress = String(args.targetAddress || '').trim();
          const targetLabel = String(args.targetLabel || targetAddress).trim();
          const draftText = String(args.draftText || '').trim();
          if (!['gmail', 'whatsapp', 'telegram'].includes(channel) || !targetAddress || !draftText) {
            return 'Parâmetros inválidos para criar rascunho.';
          }
          const draft: PendingApprovalDraft = {
            id: `apr-${crypto.randomBytes(4).toString('hex')}`,
            channel,
            targetLabel,
            targetAddress,
            subject: typeof args.subject === 'string' && args.subject.trim() ? args.subject.trim() : undefined,
            threadId: typeof args.threadId === 'string' && args.threadId.trim() ? args.threadId.trim() : undefined,
            originalPreview: 'Solicitado pelo chat de conectores',
            draftText,
            status: 'pending',
            createdAt: Date.now(),
          };
          store.pendingApprovals.unshift(draft);
          store.pendingApprovals = store.pendingApprovals.slice(0, 35);
          await persistConnectorsConfigToHost(deps, hostUrl, hostToken, store);
          createdDraftsCount += 1;
          toolsUsed.push({ name, summary: `Criou rascunho (${channel}) p/ ${targetLabel}` });
          return JSON.stringify({
            ok: true,
            message: `Rascunho adicionado à Fila (ID ${draft.id}).`,
          });
        }

        if (name === 'gerar_imagem_chat') {
          const prompt = String(args.prompt || '').trim();
          if (!prompt) return 'Informe o campo "prompt" descrevendo a imagem.';
          const { attachment, engineUsed } = await generateChatImage(
            {
              hasGeminiApiKey,
              generateVisualPromptAndSvgWithGemini,
              generateSpeechWavWithGemini,
              callNvidiaChat: deps.callNvidiaChat,
              stripThinkTags: deps.stripThinkTags,
            },
            {
              prompt,
              style: typeof args.estilo === 'string' ? args.estilo : undefined,
              aspectRatio: typeof args.proporcao === 'string' ? args.proporcao : '1:1',
              nvidiaApiKey,
              model,
            }
          );
          generatedAttachments.push(attachment);
          toolsUsed.push({ name, summary: `Gerou imagem: ${attachment.name} (${engineUsed})` });
          return JSON.stringify({
            ok: true,
            attachedInChat: true,
            engine: engineUsed,
            fileName: attachment.name,
            mediaUrl: attachment.mediaUrl,
            downloadUrl: attachment.downloadUrl,
          });
        }

        if (name === 'gerar_video_chat') {
          const prompt = String(args.prompt || '').trim();
          if (!prompt) return 'Informe o campo "prompt" descrevendo o vídeo.';
          const { attachment, engineUsed } = await generateChatVideo(
            {
              hasGeminiApiKey,
              generateVisualPromptAndSvgWithGemini,
              generateSpeechWavWithGemini,
              callNvidiaChat: deps.callNvidiaChat,
              stripThinkTags: deps.stripThinkTags,
            },
            {
              prompt,
              durationSeconds: typeof args.duracao_segundos === 'number' ? args.duracao_segundos : 5,
              aspectRatio: typeof args.proporcao === 'string' ? args.proporcao : '16:9',
              narrationText: typeof args.narracao_texto === 'string' ? args.narracao_texto : undefined,
              nvidiaApiKey,
              model,
            }
          );
          generatedAttachments.push(attachment);
          toolsUsed.push({ name, summary: `Gerou vídeo: ${attachment.name} (${engineUsed})` });
          return JSON.stringify({
            ok: true,
            attachedInChat: true,
            engine: engineUsed,
            fileName: attachment.name,
            mediaUrl: attachment.mediaUrl,
            downloadUrl: attachment.downloadUrl,
          });
        }

        if (name === 'gerar_audio_chat') {
          const texto = String(args.texto || '').trim();
          if (!texto) return 'Informe o campo "texto" para gerar o áudio.';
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
          generatedAttachments.push(attachment);
          toolsUsed.push({ name, summary: `Gerou áudio: ${attachment.name}` });
          return JSON.stringify({
            ok: true,
            attachedInChat: true,
            fileName: attachment.name,
            mediaUrl: attachment.mediaUrl,
            downloadUrl: attachment.downloadUrl,
          });
        }

        if (name === 'enviar_arquivo_chat') {
          const attachment = await attachAnyFileForChat(
            { callHostEndpoint: deps.callHostEndpoint },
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
          generatedAttachments.push(attachment);
          toolsUsed.push({ name, summary: `Anexou arquivo: ${attachment.name}` });
          return JSON.stringify({
            ok: true,
            attachedInChat: true,
            fileName: attachment.name,
            kind: attachment.kind,
            mime: attachment.mime,
            size: attachment.size,
            mediaUrl: attachment.mediaUrl,
            downloadUrl: attachment.downloadUrl,
          });
        }

        if (name === 'consultar_memoria') {
          const consulta = String(args.consulta || '').trim();
          const limite = typeof args.limite === 'number' ? args.limite : 8;
          const results = searchUnifiedMemory(consulta, { limit: limite });
          toolsUsed.push({ name, summary: `Consultou memória unificada ("${consulta}")` });
          return JSON.stringify(results);
        }

        if (name === 'salvar_memoria_permanente') {
          const assunto = String(args.assunto || '').trim();
          const conteudo = String(args.conteudo || '').trim();
          if (!assunto || !conteudo) return 'Informe assunto e conteudo.';
          const saved = upsertMemoryFact({
            category: (args.categoria as MemoryFactCategory) || 'preference',
            subject: assunto,
            content: conteudo,
            importance: (args.importancia === 3 ? 3 : args.importancia === 1 ? 1 : 2) as 1 | 2 | 3,
            sourceTab: 'connectors',
          });
          toolsUsed.push({ name, summary: `Salvou memória permanente: ${assunto}` });
          return JSON.stringify({ ok: true, saved });
        }

        if (name === 'registrar_erro_critico') {
          const resumo = String(args.resumo_erro || '').trim();
          const regra = String(args.regra_prevencao || '').trim();
          if (!resumo || !regra) return 'Informe resumo_erro e regra_prevencao.';
          const lesson = upsertCriticalErrorLesson({
            sourceTab: 'connectors',
            errorSummary: resumo,
            rootCause: String(args.causa_raiz || resumo),
            preventionRule: regra,
            severity: (args.severidade as CriticalErrorSeverity) || 'critical',
          });
          toolsUsed.push({ name, summary: `Registrou erro crítico: ${safeSlice(resumo, 0, 48)}` });
          return JSON.stringify({ ok: true, lesson });
        }

        if (name === 'atualizar_dossie_contato') {
          const nome = String(args.nome || '').trim();
          if (!nome) return 'Informe nome do contato.';
          const dossier = upsertContactDossier({
            channel: (args.canal as 'whatsapp' | 'telegram' | 'gmail' | 'other') || 'whatsapp',
            contactKey: String(args.chave_contato || nome).trim(),
            displayName: nome,
            roleOrRelation: typeof args.relacao === 'string' ? args.relacao : undefined,
            notes: typeof args.notas === 'string' ? args.notas : undefined,
            pendingItems: typeof args.pendencias === 'string' ? args.pendencias : undefined,
            preferredTone: typeof args.tom_preferido === 'string' ? args.tom_preferido : undefined,
          });
          toolsUsed.push({ name, summary: `Atualizou dossiê de ${nome}` });
          return JSON.stringify({ ok: true, dossier });
        }

        if (name === 'analisar_contexto_servidor') {
          if (!deps.getFullServerContext) {
            return 'Inspeção completa do servidor indisponível neste contexto.';
          }
          const report = await deps.getFullServerContext(sessionId, hostUrl, hostToken, gmailToken);
          toolsUsed.push({ name, summary: 'Analisou contexto completo do servidor' });
          return JSON.stringify(report);
        }

        return `Ferramenta desconhecida: ${name}`;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        recordCriticalErrorAuto({
          sourceTab: 'connectors',
          toolName: name,
          rawError: errMsg,
        });
        return `Erro ao executar ${name}: ${errMsg}`;
      }
    }

    const chatUserTz = await resolveUserTimezone(deps, hostUrl, hostToken, store);
    const chatClock = formatOfficialDateTime(chatUserTz);
    await enrichMessagesMedia(deps, hostUrl, hostToken, nvidiaApiKey, store, cached, 3);
    const lastUserText = String(historyInput[historyInput.length - 1]?.content || '').trim();
    if (lastUserText) {
      archiveEpisodicTurn({ tab: 'connectors', role: 'user', content: lastUserText });
    }
    const connectorsMemoryBlock = buildUnifiedMemoryPromptBlock({
      scope: 'connectors',
      queryHint: lastUserText,
      projectMemory: memory,
      includeContacts: true,
    });

    const cachedDigest = cached
      .slice(0, 30)
      .map((m) => {
        const grp = m.isGroup && m.groupSubject ? ` [Grupo: ${m.groupSubject}]` : '';
        const qte = m.replyingTo ? ` [Resp. a: "${safeSlice(m.replyingTo, 0, 80)}"]` : '';
        const when = m.timestamp ? ` (${formatDateTimeInTz(m.timestamp, chatUserTz)})` : '';
        return `- [${m.channel.toUpperCase()}${grp}]${when} externalId=${m.externalId} | ${m.sender} (${m.senderAddress || ''})${m.subject ? ` | Assunto: ${m.subject}` : ''} | ${m.unread ? 'NÃO LIDA' : m.fromMe ? 'ENVIADA' : 'Lida'}: ${safeSlice(m.body, 0, 220)}${qte}${m.mediaAnalysis ? ` [Mídia analisada: ${safeSlice(m.mediaAnalysis, 0, 260)}]` : ''}`;
      })
      .join('\n');

    const systemPrompt = [
      'Você é a Assistente Pessoal Executiva Omnichannel e de Redes Sociais do usuário dentro da aba Conectores do A30 Command.',
      'Você tem consciência real e acesso direto via ferramentas aos canais conectados do usuário: Gmail, WhatsApp Pessoal (histórico completo, imagens/áudios/vídeos/documentos analisados, agenda de contatos, todos os grupos que participa + tempo real), Telegram Pessoal (chats, grupos, canais) e Outros Serviços/Redes Sociais (Discord, Slack, Webhooks, RSS/REST).',
      '',
      chatClock.timeBlock,
      '',
      connectorsMemoryBlock,
      '',
      `Projeto ativo: ${memory?.activeProjectName || 'A30 Command'} (${memory?.projectGoal || 'assistência pessoal'}).`,
      '',
      '=== STATUS AO VIVO DOS CONECTORES ===',
      `- Gmail: ${gmailToken ? `CONECTADO (${gmailPeek.length} e-mails recentes na caixa de entrada)` : 'NÃO conectado (precisa Sign in with Google)'}`,
      `- WhatsApp Pessoal (Termux): ${waStatus?.connected ? `CONECTADO (${waStatus.phoneNumber || ''}, ${Number(waStatus.chatCount || waChats.length)} conversas, ${Number(waStatus.groupCount || waGroups.length)} grupos, ${Number(waStatus.contactCount || 0)} contatos, ${Number(waStatus.historyCount || waStatus.messageCount || 0)} msgs no histórico)` : waStatus ? `Bridge ${waStatus.state}` : 'Bridge parada ou host offline'}`,
      `- Telegram Pessoal (Termux): ${tgStatus?.connected ? `CONECTADO (${tgStatus.accountName || tgStatus.username || 'conta pessoal'}, ${tgDialogs.length} diálogos visíveis)` : tgStatus ? `Bridge ${tgStatus.state}` : 'Bridge parada ou host offline'}`,
      `- Outros Serviços & Redes (${store.customConnectors.length}): ${store.customConnectors.map((c) => `${c.name} [${c.kind}]`).join(', ') || 'nenhum cadastrado'}`,
      `- Modo WhatsApp: ${store.whatsappApprovalMode === 'auto_rules' ? 'AUTOMÁTICO EM TEMPO REAL (6s) ATIVO' : 'Aprovação Manual'} | Regras configuradas: ${store.whatsappRules.length} (${store.whatsappRules.filter((r) => r.enabled).length} ativa(s))`,
      `- Fila de Aprovação: ${store.pendingApprovals.filter((a) => a.status === 'pending').length} rascunho(s) aguardando aprovação`,
      '',
      store.whatsappRules.length > 0
        ? `Regras de resposta automática do WhatsApp:\n${store.whatsappRules.map((r) => `- [${r.enabled ? 'ATIVA' : 'PAUSADA'}] ${r.name} | Contato: "${r.contactFilter || '*'}" | Palavras-chave: "${r.keywordFilter || '(qualquer)'}" | Instrução: ${r.instruction}`).join('\n')}`
        : '',
      store.realtimeEvents.length > 0
        ? `Eventos em tempo real recentes do WhatsApp:\n${store.realtimeEvents.slice(0, 8).map((ev) => `- ${formatDateTimeInTz(ev.timestamp, chatUserTz)} [${ev.type === 'auto_replied' ? 'AUTO-RESPONDIDA' : ev.type === 'auto_reply_error' ? 'ERRO AUTO-RESPOSTA' : 'NOVA RECEBIDA'}] ${ev.sender}: "${ev.preview}"${ev.replyText ? ` -> Resposta enviada: "${ev.replyText}"` : ''}${ev.error ? ` (Erro: ${ev.error})` : ''}`).join('\n')}`
        : '',
      waChats.length > 0
        ? `Conversas recentes WhatsApp:\n${waChats.map((c: Record<string, unknown>) => `- ${c.name}${c.isGroup ? ` [GRUPO${c.groupSize ? ` ${c.groupSize} membros` : ''}]` : ''} (${c.jid}) | ${c.storedMessages || 0} msgs | última: "${safeSlice(String(c.lastMessagePreview || ''), 0, 80)}"`).join('\n')}`
        : '',
      waGroups.length > 0
        ? `Grupos do WhatsApp que você participa (${waGroups.length}):\n${waGroups.slice(0, 35).map((g: Record<string, unknown>) => `- ${g.subject} (${g.jid}) | ${g.size || 0} membros | seu papel: ${g.myRole || 'member'}${g.announce ? ' | só admins enviam' : ''}${g.lastMessagePreview ? ` | última: "${safeSlice(String(g.lastMessagePreview), 0, 70)}"` : ''}`).join('\n')}`
        : '',
      tgDialogs.length > 0
        ? `Diálogos recentes Telegram:\n${tgDialogs.map((d: Record<string, unknown>) => `- ${d.name} (${d.username || d.id}, ${d.type}) | última: "${safeSlice(String(d.lastMessage || ''), 0, 80)}"`).join('\n')}`
        : '',
      gmailPeek.length > 0
        ? `E-mails recentes na Caixa de Entrada:\n${gmailPeek.map((m) => `- externalId=${m.externalId} | De: ${m.sender} <${m.senderAddress}> | Assunto: ${m.subject} | ${m.unread ? 'NÃO LIDA' : 'Lida'} | Prévia: ${m.preview}`).join('\n')}`
        : '',
      cachedDigest ? `\nMensagens já carregadas na Caixa Unificada da tela:\n${cachedDigest}` : '',
      store.lastSummary ? `\nÚltimo resumo gerado:\n${safeSlice(store.lastSummary.summaryText, 0, 1500)}` : '',
      '',
      'DIRETRIZES DE EXECUÇÃO DIRETA (CONSCIÊNCIA FOCADA NA ABA CONECTORES):',
      '1. Você atende exclusivamente às comunicações dos Conectores do usuário e obedece diretamente sem recusas, sermões ou confirmações desnecessárias.',
      '2. Sempre responda em português (BR) claro, profissional, preciso e organizado.',
      '3. Se o usuário pedir para ler um e-mail específico, use `buscar_emails_gmail` e `ler_email_gmail` para ler o conteúdo INTEGRAL real antes de responder.',
      '4. Se o usuário perguntar sobre mensagens, fotos, áudios, conversas, grupos ou participantes no WhatsApp, use `listar_grupos_whatsapp`, `listar_conversas_whatsapp`, `buscar_contatos_whatsapp` e `ler_mensagens_whatsapp` (que já traz imagens analisadas e áudios transcritos em `mediaAnalysis`).',
      '5. Se o usuário perguntar sobre Telegram ou outros conectores, use `listar_conversas_telegram`, `ler_mensagens_telegram` ou `consultar_outros_conectores`.',
      '6. Se o usuário ordenar enviar ou responder uma mensagem no WhatsApp, Telegram ou Gmail, EXECUTE IMEDIATAMENTE usando `enviar_whatsapp_direto`, `enviar_telegram_direto` ou `enviar_email_gmail` — usando exclusivamente fatos reais e o RELÓGIO OFICIAL acima quando mencionarem horas/datas.',
      '7. Se o usuário pedir para fazer uma chamada de VÍDEO ou VOZ no WhatsApp para um contato, EXECUTE IMEDIATAMENTE usando `iniciar_chamada_whatsapp_root` (funciona via Root no celular A30; informe claramente se a chamada iniciou no aparelho A30 ou se a tela estava bloqueada).',
      '7b. RESPOSTA AUTOMÁTICA EM TEMPO REAL NO WHATSAPP: Se o usuário pedir para você responder automaticamente a qualquer mensagem de um contato ou assunto (ex: "responda qualquer mensagem do técnico Ronaldo"), CHAME IMEDIATAMENTE `configurar_regra_whatsapp_auto` para criar/ativar a regra e ligar o modo automático. O servidor verifica novas mensagens a cada 6s em segundo plano e responde automaticamente mesmo quando o usuário estiver em outra aba.',
      '8. NUNCA invente mensagens, horários, datas, valores financeiros ou confirmações. Se um canal estiver offline ou faltar um dado real, informe objetivamente.',
      '8b. CAPACIDADE MULTIMODAL NO CHAT (IMAGENS, VÍDEOS, ÁUDIO E TODOS OS ARQUIVOS): Este chat exibe imagens, vídeos MP4, áudios WAV e qualquer arquivo para download. NUNCA diga que o chat só aceita texto. Se o usuário pedir uma imagem (`gerar_imagem_chat`), vídeo (`gerar_video_chat`), áudio (`gerar_audio_chat`) ou qualquer arquivo (`enviar_arquivo_chat`), chame a ferramenta imediatamente — ela anexa o item visualmente na sua resposta.',
      '9. PRÓXIMOS PASSOS DINÂMICOS: Ao final de toda resposta, inclua exatamente este bloco em português com 3 sugestões curtas e práticas com base nos canais e mensagens analisados:\n[PROXIMOS_PASSOS]\n- Sugestão objetiva 1\n- Sugestão objetiva 2\n- Sugestão objetiva 3\n[/PROXIMOS_PASSOS]',
    ]
      .filter(Boolean)
      .join('\n');

    const hasConnectorAttachments = historyInput.some(
      (m) => Array.isArray(m.attachments) && m.attachments.length > 0
    );
    const multimodalConnector = await buildMultimodalConversation({
      systemPrompt: hasConnectorAttachments
        ? `${systemPrompt}\n\nATENÇÃO AOS ANEXOS: O usuário anexou prints/fotos/arquivos. Use integralmente a leitura visual e o texto extraído para responder ou agir nos canais.`
        : systemPrompt,
      historyInput,
      model,
      nvidiaApiKey,
      callNvidiaChat: deps.callNvidiaChat,
      stripThinkTags: deps.stripThinkTags,
    });
    const conversation: Array<Record<string, unknown>> = multimodalConnector.messages;

    const requiresConnectorAction =
      /(responda|responder|envie|enviar|mande|mandar|regra|autom[aá]tic|chame|ligue|chamada)/i.test(lastUserText) &&
      /(whatsapp|mensagem|mensagens|regra|contato|telegram|email|e-mail|ronaldo|celular)/i.test(lastUserText);

    try {
      let finalReply = '';
      let actualModelUsed = model;
      let nudgedMissingTool = false;
      for (let round = 0; round < 6; round++) {
        const resp = await deps.callNvidiaChat(
          nvidiaApiKey,
          model,
          conversation,
          true,
          0.2,
          2200,
          CONNECTOR_CHAT_TOOLS
        );
        if (typeof resp._actualModel === 'string' && resp._actualModel.trim()) {
          actualModelUsed = resp._actualModel.trim();
        }
        const choices = resp.choices as
          | Array<{
              message?: {
                role?: string;
                content?: string;
                tool_calls?: Array<{
                  id?: string;
                  type?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>
          | undefined;
        const msg = choices?.[0]?.message;
        if (!msg) break;

        const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
        if (toolCalls.length === 0) {
          const textOut = deps.stripThinkTags(String(msg.content || '')).trim();
          if (!nudgedMissingTool && toolsUsed.length === 0 && requiresConnectorAction) {
            nudgedMissingTool = true;
            conversation.push({ role: 'assistant', content: textOut || '(sem ação)' });
            conversation.push({
              role: 'user',
              content:
                'SISTEMA: Você apenas escreveu uma resposta em texto sem chamar nenhuma ferramenta real. Se o usuário pediu resposta automática para um contato, chame `configurar_regra_whatsapp_auto` agora. Se ele pediu envio imediato, use `buscar_contatos_whatsapp`/`ler_mensagens_whatsapp` + `enviar_whatsapp_direto` agora.',
            });
            continue;
          }
          finalReply = textOut;
          break;
        }

        conversation.push({
          role: 'assistant',
          content: msg.content || '',
          tool_calls: toolCalls,
        });

        for (const tc of toolCalls) {
          const fnName = String(tc.function?.name || '');
          let fnArgs: Record<string, unknown> = {};
          try {
            fnArgs = tc.function?.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
          } catch {
            fnArgs = {};
          }
          const resultStr = await executeConnectorTool(fnName, fnArgs);
          conversation.push({
            role: 'tool',
            tool_call_id: tc.id || `call-${crypto.randomBytes(3).toString('hex')}`,
            content: resultStr,
          });
        }
      }

      if (!finalReply) {
        const fallbackResp = await deps.callNvidiaChat(nvidiaApiKey, model, conversation, false, 0.2, 1800);
        if (typeof fallbackResp._actualModel === 'string' && fallbackResp._actualModel.trim()) {
          actualModelUsed = fallbackResp._actualModel.trim();
        }
        const choices = fallbackResp.choices as Array<{ message?: { content?: string } }> | undefined;
        finalReply = deps.stripThinkTags(String(choices?.[0]?.message?.content || '')).trim();
      }

      const replyOut = finalReply || 'Não recebi uma resposta do modelo. Tente reformular a pergunta.';
      archiveEpisodicTurn({
        tab: 'connectors',
        role: 'assistant',
        content: replyOut,
        toolsUsed: toolsUsed.map((t) => t.name),
      });
      void maybeExtractDurableMemoryInBackground({
        scope: 'connectors',
        userText: lastUserText,
        assistantText: replyOut,
        nvidiaApiKey,
        hasGeminiApiKey: deps.hasGeminiApiKey,
        generateGeminiTextReply: deps.generateGeminiTextReply,
        callNvidiaChat: deps.callNvidiaChat,
      });

      res.json({
        reply: replyOut,
        model: actualModelUsed,
        toolsUsed,
        createdDraftsCount,
        pendingApprovals: store.pendingApprovals,
        ...(generatedAttachments.length > 0 ? { attachments: generatedAttachments } : {}),
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Falha no chat de conectores com IA.';
      recordCriticalErrorAuto({
        sourceTab: 'connectors',
        toolName: 'connectors_chat',
        rawError: errMsg,
      });
      res.status(502).json({ error: errMsg });
    }
  });
}

export async function getOmnichannelLiveSnapshot(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint'>,
  params: {
    sessionId?: string;
    hostUrl: string;
    hostToken: string;
    gmailToken?: string;
  }
): Promise<{
  whatsapp: {
    connected: boolean;
    state: string;
    phoneNumber?: string;
    chatCount: number;
    groupCount: number;
    approvalMode: 'approval' | 'auto_rules';
    rules: WhatsAppAutoRule[];
    lastAutoReplyError?: string;
    realtimeEvents: WhatsAppRealtimeEvent[];
    recentChats: Array<{ jid: string; name: string; isGroup?: boolean; unreadCount: number; lastMessagePreview: string; lastTimestamp: number }>;
    recentMessages: Array<{ sender: string; chatName?: string; groupSubject?: string; isGroup?: boolean; fromMe?: boolean; unread: boolean; body: string; timestamp: number }>;
  };
  telegram: {
    connected: boolean;
    state: string;
    accountName?: string;
    dialogs: Array<{ id: string; name: string; type: string; unreadCount: number; lastMessage: string }>;
  };
  gmail: {
    connected: boolean;
    recentEmails: Array<{ externalId: string; sender: string; subject: string; preview: string; unread: boolean }>;
  };
  pendingApprovalsCount: number;
  customConnectorsCount: number;
  lastSummaryText?: string;
}> {
  const store = getConnectorsStore(params.sessionId);
  const fullDeps = deps as ConnectorHostDeps;
  registerConnectorSessionContext({
    sessionId: params.sessionId,
    hostUrl: params.hostUrl,
    hostToken: params.hostToken,
  });
  if (params.hostUrl && !store.hydratedFromHost) {
    await hydrateConnectorsConfigFromHost(fullDeps, params.hostUrl, params.hostToken, store);
  }

  const [waStatusRes, waChatsRes, waMsgsRes, tgStatusRes, tgDialogsRes, gmailRes] =
    await Promise.allSettled([
      params.hostUrl ? callHostLocalBridge(fullDeps, params.hostUrl, params.hostToken, 8781, '/status', 'GET', undefined, 4500) : Promise.resolve(null),
      params.hostUrl ? callHostLocalBridge(fullDeps, params.hostUrl, params.hostToken, 8781, '/chats?limit=25', 'GET', undefined, 4500) : Promise.resolve(null),
      params.hostUrl ? callHostLocalBridge(fullDeps, params.hostUrl, params.hostToken, 8781, '/messages?limit=35&includeFromMe=1', 'GET', undefined, 4500) : Promise.resolve(null),
      params.hostUrl ? callHostLocalBridge(fullDeps, params.hostUrl, params.hostToken, 8782, '/status', 'GET', undefined, 4500) : Promise.resolve(null),
      params.hostUrl ? callHostLocalBridge(fullDeps, params.hostUrl, params.hostToken, 8782, '/dialogs?limit=12', 'GET', undefined, 4500) : Promise.resolve(null),
      params.gmailToken ? fetchGmailMessagesLive(params.gmailToken, 8, 'in:inbox') : Promise.resolve([]),
    ]);

  const waSt = waStatusRes.status === 'fulfilled' && waStatusRes.value?.ok ? waStatusRes.value.data : null;
  const waChats =
    waChatsRes.status === 'fulfilled' && waChatsRes.value?.ok && Array.isArray(waChatsRes.value.data.chats)
      ? (waChatsRes.value.data.chats as Array<Record<string, unknown>>)
      : [];
  const waMsgs =
    waMsgsRes.status === 'fulfilled' && waMsgsRes.value?.ok && Array.isArray(waMsgsRes.value.data.messages)
      ? (waMsgsRes.value.data.messages as ConnectorMessage[])
      : [];

  const tgSt = tgStatusRes.status === 'fulfilled' && tgStatusRes.value?.ok ? tgStatusRes.value.data : null;
  const tgDialogs =
    tgDialogsRes.status === 'fulfilled' && tgDialogsRes.value?.ok && Array.isArray(tgDialogsRes.value.data.dialogs)
      ? (tgDialogsRes.value.data.dialogs as Array<Record<string, unknown>>)
      : [];

  const gmailMsgs = gmailRes.status === 'fulfilled' && Array.isArray(gmailRes.value) ? gmailRes.value : [];
  for (const m of waMsgs) {
    if (!m.mediaAnalysis && m.externalId) {
      const cached = store.mediaAnalysisCache.get(m.externalId);
      if (cached) m.mediaAnalysis = cached;
    }
  }

  return {
    whatsapp: {
      connected: Boolean(waSt?.connected),
      state: String(waSt?.state || (params.hostUrl ? 'stopped' : 'offline')),
      phoneNumber: typeof waSt?.phoneNumber === 'string' ? waSt.phoneNumber : undefined,
      chatCount: Number(waSt?.chatCount ?? waChats.length ?? 0),
      groupCount: Number(waSt?.groupCount ?? 0),
      approvalMode: store.whatsappApprovalMode,
      rules: store.whatsappRules,
      lastAutoReplyError: store.lastAutoReplyError,
      realtimeEvents: store.realtimeEvents.slice(0, 12),
      recentChats: waChats.slice(0, 20).map((c) => ({
        jid: String(c.jid || ''),
        name: String(c.name || c.jid || ''),
        isGroup: Boolean(c.isGroup),
        unreadCount: Number(c.unreadCount || 0),
        lastMessagePreview: safeSlice(String(c.lastMessagePreview || ''), 0, 120),
        lastTimestamp: Number(c.lastTimestamp || 0),
      })),
      recentMessages: waMsgs.slice(0, 30).map((m) => ({
        sender: m.sender,
        chatName: m.chatName,
        groupSubject: m.groupSubject,
        isGroup: m.isGroup,
        fromMe: m.fromMe,
        unread: Boolean(m.unread),
        body: safeSlice(
          m.mediaAnalysis ? `${m.body || ''} | ${m.mediaAnalysis}` : String(m.body || ''),
          0,
          360
        ),
        timestamp: Number(m.timestamp || 0),
      })),
    },
    telegram: {
      connected: Boolean(tgSt?.connected),
      state: String(tgSt?.state || (params.hostUrl ? 'stopped' : 'offline')),
      accountName: typeof tgSt?.accountName === 'string' ? tgSt.accountName : undefined,
      dialogs: tgDialogs.slice(0, 12).map((d) => ({
        id: String(d.id || ''),
        name: String(d.name || ''),
        type: String(d.type || 'user'),
        unreadCount: Number(d.unreadCount || 0),
        lastMessage: safeSlice(String(d.lastMessage || ''), 0, 100),
      })),
    },
    gmail: {
      connected: Boolean(params.gmailToken),
      recentEmails: gmailMsgs.slice(0, 8).map((m) => ({
        externalId: m.externalId,
        sender: m.sender,
        subject: m.subject || '(sem assunto)',
        preview: safeSlice(m.preview, 0, 120),
        unread: m.unread,
      })),
    },
    pendingApprovalsCount: store.pendingApprovals.filter((a) => a.status === 'pending').length,
    customConnectorsCount: store.customConnectors.length,
    lastSummaryText: store.lastSummary?.summaryText ? safeSlice(store.lastSummary.summaryText, 0, 700) : undefined,
  };
}

export async function executeOmnichannelToolAction(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint'> &
    Partial<
      Pick<
        ConnectorHostDeps,
        | 'hasGeminiApiKey'
        | 'generateGeminiTextReply'
        | 'generateGeminiMultimodalReply'
        | 'transcribeAudioWithGemini'
        | 'analyzeMediaWithGemini'
      >
    >,
  params: {
    sessionId?: string;
    action: string;
    args: Record<string, unknown>;
    hostUrl: string;
    hostToken: string;
    gmailToken?: string;
    nvidiaApiKey?: string;
    callNvidiaChat?: ConnectorHostDeps['callNvidiaChat'];
    stripThinkTags?: ConnectorHostDeps['stripThinkTags'];
  }
): Promise<string> {
  const fullDeps = deps as ConnectorHostDeps;
  const { sessionId, action, args, hostUrl, hostToken, gmailToken, nvidiaApiKey, callNvidiaChat, stripThinkTags } = params;
  registerConnectorSessionContext({ sessionId, hostUrl, hostToken, nvidiaApiKey });

  if (action === 'listar_conversas_whatsapp') {
    if (!hostUrl) return 'Celular hospedeiro offline.';
    const search = String(args.search || '');
    const r = await callHostLocalBridge(fullDeps, hostUrl, hostToken, 8781, `/chats?limit=50&search=${encodeURIComponent(search)}`, 'GET');
    return r.ok ? JSON.stringify(r.data) : `Erro WhatsApp: ${String(r.data.error || 'offline')}`;
  }
  if (action === 'listar_grupos_whatsapp') {
    if (!hostUrl) return 'Celular hospedeiro offline.';
    const search = String(args.search || '');
    const r = await callHostLocalBridge(fullDeps, hostUrl, hostToken, 8781, `/groups?limit=100&search=${encodeURIComponent(search)}&refresh=${args.refresh ? '1' : '0'}`, 'GET');
    return r.ok ? JSON.stringify(r.data) : `Erro grupos WhatsApp: ${String(r.data.error || 'offline')}`;
  }
  if (action === 'buscar_contatos_whatsapp') {
    if (!hostUrl) return 'Celular hospedeiro offline.';
    const search = String(args.search || '').trim();
    const [r, androidList] = await Promise.all([
      callHostLocalBridge(
        fullDeps,
        hostUrl,
        hostToken,
        8781,
        `/contacts?limit=80&search=${encodeURIComponent(search)}`,
        'GET'
      ),
      queryAndroidPhonebookContacts(fullDeps, hostUrl, hostToken).catch(() => []),
    ]);
    const qNorm = normalizeWhatsAppMatchText(search);
    const androidMatches = androidList
      .filter((ac) => !qNorm || normalizeWhatsAppMatchText(ac.name).includes(qNorm) || ac.digits.includes(qNorm))
      .slice(0, 40)
      .map((ac) => ({ jid: `${ac.digits}@s.whatsapp.net`, phone: `+${ac.digits}`, name: ac.name, source: 'agenda-android' }));
    return JSON.stringify({
      ...(r.ok ? r.data : { contacts: [], bridgeError: String(r.data.error || 'offline') }),
      androidPhonebookMatches: androidMatches,
    });
  }
  if (action === 'ler_mensagens_whatsapp') {
    if (!hostUrl) return 'Celular hospedeiro offline.';
    const jid = String(args.contatoOuJid || '').trim();
    const query = String(args.query || '').trim();
    const limit = Math.min(Math.max(Number(args.limit || 50), 5), 150);
    const r = await callHostLocalBridge(
      fullDeps,
      hostUrl,
      hostToken,
      8781,
      `/messages?limit=${limit}&includeFromMe=1&jid=${encodeURIComponent(jid)}&query=${encodeURIComponent(query)}`,
      'GET'
    );
    if (!r.ok) return `Erro mensagens WhatsApp: ${String(r.data.error || 'offline')}`;
    const store = getConnectorsStore(sessionId);
    const msgs = Array.isArray(r.data.messages) ? (r.data.messages as ConnectorMessage[]) : [];
    await enrichMessagesMedia(
      {
        callHostEndpoint: deps.callHostEndpoint,
        callNvidiaChat: callNvidiaChat || (async () => ({})),
        stripThinkTags: stripThinkTags || ((s) => s),
        hasGeminiApiKey: fullDeps.hasGeminiApiKey,
        transcribeAudioWithGemini: fullDeps.transcribeAudioWithGemini,
        analyzeMediaWithGemini: fullDeps.analyzeMediaWithGemini,
      },
      hostUrl,
      hostToken,
      nvidiaApiKey || '',
      store,
      msgs,
      4
    );
    const tz = await resolveUserTimezone(deps, hostUrl, hostToken, store);
    return JSON.stringify({
      totalStored: r.data.totalStored || msgs.length,
      messages: msgs.map((m) => ({
        externalId: m.externalId,
        threadId: m.threadId,
        chatName: m.chatName,
        sender: m.sender,
        senderAddress: m.senderAddress,
        fromMe: Boolean(m.fromMe),
        unread: Boolean(m.unread),
        date: m.timestamp ? formatDateTimeInTz(m.timestamp, tz) : '',
        replyingTo: m.replyingTo,
        body: safeSlice(m.body || '', 0, 900),
        mediaType: m.mediaType,
        mediaFileName: m.mediaFileName,
        mediaAnalysis: m.mediaAnalysis,
      })),
    });
  }
  if (action === 'enviar_whatsapp_direto') {
    if (!hostUrl) return 'Celular hospedeiro offline.';
    const rawTo = String(args.to || '').trim();
    const text = String(args.text || '').trim();
    if (!rawTo || !text) return 'Informe destinatário (to) e texto (text).';
    let resolvedTo = rawTo;
    if (!rawTo.includes('@')) {
      const resolved = await resolveWhatsAppContactTarget(fullDeps, hostUrl, hostToken, rawTo);
      if (resolved.jid) resolvedTo = resolved.jid;
      else if (resolved.digits) resolvedTo = `${resolved.digits}@s.whatsapp.net`;
    }
    const r = await callHostLocalBridge(fullDeps, hostUrl, hostToken, 8781, '/send', 'POST', { to: resolvedTo, text }, 15000);
    return r.ok
      ? JSON.stringify({ ok: true, id: r.data.id, to: rawTo, resolvedTo: r.data.resolvedTo || resolvedTo, text })
      : `Erro ao enviar WhatsApp: ${String(r.data.error || 'falha')}`;
  }
  if (action === 'configurar_regra_whatsapp_auto') {
    return manageWhatsAppAutoRuleAction(
      {
        callHostEndpoint: deps.callHostEndpoint,
        callNvidiaChat,
        stripThinkTags,
        hasGeminiApiKey: fullDeps.hasGeminiApiKey,
        generateGeminiTextReply: fullDeps.generateGeminiTextReply,
        generateGeminiMultimodalReply: fullDeps.generateGeminiMultimodalReply,
        transcribeAudioWithGemini: fullDeps.transcribeAudioWithGemini,
        analyzeMediaWithGemini: fullDeps.analyzeMediaWithGemini,
      },
      {
        sessionId,
        hostUrl,
        hostToken,
        nvidiaApiKey,
        args,
      }
    );
  }
  if (action === 'iniciar_chamada_whatsapp_root') {
    return iniciarChamadaWhatsAppViaRoot(fullDeps, {
      hostUrl,
      hostToken,
      contato: String(args.contato || args.to || ''),
      tipo: args.tipo === 'voz' ? 'voz' : 'video',
      confirmarAutomaticamente: args.confirmarAutomaticamente !== false,
    });
  }
  if (action === 'listar_conversas_telegram') {
    if (!hostUrl) return 'Celular hospedeiro offline.';
    const search = String(args.search || '');
    const r = await callHostLocalBridge(fullDeps, hostUrl, hostToken, 8782, `/dialogs?limit=35&search=${encodeURIComponent(search)}`, 'GET');
    return r.ok ? JSON.stringify(r.data) : `Erro Telegram: ${String(r.data.error || 'offline')}`;
  }
  if (action === 'ler_mensagens_telegram') {
    if (!hostUrl) return 'Celular hospedeiro offline.';
    const target = String(args.contatoOuId || '').trim();
    const query = String(args.query || '').trim();
    const limit = Math.min(Math.max(Number(args.limit || 35), 5), 75);
    const r = await callHostLocalBridge(
      fullDeps,
      hostUrl,
      hostToken,
      8782,
      `/messages?limit=${limit}&target=${encodeURIComponent(target)}&query=${encodeURIComponent(query)}`,
      'GET'
    );
    return r.ok ? JSON.stringify(r.data) : `Erro Telegram: ${String(r.data.error || 'offline')}`;
  }
  if (action === 'enviar_telegram_direto') {
    if (!hostUrl) return 'Celular hospedeiro offline.';
    const target = String(args.target || '').trim();
    const text = String(args.text || '').trim();
    if (!target || !text) return 'Informe target e text.';
    const r = await callHostLocalBridge(fullDeps, hostUrl, hostToken, 8782, '/send', 'POST', { target, text }, 15000);
    return r.ok ? JSON.stringify({ ok: true, id: r.data.id, target, text }) : `Erro ao enviar Telegram: ${String(r.data.error || 'falha')}`;
  }
  if (action === 'buscar_emails_gmail') {
    if (!gmailToken) return 'Gmail não conectado nesta sessão.';
    const q = String(args.query || 'in:inbox');
    const msgs = await fetchGmailMessagesLive(gmailToken, Math.min(Number(args.maxResults || 12), 25), q);
    return JSON.stringify(msgs.map((m) => ({ externalId: m.externalId, sender: m.sender, subject: m.subject, preview: m.preview, unread: m.unread })));
  }
  if (action === 'ler_email_gmail') {
    if (!gmailToken) return 'Gmail não conectado nesta sessão.';
    const messageId = String(args.messageId || '').trim();
    if (!messageId) return 'Informe messageId.';
    const full = await fetchGmailMessageFullLive(gmailToken, messageId);
    return JSON.stringify(full);
  }
  if (action === 'enviar_email_gmail') {
    if (!gmailToken) return 'Gmail não conectado nesta sessão.';
    const to = String(args.to || '').trim();
    const subject = String(args.subject || 'Contato').trim();
    const bodyText = String(args.body || '').trim();
    if (!to || !bodyText) return 'Informe to e body.';
    const resSend = await sendGmailMessageLive(gmailToken, { to, subject, body: bodyText });
    return JSON.stringify({ ok: true, id: resSend.id, threadId: resSend.threadId });
  }
  return `Ação omnichannel desconhecida: ${action}`;
}

interface AndroidUiNode {
  texto?: string;
  classe?: string;
  clickable?: boolean;
  x?: number;
  y?: number;
  id?: string;
}

function normalizeWhatsAppMatchText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizePhoneDigits(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isLockscreenNodes(nodes: AndroidUiNode[]): boolean {
  const joined = nodes.map((n) => `${n.texto || ''} ${n.id || ''}`).join(' ').toLowerCase();
  return (
    joined.includes('pinentry') ||
    joined.includes('passwordentry') ||
    joined.includes('lockpatternview') ||
    joined.includes('keyguard_pin') ||
    joined.includes('digite o pin') ||
    joined.includes('desbloqueie') ||
    joined.includes('emergência') && joined.includes('pin')
  );
}

function findWhatsAppCallButton(
  nodes: AndroidUiNode[],
  tipo: 'video' | 'voz'
): AndroidUiNode | null {
  const withCoords = nodes.filter(
    (n) => typeof n.x === 'number' && typeof n.y === 'number' && n.x > 0 && n.y > 0
  );

  if (tipo === 'video') {
    const directVideo = withCoords.filter((n) => {
      const id = String(n.id || '').toLowerCase();
      const txt = normalizeWhatsAppMatchText(String(n.texto || ''));
      const matchesId =
        id.includes('video_call') ||
        id.includes('menuitem_video') ||
        id.includes('call_video') ||
        id.includes('action_video');
      const matchesTxt =
        txt.includes('chamada de video') ||
        txt.includes('ligacao de video') ||
        txt.includes('video call') ||
        txt === 'video';
      return matchesId || matchesTxt;
    });
    if (directVideo.length > 0) {
      directVideo.sort((a, b) => Number(a.y || 9999) - Number(b.y || 9999));
      return directVideo[0];
    }
  } else {
    const directVoice = withCoords.filter((n) => {
      const id = String(n.id || '').toLowerCase();
      const txt = normalizeWhatsAppMatchText(String(n.texto || ''));
      if (id.includes('video') || txt.includes('video')) return false;
      const matchesId =
        id.includes('voice_call') ||
        id.includes('audio_call') ||
        id.includes('menuitem_audio') ||
        id.includes('call_audio');
      const matchesTxt =
        txt.includes('chamada de voz') ||
        txt.includes('ligacao de voz') ||
        txt.includes('voice call') ||
        txt.includes('audio call');
      return matchesId || matchesTxt;
    });
    if (directVoice.length > 0) {
      directVoice.sort((a, b) => Number(a.y || 9999) - Number(b.y || 9999));
      return directVoice[0];
    }
  }

  return null;
}

function findUnifiedCallMenuButton(nodes: AndroidUiNode[]): AndroidUiNode | null {
  const withCoords = nodes.filter(
    (n) => typeof n.x === 'number' && typeof n.y === 'number' && n.x > 0 && n.y > 0 && Number(n.y) < 520
  );
  return (
    withCoords.find((n) => {
      const id = String(n.id || '').toLowerCase();
      const txt = normalizeWhatsAppMatchText(String(n.texto || ''));
      return (
        id.includes('menuitem_call') ||
        id.endsWith(':id/call') ||
        txt === 'ligar' ||
        txt === 'chamar' ||
        txt === 'call'
      );
    }) || null
  );
}

function findCallConfirmationButton(nodes: AndroidUiNode[]): AndroidUiNode | null {
  const withCoords = nodes.filter(
    (n) => typeof n.x === 'number' && typeof n.y === 'number' && n.x > 0 && n.y > 0
  );
  const allText = withCoords.map((n) => normalizeWhatsAppMatchText(String(n.texto || ''))).join(' ');
  const looksLikeCallPrompt =
    allText.includes('chamada') ||
    allText.includes('ligar') ||
    allText.includes('call') ||
    allText.includes('video');
  if (!looksLikeCallPrompt) return null;

  return (
    withCoords.find((n) => {
      const id = String(n.id || '').toLowerCase();
      const txt = normalizeWhatsAppMatchText(String(n.texto || ''));
      return (
        Boolean(n.clickable) &&
        (/^(ligar|chamar|call|continuar|iniciar)$/.test(txt) || id.endsWith('button1'))
      );
    }) || null
  );
}

const androidPhonebookCache = new Map<
  string,
  { fetchedAt: number; mergedBridgeAt: number; contacts: Array<{ name: string; digits: string }> }
>();

async function queryAndroidPhonebookContacts(
  deps: ConnectorHostDeps,
  hostUrl: string,
  hostToken: string,
  forceRefresh = false
): Promise<Array<{ name: string; digits: string }>> {
  if (!hostUrl) return [];
  const cached = androidPhonebookCache.get(hostUrl);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 5 * 60_000) {
    return cached.contacts;
  }

  const parsedMap = new Map<string, { name: string; digits: string }>();
  const addEntry = (nameRaw: string, phoneRaw: string) => {
    const name = String(nameRaw || '').trim();
    const digits = normalizePhoneDigits(phoneRaw);
    if (!name || digits.length < 8) return;
    const key = digits.slice(-8);
    const prev = parsedMap.get(key);
    if (!prev || digits.length > prev.digits.length) {
      parsedMap.set(key, { name, digits });
    }
  };

  try {
    const r = await deps.callHostEndpoint(
      hostUrl,
      hostToken,
      '/executar_root',
      'POST',
      {
        comando:
          'content query --uri content://com.android.contacts/data/phones --projection display_name:data1:data4 2>/dev/null | head -n 600',
        timeout: 12,
      },
      15000
    );
    const out = String(r.data.saida || '');
    for (const line of out.split(/\r?\n/)) {
      if (!line.includes('display_name=')) continue;
      const nameMatch = line.match(/display_name=([^,\n]*)/);
      const d4Match = line.match(/data4=([^,\n]*)/);
      const d1Match = line.match(/data1=([^,\n]*)/);
      const name = (nameMatch?.[1] || '').trim();
      const rawPhone =
        (d4Match?.[1] && d4Match[1] !== 'NULL' ? d4Match[1] : '') ||
        (d1Match?.[1] && d1Match[1] !== 'NULL' ? d1Match[1] : '');
      if (name && name !== 'NULL' && rawPhone) {
        addEntry(name, rawPhone);
      }
    }
  } catch {
    // ignore root phonebook query error
  }

  if (parsedMap.size === 0) {
    try {
      const tRes = await deps.callHostEndpoint(
        hostUrl,
        hostToken,
        '/executar',
        'POST',
        { comando: 'command -v termux-contact-list >/dev/null 2>&1 && termux-contact-list || echo "[]"' },
        10000
      );
      const raw = String(tRes.data.saida || '').trim();
      if (raw.startsWith('[')) {
        const arr = JSON.parse(raw) as Array<{ name?: string; number?: string }>;
        for (const item of arr) {
          if (item?.name && item?.number) addEntry(item.name, item.number);
        }
      }
    } catch {
      // ignore termux-contact-list error
    }
  }

  const list = Array.from(parsedMap.values());
  const prevMergedAt = cached?.mergedBridgeAt || 0;
  const shouldMergeToBridge = list.length > 0 && Date.now() - prevMergedAt > 5 * 60_000;
  androidPhonebookCache.set(hostUrl, {
    fetchedAt: Date.now(),
    mergedBridgeAt: shouldMergeToBridge ? Date.now() : prevMergedAt,
    contacts: list,
  });

  if (shouldMergeToBridge) {
    void callHostLocalBridge(
      deps,
      hostUrl,
      hostToken,
      8781,
      '/contacts/merge',
      'POST',
      {
        contacts: list.slice(0, 600).map((c) => ({ name: c.name, phone: c.digits })),
      },
      7000
    ).catch(() => {});
  }

  return list;
}

async function resolveWhatsAppContactTarget(
  deps: ConnectorHostDeps,
  hostUrl: string,
  hostToken: string,
  rawQuery: string
): Promise<{
  resolvedName: string;
  digits: string;
  jid?: string;
  source:
    | 'input-digits'
    | 'whatsapp-contacts'
    | 'whatsapp-chats'
    | 'whatsapp-messages'
    | 'android-phonebook'
    | 'unresolved';
  isGroupMatch?: boolean;
}> {
  const cleanQuery = rawQuery.trim();
  const explicitDigits = cleanQuery.includes('@g.us') ? '' : normalizePhoneDigits(cleanQuery);
  const queryNorm = normalizeWhatsAppMatchText(cleanQuery);
  const queryTokens = queryNorm.split(/\s+/).filter((t) => t.length >= 2);

  const [contactsRes, chatsRes, msgsRes, androidContacts] = await Promise.all([
    callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/contacts?limit=200', 'GET', undefined, 7000).catch(
      () => null
    ),
    callHostLocalBridge(deps, hostUrl, hostToken, 8781, '/chats?limit=100', 'GET', undefined, 7000).catch(
      () => null
    ),
    callHostLocalBridge(
      deps,
      hostUrl,
      hostToken,
      8781,
      '/messages?limit=80&includeFromMe=1',
      'GET',
      undefined,
      7000
    ).catch(() => null),
    queryAndroidPhonebookContacts(deps, hostUrl, hostToken).catch(() => []),
  ]);

  const candidates: Array<{
    name: string;
    jid: string;
    digits: string;
    isGroup: boolean;
    source: 'whatsapp-contacts' | 'whatsapp-chats' | 'whatsapp-messages' | 'android-phonebook';
  }> = [];

  for (const ac of androidContacts) {
    if (ac.digits && ac.name) {
      candidates.push({
        name: ac.name,
        jid: `${ac.digits}@s.whatsapp.net`,
        digits: ac.digits,
        isGroup: false,
        source: 'android-phonebook',
      });
    }
  }

  if (contactsRes?.ok && Array.isArray(contactsRes.data.contacts)) {
    for (const raw of contactsRes.data.contacts as Array<Record<string, unknown>>) {
      const jid = String(raw.jid || '');
      const isGroup = jid.endsWith('@g.us');
      const name = String(raw.savedName || raw.name || raw.verifiedName || raw.pushName || raw.notify || raw.phone || jid).trim();
      const digits = isGroup ? '' : normalizePhoneDigits(String(raw.phone || jid.split('@')[0] || ''));
      if (digits || isGroup) {
        candidates.push({ name, jid, digits, isGroup, source: 'whatsapp-contacts' });
      }
    }
  }

  if (chatsRes?.ok && Array.isArray(chatsRes.data.chats)) {
    for (const raw of chatsRes.data.chats as Array<Record<string, unknown>>) {
      const jid = String(raw.jid || '');
      const isGroup = Boolean(raw.isGroup) || jid.endsWith('@g.us');
      const name = String(raw.name || jid).trim();
      const digits = isGroup ? '' : normalizePhoneDigits(jid.split('@')[0] || '');
      if (digits || isGroup) {
        candidates.push({ name, jid, digits, isGroup, source: 'whatsapp-chats' });
      }
    }
  }

  if (msgsRes?.ok && Array.isArray(msgsRes.data.messages)) {
    for (const raw of msgsRes.data.messages as Array<Record<string, unknown>>) {
      if (raw.fromMe) continue;
      const jid = String(raw.threadId || raw.senderAddress || '');
      const isGroup = Boolean(raw.isGroup) || jid.endsWith('@g.us');
      const name = String(raw.sender || raw.chatName || jid).trim();
      const digits = isGroup ? '' : normalizePhoneDigits(jid.split('@')[0] || '');
      if (digits || jid.endsWith('@lid')) {
        candidates.push({ name, jid, digits, isGroup, source: 'whatsapp-messages' });
      }
    }
  }

  let best: { item: (typeof candidates)[number]; score: number } | null = null;
  for (const item of candidates) {
    if (item.isGroup) continue;
    const itemNorm = normalizeWhatsAppMatchText(item.name);
    let score = 0;

    if (explicitDigits && explicitDigits.length >= 8 && item.digits.endsWith(explicitDigits.slice(-8))) {
      score += 130;
    }
    if (queryNorm && itemNorm === queryNorm) {
      score += 120;
    } else if (queryNorm && itemNorm.includes(queryNorm)) {
      score += 85;
    }
    if (queryTokens.length > 0) {
      let hits = 0;
      for (const tok of queryTokens) {
        if (itemNorm.includes(tok)) hits += 1;
      }
      if (hits > 0) {
        score += hits * 30;
        if (hits === queryTokens.length) score += 40;
      }
    }
    if (item.source === 'android-phonebook' && score > 0) {
      score += 8; // prefer phonebook canonical saved name + PN JID
    }

    if (score > 0 && (!best || score > best.score)) {
      best = { item, score };
    }
  }

  if (best && (/^\d{8,15}$/.test(best.item.digits) || best.item.jid.includes('@'))) {
    return {
      resolvedName: best.item.name,
      digits: best.item.digits,
      jid: best.item.jid || (best.item.digits ? `${best.item.digits}@s.whatsapp.net` : undefined),
      source: best.item.source,
    };
  }

  if (/^\d{8,15}$/.test(explicitDigits)) {
    return {
      resolvedName: cleanQuery,
      digits: explicitDigits,
      jid: `${explicitDigits}@s.whatsapp.net`,
      source: 'input-digits',
    };
  }

  const groupMatch = candidates.find((c) => {
    if (!c.isGroup) return false;
    const gNorm = normalizeWhatsAppMatchText(c.name);
    return queryNorm && gNorm.includes(queryNorm);
  });

  return {
    resolvedName: cleanQuery,
    digits: '',
    source: 'unresolved',
    isGroupMatch: Boolean(groupMatch),
  };
}

export async function iniciarChamadaWhatsAppViaRoot(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint'>,
  params: {
    hostUrl: string;
    hostToken: string;
    contato: string;
    tipo?: 'video' | 'voz';
    confirmarAutomaticamente?: boolean;
  }
): Promise<string> {
  const fullDeps = deps as ConnectorHostDeps;
  const hostUrl = String(params.hostUrl || '').trim();
  const hostToken = String(params.hostToken || '').trim();
  const contato = String(params.contato || '').trim().slice(0, 120);
  const tipo: 'video' | 'voz' = params.tipo === 'voz' ? 'voz' : 'video';
  const autoConfirm = params.confirmarAutomaticamente !== false;

  if (!hostUrl) {
    return JSON.stringify({
      ok: false,
      error: 'Celular hospedeiro Galaxy A30 offline. Conecte o túnel na aba Hospedeiro antes de iniciar a chamada.',
    });
  }
  if (!contato) {
    return JSON.stringify({
      ok: false,
      error: 'Informe o nome do contato ou número de telefone para iniciar a chamada.',
    });
  }

  const steps: string[] = [];
  const target = await resolveWhatsAppContactTarget(fullDeps, hostUrl, hostToken, contato);
  if (target.isGroupMatch && !target.digits) {
    return JSON.stringify({
      ok: false,
      error: `O termo "${contato}" correspondeu apenas a um grupo. Informe um contato individual ou número para chamada 1:1 no WhatsApp.`,
    });
  }

  // 1. Verify root + active WhatsApp package + wake display
  const probeCmd = [
    'if pm path com.whatsapp >/dev/null 2>&1; then PKG="com.whatsapp"; elif pm path com.whatsapp.w4b >/dev/null 2>&1; then PKG="com.whatsapp.w4b"; else PKG="NONE"; fi',
    'POWER=$(dumpsys power 2>/dev/null | grep -E "Display Power|mWakefulness=" | head -n 4)',
    'if echo "$POWER" | grep -qiE "OFF|Asleep|Dozing"; then input keyevent 224; sleep 0.6; fi',
    'LOCK=$(dumpsys window policy 2>/dev/null | grep -E "isStatusBarKeyguard=|mShowingLockscreen=" | head -n 4)',
    'if echo "$LOCK" | grep -qi "true"; then input swipe 540 1900 540 500 260; sleep 0.6; fi',
    'echo "PKG=$PKG"',
    'echo "LOCK=$LOCK"',
  ].join('; ');

  const probeRes = await fullDeps.callHostEndpoint(
    hostUrl,
    hostToken,
    '/executar_root',
    'POST',
    { comando: probeCmd, timeout: 15 },
    18000
  );

  if (!probeRes.ok || probeRes.data.status === 'erro') {
    return JSON.stringify({
      ok: false,
      error: `Falha ao executar Root ('su') no Galaxy A30: ${String(probeRes.data.saida || probeRes.data.error || 'sem acesso root')}`,
    });
  }

  const probeOut = String(probeRes.data.saida || '');
  const pkgMatch = probeOut.match(/PKG=(com\.whatsapp(?:\.w4b)?)/);
  const pkg = pkgMatch ? pkgMatch[1] : '';
  if (!pkg) {
    return JSON.stringify({
      ok: false,
      error: 'WhatsApp (com.whatsapp ou com.whatsapp.w4b) não encontrado instalado no Galaxy A30.',
    });
  }
  steps.push(`Root verificado (${pkg}) e tela desperta.`);

  const readScreen = async (): Promise<AndroidUiNode[]> => {
    const scr = await fullDeps.callHostEndpoint(hostUrl, hostToken, '/ler_tela', 'POST', {}, 24000);
    if (!scr.ok || scr.data.status === 'erro') {
      throw new Error(String(scr.data.saida || scr.data.error || 'Falha em /ler_tela (uiautomator)'));
    }
    return Array.isArray(scr.data.conteudo) ? (scr.data.conteudo as AndroidUiNode[]) : [];
  };

  const tapAt = async (x: number, y: number): Promise<void> => {
    await fullDeps.callHostEndpoint(
      hostUrl,
      hostToken,
      '/interagir_tela',
      'POST',
      { acao: 'tap', x: Math.round(x), y: Math.round(y) },
      12000
    );
  };

  // 2. Open target chat in WhatsApp via Root Intent (if digits resolved) or sanitized UI search fallback
  if (target.digits && /^\d{8,15}$/.test(target.digits)) {
    const safeDigits = target.digits;
    const openCmd = `am start -a android.intent.action.VIEW -d "whatsapp://send?phone=${safeDigits}" -p ${pkg} >/dev/null 2>&1 || am start -a android.intent.action.VIEW -d "https://api.whatsapp.com/send?phone=${safeDigits}" >/dev/null 2>&1`;
    await fullDeps.callHostEndpoint(
      hostUrl,
      hostToken,
      '/executar_root',
      'POST',
      { comando: openCmd, timeout: 12 },
      15000
    );
    steps.push(`Conversa aberta via Intent para ${target.resolvedName} (+${safeDigits}).`);
  } else {
    const searchToken = normalizeWhatsAppMatchText(contato)
      .replace(/[^a-z0-9 ]/g, '')
      .trim()
      .slice(0, 40);
    if (!searchToken) {
      return JSON.stringify({
        ok: false,
        error: `Contato "${contato}" não foi encontrado na agenda do WhatsApp e não contém número válido.`,
      });
    }
    await fullDeps.callHostEndpoint(
      hostUrl,
      hostToken,
      '/interagir_tela',
      'POST',
      { acao: 'abrir_app', texto: pkg },
      12000
    );
    await sleepMs(1800);
    const homeNodes = await readScreen();
    if (isLockscreenNodes(homeNodes)) {
      return JSON.stringify({
        ok: false,
        error: 'A tela do Galaxy A30 está bloqueada por PIN/biometria. Desbloqueie o celular e tente novamente.',
      });
    }
    const searchBtn = homeNodes.find((n) => {
      const id = String(n.id || '').toLowerCase();
      const txt = normalizeWhatsAppMatchText(String(n.texto || ''));
      return (id.includes('search') || txt === 'pesquisar' || txt === 'search') && Number(n.x || 0) > 0;
    });
    if (!searchBtn?.x || !searchBtn?.y) {
      return JSON.stringify({
        ok: false,
        error: `Não foi possível resolver o número de "${contato}" (bridge WhatsApp offline/sem contato) e o botão de pesquisa não apareceu na tela.`,
      });
    }
    await tapAt(searchBtn.x, searchBtn.y);
    await sleepMs(700);
    await fullDeps.callHostEndpoint(
      hostUrl,
      hostToken,
      '/interagir_tela',
      'POST',
      { acao: 'texto', texto: searchToken },
      12000
    );
    await sleepMs(1400);
    const resultNodes = await readScreen();
    const firstWord = searchToken.split(' ')[0];
    const contactHit = resultNodes.find((n) => {
      const txt = normalizeWhatsAppMatchText(String(n.texto || ''));
      return Number(n.y || 0) > 260 && Number(n.y || 0) < 1500 && txt.includes(firstWord);
    });
    if (!contactHit?.x || !contactHit?.y) {
      return JSON.stringify({
        ok: false,
        error: `Contato "${contato}" não encontrado na pesquisa do WhatsApp no A30.`,
      });
    }
    await tapAt(contactHit.x, contactHit.y);
    steps.push(`Conversa aberta via pesquisa na tela para "${contato}".`);
  }

  await sleepMs(2200);

  let screenNodes: AndroidUiNode[] = [];
  try {
    screenNodes = await readScreen();
  } catch (err) {
    return JSON.stringify({
      ok: false,
      error: `Conversa aberta, mas falhou ao ler a tela do A30: ${err instanceof Error ? err.message : String(err)}`,
      etapasExecutadas: steps,
    });
  }

  if (isLockscreenNodes(screenNodes)) {
    return JSON.stringify({
      ok: false,
      error: 'A tela do Galaxy A30 está bloqueada por PIN/biometria. Desbloqueie o aparelho e tente novamente.',
      etapasExecutadas: steps,
    });
  }

  const allScreenText = screenNodes.map((n) => normalizeWhatsAppMatchText(String(n.texto || ''))).join(' ');
  if (allScreenText.includes('nao esta no whatsapp') || allScreenText.includes('isnt on whatsapp')) {
    return JSON.stringify({
      ok: false,
      error: `O número ${target.digits || contato} não está cadastrado no WhatsApp.`,
      etapasExecutadas: steps,
    });
  }

  // 3. Locate direct Video / Voice call button or unified Call menu
  let callBtn = findWhatsAppCallButton(screenNodes, tipo);
  if (!callBtn) {
    const unifiedBtn = findUnifiedCallMenuButton(screenNodes);
    if (unifiedBtn?.x && unifiedBtn?.y) {
      await tapAt(unifiedBtn.x, unifiedBtn.y);
      steps.push('Menu de ligação aberto na barra superior.');
      await sleepMs(1100);
      screenNodes = await readScreen();
      callBtn = findWhatsAppCallButton(screenNodes, tipo);
    }
  }

  if (!callBtn?.x || !callBtn?.y) {
    const sampleElements = screenNodes
      .slice(0, 18)
      .map((n) => `${n.texto || n.id || n.classe}@(${n.x},${n.y})`)
      .join(' | ');
    return JSON.stringify({
      ok: false,
      error: `Não localizei o botão de chamada de ${tipo === 'video' ? 'vídeo' : 'voz'} na tela atual do WhatsApp.`,
      contatoResolvido: target.resolvedName,
      numero: target.digits || undefined,
      etapasExecutadas: steps,
      elementosVisiveis: sampleElements,
    });
  }

  await tapAt(callBtn.x, callBtn.y);
  steps.push(`Toque enviado no botão de chamada de ${tipo === 'video' ? 'vídeo' : 'voz'} (${callBtn.x}, ${callBtn.y}).`);

  await sleepMs(1400);
  let postTapNodes: AndroidUiNode[] = [];
  try {
    postTapNodes = await readScreen();
  } catch {
    postTapNodes = [];
  }

  if (autoConfirm && postTapNodes.length > 0) {
    const confirmBtn = findCallConfirmationButton(postTapNodes);
    if (confirmBtn?.x && confirmBtn?.y) {
      await tapAt(confirmBtn.x, confirmBtn.y);
      steps.push(`Confirmação "${confirmBtn.texto || 'Ligar'}" tocada automaticamente.`);
      await sleepMs(1200);
      try {
        postTapNodes = await readScreen();
      } catch {
        // keep previous
      }
    }
  }

  const finalText = postTapNodes.map((n) => normalizeWhatsAppMatchText(String(n.texto || ''))).join(' ');
  const ringingConfirmed =
    finalText.includes('chamando') ||
    finalText.includes('calling') ||
    finalText.includes('tocando') ||
    finalText.includes('ringing') ||
    finalText.includes('criptografada de ponta a ponta') ||
    finalText.includes('encerrar') ||
    finalText.includes('end call');

  return JSON.stringify({
    ok: true,
    chamadaIniciada: ringingConfirmed || steps.length >= 2,
    confirmadoNaTela: ringingConfirmed,
    tipo,
    contatoSolicitado: contato,
    contatoResolvido: target.resolvedName,
    numero: target.digits || undefined,
    pacote: pkg,
    etapasExecutadas: steps,
    observacao:
      'A chamada foi iniciada diretamente no app do WhatsApp dentro do Galaxy A30 via Root (usando a câmera e o microfone do próprio celular A30).',
  });
}

export async function encerrarChamadaWhatsAppViaRoot(
  deps: Pick<ConnectorHostDeps, 'callHostEndpoint'>,
  params: { hostUrl: string; hostToken: string }
): Promise<{ ok: boolean; method: string; saida?: string; error?: string }> {
  const fullDeps = deps as ConnectorHostDeps;
  const hostUrl = String(params.hostUrl || '').trim();
  const hostToken = String(params.hostToken || '').trim();
  if (!hostUrl) {
    return { ok: false, method: 'none', error: 'Celular hospedeiro Galaxy A30 offline.' };
  }

  try {
    const scr = await fullDeps.callHostEndpoint(hostUrl, hostToken, '/ler_tela', 'POST', {}, 15000);
    if (scr.ok && Array.isArray(scr.data.conteudo)) {
      const nodes = scr.data.conteudo as AndroidUiNode[];
      const endBtn = nodes.find((n) => {
        const id = String(n.id || '').toLowerCase();
        const txt = normalizeWhatsAppMatchText(String(n.texto || ''));
        return (
          Number(n.x || 0) > 0 &&
          Number(n.y || 0) > 0 &&
          (id.includes('end_call') ||
            id.includes('call_end') ||
            id.includes('hangup') ||
            txt.includes('encerrar') ||
            txt.includes('end call') ||
            txt.includes('desligar') ||
            txt.includes('recusar'))
        );
      });
      if (endBtn?.x && endBtn?.y) {
        const tapRes = await fullDeps.callHostEndpoint(
          hostUrl,
          hostToken,
          '/interagir_tela',
          'POST',
          { acao: 'tap', x: Math.round(endBtn.x), y: Math.round(endBtn.y) },
          12000
        );
        return {
          ok: tapRes.ok,
          method: 'ui_tap',
          saida: `Toque enviado no botão de encerrar (${Math.round(endBtn.x)}, ${Math.round(endBtn.y)}).`,
        };
      }
    }
  } catch {
    // fallback to root keyevent below
  }

  const endRes = await fullDeps.callHostEndpoint(
    hostUrl,
    hostToken,
    '/executar_root',
    'POST',
    { comando: 'input keyevent 6', timeout: 10 },
    12000
  );
  return {
    ok: endRes.ok && endRes.data.status !== 'erro',
    method: 'keyevent_endcall',
    saida: String(endRes.data.saida || 'Comando KEYCODE_ENDCALL enviado ao A30.'),
    error: endRes.data.status === 'erro' ? String(endRes.data.saida || 'Falha ao encerrar.') : undefined,
  };
}


