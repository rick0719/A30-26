import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ScheduledTaskAction,
  ScheduledTaskRecord,
  ScheduledTaskTrigger,
  SchedulerAlertEvent,
} from './src/types/a30.ts';
import { recordCriticalErrorAuto } from './serverMemory.ts';

const SCHEDULER_FILE = path.resolve(process.cwd(), '.local_scheduler.json');
const SCHEDULER_HOST_PATH = '~/agente_a30/scheduler.json';
const MAX_TASKS = 40;

export type SchedulerHostCallFn = (
  hostUrl: string,
  hostToken: string,
  endpoint: string,
  method: 'GET' | 'POST',
  body?: unknown,
  timeoutMs?: number
) => Promise<{ ok: boolean; status: number; data: Record<string, unknown> }>;

export interface SchedulerDeps {
  getPrimarySessionConfig: () => {
    sessionId?: string;
    hostUrl: string;
    hostToken: string;
    nvidiaApiKey: string;
  };
  callHostEndpoint: SchedulerHostCallFn;
  runSkillByName: (
    hostUrl: string,
    hostToken: string,
    skillName: string,
    argsStr: string
  ) => Promise<{ output: string }>;
  getFullServerContext: () => Promise<{
    healthVerdict: 'nominal' | 'attention' | 'critical';
    officialClock: string;
    diagnosticHighlights: string[];
    signal9Guard: { currentRisk: string; subprocesses?: number | null };
    hostBridge: { online: boolean; latencyMs?: number };
    termuxTelemetry?: Record<string, unknown> | null;
  }>;
  sendWhatsAppAlert?: (target: string, message: string) => Promise<void>;
  broadcastUpdate: (tasks: ScheduledTaskRecord[], alert?: SchedulerAlertEvent) => void;
}

let tasksStore: ScheduledTaskRecord[] = [];
let recentAlerts: SchedulerAlertEvent[] = [];
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let schedulerDeps: SchedulerDeps | null = null;
let tickRunning = false;

function loadTasksFromDisk(): void {
  try {
    if (!fs.existsSync(SCHEDULER_FILE)) return;
    const raw = fs.readFileSync(SCHEDULER_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      tasksStore = parsed
        .filter((t): t is ScheduledTaskRecord => Boolean(t && typeof t === 'object' && 'id' in t))
        .slice(0, MAX_TASKS);
    }
  } catch {
    tasksStore = [];
  }
}

