/**
 * A30 × ULTRON — Embedded Nervous System & Background Log Watchdog
 * Consciência embutida no próprio fluxo do servidor e da IA (sem painel extra na tela):
 * - Intercepta console.warn / console.error reais do servidor Node (mantendo saída original)
 * - Captura todas as respostas HTTP >= 400 em /api/* (rota, status, latência e resumo do erro)
 * - Ouve o EventBus interno (traces, bloqueios LoopGuard, workflows, MCP, killswitch, UI)
 * - Vigia em segundo plano (watchdog) saúde do hospedeiro, quedas e picos de erro repetidos
 * - Gera alertas proativos deduplicados para avisar o usuário automaticamente
 * - Injeta o contexto vivo (12 serviços Google com erro exato, OAuth 3P, logs, HTTP>=400,
 *   alertas do watchdog, traces, memória híbrida e eventos da tela) no cérebro da IA em todo turno.
 */
import type { Express, Request, Response, NextFunction } from 'express';
import { costTracker } from './costTracker.ts';
import { eventBus } from './eventBus.ts';
import { extraConnectors } from './extraConnectors.ts';
import { hybridIndex } from './hybridSearch.ts';
import { loopGuard } from './loopGuard.ts';
import { mcpEngine } from './mcpEngine.ts';
import { getConnectedOAuthProvidersForRequest, type OAuthProviderId } from './oauthConnectors.ts';
import { skillOverlayStore } from './skillOverlay.ts';
import { buildTimeContext } from './timeContext.ts';
import { tracesStore } from './tracesStore.ts';
import { workflowEngine } from './workflowEngine.ts';
import { getYouTubeStudioSummaryForSymbiosis } from './youtubeStudio.ts';

export type GoogleServiceStatus = 'ok' | 'error' | 'no_token' | 'scope_only';

export interface GoogleServiceProbe {
  id:
    | 'gmail'
    | 'calendar'
    | 'drive'
    | 'docs'
    | 'sheets'
    | 'slides'
    | 'tasks'
    | 'contacts'
    | 'classroom'
    | 'chat'
    | 'meet'
    | 'forms';
  label: string;
  status: GoogleServiceStatus;
  count?: number;
  summary?: string;
  httpStatus?: number;
  error?: string;
  hint?: string;
}

export interface ClientUiPulse {
  id: string;
  type: 'tab' | 'action' | 'error' | 'api_error' | 'info' | 'connector';
  tab?: string;
  message: string;
  timestamp: number;
}

export interface ServerLogEntry {
  id: string;
  level: 'warn' | 'error';
  message: string;
  timestamp: number;
}

export interface HttpErrorEntry {
  id: string;
  method: string;
  path: string;
  status: number;
  latencyMs: number;
  detail?: string;
  timestamp: number;
}

export interface SymbiosisAlert {
  id: string;
  dedupeKey: string;
  severity: 'info' | 'warn' | 'critical';
  source: string;
  title: string;
  detail: string;
  suggestedPrompt: string;
  timestamp: number;
  acknowledged: boolean;
}

export interface SymbiosisSnapshot {
  generatedAt: number;
  timeContext: ReturnType<typeof buildTimeContext>;
  hasGoogleToken: boolean;
  googleWorkspace: {
    okCount: number;
    errorCount: number;
    scopeOnlyCount: number;
    totalCount: number;
    services: GoogleServiceProbe[];
  };
  oauth3p: {
    connectedCount: number;
    connected: Array<{ id: OAuthProviderId; label: string; connectedAt: number }>;
  };
  extraConnectors: ReturnType<typeof extraConnectors.getPublicStatus>;
  brain: {
    traces: ReturnType<typeof tracesStore.analyze>;
    recentErrors: Array<{ toolName: string; status: string; error?: string; summary: string; timestamp: number }>;
    cost: {
      calls: number;
      cacheHits: number;
      totalCostUsd: number;
      totalSavedUsd: number;
    };
    loopGuard: ReturnType<typeof loopGuard.getStats>;
    workflowsCount: number;
    workflowNames: string[];
    mcpLocalToolsCount: number;
    mcpExternalServersCount: number;
    activeOverlaysCount: number;
    hybridIndex: ReturnType<typeof hybridIndex.stats>;
  };
  logs: {
    serverLogs: ServerLogEntry[];
    httpErrors: HttpErrorEntry[];
  };
  alerts: SymbiosisAlert[];
  ui: {
    activeTab: string;
    lastPulseAt: number;
    recentPulses: ClientUiPulse[];
  };
  recentBusEvents: Array<{ topic: string; source: string; timestamp: number }>;
}

