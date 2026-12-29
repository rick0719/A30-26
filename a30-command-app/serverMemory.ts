import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import type {
  A30ProjectMemory,
  ContactDossierRecord,
  CriticalErrorLessonRecord,
  CriticalErrorSeverity,
  EpisodicMemoryHit,
  MemoryFactCategory,
  MemoryFactRecord,
  ServerFullContextReport,
  UnifiedMemorySnapshot,
  UnifiedMemoryStats,
  WorkspaceTab,
} from './src/types/a30.ts';
import { safeSlice } from './src/lib/skillHelpers.ts';
import { resolveSignal9Diagnostic } from './server/modules/serverDiagnostics.ts';

const require = createRequire(import.meta.url);

interface SqliteStatementLike {
  run: (...args: unknown[]) => unknown;
  get: (...args: unknown[]) => Record<string, unknown> | undefined;
  all: (...args: unknown[]) => Array<Record<string, unknown>>;
}

interface SqliteDatabaseLike {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatementLike;
}

const LOCAL_UNIFIED_DB_FILE = path.resolve(process.cwd(), '.local_unified_memory.db');
const LOCAL_UNIFIED_JSON_FILE = path.resolve(process.cwd(), '.local_unified_memory.json');
export const UNIFIED_MEMORY_HOST_PATH = '~/agente_a30/unified_memory.json';

const MAX_JSON_EPISODIC_FALLBACK = 600;
const MAX_FACTS = 350;
const MAX_ERRORS = 250;
const MAX_CONTACTS = 350;

let db: SqliteDatabaseLike | null = null;
let storageEngine: 'sqlite-fts5' | 'json-index' = 'json-index';
let fts5Available = false;

let fallbackFacts: MemoryFactRecord[] = [];
let fallbackErrors: CriticalErrorLessonRecord[] = [];
let fallbackContacts: ContactDossierRecord[] = [];
let fallbackEpisodic: EpisodicMemoryHit[] = [];
let lastUpdatedAt = 0;

let onUnifiedMemoryUpdatedCb: ((snapshot: UnifiedMemorySnapshot) => void) | null = null;
let hostSyncTarget: {
  hostUrl: string;
  hostToken: string;
  callHostEndpoint?: (
    hostUrl: string,
    hostToken: string,
    endpoint: string,
    method: 'GET' | 'POST',
    body?: unknown,
    timeoutMs?: number
  ) => Promise<{ ok: boolean; status: number; data: Record<string, unknown>; latencyMs?: number }>;
} | null = null;
let hostSyncTimer: NodeJS.Timeout | null = null;

function sanitizeText(raw: unknown, maxLen = 2000): string {
  const s = String(raw ?? '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, '')
    .replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function normalizeMatchText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s/_.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSafeFtsQuery(raw: string): string {
  const tokens = normalizeMatchText(raw)
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9_]/g, ''))
    .filter((t) => t.length >= 2)
    .slice(0, 8);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"*`).join(' OR ');
}

function initStorage(): void {
  try {
    const mod = require('node:sqlite') as { DatabaseSync?: new (p: string) => SqliteDatabaseLike };
    if (mod?.DatabaseSync) {
      db = new mod.DatabaseSync(LOCAL_UNIFIED_DB_FILE);
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec('PRAGMA synchronous = NORMAL;');
      db.exec(`
        CREATE TABLE IF NOT EXISTS memory_facts (
          id TEXT PRIMARY KEY,
          category TEXT NOT NULL,
          subject TEXT NOT NULL,
          content TEXT NOT NULL,
          importance INTEGER NOT NULL DEFAULT 2,
          source_tab TEXT NOT NULL DEFAULT 'global',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS critical_errors (
          id TEXT PRIMARY KEY,
          source_tab TEXT NOT NULL,
          tool_name TEXT,
          error_summary TEXT NOT NULL,
          wrong_assumption TEXT,
          root_cause TEXT NOT NULL,
          prevention_rule TEXT NOT NULL,
          severity TEXT NOT NULL DEFAULT 'high',
          occurrences INTEGER NOT NULL DEFAULT 1,
          resolved INTEGER NOT NULL DEFAULT 0,
          last_occurred_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS contact_dossiers (
          id TEXT PRIMARY KEY,
          channel TEXT NOT NULL,
          contact_key TEXT NOT NULL,
          display_name TEXT NOT NULL,
          role_or_relation TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          pending_items TEXT NOT NULL DEFAULT '',
          preferred_tone TEXT NOT NULL DEFAULT '',
          last_interaction_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS episodic_messages (
          id TEXT PRIMARY KEY,
          tab TEXT NOT NULL,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          tools_json TEXT,
          timestamp INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_episodic_ts ON episodic_messages(timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_episodic_tab_ts ON episodic_messages(tab, timestamp DESC);
      `);

      try {
        db.exec(`
          CREATE VIRTUAL TABLE IF NOT EXISTS episodic_fts USING fts5(
            id UNINDEXED,
            tab UNINDEXED,
            content,
            tools_text
          );
          CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(
            id UNINDEXED,
            subject,
            content
          );
          CREATE VIRTUAL TABLE IF NOT EXISTS errors_fts USING fts5(
            id UNINDEXED,
            error_summary,
            root_cause,
            prevention_rule
          );
        `);
        fts5Available = true;
        storageEngine = 'sqlite-fts5';
      } catch {
        fts5Available = false;
        storageEngine = 'json-index';
      }
    }
  } catch {
    db = null;
    storageEngine = 'json-index';
  }

  hydrateFromJsonBackup();
}