function saveTasksToDisk(): void {
  try {
    fs.writeFileSync(SCHEDULER_FILE, JSON.stringify(tasksStore, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

function syncTasksToHostAsync(): void {
  if (!schedulerDeps) return;
  const cfg = schedulerDeps.getPrimarySessionConfig();
  if (!cfg.hostUrl) return;
  void schedulerDeps
    .callHostEndpoint(
      cfg.hostUrl,
      cfg.hostToken,
      '/escrever_arquivo',
      'POST',
      {
        caminho: SCHEDULER_HOST_PATH,
        conteudo: JSON.stringify(tasksStore, null, 2),
      },
      10000
    )
    .catch(() => {});
}

loadTasksFromDisk();

export function computeNextRunAt(
  trigger: ScheduledTaskTrigger,
  opts: { intervalMinutes?: number; dailyTime?: string; fromMs?: number }
): number {
  const now = opts.fromMs || Date.now();
  if (trigger === 'interval_minutes' || trigger === 'watchdog') {
    const mins = Math.max(1, Math.min(1440, Number(opts.intervalMinutes || (trigger === 'watchdog' ? 5 : 60))));
    return now + mins * 60_000;
  }

  // daily_time in America/Sao_Paulo (UTC-3)
  const cleanTime = String(opts.dailyTime || '08:00').trim();
  const match = cleanTime.match(/^(\d{1,2}):(\d{2})$/);
  const targetH = match ? Math.min(23, Math.max(0, Number(match[1]))) : 8;
  const targetM = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0;

  // Format current Sao Paulo wall time parts
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .formatToParts(new Date(now))
    .reduce<Record<string, string>>((acc, p) => {
      if (p.type !== 'literal') acc[p.type] = p.value;
      return acc;
    }, {});

  const curH = Number(parts.hour || 0);
  const curM = Number(parts.minute || 0);
  const curTotal = curH * 60 + curM;
  const targetTotal = targetH * 60 + targetM;
  let deltaMinutes = targetTotal - curTotal;
  if (deltaMinutes <= 0) {
    deltaMinutes += 24 * 60;
  }
  return now + deltaMinutes * 60_000;
}

export function listScheduledTasks(): ScheduledTaskRecord[] {
  return [...tasksStore].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function listSchedulerAlerts(limit = 20): SchedulerAlertEvent[] {
  return recentAlerts.slice(0, limit);
}

export function upsertScheduledTask(input: {
  id?: string;
  name: string;
  enabled?: boolean;
  trigger: ScheduledTaskTrigger;
  intervalMinutes?: number;
  dailyTime?: string;
  action: ScheduledTaskAction;
  payload: string;
  notifyWhatsAppTarget?: string;
}): ScheduledTaskRecord {
  const now = Date.now();
  const existing = input.id
    ? tasksStore.find((t) => t.id === input.id)
    : tasksStore.find((t) => t.name.toLowerCase() === input.name.trim().toLowerCase());

  const trigger: ScheduledTaskTrigger =
    input.trigger === 'daily_time' || input.trigger === 'watchdog' ? input.trigger : 'interval_minutes';
  const intervalMinutes =
    trigger === 'daily_time'
      ? undefined
      : Math.max(1, Math.min(1440, Number(input.intervalMinutes || (trigger === 'watchdog' ? 5 : 30))));
  const dailyTime = trigger === 'daily_time' ? String(input.dailyTime || '08:00').trim() : undefined;
  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : existing?.enabled ?? true;

  const record: ScheduledTaskRecord = {
    id: existing?.id || `sched-${crypto.randomBytes(5).toString('hex')}`,
    name: input.name.trim().slice(0, 120) || 'Tarefa Agendada A30',
    enabled,
    trigger,
    intervalMinutes,
    dailyTime,
    action: input.action,
    payload: String(input.payload || '').trim(),
    notifyWhatsAppTarget: input.notifyWhatsAppTarget?.trim() || undefined,
    lastRunAt: existing?.lastRunAt,
    nextRunAt: enabled ? computeNextRunAt(trigger, { intervalMinutes, dailyTime, fromMs: now }) : undefined,
    lastStatus: existing?.lastStatus,
    lastOutput: existing?.lastOutput,
    runCount: existing?.runCount ?? 0,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  if (existing) {
    tasksStore = tasksStore.map((t) => (t.id === existing.id ? record : t));
  } else {
    tasksStore = [record, ...tasksStore].slice(0, MAX_TASKS);
  }
  saveTasksToDisk();
  syncTasksToHostAsync();
  schedulerDeps?.broadcastUpdate(listScheduledTasks());
  return record;
}

export function toggleScheduledTask(id: string, enabled: boolean): ScheduledTaskRecord | null {
  const idx = tasksStore.findIndex((t) => t.id === id);
  if (idx === -1) return null;
  const cur = tasksStore[idx];
  const updated: ScheduledTaskRecord = {
    ...cur,
    enabled,
    nextRunAt: enabled
      ? computeNextRunAt(cur.trigger, {
          intervalMinutes: cur.intervalMinutes,
          dailyTime: cur.dailyTime,
          fromMs: Date.now(),
        })
      : undefined,
    updatedAt: Date.now(),
  };
  tasksStore[idx] = updated;
  saveTasksToDisk();
  syncTasksToHostAsync();
  schedulerDeps?.broadcastUpdate(listScheduledTasks());
  return updated;
}

export function deleteScheduledTask(id: string): boolean {
  const prevLen = tasksStore.length;
  tasksStore = tasksStore.filter((t) => t.id !== id);
  if (tasksStore.length === prevLen) return false;
  saveTasksToDisk();
  syncTasksToHostAsync();
  schedulerDeps?.broadcastUpdate(listScheduledTasks());
  return true;
}

export async function executeScheduledTaskById(id: string): Promise<ScheduledTaskRecord | null> {
  const idx = tasksStore.findIndex((t) => t.id === id);
  if (idx === -1 || !schedulerDeps) return null;
  const task = tasksStore[idx];
  const deps = schedulerDeps;
  const cfg = deps.getPrimarySessionConfig();
  const now = Date.now();

  let status: ScheduledTaskRecord['lastStatus'] = 'ok';
  let output = '';
  let generatedAlert: SchedulerAlertEvent | undefined;

  try {
    if (task.action === 'command') {
      if (!cfg.hostUrl) {
        status = 'error';
        output = 'Celular hospedeiro offline para executar comando agendado.';
      } else {
        const res = await deps.callHostEndpoint(
          cfg.hostUrl,
          cfg.hostToken,
          '/executar',
          'POST',
          { comando: task.payload || 'echo ok' },
          45000
        );
        output = String(res.data.saida ?? JSON.stringify(res.data)).slice(0, 1200);
        if (!res.ok) status = 'error';
      }
    } else if (task.action === 'skill') {
      if (!cfg.hostUrl) {
        status = 'error';
        output = 'Celular hospedeiro offline para executar skill agendada.';
      } else {
        const parts = task.payload.trim().split(/\s+/);
        const skillName = parts[0] || '';
        const skillArgs = parts.slice(1).join(' ');
        const runRes = await deps.runSkillByName(cfg.hostUrl, cfg.hostToken, skillName, skillArgs);
        output = String(runRes.output || '').slice(0, 1200);
        if (/exit\s+[1-9]|traceback|^erro\b/i.test(output)) status = 'error';
      }
    } else if (task.action === 'server_audit' || task.action === 'watchdog_check' || task.action === 'workspace_digest') {
      const report = await deps.getFullServerContext();
      const tel = (report.termuxTelemetry || {}) as Record<string, unknown>;
      const bat = tel.bateria && typeof tel.bateria === 'object' ? (tel.bateria as Record<string, unknown>) : {};
      const tempC = Number(bat.temperatura_c ?? bat.temperature ?? 0);
      const batteryPct = Number(bat.nivel ?? bat.percentage ?? -1);
      const ramFreeMb = Number(tel.ram_disponivel_mb ?? -1);

      const issues: string[] = [];
      if (report.healthVerdict === 'critical') {
        issues.push(...report.diagnosticHighlights.slice(0, 3));
      } else if (task.action === 'watchdog_check') {
        if (!report.hostBridge.online) issues.push('Galaxy A30 host offline');
        if (report.signal9Guard.currentRisk === 'critico' || report.signal9Guard.currentRisk === 'atencao') {
          issues.push(`Risco Signal 9: ${report.signal9Guard.currentRisk} (${report.signal9Guard.subprocesses ?? '?'} subprocs)`);
        }
        if (tempC >= 42) issues.push(`Temperatura bateria alta: ${tempC}°C`);
        if (ramFreeMb > 0 && ramFreeMb < 250) issues.push(`RAM livre baixa no A30: ${ramFreeMb}MB`);
        if (batteryPct >= 0 && batteryPct <= 12) issues.push(`Bateria crítica: ${batteryPct}%`);
      }

      if (issues.length > 0) {
        status = 'alert';
        output = `[${report.officialClock}] ALERTA: ${issues.join(' | ')}`;
        generatedAlert = {
          id: `salert-${crypto.randomBytes(4).toString('hex')}`,
          taskId: task.id,
          taskName: task.name,
          severity: report.healthVerdict === 'critical' ? 'critical' : 'warning',
          summary: output,
          timestamp: now,
        };
        recentAlerts = [generatedAlert, ...recentAlerts].slice(0, 30);
      } else {
        output = `[${report.officialClock}] Saúde ${report.healthVerdict.toUpperCase()} · Host ${report.hostBridge.online ? 'ONLINE' : 'OFFLINE'} · Signal 9 ${report.signal9Guard.currentRisk}${tempC ? ` · ${tempC}°C` : ''}`;
        if (task.action === 'server_audit') {
          generatedAlert = {
            id: `salert-${crypto.randomBytes(4).toString('hex')}`,
            taskId: task.id,
            taskName: task.name,
            severity: 'info',
            summary: output,
            timestamp: now,
          };
          recentAlerts = [generatedAlert, ...recentAlerts].slice(0, 30);
        }
      }
    }
  } catch (err) {
    status = 'error';
    output = err instanceof Error ? err.message : String(err);
    recordCriticalErrorAuto({
      sourceTab: 'server',
      toolName: `scheduler_${task.action}`,
      rawError: output,
      argsPreview: `${task.name}: ${task.payload}`,
    });
  }

  if (
    task.notifyWhatsAppTarget &&
    deps.sendWhatsAppAlert &&
    (status === 'alert' || status === 'error' || task.action !== 'watchdog_check')
  ) {
    void deps
      .sendWhatsAppAlert(task.notifyWhatsAppTarget, `[A30 Agendador · ${task.name}]\n${output}`)
      .catch(() => {});
  }

  const updated: ScheduledTaskRecord = {
    ...task,
    lastRunAt: now,
    nextRunAt: task.enabled
      ? computeNextRunAt(task.trigger, {
          intervalMinutes: task.intervalMinutes,
          dailyTime: task.dailyTime,
          fromMs: now,
        })
      : undefined,
    lastStatus: status,
    lastOutput: output.slice(0, 1200),
    runCount: (task.runCount || 0) + 1,
    updatedAt: now,
  };

  tasksStore = tasksStore.map((t) => (t.id === updated.id ? updated : t));
  saveTasksToDisk();
  syncTasksToHostAsync();
  deps.broadcastUpdate(listScheduledTasks(), generatedAlert);
  return updated;
}

export function startSchedulerEngine(deps: SchedulerDeps): void {
  schedulerDeps = deps;
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
  }
  schedulerTimer = setInterval(() => {
    if (tickRunning) return;
    const now = Date.now();
    const due = tasksStore.filter(
      (t) => t.enabled && typeof t.nextRunAt === 'number' && t.nextRunAt <= now
    );
    if (due.length === 0) return;
    tickRunning = true;
    void (async () => {
      try {
        for (const t of due.slice(0, 3)) {
          await executeScheduledTaskById(t.id);
        }
      } finally {
        tickRunning = false;
      }
    })();
  }, 20_000);
  schedulerTimer.unref();
}