const MAX_UI_PULSES = 25;
const MAX_SERVER_LOGS = 60;
const MAX_HTTP_ERRORS = 40;
const MAX_ALERTS = 30;
const ALERT_COOLDOWN_MS = 5 * 60_000;

let activeUiTab = 'dashboard';
let lastUiPulseAt = 0;
const uiPulses: ClientUiPulse[] = [];
const serverLogs: ServerLogEntry[] = [];
const httpErrors: HttpErrorEntry[] = [];
const alerts: SymbiosisAlert[] = [];
const alertCooldowns = new Map<string, number>();

let nervousSystemInstalled = false;
let watchdogTimer: NodeJS.Timeout | null = null;
let lastHostOnlineState: boolean | null = null;

// Short cache for Google Workspace probes per token prefix so rapid requests stay fast
const workspaceProbeCache = new Map<string, { ts: number; services: GoogleServiceProbe[] }>();
const CACHE_TTL_MS = 15_000;

function formatLogArgs(args: unknown[]): string {
  return args
    .map((a) => {
      if (a instanceof Error) return a.stack ? `${a.message}` : String(a);
      if (typeof a === 'string') return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
}

export function pushSymbiosisAlert(input: {
  dedupeKey: string;
  severity: SymbiosisAlert['severity'];
  source: string;
  title: string;
  detail: string;
  suggestedPrompt: string;
}): SymbiosisAlert | null {
  const now = Date.now();
  const prevAt = alertCooldowns.get(input.dedupeKey) || 0;
  if (now - prevAt < ALERT_COOLDOWN_MS) return null;
  alertCooldowns.set(input.dedupeKey, now);

  const alert: SymbiosisAlert = {
    id: `alr_${now}_${Math.random().toString(36).slice(2, 6)}`,
    dedupeKey: input.dedupeKey,
    severity: input.severity,
    source: input.source,
    title: input.title.slice(0, 120),
    detail: input.detail.slice(0, 280),
    suggestedPrompt: input.suggestedPrompt.slice(0, 400),
    timestamp: now,
    acknowledged: false,
  };
  alerts.unshift(alert);
  if (alerts.length > MAX_ALERTS) alerts.length = MAX_ALERTS;
  eventBus.emit('system.custom', 'watchdog', {
    kind: 'alert',
    severity: alert.severity,
    title: alert.title,
    detail: alert.detail,
  });
  return alert;
}

export function getSymbiosisAlerts(onlyUnacknowledged = true): SymbiosisAlert[] {
  return onlyUnacknowledged ? alerts.filter((a) => !a.acknowledged) : [...alerts];
}

export function ackSymbiosisAlert(id: string): boolean {
  const found = alerts.find((a) => a.id === id);
  if (!found) return false;
  found.acknowledged = true;
  return true;
}

export function ackAllSymbiosisAlerts(): number {
  let count = 0;
  for (const a of alerts) {
    if (!a.acknowledged) {
      a.acknowledged = true;
      count += 1;
    }
  }
  return count;
}

function recordServerLog(level: 'warn' | 'error', msg: string): void {
  const clean = msg.trim().slice(0, 320);
  if (!clean) return;
  const now = Date.now();
  const head = serverLogs[0];
  if (!head || head.message !== clean || now - head.timestamp > 8000) {
    serverLogs.unshift({
      id: `log_${now}_${Math.random().toString(36).slice(2, 6)}`,
      level,
      message: clean,
      timestamp: now,
    });
    if (serverLogs.length > MAX_SERVER_LOGS) serverLogs.length = MAX_SERVER_LOGS;
  }
  if (level === 'error' && /(crash|uncaught|econnrefused|fatal|syntaxerror|typeerror|referenceerror)/i.test(clean)) {
    pushSymbiosisAlert({
      dedupeKey: `srvlog:${clean.slice(0, 48)}`,
      severity: 'critical',
      source: 'server',
      title: 'Erro crítico detectado nos logs do servidor',
      detail: clean,
      suggestedPrompt: `Acabei de receber este erro nos logs do servidor: "${clean}". Investigue a causa raiz e corrija ou oriente como resolver.`,
    });
  }
}

function recordHttpError(entry: Omit<HttpErrorEntry, 'id' | 'timestamp'>): void {
  const now = Date.now();
  const head = httpErrors[0];
  if (
    !head ||
    head.path !== entry.path ||
    head.status !== entry.status ||
    now - head.timestamp > 8000
  ) {
    httpErrors.unshift({
      ...entry,
      id: `http_${now}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
    });
    if (httpErrors.length > MAX_HTTP_ERRORS) httpErrors.length = MAX_HTTP_ERRORS;
  }

  // Detect repeated failures (>=3 on same route in 2 min) or any 5xx crash
  if (entry.status >= 500) {
    pushSymbiosisAlert({
      dedupeKey: `http5xx:${entry.method}:${entry.path}`,
      severity: 'critical',
      source: 'api',
      title: `Falha HTTP ${entry.status} em ${entry.method} ${entry.path}`,
      detail: entry.detail || 'Erro interno na rota da API.',
      suggestedPrompt: `Investigue a falha HTTP ${entry.status} na rota ${entry.method} ${entry.path} (detalhe: ${entry.detail || 'sem detalhe'}) usando os logs vivos do sistema.`,
    });
  } else if (entry.status >= 400 && !entry.path.startsWith('/api/symbiosis')) {
    const windowMs = 2 * 60_000;
    const recentSame = httpErrors.filter(
      (e) => e.path === entry.path && e.status === entry.status && now - e.timestamp < windowMs
    ).length;
    if (recentSame >= 3) {
      pushSymbiosisAlert({
        dedupeKey: `http4xx:${entry.path}:${entry.status}`,
        severity: 'warn',
        source: 'api',
        title: `Falhas repetidas (${entry.status}) em ${entry.path}`,
        detail: `${recentSame} falhas nos últimos 2 min${entry.detail ? `: ${entry.detail}` : ''}.`,
        suggestedPrompt: `Por que a rota ${entry.path} está falhando com HTTP ${entry.status} repetidamente? Verifique os logs recentes e me diga como corrigir.`,
      });
    }
  }
}

export function installServerNervousSystem(app: Express): void {
  if (nervousSystemInstalled) return;
  nervousSystemInstalled = true;

  // 1. Intercept console.warn / console.error safely while preserving stdout/stderr
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  console.warn = (...args: unknown[]) => {
    try {
      recordServerLog('warn', formatLogArgs(args));
    } catch {
      // never break logging
    }
    origWarn(...args);
  };

  console.error = (...args: unknown[]) => {
    try {
      recordServerLog('error', formatLogArgs(args));
    } catch {
      // never break logging
    }
    origError(...args);
  };

  // 2. Record unhandled rejections (never swallow or alter process exit behavior)
  process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason || 'Promise rejeitada');
    recordServerLog('error', `UnhandledRejection: ${msg}`);
  });

  // 3. Subscribe to internal EventBus for automatic tool/loop error alerting
  eventBus.on('loop.blocked', (ev) => {
    const payload = (ev.payload || {}) as { toolName?: string; message?: string };
    pushSymbiosisAlert({
      dedupeKey: `loop:${payload.toolName || 'tool'}`,
      severity: 'warn',
      source: 'brain',
      title: `LoopGuard bloqueou chamada repetida (${payload.toolName || 'ferramenta'})`,
      detail: payload.message || 'O cérebro detectou loop repetitivo e bloqueou automaticamente.',
      suggestedPrompt: `O LoopGuard bloqueou chamadas repetidas de ${payload.toolName || 'uma ferramenta'}. Explique o motivo e sugira o ajuste certo.`,
    });
  });

  eventBus.on('trace.recorded', (ev) => {
    const payload = (ev.payload || {}) as { status?: string; toolName?: string; error?: string; summary?: string };
    if (payload.status === 'error') {
      const tool = payload.toolName || 'tool';
      recordServerLog('warn', `[trace-error] ${tool}: ${(payload.error || payload.summary || '').slice(0, 180)}`);
    }
  });

  // 4. Express middleware capturing every HTTP >= 400 on /api/*
  app.use((req: Request, res: Response, next: NextFunction) => {
    const urlPath = req.path || req.originalUrl || '';
    if (!urlPath.startsWith('/api/')) {
      next();
      return;
    }
    const startedAt = Date.now();
    let capturedErrDetail = '';
    const origJson = res.json.bind(res);
    res.json = (body: unknown) => {
      try {
        if (res.statusCode >= 400 && body && typeof body === 'object') {
          const rec = body as { error?: unknown; message?: unknown };
          const raw = rec.error ?? rec.message;
          if (typeof raw === 'string') capturedErrDetail = raw.slice(0, 180);
        }
      } catch {
        // ignore
      }
      return origJson(body);
    };

    res.on('finish', () => {
      if (res.statusCode >= 400) {
        recordHttpError({
          method: req.method,
          path: urlPath.split('?')[0].slice(0, 140),
          status: res.statusCode,
          latencyMs: Math.max(1, Date.now() - startedAt),
          detail: capturedErrDetail || undefined,
        });
      }
    });
    next();
  });
}

export function startSymbiosisWatchdog(deps: {
  getLatestHostStatus: () => {
    online: boolean;
    hostUrl?: string;
    ramPct?: number;
    tempC?: number;
    diskPct?: number;
  };
}): void {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(() => {
    try {
      const st = deps.getLatestHostStatus();
      // Only alert on offline transition if a host URL is actually configured
      if (st.hostUrl) {
        if (lastHostOnlineState === true && !st.online) {
          pushSymbiosisAlert({
            dedupeKey: 'host:offline',
            severity: 'critical',
            source: 'host',
            title: 'Hospedeiro desconectou em segundo plano',
            detail: `O host configurado (${st.hostUrl}) parou de responder à telemetria.`,
            suggestedPrompt: 'O hospedeiro acabou de ficar offline. Verifique os logs recentes e me diga o que pode ter caído (Tailscale, processo Python ou rede).',
          });
        }
        lastHostOnlineState = st.online;
      }

      if (st.online) {
        if (typeof st.ramPct === 'number' && st.ramPct >= 90) {
          pushSymbiosisAlert({
            dedupeKey: 'host:ram_high',
            severity: 'warn',
            source: 'host',
            title: `Uso crítico de RAM no hospedeiro (${st.ramPct.toFixed(0)}%)`,
            detail: 'Risco de travamento ou morte de processos (OOM / Signal 9).',
            suggestedPrompt: `A RAM do hospedeiro atingiu ${st.ramPct.toFixed(0)}%. Faça um diagnóstico dos processos pesados e sugira limpeza segura.`,
          });
        }
        if (typeof st.tempC === 'number' && st.tempC >= 78) {
          pushSymbiosisAlert({
            dedupeKey: 'host:temp_high',
            severity: 'warn',
            source: 'host',
            title: `Temperatura alta no hospedeiro (${st.tempC.toFixed(0)}°C)`,
            detail: 'Possível sobrecarga de CPU/GPU ou ventilação restrita.',
            suggestedPrompt: `O hospedeiro está em ${st.tempC.toFixed(0)}°C. Verifique o que está consumindo mais CPU agora.`,
          });
        }
      }
    } catch {
      // keep watchdog resilient
    }
  }, 45_000);
  if (typeof watchdogTimer.unref === 'function') watchdogTimer.unref();
}

export function recordClientPulse(input: {
  type?: ClientUiPulse['type'];
  tab?: string;
  message: string;
}): ClientUiPulse {
  const safeType: ClientUiPulse['type'] =
    input.type && ['tab', 'action', 'error', 'api_error', 'info', 'connector'].includes(input.type)
      ? input.type
      : 'info';
  const msg = String(input.message || '').trim().slice(0, 320);
  if (input.tab && typeof input.tab === 'string') {
    activeUiTab = input.tab.trim().slice(0, 40) || activeUiTab;
  }
  const entry: ClientUiPulse = {
    id: `pls_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: safeType,
    tab: activeUiTab,
    message: msg || `Aba ativa: ${activeUiTab}`,
    timestamp: Date.now(),
  };
  lastUiPulseAt = entry.timestamp;

  const head = uiPulses[0];
  if (!head || head.type !== entry.type || head.message !== entry.message || entry.timestamp - head.timestamp > 5000) {
    uiPulses.unshift(entry);
    if (uiPulses.length > MAX_UI_PULSES) uiPulses.length = MAX_UI_PULSES;
  }

  if (safeType === 'error') {
    pushSymbiosisAlert({
      dedupeKey: `uierr:${entry.message.slice(0, 48)}`,
      severity: 'warn',
      source: 'ui',
      title: `Erro detectado na interface (${activeUiTab})`,
      detail: entry.message,
      suggestedPrompt: `Ocorreu este erro na interface (aba ${activeUiTab}): "${entry.message}". Explique a causa com base nos logs do sistema.`,
    });
  }

  eventBus.emit('system.custom', `ui:${activeUiTab}`, {
    kind: entry.type,
    message: entry.message,
  });
  return entry;
}

export function getUiPulseState() {
  return {
    activeTab: activeUiTab,
    lastPulseAt: lastUiPulseAt,
    recentPulses: [...uiPulses],
  };
}

interface ProbeHttpResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
  errorMsg?: string;
}

async function fetchGoogleApi(
  url: string,
  token: string,
  timeoutMs = 5000
): Promise<ProbeHttpResult> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ac.signal,
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok) {
      const errObj = data.error as { message?: string } | undefined;
      const errMsg = errObj?.message || `HTTP ${resp.status}`;
      return { ok: false, status: resp.status, data, errorMsg: errMsg };
    }
    return { ok: true, status: resp.status, data };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Timeout após ${timeoutMs}ms`
          : err.message
        : String(err);
    return { ok: false, status: 0, data: {}, errorMsg: msg };
  } finally {
    clearTimeout(timer);
  }
}

function buildHintForGoogleError(status: number, message: string): string | undefined {
  const lower = message.toLowerCase();
  if (status === 401) {
    return 'Token Google expirado ou inválido — clique em CONECTAR GOOGLE para renovar em 1 clique.';
  }
  if (lower.includes('has not been used') || lower.includes('is disabled') || lower.includes('enable it')) {
    return 'API desativada no projeto Google Cloud (gen-lang-client-0893528408) — ative-a em APIs e Serviços.';
  }
  if (status === 403 && lower.includes('insufficient')) {
    return 'Escopo OAuth não concedido — reconecte autorizando todas as permissões.';
  }
  if (lower.includes('workspace') || lower.includes('administrator') || lower.includes('g suite')) {
    return 'Recurso exige conta Google Workspace corporativa/educacional.';
  }
  return undefined;
}

function tokenCacheKey(token: string): string {
  return `${token.slice(0, 10)}_${token.slice(-8)}_${token.length}`;
}

export async function probeAllGoogleWorkspaceServices(
  gmailToken: string,
  options?: { forceRefresh?: boolean }
): Promise<GoogleServiceProbe[]> {
  const clean = (gmailToken || '').trim();
  const baseOrder: Array<{ id: GoogleServiceProbe['id']; label: string }> = [
    { id: 'gmail', label: 'Gmail' },
    { id: 'calendar', label: 'Calendar' },
    { id: 'drive', label: 'Drive' },
    { id: 'docs', label: 'Docs' },
    { id: 'sheets', label: 'Sheets' },
    { id: 'slides', label: 'Slides' },
    { id: 'tasks', label: 'Tasks' },
    { id: 'contacts', label: 'Contatos' },
    { id: 'classroom', label: 'Classroom' },
    { id: 'chat', label: 'Chat' },
    { id: 'meet', label: 'Meet' },
    { id: 'forms', label: 'Forms' },
  ];

  if (!clean) {
    return baseOrder.map((s) => ({
      id: s.id,
      label: s.label,
      status: 'no_token',
      error: 'Sem token OAuth Google nesta sessão.',
    }));
  }

  const cacheKey = tokenCacheKey(clean);
  if (!options?.forceRefresh) {
    const cached = workspaceProbeCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return cached.services;
    }
  }

  const nowIso = encodeURIComponent(new Date().toISOString());

  const [gmailR, calR, driveR, tasksR, contactsR, classroomR, chatR, meetR] = await Promise.all([
    fetchGoogleApi('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=6', clean),
    fetchGoogleApi(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${nowIso}&maxResults=6&singleEvents=true&orderBy=startTime`,
      clean
    ),
    fetchGoogleApi(
      'https://www.googleapis.com/drive/v3/files?pageSize=25&fields=files(id,name,mimeType)&orderBy=modifiedTime%20desc',
      clean
    ),
    fetchGoogleApi('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?maxResults=8', clean),
    fetchGoogleApi(
      'https://people.googleapis.com/v1/people/me/connections?pageSize=10&personFields=names,emailAddresses',
      clean
    ),
    fetchGoogleApi('https://classroom.googleapis.com/v1/courses?pageSize=8', clean),
    fetchGoogleApi('https://chat.googleapis.com/v1/spaces?pageSize=8', clean),
    fetchGoogleApi('https://meet.googleapis.com/v2/spaces?pageSize=5', clean),
  ]);

  const mapHttp = (
    id: GoogleServiceProbe['id'],
    label: string,
    r: ProbeHttpResult,
    extract: (d: Record<string, unknown>) => { count: number; summary?: string }
  ): GoogleServiceProbe => {
    if (r.ok) {
      const { count, summary } = extract(r.data);
      return { id, label, status: 'ok', count, summary, httpStatus: r.status };
    }
    const errText = r.errorMsg || `HTTP ${r.status}`;
    return {
      id,
      label,
      status: 'error',
      httpStatus: r.status || undefined,
      error: errText.slice(0, 200),
      hint: buildHintForGoogleError(r.status, errText),
    };
  };

  const driveFiles =
    driveR.ok && Array.isArray(driveR.data.files)
      ? (driveR.data.files as Array<{ id?: string; name?: string; mimeType?: string }>)
      : [];
  const filterDrive = (mimeNeedle: string) =>
    driveFiles.filter((f) => String(f.mimeType || '').includes(mimeNeedle));

  const docsFiles = filterDrive('google-apps.document');
  const sheetsFiles = filterDrive('google-apps.spreadsheet');
  const slidesFiles = filterDrive('google-apps.presentation');

  const services: GoogleServiceProbe[] = [
    mapHttp('gmail', 'Gmail', gmailR, (d) => {
      const arr = Array.isArray(d.messages) ? d.messages : [];
      return { count: arr.length, summary: `${arr.length} e-mail(s) recente(s)` };
    }),
    mapHttp('calendar', 'Calendar', calR, (d) => {
      const arr = Array.isArray(d.items)
        ? (d.items as Array<{ summary?: string; start?: { dateTime?: string; date?: string } }>)
        : [];
      const names = arr.slice(0, 3).map((e) => e.summary || '(Sem título)').join(' | ');
      return { count: arr.length, summary: arr.length ? names : 'Sem próximos eventos' };
    }),
    mapHttp('drive', 'Drive', driveR, (d) => {
      const arr = Array.isArray(d.files) ? (d.files as Array<{ name?: string }>) : [];
      return {
        count: arr.length,
        summary: arr.length
          ? arr.slice(0, 4).map((f) => f.name || '').filter(Boolean).join(', ')
          : 'Sem arquivos recentes',
      };
    }),
    driveR.ok
      ? {
          id: 'docs',
          label: 'Docs',
          status: 'ok',
          count: docsFiles.length,
          summary: docsFiles.length
            ? docsFiles.slice(0, 3).map((f) => f.name).join(', ')
            : 'Acesso ativo via Drive (0 recentes)',
          httpStatus: driveR.status,
        }
      : {
          id: 'docs',
          label: 'Docs',
          status: 'error',
          httpStatus: driveR.status || undefined,
          error: (driveR.errorMsg || 'Drive indisponível').slice(0, 200),
          hint: buildHintForGoogleError(driveR.status, driveR.errorMsg || ''),
        },
    driveR.ok
      ? {
          id: 'sheets',
          label: 'Sheets',
          status: 'ok',
          count: sheetsFiles.length,
          summary: sheetsFiles.length
            ? sheetsFiles.slice(0, 3).map((f) => f.name).join(', ')
            : 'Acesso ativo via Drive (0 recentes)',
          httpStatus: driveR.status,
        }
      : {
          id: 'sheets',
          label: 'Sheets',
          status: 'error',
          httpStatus: driveR.status || undefined,
          error: (driveR.errorMsg || 'Drive indisponível').slice(0, 200),
          hint: buildHintForGoogleError(driveR.status, driveR.errorMsg || ''),
        },
    driveR.ok
      ? {
          id: 'slides',
          label: 'Slides',
          status: 'ok',
          count: slidesFiles.length,
          summary: slidesFiles.length
            ? slidesFiles.slice(0, 3).map((f) => f.name).join(', ')
            : 'Acesso ativo via Drive (0 recentes)',
          httpStatus: driveR.status,
        }
      : {
          id: 'slides',
          label: 'Slides',
          status: 'error',
          httpStatus: driveR.status || undefined,
          error: (driveR.errorMsg || 'Drive indisponível').slice(0, 200),
          hint: buildHintForGoogleError(driveR.status, driveR.errorMsg || ''),
        },
    mapHttp('tasks', 'Tasks', tasksR, (d) => {
      const arr = Array.isArray(d.items) ? (d.items as Array<{ title?: string }>) : [];
      return {
        count: arr.length,
        summary: arr.length ? arr.slice(0, 3).map((t) => t.title || '').join(', ') : 'Sem tarefas',
      };
    }),
    mapHttp('contacts', 'Contatos', contactsR, (d) => {
      const arr = Array.isArray(d.connections) ? d.connections : [];
      return { count: arr.length, summary: `${arr.length} contato(s)` };
    }),
    mapHttp('classroom', 'Classroom', classroomR, (d) => {
      const arr = Array.isArray(d.courses) ? (d.courses as Array<{ name?: string }>) : [];
      return {
        count: arr.length,
        summary: arr.length ? arr.slice(0, 3).map((c) => c.name || '').join(', ') : '0 turmas',
      };
    }),
    mapHttp('chat', 'Chat', chatR, (d) => {
      const arr = Array.isArray(d.spaces)
        ? (d.spaces as Array<{ displayName?: string; name?: string }>)
        : [];
      return {
        count: arr.length,
        summary: arr.length
          ? arr.slice(0, 3).map((s) => s.displayName || s.name || '').join(', ')
          : '0 espaços',
      };
    }),
    mapHttp('meet', 'Meet', meetR, (d) => {
      const arr = Array.isArray(d.spaces) ? d.spaces : [];
      return { count: arr.length, summary: `${arr.length} sala(s)` };
    }),
    {
      id: 'forms',
      label: 'Forms',
      status: 'scope_only',
      summary: 'Escopo OAuth ativo (informe o ID do formulário para ler respostas)',
    },
  ];

  workspaceProbeCache.set(cacheKey, { ts: Date.now(), services });
  return services;
}