function hydrateFromJsonBackup(): void {
  try {
    if (!fs.existsSync(LOCAL_UNIFIED_JSON_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(LOCAL_UNIFIED_JSON_FILE, 'utf8')) as {
      facts?: MemoryFactRecord[];
      criticalErrors?: CriticalErrorLessonRecord[];
      contacts?: ContactDossierRecord[];
      episodic?: EpisodicMemoryHit[];
      updatedAt?: number;
    };
    if (!raw || typeof raw !== 'object') return;
    lastUpdatedAt = Number(raw.updatedAt || Date.now());

    if (db) {
      const factCount = Number(
        (db.prepare('SELECT COUNT(*) as c FROM memory_facts').get()?.c as number | undefined) || 0
      );
      if (factCount === 0 && Array.isArray(raw.facts)) {
        for (const f of raw.facts.slice(0, MAX_FACTS)) {
          upsertMemoryFactInternal(f, false);
        }
      }
      const errCount = Number(
        (db.prepare('SELECT COUNT(*) as c FROM critical_errors').get()?.c as number | undefined) || 0
      );
      if (errCount === 0 && Array.isArray(raw.criticalErrors)) {
        for (const e of raw.criticalErrors.slice(0, MAX_ERRORS)) {
          upsertCriticalErrorInternal(e, false);
        }
      }
      const ctCount = Number(
        (db.prepare('SELECT COUNT(*) as c FROM contact_dossiers').get()?.c as number | undefined) || 0
      );
      if (ctCount === 0 && Array.isArray(raw.contacts)) {
        for (const c of raw.contacts.slice(0, MAX_CONTACTS)) {
          upsertContactDossierInternal(c, false);
        }
      }
      const epCount = Number(
        (db.prepare('SELECT COUNT(*) as c FROM episodic_messages').get()?.c as number | undefined) || 0
      );
      if (epCount === 0 && Array.isArray(raw.episodic)) {
        for (const m of raw.episodic.slice(0, MAX_JSON_EPISODIC_FALLBACK)) {
          archiveEpisodicMessageInternal(m, false);
        }
      }
    } else {
      if (Array.isArray(raw.facts)) fallbackFacts = raw.facts.slice(0, MAX_FACTS);
      if (Array.isArray(raw.criticalErrors)) fallbackErrors = raw.criticalErrors.slice(0, MAX_ERRORS);
      if (Array.isArray(raw.contacts)) fallbackContacts = raw.contacts.slice(0, MAX_CONTACTS);
      if (Array.isArray(raw.episodic)) {
        fallbackEpisodic = raw.episodic.slice(-MAX_JSON_EPISODIC_FALLBACK);
      }
    }
  } catch {
    // ignore corrupt json backup
  }
}

function persistJsonSnapshotAndScheduleHostSync(notify = true): void {
  lastUpdatedAt = Date.now();
  try {
    const snap = getUnifiedMemorySnapshot();
    const recentEpisodic = db
      ? (db
          .prepare('SELECT id, tab, role, content, tools_json, timestamp FROM episodic_messages ORDER BY timestamp DESC LIMIT 250')
          .all()
          .map((r) => ({
            id: String(r.id),
            tab: String(r.tab) as EpisodicMemoryHit['tab'],
            role: String(r.role) as EpisodicMemoryHit['role'],
            content: String(r.content),
            toolsUsed: r.tools_json ? (JSON.parse(String(r.tools_json)) as string[]) : undefined,
            timestamp: Number(r.timestamp || 0),
          })) as EpisodicMemoryHit[])
      : fallbackEpisodic.slice(-250);

    const payload = {
      ...snap,
      episodic: recentEpisodic,
      updatedAt: lastUpdatedAt,
    };
    const tmp = `${LOCAL_UNIFIED_JSON_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, LOCAL_UNIFIED_JSON_FILE);

    if (notify && onUnifiedMemoryUpdatedCb) {
      onUnifiedMemoryUpdatedCb(snap);
    }
  } catch {
    // non-fatal disk write error
  }

  if (hostSyncTarget?.hostUrl && hostSyncTarget.callHostEndpoint) {
    if (hostSyncTimer) clearTimeout(hostSyncTimer);
    hostSyncTimer = setTimeout(() => {
      hostSyncTimer = null;
      void syncUnifiedMemoryToHost(
        hostSyncTarget!.hostUrl,
        hostSyncTarget!.hostToken,
        hostSyncTarget!.callHostEndpoint!
      );
    }, 1200);
  }
}

export function registerUnifiedMemoryHooks(opts: {
  onUpdated?: (snapshot: UnifiedMemorySnapshot) => void;
}): void {
  if (opts.onUpdated) {
    onUnifiedMemoryUpdatedCb = opts.onUpdated;
  }
}

export function setUnifiedMemoryHostTarget(opts: {
  hostUrl: string;
  hostToken: string;
  callHostEndpoint: NonNullable<typeof hostSyncTarget>['callHostEndpoint'];
}): void {
  if (!opts.hostUrl) return;
  hostSyncTarget = opts;
}

export async function syncUnifiedMemoryToHost(
  hostUrl: string,
  hostToken: string,
  callHostEndpoint: NonNullable<typeof hostSyncTarget>['callHostEndpoint']
): Promise<boolean> {
  if (!hostUrl || !callHostEndpoint) return false;
  try {
    const snap = getUnifiedMemorySnapshot();
    const payload = {
      facts: snap.facts.slice(0, 200),
      criticalErrors: snap.criticalErrors.slice(0, 150),
      contacts: snap.contacts.slice(0, 200),
      stats: snap.stats,
      updatedAt: lastUpdatedAt || Date.now(),
    };
    await callHostEndpoint(
      hostUrl,
      hostToken,
      '/escrever_arquivo',
      'POST',
      {
        caminho: UNIFIED_MEMORY_HOST_PATH,
        conteudo: JSON.stringify(payload, null, 2),
      },
      7500
    );
    return true;
  } catch {
    return false;
  }
}

export async function hydrateUnifiedMemoryFromHost(
  hostUrl: string,
  hostToken: string,
  callHostEndpoint: NonNullable<typeof hostSyncTarget>['callHostEndpoint']
): Promise<boolean> {
  if (!hostUrl || !callHostEndpoint) return false;
  setUnifiedMemoryHostTarget({ hostUrl, hostToken, callHostEndpoint });
  try {
    const r = await callHostEndpoint(
      hostUrl,
      hostToken,
      '/ler_arquivo',
      'POST',
      { caminho: UNIFIED_MEMORY_HOST_PATH },
      7000
    );
    if (typeof r.data?.conteudo !== 'string' || !r.data.conteudo.trim()) return false;
    const parsed = JSON.parse(r.data.conteudo) as {
      facts?: MemoryFactRecord[];
      criticalErrors?: CriticalErrorLessonRecord[];
      contacts?: ContactDossierRecord[];
      updatedAt?: number;
    };
    if (!parsed || typeof parsed !== 'object') return false;

    const currentSnap = getUnifiedMemorySnapshot();
    const hostUpdated = Number(parsed.updatedAt || 0);
    const localHasNothing =
      currentSnap.facts.length === 0 &&
      currentSnap.criticalErrors.length === 0 &&
      currentSnap.contacts.length === 0;

    if (!localHasNothing && hostUpdated <= currentSnap.stats.lastUpdatedAt) {
      return false;
    }

    let changed = false;
    for (const f of parsed.facts || []) {
      if (f?.id && f?.subject && f?.content) {
        upsertMemoryFactInternal(f, false);
        changed = true;
      }
    }
    for (const e of parsed.criticalErrors || []) {
      if (e?.id && e?.errorSummary && e?.preventionRule) {
        upsertCriticalErrorInternal(e, false);
        changed = true;
      }
    }
    for (const c of parsed.contacts || []) {
      if (c?.id && c?.contactKey && c?.displayName) {
        upsertContactDossierInternal(c, false);
        changed = true;
      }
    }
    if (changed) {
      persistJsonSnapshotAndScheduleHostSync(true);
    }
    return changed;
  } catch {
    return false;
  }
}

function listFactsInternal(): MemoryFactRecord[] {
  if (db) {
    return db
      .prepare(
        'SELECT id, category, subject, content, importance, source_tab, created_at, updated_at FROM memory_facts ORDER BY importance DESC, updated_at DESC LIMIT ?'
      )
      .all(MAX_FACTS)
      .map((r) => ({
        id: String(r.id),
        category: (String(r.category || 'system') as MemoryFactCategory),
        subject: String(r.subject || ''),
        content: String(r.content || ''),
        importance: (Math.min(3, Math.max(1, Number(r.importance || 2))) as 1 | 2 | 3),
        sourceTab: String(r.source_tab || 'global') as MemoryFactRecord['sourceTab'],
        createdAt: Number(r.created_at || 0),
        updatedAt: Number(r.updated_at || 0),
      }));
  }
  return [...fallbackFacts].sort(
    (a, b) => b.importance - a.importance || b.updatedAt - a.updatedAt
  );
}

function listErrorsInternal(): CriticalErrorLessonRecord[] {
  if (db) {
    return db
      .prepare(
        `SELECT id, source_tab, tool_name, error_summary, wrong_assumption, root_cause, prevention_rule,
                severity, occurrences, resolved, last_occurred_at, created_at
         FROM critical_errors
         ORDER BY resolved ASC,
                  CASE severity WHEN 'critical' THEN 3 WHEN 'high' THEN 2 ELSE 1 END DESC,
                  occurrences DESC,
                  last_occurred_at DESC
         LIMIT ?`
      )
      .all(MAX_ERRORS)
      .map((r) => ({
        id: String(r.id),
        sourceTab: String(r.source_tab || 'server') as CriticalErrorLessonRecord['sourceTab'],
        toolName: r.tool_name ? String(r.tool_name) : undefined,
        errorSummary: String(r.error_summary || ''),
        wrongAssumption: r.wrong_assumption ? String(r.wrong_assumption) : undefined,
        rootCause: String(r.root_cause || ''),
        preventionRule: String(r.prevention_rule || ''),
        severity: (String(r.severity || 'high') as CriticalErrorSeverity),
        occurrences: Number(r.occurrences || 1),
        resolved: Boolean(r.resolved),
        lastOccurredAt: Number(r.last_occurred_at || 0),
        createdAt: Number(r.created_at || 0),
      }));
  }
  const sevRank = (s: CriticalErrorSeverity) => (s === 'critical' ? 3 : s === 'high' ? 2 : 1);
  return [...fallbackErrors].sort(
    (a, b) =>
      Number(a.resolved) - Number(b.resolved) ||
      sevRank(b.severity) - sevRank(a.severity) ||
      b.occurrences - a.occurrences ||
      b.lastOccurredAt - a.lastOccurredAt
  );
}

function listContactsInternal(): ContactDossierRecord[] {
  if (db) {
    return db
      .prepare(
        `SELECT id, channel, contact_key, display_name, role_or_relation, notes, pending_items, preferred_tone,
                last_interaction_at, updated_at
         FROM contact_dossiers
         ORDER BY updated_at DESC LIMIT ?`
      )
      .all(MAX_CONTACTS)
      .map((r) => ({
        id: String(r.id),
        channel: (String(r.channel || 'whatsapp') as ContactDossierRecord['channel']),
        contactKey: String(r.contact_key || ''),
        displayName: String(r.display_name || ''),
        roleOrRelation: String(r.role_or_relation || ''),
        notes: String(r.notes || ''),
        pendingItems: String(r.pending_items || ''),
        preferredTone: String(r.preferred_tone || ''),
        lastInteractionAt: Number(r.last_interaction_at || 0),
        updatedAt: Number(r.updated_at || 0),
      }));
  }
  return [...fallbackContacts].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getUnifiedMemoryStats(): UnifiedMemoryStats {
  const facts = listFactsInternal();
  const errors = listErrorsInternal();
  const contacts = listContactsInternal();
  const totalEpisodicMessages = db
    ? Number((db.prepare('SELECT COUNT(*) as c FROM episodic_messages').get()?.c as number | undefined) || 0)
    : fallbackEpisodic.length;

  return {
    storageEngine,
    totalFacts: facts.length,
    activeCriticalErrors: errors.filter((e) => !e.resolved).length,
    resolvedCriticalErrors: errors.filter((e) => e.resolved).length,
    totalContacts: contacts.length,
    totalEpisodicMessages,
    lastUpdatedAt: lastUpdatedAt || Date.now(),
  };
}

export function getUnifiedMemorySnapshot(): UnifiedMemorySnapshot {
  const facts = listFactsInternal();
  const criticalErrors = listErrorsInternal();
  const contacts = listContactsInternal();
  const totalEpisodicMessages = db
    ? Number((db.prepare('SELECT COUNT(*) as c FROM episodic_messages').get()?.c as number | undefined) || 0)
    : fallbackEpisodic.length;

  return {
    facts,
    criticalErrors,
    contacts,
    stats: {
      storageEngine,
      totalFacts: facts.length,
      activeCriticalErrors: criticalErrors.filter((e) => !e.resolved).length,
      resolvedCriticalErrors: criticalErrors.filter((e) => e.resolved).length,
      totalContacts: contacts.length,
      totalEpisodicMessages,
      lastUpdatedAt: lastUpdatedAt || Date.now(),
    },
  };
}

function upsertMemoryFactInternal(
  input: Partial<MemoryFactRecord> & { subject: string; content: string },
  persist = true
): MemoryFactRecord {
  const now = Date.now();
  const subjectClean = sanitizeText(input.subject, 140);
  const contentClean = sanitizeText(input.content, 1200);
  const categoryClean: MemoryFactCategory = (
    ['user_profile', 'preference', 'system', 'project', 'workflow'].includes(String(input.category || ''))
      ? input.category
      : 'system'
  ) as MemoryFactCategory;
  const importanceClean = (
    input.importance === 1 || input.importance === 2 || input.importance === 3 ? input.importance : 2
  ) as 1 | 2 | 3;
  const sourceTabClean = (input.sourceTab || 'global') as MemoryFactRecord['sourceTab'];

  const existingList = listFactsInternal();
  const subjNorm = normalizeMatchText(subjectClean);
  const existing = existingList.find(
    (f) =>
      (input.id && f.id === input.id) ||
      (subjNorm.length >= 3 && normalizeMatchText(f.subject) === subjNorm && f.category === categoryClean)
  );

  const record: MemoryFactRecord = {
    id: existing?.id || input.id || `fact-${crypto.randomBytes(5).toString('hex')}`,
    category: categoryClean,
    subject: subjectClean,
    content: contentClean,
    importance: importanceClean,
    sourceTab: sourceTabClean,
    createdAt: existing?.createdAt || input.createdAt || now,
    updatedAt: now,
  };

  if (db) {
    db.prepare(
      `INSERT INTO memory_facts (id, category, subject, content, importance, source_tab, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         category=excluded.category,
         subject=excluded.subject,
         content=excluded.content,
         importance=excluded.importance,
         source_tab=excluded.source_tab,
         updated_at=excluded.updated_at`
    ).run(
      record.id,
      record.category,
      record.subject,
      record.content,
      record.importance,
      record.sourceTab,
      record.createdAt,
      record.updatedAt
    );

    if (fts5Available) {
      db.prepare('DELETE FROM facts_fts WHERE id = ?').run(record.id);
      db.prepare('INSERT INTO facts_fts (id, subject, content) VALUES (?, ?, ?)').run(
        record.id,
        record.subject,
        record.content
      );
    }
  } else {
    fallbackFacts = [record, ...fallbackFacts.filter((f) => f.id !== record.id)].slice(0, MAX_FACTS);
  }

  if (persist) persistJsonSnapshotAndScheduleHostSync(true);
  return record;
}

export function upsertMemoryFact(
  input: Partial<MemoryFactRecord> & { subject: string; content: string }
): MemoryFactRecord {
  return upsertMemoryFactInternal(input, true);
}

export function deleteMemoryFact(id: string): boolean {
  const cleanId = sanitizeText(id, 120);
  if (!cleanId) return false;
  if (db) {
    db.prepare('DELETE FROM memory_facts WHERE id = ?').run(cleanId);
    if (fts5Available) {
      db.prepare('DELETE FROM facts_fts WHERE id = ?').run(cleanId);
    }
  } else {
    fallbackFacts = fallbackFacts.filter((f) => f.id !== cleanId);
  }
  persistJsonSnapshotAndScheduleHostSync(true);
  return true;
}

function computeErrorSimilarityTokens(text: string): Set<string> {
  return new Set(
    normalizeMatchText(text)
      .split(/\s+/)
      .filter((t) => t.length >= 4)
  );
}

function upsertCriticalErrorInternal(
  input: Partial<CriticalErrorLessonRecord> & {
    errorSummary: string;
    preventionRule: string;
  },
  persist = true
): CriticalErrorLessonRecord {
  const now = Date.now();
  const summaryClean = sanitizeText(input.errorSummary, 400);
  const rootCauseClean = sanitizeText(input.rootCause || summaryClean, 600);
  const preventionClean = sanitizeText(input.preventionRule, 600);
  const wrongClean = input.wrongAssumption ? sanitizeText(input.wrongAssumption, 350) : undefined;
  const severityClean: CriticalErrorSeverity = (
    input.severity === 'critical' || input.severity === 'high' || input.severity === 'medium'
      ? input.severity
      : 'high'
  );
  const sourceTabClean = (input.sourceTab || 'server') as CriticalErrorLessonRecord['sourceTab'];
  const toolClean = input.toolName ? sanitizeText(input.toolName, 120) : undefined;

  const existingList = listErrorsInternal();
  const incomingTokens = computeErrorSimilarityTokens(`${toolClean || ''} ${summaryClean}`);

  const matchedExisting = existingList.find((e) => {
    if (input.id && e.id === input.id) return true;
    if (e.toolName && toolClean && e.toolName === toolClean) {
      const prevTokens = computeErrorSimilarityTokens(`${e.toolName} ${e.errorSummary}`);
      let overlap = 0;
      for (const tok of incomingTokens) {
        if (prevTokens.has(tok)) overlap += 1;
      }
      if (overlap >= 3) return true;
    }
    return normalizeMatchText(e.errorSummary) === normalizeMatchText(summaryClean);
  });

  const record: CriticalErrorLessonRecord = matchedExisting
    ? {
        ...matchedExisting,
        sourceTab: sourceTabClean || matchedExisting.sourceTab,
        toolName: toolClean || matchedExisting.toolName,
        errorSummary: input.id ? summaryClean : matchedExisting.errorSummary,
        wrongAssumption: wrongClean ?? matchedExisting.wrongAssumption,
        rootCause:
          input.rootCause && input.rootCause.length > matchedExisting.rootCause.length
            ? rootCauseClean
            : matchedExisting.rootCause,
        preventionRule:
          input.id || preventionClean.length > matchedExisting.preventionRule.length
            ? preventionClean
            : matchedExisting.preventionRule,
        severity:
          severityClean === 'critical' || matchedExisting.severity === 'critical'
            ? 'critical'
            : severityClean,
        occurrences: input.id
          ? Number(input.occurrences ?? matchedExisting.occurrences)
          : matchedExisting.occurrences + 1,
        resolved: typeof input.resolved === 'boolean' ? input.resolved : false,
        lastOccurredAt: now,
      }
    : {
        id: input.id || `err-${crypto.randomBytes(5).toString('hex')}`,
        sourceTab: sourceTabClean,
        toolName: toolClean,
        errorSummary: summaryClean,
        wrongAssumption: wrongClean,
        rootCause: rootCauseClean,
        preventionRule: preventionClean,
        severity: severityClean,
        occurrences: Number(input.occurrences || 1),
        resolved: Boolean(input.resolved),
        lastOccurredAt: Number(input.lastOccurredAt || now),
        createdAt: Number(input.createdAt || now),
      };

  if (db) {
    db.prepare(
      `INSERT INTO critical_errors (
         id, source_tab, tool_name, error_summary, wrong_assumption, root_cause, prevention_rule,
         severity, occurrences, resolved, last_occurred_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         source_tab=excluded.source_tab,
         tool_name=excluded.tool_name,
         error_summary=excluded.error_summary,
         wrong_assumption=excluded.wrong_assumption,
         root_cause=excluded.root_cause,
         prevention_rule=excluded.prevention_rule,
         severity=excluded.severity,
         occurrences=excluded.occurrences,
         resolved=excluded.resolved,
         last_occurred_at=excluded.last_occurred_at`
    ).run(
      record.id,
      record.sourceTab,
      record.toolName || null,
      record.errorSummary,
      record.wrongAssumption || null,
      record.rootCause,
      record.preventionRule,
      record.severity,
      record.occurrences,
      record.resolved ? 1 : 0,
      record.lastOccurredAt,
      record.createdAt
    );

    if (fts5Available) {
      db.prepare('DELETE FROM errors_fts WHERE id = ?').run(record.id);
      db.prepare(
        'INSERT INTO errors_fts (id, error_summary, root_cause, prevention_rule) VALUES (?, ?, ?, ?)'
      ).run(record.id, record.errorSummary, record.rootCause, record.preventionRule);
    }
  } else {
    fallbackErrors = [record, ...fallbackErrors.filter((e) => e.id !== record.id)].slice(0, MAX_ERRORS);
  }

  if (persist) persistJsonSnapshotAndScheduleHostSync(true);
  return record;
}

export function upsertCriticalErrorLesson(
  input: Partial<CriticalErrorLessonRecord> & {
    errorSummary: string;
    preventionRule: string;
  }
): CriticalErrorLessonRecord {
  return upsertCriticalErrorInternal(input, true);
}

export function setCriticalErrorResolved(id: string, resolved: boolean): CriticalErrorLessonRecord | null {
  const existing = listErrorsInternal().find((e) => e.id === id);
  if (!existing) return null;
  return upsertCriticalErrorInternal({ ...existing, resolved }, true);
}

export function deleteCriticalErrorLesson(id: string): boolean {
  const cleanId = sanitizeText(id, 120);
  if (!cleanId) return false;
  if (db) {
    db.prepare('DELETE FROM critical_errors WHERE id = ?').run(cleanId);
    if (fts5Available) {
      db.prepare('DELETE FROM errors_fts WHERE id = ?').run(cleanId);
    }
  } else {
    fallbackErrors = fallbackErrors.filter((e) => e.id !== cleanId);
  }
  persistJsonSnapshotAndScheduleHostSync(true);
  return true;
}

/**
 * Automatic critical mistake detector hooked into tool executions, skills, Signal 9, and connector errors.
 * Builds a structured root cause + prevention rule so the AI does not repeat the same failure.
 */
export function recordCriticalErrorAuto(params: {
  sourceTab: CriticalErrorLessonRecord['sourceTab'];
  toolName?: string;
  rawError: string;
  argsPreview?: string;
  wrongAssumption?: string;
}): CriticalErrorLessonRecord | null {
  const raw = sanitizeText(params.rawError, 1200);
  if (!raw || raw.length < 10) return null;

  const lower = raw.toLowerCase();
  // Ignore routine non-critical offline messages unless repeated or operational
  if (/nenhuma conversa|nenhum resultado|não há mensagens/.test(lower)) {
    return null;
  }

  let severity: CriticalErrorSeverity = 'high';
  let rootCause = raw.slice(0, 320);
  let preventionRule =
    `Antes de repetir "${params.toolName || 'esta ação'}", verifique pré-requisitos, parâmetros e logs reais no hospedeiro/servidor.`;

  if (/signal 9|oom|phantom process|killed/i.test(lower)) {
    severity = 'critical';
    rootCause = 'O Android/Termux encerrou o processo por Signal 9 (pressão de RAM ou Phantom Process Killer).';
    preventionRule =
      'NUNCA iniciar processos pesados em cascata no A30 sem antes checar RAM/subprocessos via `diagnosticar_signal9` ou aplicar `blindar_contra_signal9`.';
  } else if (/textsize|getsize.*imagefont|pillow|attributeerror/i.test(lower)) {
    severity = 'high';
    rootCause = 'Uso de API Python/Pillow obsoleta (ex: textsize/getsize removidos no Pillow >= 10).';
    preventionRule =
      'No Pillow >= 10 no Termux, SEMPRE usar `draw.textbbox()` / `draw.textlength()` em vez de `textsize()` ou `getsize()`.';
  } else if (/no such file|enoent|permission denied|eperm|eacces/i.test(lower)) {
    severity = 'high';
    rootCause = `Caminho inexistente ou permissão negada em ${params.toolName || 'operação de arquivo'}: ${raw.slice(0, 180)}`;
    preventionRule =
      'Sempre validar o diretório/arquivo real com `listar_estrutura` ou `os.path.expanduser` e garantir `mkdir -p` / root apenas quando necessário antes de ler/gravar.';
  } else if (/404|not found|bridge.*desatualiz|falha ao conectar|econnrefused|offline/i.test(lower)) {
    severity = 'medium';
    rootCause = `Serviço/bridge ou rota indisponível no host (${params.toolName || params.sourceTab}): ${raw.slice(0, 180)}`;
    preventionRule =
      'Antes de afirmar conclusão ou insistir no mesmo endpoint, verificar `analisar_contexto_servidor` / status da bridge e propor reiniciar/atualizar a bridge offline.';
  } else if (/503|overloaded|429|rate limit|timeout|etimedout/i.test(lower)) {
    severity = 'high';
    rootCause = `Sobrecarga ou timeout no provedor/rede: ${raw.slice(0, 180)}`;
    preventionRule =
      'Quando um modelo ou endpoint sofrer 503/429/timeout, acionar fallback rápido (`deepseek-v4.1-flash` / `minimax-m3.1-flash`) em vez de insistir no modelo congestionado.';
  } else if (/syntaxerror|traceback|modulenotfounderror|command not found|exit [1-9]/i.test(lower)) {
    severity = 'critical';
    rootCause = `Falha de execução / dependência ausente (${params.toolName || params.sourceTab}): ${raw.slice(0, 260)}`;
    preventionRule =
      'Instalar dependências faltantes ou corrigir sintaxe/argparse ANTES de entregar a resposta; sempre testar execução real até obter EXIT 0.';
  } else if (/inventou|alucina|não existe|horário errado|só texto/i.test(lower)) {
    severity = 'critical';
    rootCause = raw.slice(0, 280);
    preventionRule =
      'NUNCA responder de memória sobre horários, mensagens ou capacidades de mídia: consultar o relógio oficial, ler dados reais ou usar ferramentas multimodais do chat.';
  }

  return upsertCriticalErrorInternal(
    {
      sourceTab: params.sourceTab,
      toolName: params.toolName,
      errorSummary: raw.slice(0, 260),
      wrongAssumption: params.wrongAssumption || (params.argsPreview ? `Args usados: ${params.argsPreview}` : undefined),
      rootCause,
      preventionRule,
      severity,
    },
    true
  );
}

function upsertContactDossierInternal(
  input: Partial<ContactDossierRecord> & { contactKey: string; displayName: string },
  persist = true
): ContactDossierRecord {
  const now = Date.now();
  const channelClean: ContactDossierRecord['channel'] = (
    ['whatsapp', 'telegram', 'gmail', 'other'].includes(String(input.channel || ''))
      ? input.channel
      : 'whatsapp'
  ) as ContactDossierRecord['channel'];
  const keyClean = sanitizeText(input.contactKey, 160);
  const nameClean = sanitizeText(input.displayName, 140);

  const existing = listContactsInternal().find(
    (c) =>
      (input.id && c.id === input.id) ||
      (c.channel === channelClean &&
        (normalizeMatchText(c.contactKey) === normalizeMatchText(keyClean) ||
          normalizeMatchText(c.displayName) === normalizeMatchText(nameClean)))
  );

  const record: ContactDossierRecord = {
    id: existing?.id || input.id || `cnt-${crypto.randomBytes(5).toString('hex')}`,
    channel: channelClean,
    contactKey: keyClean || existing?.contactKey || nameClean,
    displayName: nameClean || existing?.displayName || keyClean,
    roleOrRelation:
      input.roleOrRelation !== undefined
        ? sanitizeText(input.roleOrRelation, 180)
        : existing?.roleOrRelation || '',
    notes: input.notes !== undefined ? sanitizeText(input.notes, 1000) : existing?.notes || '',
    pendingItems:
      input.pendingItems !== undefined
        ? sanitizeText(input.pendingItems, 600)
        : existing?.pendingItems || '',
    preferredTone:
      input.preferredTone !== undefined
        ? sanitizeText(input.preferredTone, 140)
        : existing?.preferredTone || '',
    lastInteractionAt: Number(input.lastInteractionAt || now),
    updatedAt: now,
  };

  if (db) {
    db.prepare(
      `INSERT INTO contact_dossiers (
         id, channel, contact_key, display_name, role_or_relation, notes, pending_items, preferred_tone,
         last_interaction_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         channel=excluded.channel,
         contact_key=excluded.contact_key,
         display_name=excluded.display_name,
         role_or_relation=excluded.role_or_relation,
         notes=excluded.notes,
         pending_items=excluded.pending_items,
         preferred_tone=excluded.preferred_tone,
         last_interaction_at=excluded.last_interaction_at,
         updated_at=excluded.updated_at`
    ).run(
      record.id,
      record.channel,
      record.contactKey,
      record.displayName,
      record.roleOrRelation,
      record.notes,
      record.pendingItems,
      record.preferredTone,
      record.lastInteractionAt,
      record.updatedAt
    );
  } else {
    fallbackContacts = [record, ...fallbackContacts.filter((c) => c.id !== record.id)].slice(0, MAX_CONTACTS);
  }

  if (persist) persistJsonSnapshotAndScheduleHostSync(true);
  return record;
}

export function upsertContactDossier(
  input: Partial<ContactDossierRecord> & { contactKey: string; displayName: string }
): ContactDossierRecord {
  return upsertContactDossierInternal(input, true);
}

export function deleteContactDossier(id: string): boolean {
  const cleanId = sanitizeText(id, 120);
  if (!cleanId) return false;
  if (db) {
    db.prepare('DELETE FROM contact_dossiers WHERE id = ?').run(cleanId);
  } else {
    fallbackContacts = fallbackContacts.filter((c) => c.id !== cleanId);
  }
  persistJsonSnapshotAndScheduleHostSync(true);
  return true;
}

export function findMatchingContactDossiers(query: string, limit = 5): ContactDossierRecord[] {
  const qNorm = normalizeMatchText(query);
  const all = listContactsInternal();
  if (!qNorm) return all.slice(0, limit);
  const tokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);
  const scored = all
    .map((c) => {
      const hay = normalizeMatchText(
        `${c.displayName} ${c.contactKey} ${c.roleOrRelation} ${c.notes} ${c.pendingItems}`
      );
      let score = 0;
      if (hay.includes(qNorm)) score += 10;
      for (const t of tokens) {
        if (hay.includes(t)) score += 3;
      }
      return { c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.c.updatedAt - a.c.updatedAt);

  return scored.slice(0, limit).map((x) => x.c);
}

function archiveEpisodicMessageInternal(
  input: {
    id?: string;
    tab: EpisodicMemoryHit['tab'];
    role: EpisodicMemoryHit['role'];
    content: string;
    toolsUsed?: string[];
    timestamp?: number;
  },
  persist = true
): void {
  const cleanContent = sanitizeText(input.content, 3500)
    .replace(/\[PROXIMOS_PASSOS\][\s\S]*?(?:\[\/PROXIMOS_PASSOS\]|$)/gi, '')
    .trim();
  if (!cleanContent || cleanContent.length < 2) return;

  const id = input.id || `ep-${crypto.randomBytes(6).toString('hex')}`;
  const ts = Number(input.timestamp || Date.now());
  const tools = Array.isArray(input.toolsUsed)
    ? input.toolsUsed.map((t) => sanitizeText(t, 80)).filter(Boolean).slice(0, 12)
    : [];

  if (db) {
    // Avoid duplicating exact tail turn within 10s
    const lastRow = db
      .prepare('SELECT content, role, tab, timestamp FROM episodic_messages ORDER BY timestamp DESC LIMIT 1')
      .get();
    if (
      lastRow &&
      String(lastRow.tab) === input.tab &&
      String(lastRow.role) === input.role &&
      String(lastRow.content) === cleanContent &&
      Math.abs(ts - Number(lastRow.timestamp || 0)) < 15_000
    ) {
      return;
    }

    db.prepare(
      'INSERT OR IGNORE INTO episodic_messages (id, tab, role, content, tools_json, timestamp) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, input.tab, input.role, cleanContent, tools.length > 0 ? JSON.stringify(tools) : null, ts);

    if (fts5Available) {
      db.prepare('INSERT INTO episodic_fts (id, tab, content, tools_text) VALUES (?, ?, ?, ?)').run(
        id,
        input.tab,
        cleanContent,
        tools.join(' ')
      );
    }
  } else {
    const tail = fallbackEpisodic[fallbackEpisodic.length - 1];
    if (
      tail &&
      tail.tab === input.tab &&
      tail.role === input.role &&
      tail.content === cleanContent &&
      Math.abs(ts - tail.timestamp) < 15_000
    ) {
      return;
    }
    fallbackEpisodic.push({
      id,
      tab: input.tab,
      role: input.role,
      content: cleanContent,
      toolsUsed: tools.length > 0 ? tools : undefined,
      timestamp: ts,
    });
    if (fallbackEpisodic.length > MAX_JSON_EPISODIC_FALLBACK) {
      fallbackEpisodic = fallbackEpisodic.slice(-MAX_JSON_EPISODIC_FALLBACK);
    }
  }

  if (persist) {
    persistJsonSnapshotAndScheduleHostSync(false);
  }
}

export function archiveEpisodicTurn(input: {
  tab: EpisodicMemoryHit['tab'];
  role: EpisodicMemoryHit['role'];
  content: string;
  toolsUsed?: string[];
  timestamp?: number;
}): void {
  archiveEpisodicMessageInternal(input, true);
}

export function searchUnifiedMemory(
  query: string,
  opts?: { tab?: string; limit?: number }
): {
  facts: MemoryFactRecord[];
  criticalErrors: CriticalErrorLessonRecord[];
  contacts: ContactDossierRecord[];
  episodic: EpisodicMemoryHit[];
} {
  const cleanQ = sanitizeText(query, 240);
  const limit = Math.min(Math.max(Number(opts?.limit || 10), 1), 30);
  const tabFilter = opts?.tab && opts.tab !== 'all' ? opts.tab : '';

  if (!cleanQ) {
    const recentEpisodic: EpisodicMemoryHit[] = db
      ? (tabFilter
          ? db
              .prepare(
                'SELECT id, tab, role, content, tools_json, timestamp FROM episodic_messages WHERE tab = ? ORDER BY timestamp DESC LIMIT ?'
              )
              .all(tabFilter, limit)
          : db
              .prepare(
                'SELECT id, tab, role, content, tools_json, timestamp FROM episodic_messages ORDER BY timestamp DESC LIMIT ?'
              )
              .all(limit)
        ).map((r) => ({
          id: String(r.id),
          tab: String(r.tab) as EpisodicMemoryHit['tab'],
          role: String(r.role) as EpisodicMemoryHit['role'],
          content: String(r.content),
          toolsUsed: r.tools_json ? (JSON.parse(String(r.tools_json)) as string[]) : undefined,
          timestamp: Number(r.timestamp || 0),
        }))
      : [...fallbackEpisodic]
          .filter((m) => !tabFilter || m.tab === tabFilter)
          .reverse()
          .slice(0, limit);

    return {
      facts: listFactsInternal().slice(0, limit),
      criticalErrors: listErrorsInternal().slice(0, limit),
      contacts: listContactsInternal().slice(0, limit),
      episodic: recentEpisodic,
    };
  }

  const ftsQuery = buildSafeFtsQuery(cleanQ);
  const tokens = normalizeMatchText(cleanQ)
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  let factsHits: MemoryFactRecord[] = [];
  let errorHits: CriticalErrorLessonRecord[] = [];
  let episodicHits: EpisodicMemoryHit[] = [];

  if (db && fts5Available && ftsQuery) {
    try {
      const fIds = db
        .prepare('SELECT id FROM facts_fts WHERE facts_fts MATCH ? LIMIT ?')
        .all(ftsQuery, limit)
        .map((r) => String(r.id));
      if (fIds.length > 0) {
        const allF = new Map(listFactsInternal().map((f) => [f.id, f]));
        factsHits = fIds.map((id) => allF.get(id)).filter((x): x is MemoryFactRecord => Boolean(x));
      }

      const eIds = db
        .prepare('SELECT id FROM errors_fts WHERE errors_fts MATCH ? LIMIT ?')
        .all(ftsQuery, limit)
        .map((r) => String(r.id));
      if (eIds.length > 0) {
        const allE = new Map(listErrorsInternal().map((e) => [e.id, e]));
        errorHits = eIds
          .map((id) => allE.get(id))
          .filter((x): x is CriticalErrorLessonRecord => Boolean(x));
      }

      const epSql = tabFilter
        ? `SELECT m.id, m.tab, m.role, m.content, m.tools_json, m.timestamp,
                  snippet(episodic_fts, 2, '[', ']', '...', 24) as snippet
           FROM episodic_fts f
           JOIN episodic_messages m ON m.id = f.id
           WHERE episodic_fts MATCH ? AND m.tab = ?
           ORDER BY m.timestamp DESC LIMIT ?`
        : `SELECT m.id, m.tab, m.role, m.content, m.tools_json, m.timestamp,
                  snippet(episodic_fts, 2, '[', ']', '...', 24) as snippet
           FROM episodic_fts f
           JOIN episodic_messages m ON m.id = f.id
           WHERE episodic_fts MATCH ?
           ORDER BY m.timestamp DESC LIMIT ?`;

      const epRows = tabFilter
        ? db.prepare(epSql).all(ftsQuery, tabFilter, limit)
        : db.prepare(epSql).all(ftsQuery, limit);

      episodicHits = epRows.map((r) => ({
        id: String(r.id),
        tab: String(r.tab) as EpisodicMemoryHit['tab'],
        role: String(r.role) as EpisodicMemoryHit['role'],
        content: String(r.content),
        toolsUsed: r.tools_json ? (JSON.parse(String(r.tools_json)) as string[]) : undefined,
        timestamp: Number(r.timestamp || 0),
        snippet: r.snippet ? String(r.snippet) : undefined,
      }));
    } catch {
      // fall through to substring match below
    }
  }

  if (factsHits.length === 0) {
    factsHits = listFactsInternal()
      .filter((f) => {
        const hay = normalizeMatchText(`${f.subject} ${f.content} ${f.category}`);
        return tokens.some((t) => hay.includes(t));
      })
      .slice(0, limit);
  }
  if (errorHits.length === 0) {
    errorHits = listErrorsInternal()
      .filter((e) => {
        const hay = normalizeMatchText(
          `${e.errorSummary} ${e.rootCause} ${e.preventionRule} ${e.toolName || ''}`
        );
        return tokens.some((t) => hay.includes(t));
      })
      .slice(0, limit);
  }
  if (episodicHits.length === 0) {
    const rawList: EpisodicMemoryHit[] = db
      ? db
          .prepare(
            'SELECT id, tab, role, content, tools_json, timestamp FROM episodic_messages ORDER BY timestamp DESC LIMIT 250'
          )
          .all()
          .map((r) => ({
            id: String(r.id),
            tab: String(r.tab) as EpisodicMemoryHit['tab'],
            role: String(r.role) as EpisodicMemoryHit['role'],
            content: String(r.content),
            toolsUsed: r.tools_json ? (JSON.parse(String(r.tools_json)) as string[]) : undefined,
            timestamp: Number(r.timestamp || 0),
          }))
      : [...fallbackEpisodic].reverse();

    episodicHits = rawList
      .filter((m) => (!tabFilter || m.tab === tabFilter) && tokens.some((t) => normalizeMatchText(m.content).includes(t)))
      .slice(0, limit);
  }

  return {
    facts: factsHits,
    criticalErrors: errorHits,
    contacts: findMatchingContactDossiers(cleanQ, limit),
    episodic: episodicHits,
  };
}

/**
 * Builds the high-signal long-term memory block injected into prompts across Painel, Código,
 * Skills, Navegador, Conectores, WhatsApp Auto-Reply, and Gemini Live.
 */
export function buildUnifiedMemoryPromptBlock(opts: {
  scope: WorkspaceTab | 'connectors' | 'videocall' | 'auto_reply';
  queryHint?: string;
  projectMemory?: A30ProjectMemory | null;
  includeContacts?: boolean;
}): string {
  const facts = listFactsInternal();
  const activeErrors = listErrorsInternal().filter((e) => !e.resolved);
  const queryMatches = opts.queryHint ? searchUnifiedMemory(opts.queryHint, { limit: 4 }) : null;

  const topFacts = facts.slice(0, 12);
  const scopedErrors = activeErrors
    .filter(
      (e) =>
        e.severity === 'critical' ||
        e.sourceTab === opts.scope ||
        opts.scope === 'dashboard' ||
        opts.scope === 'videocall'
    )
    .slice(0, 8);

  const lines: string[] = [];
  lines.push('=== MEMÓRIA PERMANENTE, LIÇÕES & ERROS CRÍTICOS (NÃO REPETIR!) ===');

  if (opts.projectMemory?.projectGoal) {
    lines.push(
      `Projeto ativo: "${opts.projectMemory.activeProjectName}" — Objetivo: ${opts.projectMemory.projectGoal}`
    );
  }

  if (topFacts.length > 0) {
    lines.push('Fatos permanentes do usuário e do sistema:');
    for (const f of topFacts) {
      lines.push(`- [${f.category} | P${f.importance}] ${f.subject}: ${safeSlice(f.content, 0, 220)}`);
    }
  }

  if (scopedErrors.length > 0) {
    lines.push('ALERTA DE ERROS CRÍTICOS PASSADOS (aprenda com eles e NUNCA repita):');
    for (const err of scopedErrors) {
      lines.push(
        `- [${err.severity.toUpperCase()} x${err.occurrences}${err.toolName ? ` · ${err.toolName}` : ''}] Erro: "${safeSlice(err.errorSummary, 0, 140)}" -> REGRA OBRIGATÓRIA: ${safeSlice(err.preventionRule, 0, 220)}`
      );
    }
  }

  if (opts.includeContacts) {
    const relevantContacts = opts.queryHint
      ? findMatchingContactDossiers(opts.queryHint, 5)
      : listContactsInternal().slice(0, 5);
    if (relevantContacts.length > 0) {
      lines.push('Dossiês de contatos relevantes:');
      for (const c of relevantContacts) {
        lines.push(
          `- ${c.displayName} (${c.channel}: ${c.contactKey})${c.roleOrRelation ? ` | ${c.roleOrRelation}` : ''}${c.preferredTone ? ` | tom: ${c.preferredTone}` : ''}${c.notes ? ` | notas: ${safeSlice(c.notes, 0, 160)}` : ''}${c.pendingItems ? ` | pendente: ${safeSlice(c.pendingItems, 0, 120)}` : ''}`
        );
      }
    }
  }

  if (queryMatches && queryMatches.episodic.length > 0) {
    lines.push('Lembranças relevantes de sessões anteriores (busca indexada):');
    for (const hit of queryMatches.episodic.slice(0, 4)) {
      const dateStr = new Date(hit.timestamp).toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      lines.push(
        `- [${hit.tab} · ${dateStr} · ${hit.role}] ${safeSlice(hit.snippet || hit.content, 0, 220)}`
      );
    }
  }

  lines.push(
    'USO ATIVO DA MEMÓRIA: Sempre que o usuário revelar uma preferência fixa, regra, porta, IP, contato importante ou quando você identificar/corrigir um erro crítico, grave imediatamente usando `salvar_memoria_permanente`, `registrar_erro_critico` ou `atualizar_dossie_contato`.'
  );

  return lines.join('\n');
}

const lastAutoExtractAtByScope = new Map<string, number>();

/**
 * Light background extraction of durable user facts or critical error prevention rules
 * using free-tier Gemini / fast NIM model without blocking chat latency.
 */
export async function maybeExtractDurableMemoryInBackground(params: {
  scope: WorkspaceTab | 'connectors' | 'videocall';
  userText: string;
  assistantText: string;
  hadError?: boolean;
  nvidiaApiKey?: string;
  hasGeminiApiKey?: () => boolean;
  generateGeminiTextReply?: (sys: string, usr: string) => Promise<string>;
  callNvidiaChat?: (
    apiKey: string,
    model: string,
    messages: Array<Record<string, unknown>>,
    withTools: boolean,
    temperature?: number,
    maxTokens?: number
  ) => Promise<Record<string, unknown>>;
}): Promise<void> {
  const userT = sanitizeText(params.userText, 1200);
  const assistT = sanitizeText(params.assistantText, 1400);
  if (userT.length < 15 && !params.hadError) return;

  const hasDurableSignal =
    params.hadError ||
    /(meu nome|eu sou|moro em|meu fuso|sempre use|nunca use|lembre[- ]se|guarde isso|minha porta|meu servidor|prefiro|gosto que|regra fixa|erro critico|erro crítico|estava errado|você errou|vc errou|horário errado|signal 9)/i.test(
      `${userT} ${assistT}`
    );
  if (!hasDurableSignal) return;

  const now = Date.now();
  const prevAt = lastAutoExtractAtByScope.get(params.scope) || 0;
  if (!params.hadError && now - prevAt < 45_000) return;
  lastAutoExtractAtByScope.set(params.scope, now);

  const sysPrompt =
    'Você é um extrator silencioso de memória corporativa de longo prazo para o A30 Command. ' +
    'Analise o turno abaixo e retorne APENAS um JSON válido com {"facts":[...], "errors":[...]}. ' +
    'Só extraia fatos REALMENTE duráveis (perfil do usuário, regras fixas, portas, preferências permanentes, fluxo combinado) ou erros críticos reais que precisam virar regra de prevenção. Se nada for durável, retorne {"facts":[],"errors":[]}. ' +
    'Formato fact: {"category":"user_profile|preference|system|project|workflow","subject":"curto","content":"direto","importance":1|2|3}. ' +
    'Formato error: {"severity":"critical|high|medium","errorSummary":"o que deu errado","rootCause":"causa","preventionRule":"regra objetiva para nunca repetir"}.';

  const usrPrompt = `Aba: ${params.scope}\nUsuário: ${userT}\nAssistente: ${assistT}`;

  let rawOut = '';
  try {
    if (params.hasGeminiApiKey?.() && params.generateGeminiTextReply) {
      rawOut = await params.generateGeminiTextReply(sysPrompt, usrPrompt);
    } else if (params.nvidiaApiKey && params.callNvidiaChat) {
      const res = await params.callNvidiaChat(
        params.nvidiaApiKey,
        'deepseek-ai/deepseek-v4.1-flash',
        [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: usrPrompt },
        ],
        false,
        0.05,
        500
      );
      const choices = res.choices as Array<{ message?: { content?: string } }> | undefined;
      rawOut = String(choices?.[0]?.message?.content || '');
    }
  } catch {
    return;
  }

  if (!rawOut) return;
  const jsonMatch = rawOut.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return;

  try {
    const parsed = JSON.parse(jsonMatch[0]) as {
      facts?: Array<{
        category?: MemoryFactCategory;
        subject?: string;
        content?: string;
        importance?: number;
      }>;
      errors?: Array<{
        severity?: CriticalErrorSeverity;
        errorSummary?: string;
        rootCause?: string;
        preventionRule?: string;
      }>;
    };

    for (const f of (parsed.facts || []).slice(0, 3)) {
      if (f.subject && f.content && f.content.length >= 6) {
        upsertMemoryFactInternal(
          {
            category: f.category || 'preference',
            subject: f.subject,
            content: f.content,
            importance: (f.importance === 3 ? 3 : f.importance === 1 ? 1 : 2) as 1 | 2 | 3,
            sourceTab: params.scope,
          },
          true
        );
      }
    }

    for (const e of (parsed.errors || []).slice(0, 2)) {
      if (e.errorSummary && e.preventionRule) {
        upsertCriticalErrorInternal(
          {
            sourceTab: params.scope,
            severity: e.severity || 'high',
            errorSummary: e.errorSummary,
            rootCause: e.rootCause || e.errorSummary,
            preventionRule: e.preventionRule,
          },
          true
        );
      }
    }
  } catch {
    // ignore malformed json extraction
  }
}

export interface FullServerContextDeps {
  hostUrl: string;
  hostToken: string;
  hostUrlMasked: string;
  activeAuthSessions: number;
  hostWsConnected: boolean;
  hostEngine?: string;
  signal9Cache?: Record<string, unknown> | null;
  signal9CacheUpdatedAt?: number;
  skills: Array<{ name: string; title: string; requiresRoot?: boolean; lastRunOutput?: string }>;
  aiLogs: Array<{ title: string; tab: string; timestamp: number; aiReasoning: string }>;
  cacheStats: { entries: number; hitRatePct: number; estimatedTokensSaved: number };
  geminiConfigured: boolean;
  nvidiaConfigured: boolean;
  connectorsSnapshot?: {
    whatsappState: string;
    whatsappRulesActive: number;
    telegramState: string;
    gmailConnected: boolean;
    pendingApprovals: number;
    customConnectors: number;
    lastAutoReplyError?: string;
  } | null;
  callHostEndpoint?: (
    hostUrl: string,
    hostToken: string,
    endpoint: string,
    method: 'GET' | 'POST',
    body?: unknown,
    timeoutMs?: number
  ) => Promise<{ ok: boolean; status: number; data: Record<string, unknown>; latencyMs: number }>;
  collectionStatus?: { skills: 'available' | 'unavailable' | 'unknown'; connectors: 'available' | 'unavailable' | 'unknown'; skillsError?: string; connectorsError?: string; };
}

/**
 * Full Server + Termux Host diagnostic inspector.
 * Aggregates Node process metrics, active bridges, Signal 9 guard, ~/servidor_a30.log errors,
 * skills health, connectors state, AI cache/errors, and unresolved critical lessons.
 */
export async function analyzeFullServerContext(
  deps: FullServerContextDeps
): Promise<ServerFullContextReport> {
  const mem = process.memoryUsage();
  const officialClock = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date());

  let hostOnline = false;
  let hostLatencyMs: number | undefined;
  let hostVersion: string | undefined;
  let hostEngine = deps.hostEngine;
  let hostError: string | undefined;
  let termuxTelemetry: Record<string, unknown> | null = null;
  let hostLogsTailErrors: string[] = [];
  let hostStatusSource: 'available' | 'unavailable' | 'not_configured' = deps.hostUrl ? 'unavailable' : 'not_configured';
  let telemetrySource: 'available' | 'unavailable' | 'not_configured' = deps.hostUrl ? 'unavailable' : 'not_configured';
  let logsSource: 'available' | 'unavailable' | 'not_configured' = deps.hostUrl ? 'unavailable' : 'not_configured';

  if (deps.hostUrl && deps.callHostEndpoint) {
    const [statusRes, telRes, logsRes] = await Promise.allSettled([
      deps.callHostEndpoint(deps.hostUrl, deps.hostToken, '/status', 'GET', undefined, 5000),
      deps.callHostEndpoint(deps.hostUrl, deps.hostToken, '/telemetria', 'GET', undefined, 6000),
      deps.callHostEndpoint(
        deps.hostUrl,
        deps.hostToken,
        '/ler_arquivo',
        'POST',
        {
          caminho: '~/servidor_a30.log',
          offset: 0,
          limite: 40000,
        },
        7000
      ),
    ]);

    if (statusRes.status === 'fulfilled' && statusRes.value.ok) {
      hostStatusSource = 'available';
      hostOnline = true;
      hostLatencyMs = statusRes.value.latencyMs;
      hostVersion = String(statusRes.value.data.versao || '');
      if (statusRes.value.data.engine) hostEngine = String(statusRes.value.data.engine);
    } else if (statusRes.status === 'fulfilled') {
      hostStatusSource = 'unavailable';
      hostError = String(statusRes.value.data?.error || `HTTP ${statusRes.value.status}`);
    } else {
      hostStatusSource = 'unavailable';
      hostError = statusRes.reason instanceof Error ? statusRes.reason.message : 'Host offline';
    }

    if (telRes.status === 'fulfilled' && telRes.value.ok) {
      telemetrySource = 'available';
      termuxTelemetry =
        (telRes.value.data.telemetria as Record<string, unknown>) || telRes.value.data || null;
    }

    if (logsRes.status === 'fulfilled' && logsRes.value.ok) {
      logsSource = 'available';
      const rawOut = String(logsRes.value.data.conteudo ?? logsRes.value.data.saida ?? '').trim();
      hostLogsTailErrors = rawOut
        .split(/\r?\n/)
        .slice(-80)
        .map((l) => l.trim())
        .filter((l) => l && /(error|exception|traceback|signal|failed|timeout|503|404)/i.test(l))
        .slice(-12);
    }
  }

  const signal9 = resolveSignal9Diagnostic(termuxTelemetry, deps.signal9Cache, deps.signal9CacheUpdatedAt);
  const currentRisk = signal9.currentRisk;

  const recentSkillFailures = deps.skills
    .filter((s) => {
      const out = String(s.lastRunOutput || '');
      return /(traceback|error|exception|exit\s+[1-9]|command not found)/i.test(out);
    })
    .slice(0, 6)
    .map((s) => ({
      name: s.name,
      title: s.title,
      snippet: safeSlice(String(s.lastRunOutput || ''), -240),
    }));

  const recentAiErrors = deps.aiLogs
    .slice()
    .sort((a, b) => b.timestamp - a.timestamp)
    .filter((l) => /(erro|falha|exception|503|timeout|failed)/i.test(l.title + ' ' + l.aiReasoning))
    .slice(0, 6)
    .map((l) => ({
      title: l.title,
      tab: l.tab,
      timestamp: l.timestamp,
      snippet: safeSlice(l.aiReasoning, 0, 220),
    }));

  const snap = getUnifiedMemorySnapshot();
  const allUnresolvedErrors = snap.criticalErrors.filter((e) => !e.resolved);
  const unresolvedErrorCounts = { total: allUnresolvedErrors.length, critical: allUnresolvedErrors.filter((e) => e.severity === 'critical').length, high: allUnresolvedErrors.filter((e) => e.severity === 'high').length, medium: allUnresolvedErrors.filter((e) => e.severity === 'medium').length };
  const unresolvedErrors = allUnresolvedErrors.slice().sort((a, b) => b.lastOccurredAt - a.lastOccurredAt).slice(0, 10).map((e) => ({
      id: e.id,
      severity: e.severity,
      sourceTab: e.sourceTab,
      errorSummary: e.errorSummary,
      preventionRule: e.preventionRule,
      occurrences: e.occurrences,
    }));

  const highlights: string[] = [];
  const actions: string[] = [];
  let verdict: ServerFullContextReport['healthVerdict'] = 'nominal';

  if (!deps.hostUrl) {
    verdict = 'attention';
    highlights.push('Hospedeiro A30 nao configurado nesta sessao.');
    actions.push('Configurar a ponte do hospedeiro na aba Hospedeiro.');
  } else if (!hostOnline && deps.hostWsConnected) {
    verdict = 'attention';
    highlights.push('Ponte parcialmente disponivel: WebSocket conectado, mas a verificacao HTTP /status falhou (' + (hostError || 'sem resposta') + ').');
    actions.push('Verificar a rota HTTP /status sem derrubar a conexao WebSocket ativa.');
  } else if (!hostOnline) {
    verdict = 'attention';
    highlights.push('Hospedeiro A30 indisponivel pela verificacao HTTP (' + (hostError || 'sem resposta') + ').');
    actions.push('Verificar conectividade e autenticacao da ponte do hospedeiro.');
  } else {
    highlights.push(
      `Host A30 online (${hostLatencyMs ?? '?'}ms · WS ${deps.hostWsConnected ? 'conectado' : 'polling'}).`
    );
  }

  if (currentRisk === 'critico') {
    verdict = 'critical';
    highlights.push('Risco CRITICO de Signal 9 reportado pela telemetria ao vivo do hospedeiro.');
    const hostOsType = String((termuxTelemetry?.host_profile as Record<string, unknown> | undefined)?.osType || '');
    if (/android-termux|android-shell/i.test(hostOsType)) actions.push('Investigar o guard Signal 9 do Android/Termux e revisar o diagnostico antes de aplicar protecao.');
    else actions.push('Investigar a origem do alerta Signal 9 no hospedeiro; nao presumir que seja Termux/Android.');
  } else if (currentRisk === 'atencao') {
    if (verdict === 'nominal') verdict = 'attention';
    highlights.push('Alerta de atenção no guardião Signal 9 do A30.');
  }

  const criticalCount = unresolvedErrorCounts.critical;
  if (criticalCount > 0) {
    verdict = 'critical';
    highlights.push(criticalCount + ' erro(s) critico(s) em aberto na memoria (contagem total; o relatorio lista ate 10 exemplos).');
    actions.push('Revisar os erros criticos ativos na Central de Memoria e aplicar as correcoes pendentes.');
  } else if (unresolvedErrorCounts.total > 0) {
    if (verdict === 'nominal') verdict = 'attention';
    highlights.push(unresolvedErrorCounts.total + ' licao(oes) de erro nao resolvida(s) na memoria.');
  }
  if (signal9.source === 'live' && currentRisk === 'desconhecido') {
    if (verdict === 'nominal') verdict = 'attention';
    highlights.push('Telemetria do hospedeiro recebida, mas o campo de risco Signal 9 veio ausente ou invalido.');
  }
  if (signal9.source !== 'live') {
    if (hostOnline && verdict === 'nominal') verdict = 'attention';
    if (signal9.source === 'cached' || signal9.source === 'stale-cache') {
      const age = signal9.cacheAgeMs === undefined ? 'idade desconhecida' : Math.round(signal9.cacheAgeMs / 60000) + ' min';
      highlights.push('Signal 9: sem leitura ao vivo. Ultimo snapshot: risco ' + signal9.lastKnownRisk + ', ' + age + '; subprocessos anteriores: ' + (signal9.lastKnownSubprocesses ?? 'nao informado') + '.');
    } else {
      highlights.push('Signal 9: telemetria ao vivo indisponivel e sem snapshot utilizavel; risco atual desconhecido.');
    }
  }
  if (recentSkillFailures.length > 0) {
    if (verdict === 'nominal') verdict = 'attention';
    highlights.push(`${recentSkillFailures.length} skill(s) com erro na última execução (${recentSkillFailures.map((s) => s.name).join(', ')}).`);
    actions.push('Rodar diagnóstico/auto-cura nas skills com falha na aba Skills.');
  }

  if (deps.connectorsSnapshot?.lastAutoReplyError) {
    if (verdict === 'nominal') verdict = 'attention';
    highlights.push(`Erro recente no WhatsApp Auto-Reply: ${deps.connectorsSnapshot.lastAutoReplyError}`);
  }

  if (!deps.nvidiaConfigured) {
    verdict = 'attention';
    highlights.push('NVIDIA_API_KEY ausente nesta sessão.');
  }

  const heapStats = v8.getHeapStatistics();
  const heapLimitBytes = Math.max(heapStats.heap_size_limit || 1, mem.heapTotal || 1);
  const heapUsedMb = Math.round(mem.heapUsed / 1024 / 1024);
  const heapTotalMb = Math.round(mem.heapTotal / 1024 / 1024);
  const heapLimitMb = Math.round(heapLimitBytes / 1024 / 1024);
  const heapUsedOfLimitPct = Math.round((mem.heapUsed / heapLimitBytes) * 1000) / 10;
  const containerFreeMb = Math.round(os.freemem() / 1024 / 1024);
  const containerTotalMb = Math.round(os.totalmem() / 1024 / 1024);

  highlights.push('Heap V8 real: ' + heapUsedMb + ' MB usados de ' + heapLimitMb + ' MB limite maximo (' + heapUsedOfLimitPct + '% do teto; ' + heapTotalMb + ' MB alocados sob demanda pela V8) · Memoria do sistema host livre: ' + containerFreeMb + '/' + containerTotalMb + ' MB.');
  if (heapUsedOfLimitPct >= 80) {
    if (verdict === 'nominal') verdict = 'attention';
    highlights.push(`Pressão real de Heap Node V8 (${heapUsedOfLimitPct}% do limite de ${heapLimitMb} MB).`);
    actions.push('Monitorar ou reiniciar o processo Node se o consumo real passar de 85% do teto.');
  }

  if (highlights.length <= 2 && hostOnline && verdict === 'nominal') {
    highlights.push('Todos os serviços críticos (servidor, IA, memória unificada e host) estão estáveis.');
  }

  return {
    generatedAt: Date.now(),
    officialClock,
    serverRuntime: {
      pid: process.pid,
      nodeVersion: process.version,
      platform: os.platform(),
      arch: os.arch(),
      uptimeSec: Math.round(process.uptime()),
      rssMb: Math.round(mem.rss / 1024 / 1024),
      heapUsedMb,
      heapTotalMb,
      heapAllocatedMb: heapTotalMb,
      heapLimitMb,
      heapUsedOfLimitPct,
      systemMemFreeMb: containerFreeMb,
      systemMemTotalMb: containerTotalMb,
      // Legacy aliases: these are host OS metrics, not container metrics.
      containerMemFreeMb: containerFreeMb,
      containerMemTotalMb: containerTotalMb,
      activeAuthSessions: deps.activeAuthSessions,
    },
    hostProfile:
      (termuxTelemetry?.host_profile as ServerFullContextReport['hostProfile']) || null,
    hostBridge: {
      configured: Boolean(deps.hostUrl),
      statusProbe: hostStatusSource,
      hostUrlMasked: deps.hostUrlMasked,
      online: hostOnline,
      latencyMs: hostLatencyMs,
      wsConnected: deps.hostWsConnected,
      engine: hostEngine,
      versao: hostVersion,
      error: hostError,
    },
    hostTelemetry: termuxTelemetry,
    termuxTelemetry,
    signal9Guard: { ...signal9, lastCrashCacheAt: deps.signal9CacheUpdatedAt || undefined, lastCrashCache: deps.signal9Cache || null },
    dataQuality: { hostStatus: hostStatusSource, hostTelemetry: telemetrySource, hostLogs: logsSource, skills: deps.collectionStatus?.skills || 'unknown', connectors: deps.collectionStatus?.connectors || 'unknown', skillsError: deps.collectionStatus?.skillsError, connectorsError: deps.collectionStatus?.connectorsError, signal9: signal9.source },
    hostLogsTailErrors,
    skillsSummary: {
      available: deps.collectionStatus?.skills === 'available',
      total: deps.skills.length,
      rootCount: deps.skills.filter((s) => s.requiresRoot).length,
      recentFailures: recentSkillFailures,
    },
    connectorsSummary: deps.connectorsSnapshot ?? null,
    aiEngine: {
      geminiConfigured: deps.geminiConfigured,
      nvidiaConfigured: deps.nvidiaConfigured,
      cacheHitRatePct: deps.cacheStats.hitRatePct,
      cacheEntries: deps.cacheStats.entries,
      estimatedTokensSaved: deps.cacheStats.estimatedTokensSaved,
      recentAiErrors,
    },
    memorySummary: snap.stats,
    unresolvedCriticalErrors: unresolvedErrors,
    unresolvedErrorCounts,
    healthVerdict: verdict,
    diagnosticHighlights: highlights,
    recommendedActions: actions,
  };
}

initStorage();