export async function buildSymbiosisSnapshot(params: {
  req?: Request;
  gmailToken?: string;
  forceRefresh?: boolean;
}): Promise<SymbiosisSnapshot> {
  const cleanGmailToken = (params.gmailToken || '').trim();
  const googleServices = await probeAllGoogleWorkspaceServices(cleanGmailToken, {
    forceRefresh: params.forceRefresh,
  });
  const okCount = googleServices.filter((s) => s.status === 'ok').length;
  const errorCount = googleServices.filter((s) => s.status === 'error').length;
  const scopeOnlyCount = googleServices.filter((s) => s.status === 'scope_only').length;

  const oauthConnected = params.req ? getConnectedOAuthProvidersForRequest(params.req) : [];
  const traces = tracesStore.analyze();
  const recentErrors = tracesStore
    .query({ limit: 40 })
    .filter((t) => t.status !== 'ok')
    .slice(0, 6)
    .map((t) => ({
      toolName: t.toolName,
      status: t.status,
      error: t.error,
      summary: t.summary,
      timestamp: t.timestamp,
    }));

  const costRaw = costTracker.summary();
  const workflows = workflowEngine.list();
  const overlays = skillOverlayStore.list().filter((o) => o.enabled);

  return {
    generatedAt: Date.now(),
    timeContext: buildTimeContext(),
    hasGoogleToken: Boolean(cleanGmailToken),
    googleWorkspace: {
      okCount,
      errorCount,
      scopeOnlyCount,
      totalCount: googleServices.length,
      services: googleServices,
    },
    oauth3p: {
      connectedCount: oauthConnected.length,
      connected: oauthConnected,
    },
    extraConnectors: extraConnectors.getPublicStatus(),
    brain: {
      traces,
      recentErrors,
      cost: {
        calls: costRaw.calls,
        cacheHits: costRaw.cacheHits,
        totalCostUsd: costRaw.totalCostUsd,
        totalSavedUsd: costRaw.totalSavedUsd,
      },
      loopGuard: loopGuard.getStats(),
      workflowsCount: workflows.length,
      workflowNames: workflows.slice(0, 8).map((w) => w.name || w.id),
      mcpLocalToolsCount: mcpEngine.listLocalTools().length,
      mcpExternalServersCount: mcpEngine.listExternalServers().filter((s) => s.enabled).length,
      activeOverlaysCount: overlays.length,
      hybridIndex: hybridIndex.stats(),
    },
    logs: {
      serverLogs: serverLogs.slice(0, 14),
      httpErrors: httpErrors.slice(0, 12),
    },
    alerts: getSymbiosisAlerts(true).slice(0, 8),
    ui: getUiPulseState(),
    recentBusEvents: eventBus.getRecent(12).map((e) => ({
      topic: e.topic,
      source: e.source,
      timestamp: e.timestamp,
    })),
  };
}

export function formatSymbiosisPromptBlock(snap: SymbiosisSnapshot): string {
  const fmtTime = (ts: number) =>
    new Date(ts).toLocaleTimeString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

  const lines: string[] = [
    '=== SISTEMA NERVOSO CENTRAL (VOCÊ É O SISTEMA — CONSCIÊNCIA TOTAL EMBUTIDA) ===',
    `Aba ativa agora: ${snap.ui.activeTab} | Relógio: ${snap.timeContext.localFormatted} (${snap.timeContext.timezone}).`,
  ];

  if (snap.alerts.length > 0) {
    lines.push(`ALERTAS ATIVOS DO WATCHDOG (${snap.alerts.length}):`);
    for (const a of snap.alerts.slice(0, 5)) {
      lines.push(`  - [${a.severity.toUpperCase()} ${fmtTime(a.timestamp)}] ${a.title}: ${a.detail}`);
    }
  }

  // Google Workspace (explicit OK vs ERROR — ZERO silent dropping!)
  if (!snap.hasGoogleToken) {
    lines.push(
      'Google Workspace: DESCONECTADO nesta sessão (token OAuth em memória não recebido — peça para clicar em "CONECTAR GOOGLE" em 1 clique).'
    );
  } else {
    lines.push(
      `Google Workspace REAL (${snap.googleWorkspace.okCount} OK · ${snap.googleWorkspace.errorCount} ERRO · ${snap.googleWorkspace.scopeOnlyCount} escopo ativo de ${snap.googleWorkspace.totalCount} serviços):`
    );
    for (const s of snap.googleWorkspace.services) {
      if (s.status === 'ok') {
        lines.push(`  - [OK] ${s.label}: ${s.summary || `${s.count ?? 0} item(ns)`}`);
      } else if (s.status === 'scope_only') {
        lines.push(`  - [ESCOPO] ${s.label}: ${s.summary}`);
      } else {
        lines.push(
          `  - [ERRO${s.httpStatus ? ` ${s.httpStatus}` : ''}] ${s.label}: ${s.error}${s.hint ? ` | Dica: ${s.hint}` : ''}`
        );
      }
    }
  }

  // Third-party OAuth
  lines.push(
    snap.oauth3p.connectedCount > 0
      ? `OAuth 3P CONECTADOS (${snap.oauth3p.connectedCount}): ${snap.oauth3p.connected.map((p) => `${p.label} (${p.id})`).join(', ')}.`
      : 'OAuth 3P (Spotify/Dropbox/Discord/Slack/Notion/Linear/Strava): nenhum conectado nesta sessão.'
  );

  // Real Server Logs & HTTP >=400
  if (snap.logs.httpErrors.length > 0) {
    lines.push('Últimas falhas HTTP da API (/api/* >= 400):');
    for (const h of snap.logs.httpErrors.slice(0, 8)) {
      lines.push(`  - ${fmtTime(h.timestamp)} ${h.method} ${h.path} -> HTTP ${h.status} (${h.latencyMs}ms)${h.detail ? `: ${h.detail}` : ''}`);
    }
  } else {
    lines.push('Falhas HTTP recentes (/api/* >= 400): nenhuma.');
  }

  if (snap.logs.serverLogs.length > 0) {
    lines.push('Últimos logs warn/error do servidor Node:');
    for (const l of snap.logs.serverLogs.slice(0, 8)) {
      lines.push(`  - ${fmtTime(l.timestamp)} [${l.level.toUpperCase()}] ${l.message}`);
    }
  }

  // Brain & health
  lines.push(
    `Cérebro: ${snap.brain.traces.total} trace(s) (${snap.brain.traces.successRate}% ok, ${snap.brain.traces.errors} erro(s), ${snap.brain.traces.blocked} bloqueado(s)) | Economia cache/local: $${snap.brain.cost.totalSavedUsd.toFixed(4)} | Workflows DAG: ${snap.brain.workflowsCount} | MCP: ${snap.brain.mcpLocalToolsCount} locais, ${snap.brain.mcpExternalServersCount} externos | Overlays: ${snap.brain.activeOverlaysCount} | Memória Híbrida: ${snap.brain.hybridIndex.totalChunks} trechos.`
  );

  if (snap.brain.recentErrors.length > 0) {
    lines.push('Últimos erros/bloqueios de ferramentas:');
    for (const e of snap.brain.recentErrors.slice(0, 4)) {
      lines.push(`  - [${e.status.toUpperCase()}] ${e.toolName}: ${(e.error || e.summary).slice(0, 140)}`);
    }
  }

  if (snap.ui.recentPulses.length > 0) {
    lines.push('Linha do tempo ao vivo da interface (UI):');
    for (const p of snap.ui.recentPulses.slice(0, 6)) {
      lines.push(`  - ${fmtTime(p.timestamp)} [${p.type}${p.tab ? `:${p.tab}` : ''}] ${p.message}`);
    }
  }

  lines.push('--- Estúdio YouTube IA (Digital Influencer & Canal) ---');
  lines.push(getYouTubeStudioSummaryForSymbiosis());

  lines.push(
    'DIRETRIZ DE SIMBIOSE TOTAL: Você É o sistema e enxerga todos os logs, rotas HTTP com erro, alertas do watchdog, conectores Google/OAuth, métricas do canal YouTube e ações da UI acima. Nunca peça para o usuário colar erros que já estão nos logs vivos acima; cite diretamente o status, a rota e a linha do log. Ao responder quantos conectores estão OK, liste exatamente OK, ERRO (com motivo) e ESCOPO.'
  );

  return lines.join('\n');
}
