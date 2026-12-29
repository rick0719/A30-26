import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Database,
  Edit3,
  FolderGit2,
  History,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  Target,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  A30ProjectMemory,
  ContactDossierRecord,
  CriticalErrorLessonRecord,
  CriticalErrorSeverity,
  EpisodicMemoryHit,
  FileBackupSnapshot,
  MemoryFactCategory,
  MemoryFactRecord,
  ScheduledTaskAction,
  ScheduledTaskRecord,
  ScheduledTaskTrigger,
  SchedulerAlertEvent,
  ServerFullContextReport,
  UnifiedMemorySnapshot,
  WorkspaceTab,
} from '../types/a30';

export type ModalTab =
  | 'project'
  | 'facts'
  | 'errors'
  | 'contacts'
  | 'scheduler'
  | 'backups'
  | 'server';

interface ProjectMemoryModalProps {
  open: boolean;
  initialTab?: ModalTab;
  onClose: () => void;
  projectMemory: A30ProjectMemory | null;
  unifiedMemory: UnifiedMemorySnapshot | null;
  onUnifiedMemoryChange: (snapshot: UnifiedMemorySnapshot) => void;
  scheduledTasks?: ScheduledTaskRecord[];
  onScheduledTasksChange?: (tasks: ScheduledTaskRecord[]) => void;
  fileBackups?: FileBackupSnapshot[];
  onFileBackupsChange?: (backups: FileBackupSnapshot[]) => void;
  onUpdateMemory: (patch: {
    activeProjectName?: string;
    projectGoal?: string;
    architectureSummary?: string;
    addDecision?: { tab: WorkspaceTab; summary: string };
    createProject?: { name: string; goal?: string; architectureSummary?: string };
    switchProjectId?: string;
  }) => Promise<void>;
}

const FACT_CATEGORY_LABELS: Record<MemoryFactCategory, string> = {
  user_profile: 'Perfil do Usuário',
  preference: 'Preferência',
  system: 'Ambiente & Sistema',
  project: 'Projeto & Código',
  workflow: 'Fluxo & Automação',
};

const IMPORTANCE_LABELS: Record<1 | 2 | 3, string> = {
  1: 'Normal',
  2: 'Alta',
  3: 'Crítica',
};

const SEVERITY_LABELS: Record<CriticalErrorSeverity, string> = {
  critical: 'Crítico',
  high: 'Alto',
  medium: 'Médio',
};

function formatDateTimePtBr(ts?: number): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export const ProjectMemoryModal: React.FC<ProjectMemoryModalProps> = ({
  open,
  initialTab,
  onClose,
  projectMemory,
  unifiedMemory,
  onUnifiedMemoryChange,
  scheduledTasks: propScheduledTasks,
  onScheduledTasksChange,
  fileBackups: propFileBackups,
  onFileBackupsChange,
  onUpdateMemory,
}) => {
  const [activeModalTab, setActiveModalTab] = useState<ModalTab>(initialTab || 'project');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Project tab state
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [arch, setArch] = useState('');
  const [newDecision, setNewDecision] = useState('');
  const [newProjectMode, setNewProjectMode] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectGoal, setNewProjectGoal] = useState('');
  const [saving, setSaving] = useState(false);

  // Facts tab state
  const [factCategoryFilter, setFactCategoryFilter] = useState<'all' | MemoryFactCategory>('all');
  const [factSearch, setFactSearch] = useState('');
  const [factFormOpen, setFactFormOpen] = useState(false);
  const [editingFactId, setEditingFactId] = useState<string | undefined>(undefined);
  const [factCategory, setFactCategory] = useState<MemoryFactCategory>('system');
  const [factSubject, setFactSubject] = useState('');
  const [factContent, setFactContent] = useState('');
  const [factImportance, setFactImportance] = useState<1 | 2 | 3>(2);
  const [factBusy, setFactBusy] = useState(false);

  // Critical Errors tab state
  const [showResolvedErrors, setShowResolvedErrors] = useState(true);
  const [errorFormOpen, setErrorFormOpen] = useState(false);
  const [editingErrorId, setEditingErrorId] = useState<string | undefined>(undefined);
  const [errSeverity, setErrSeverity] = useState<CriticalErrorSeverity>('critical');
  const [errSourceTab, setErrSourceTab] = useState<CriticalErrorLessonRecord['sourceTab']>('server');
  const [errToolName, setErrToolName] = useState('');
  const [errSummary, setErrSummary] = useState('');
  const [errWrongAssumption, setErrWrongAssumption] = useState('');
  const [errRootCause, setErrRootCause] = useState('');
  const [errPreventionRule, setErrPreventionRule] = useState('');
  const [errBusy, setErrBusy] = useState(false);

  // Contacts tab state
  const [contactFormOpen, setContactFormOpen] = useState(false);
  const [editingContactId, setEditingContactId] = useState<string | undefined>(undefined);
  const [contactChannel, setContactChannel] = useState<'whatsapp' | 'telegram' | 'gmail' | 'other'>('whatsapp');
  const [contactDisplayName, setContactDisplayName] = useState('');
  const [contactKey, setContactKey] = useState('');
  const [contactRole, setContactRole] = useState('');
  const [contactTone, setContactTone] = useState('');
  const [contactPending, setContactPending] = useState('');
  const [contactNotes, setContactNotes] = useState('');
  const [contactBusy, setContactBusy] = useState(false);

  // Archive search & Server full-context tab state
  const [archiveQuery, setArchiveQuery] = useState('');
  const [archiveTabFilter, setArchiveTabFilter] = useState<string>('all');
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveResults, setArchiveResults] = useState<{
    facts: MemoryFactRecord[];
    criticalErrors: CriticalErrorLessonRecord[];
    contacts: ContactDossierRecord[];
    episodic: EpisodicMemoryHit[];
  } | null>(null);
  const [serverReport, setServerReport] = useState<ServerFullContextReport | null>(null);
  const [serverLoading, setServerLoading] = useState(false);

  // Scheduler tab state
  const [localTasks, setLocalTasks] = useState<ScheduledTaskRecord[]>(propScheduledTasks || []);
  const [schedulerAlerts, setSchedulerAlerts] = useState<SchedulerAlertEvent[]>([]);
  const [schedulerLoading, setSchedulerLoading] = useState(false);
  const [schedFormOpen, setSchedFormOpen] = useState(false);
  const [schedEditingId, setSchedEditingId] = useState<string | undefined>(undefined);
  const [schedName, setSchedName] = useState('');
  const [schedTrigger, setSchedTrigger] = useState<ScheduledTaskTrigger>('interval_minutes');
  const [schedInterval, setSchedInterval] = useState('15');
  const [schedDailyTime, setSchedDailyTime] = useState('08:00');
  const [schedAction, setSchedAction] = useState<ScheduledTaskAction>('watchdog_check');
  const [schedPayload, setSchedPayload] = useState('');
  const [schedNotifyWa, setSchedNotifyWa] = useState('');
  const [schedBusy, setSchedBusy] = useState(false);

  // File Backups (.bak) tab state
  const [localBackups, setLocalBackups] = useState<FileBackupSnapshot[]>(propFileBackups || []);
  const [backupFilter, setBackupFilter] = useState('');
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [restoringBackupId, setRestoringBackupId] = useState<string | null>(null);

  const tasksList = propScheduledTasks ?? localTasks;
  const backupsList = propFileBackups ?? localBackups;

  useEffect(() => {
    if (propScheduledTasks) setLocalTasks(propScheduledTasks);
  }, [propScheduledTasks]);

  useEffect(() => {
    if (propFileBackups) setLocalBackups(propFileBackups);
  }, [propFileBackups]);

  useEffect(() => {
    if (open && initialTab) {
      setActiveModalTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (projectMemory && open) {
      setName(projectMemory.activeProjectName || '');
      setGoal(projectMemory.projectGoal || '');
      setArch(projectMemory.architectureSummary || '');
    }
  }, [projectMemory, open]);

  const refreshUnifiedMemory = useCallback(async () => {
    try {
      const res = await api.getUnifiedMemory();
      if (res.snapshot) {
        onUnifiedMemoryChange(res.snapshot);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao carregar memória unificada.');
    }
  }, [onUnifiedMemoryChange]);

  const runArchiveSearch = useCallback(
    async (queryText: string, tabFilter: string) => {
      setArchiveLoading(true);
      try {
        const res = await api.searchUnifiedMemory(queryText, tabFilter, 16);
        setArchiveResults(res);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Falha na busca FTS5 da memória.');
      } finally {
        setArchiveLoading(false);
      }
    },
    []
  );

  const loadFullServerContext = useCallback(async () => {
    setServerLoading(true);
    setErrorBanner(null);
    try {
      const res = await api.getServerFullContext();
      if (res.report) {
        setServerReport(res.report);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Falha ao analisar contexto completo do servidor.'
      );
    } finally {
      setServerLoading(false);
    }
  }, []);

  const loadSchedulerData = useCallback(async () => {
    setSchedulerLoading(true);
    try {
      const res = await api.getScheduler();
      setLocalTasks(res.tasks || []);
      setSchedulerAlerts(res.alerts || []);
      onScheduledTasksChange?.(res.tasks || []);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao carregar agendamentos.');
    } finally {
      setSchedulerLoading(false);
    }
  }, [onScheduledTasksChange]);

  const loadBackupsData = useCallback(
    async (filter?: string) => {
      setBackupsLoading(true);
      try {
        const res = await api.getFileBackups(filter);
        setLocalBackups(res.backups || []);
        onFileBackupsChange?.(res.backups || []);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Falha ao carregar backups (.bak).');
      } finally {
        setBackupsLoading(false);
      }
    },
    [onFileBackupsChange]
  );

  useEffect(() => {
    if (!open) return;
    setErrorBanner(null);
    setStatusMessage(null);
    void refreshUnifiedMemory();
  }, [open, refreshUnifiedMemory]);

  useEffect(() => {
    if (!open) return;
    if (activeModalTab === 'server') {
      if (!serverReport) void loadFullServerContext();
      if (!archiveResults) void runArchiveSearch('', 'all');
    } else if (activeModalTab === 'scheduler') {
      void loadSchedulerData();
    } else if (activeModalTab === 'backups') {
      void loadBackupsData(backupFilter);
    }
  }, [
    open,
    activeModalTab,
    serverReport,
    archiveResults,
    backupFilter,
    loadFullServerContext,
    runArchiveSearch,
    loadSchedulerData,
    loadBackupsData,
  ]);

  const facts = unifiedMemory?.facts ?? [];
  const criticalErrors = unifiedMemory?.criticalErrors ?? [];
  const contacts = unifiedMemory?.contacts ?? [];
  const stats = unifiedMemory?.stats;

  const filteredFacts = useMemo(() => {
    const q = factSearch.trim().toLowerCase();
    return facts.filter((f) => {
      if (factCategoryFilter !== 'all' && f.category !== factCategoryFilter) return false;
      if (!q) return true;
      return (
        f.subject.toLowerCase().includes(q) ||
        f.content.toLowerCase().includes(q) ||
        f.sourceTab.toLowerCase().includes(q)
      );
    });
  }, [facts, factCategoryFilter, factSearch]);

  const visibleCriticalErrors = useMemo(() => {
    return criticalErrors.filter((e) => (showResolvedErrors ? true : !e.resolved));
  }, [criticalErrors, showResolvedErrors]);

  const activeErrorCount = useMemo(
    () => criticalErrors.filter((e) => !e.resolved).length,
    [criticalErrors]
  );

  const visibleBackups = useMemo(() => {
    const q = backupFilter.trim().toLowerCase();
    if (!q) return backupsList;
    return backupsList.filter(
      (b) => b.filePath.toLowerCase().includes(q) || b.sourceTool.toLowerCase().includes(q)
    );
  }, [backupsList, backupFilter]);

  if (!open || !projectMemory) return null;

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setErrorBanner(null);
    try {
      await onUpdateMemory({
        activeProjectName: name.trim() || projectMemory.activeProjectName,
        projectGoal: goal,
        architectureSummary: arch,
        ...(newDecision.trim()
          ? { addDecision: { tab: 'dashboard', summary: newDecision.trim() } }
          : {}),
      });
      setNewDecision('');
      setStatusMessage('Memória do projeto salva e sincronizada.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erro ao salvar projeto.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim() || saving) return;
    setSaving(true);
    setErrorBanner(null);
    try {
      await onUpdateMemory({
        createProject: {
          name: newProjectName.trim(),
          goal: newProjectGoal.trim(),
        },
      });
      setNewProjectName('');
      setNewProjectGoal('');
      setNewProjectMode(false);
      setStatusMessage('Novo contexto de projeto criado.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erro ao criar projeto.');
    } finally {
      setSaving(false);
    }
  };

  const resetFactForm = () => {
    setEditingFactId(undefined);
    setFactCategory('system');
    setFactSubject('');
    setFactContent('');
    setFactImportance(2);
    setFactFormOpen(false);
  };

  const startEditFact = (fact: MemoryFactRecord) => {
    setEditingFactId(fact.id);
    setFactCategory(fact.category);
    setFactSubject(fact.subject);
    setFactContent(fact.content);
    setFactImportance(fact.importance);
    setFactFormOpen(true);
  };

  const handleSaveFact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!factSubject.trim() || !factContent.trim() || factBusy) return;
    setFactBusy(true);
    setErrorBanner(null);
    try {
      const res = await api.upsertMemoryFact({
        id: editingFactId,
        category: factCategory,
        subject: factSubject.trim(),
        content: factContent.trim(),
        importance: factImportance,
        sourceTab: 'global',
      });
      if (res.snapshot) onUnifiedMemoryChange(res.snapshot);
      resetFactForm();
      setStatusMessage('Fato permanente salvo na memória indexada.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao salvar fato.');
    } finally {
      setFactBusy(false);
    }
  };

  const handleDeleteFact = async (id: string) => {
    setErrorBanner(null);
    try {
      const res = await api.deleteMemoryFact(id);
      if (res.snapshot) onUnifiedMemoryChange(res.snapshot);
      setStatusMessage('Fato removido.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao remover fato.');
    }
  };

  const resetErrorForm = () => {
    setEditingErrorId(undefined);
    setErrSeverity('critical');
    setErrSourceTab('server');
    setErrToolName('');
    setErrSummary('');
    setErrWrongAssumption('');
    setErrRootCause('');
    setErrPreventionRule('');
    setErrorFormOpen(false);
  };

  const startEditError = (rec: CriticalErrorLessonRecord) => {
    setEditingErrorId(rec.id);
    setErrSeverity(rec.severity);
    setErrSourceTab(rec.sourceTab);
    setErrToolName(rec.toolName || '');
    setErrSummary(rec.errorSummary);
    setErrWrongAssumption(rec.wrongAssumption || '');
    setErrRootCause(rec.rootCause);
    setErrPreventionRule(rec.preventionRule);
    setErrorFormOpen(true);
  };

  const handleSaveErrorLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!errSummary.trim() || !errPreventionRule.trim() || errBusy) return;
    setErrBusy(true);
    setErrorBanner(null);
    try {
      const res = await api.saveCriticalErrorLesson({
        id: editingErrorId,
        sourceTab: errSourceTab,
        toolName: errToolName.trim() || undefined,
        errorSummary: errSummary.trim(),
        wrongAssumption: errWrongAssumption.trim() || undefined,
        rootCause: errRootCause.trim() || errSummary.trim(),
        preventionRule: errPreventionRule.trim(),
        severity: errSeverity,
      });
      if (res.snapshot) onUnifiedMemoryChange(res.snapshot);
      resetErrorForm();
      setStatusMessage('Regra de prevenção gravada e ativada em todas as abas.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao registrar erro crítico.');
    } finally {
      setErrBusy(false);
    }
  };

  const handleToggleErrorResolved = async (rec: CriticalErrorLessonRecord) => {
    setErrorBanner(null);
    try {
      const res = await api.toggleCriticalErrorResolved(rec.id, !rec.resolved);
      if (res.snapshot) onUnifiedMemoryChange(res.snapshot);
      setStatusMessage(
        !rec.resolved ? 'Lição marcada como resolvida.' : 'Lição reaberta como regra ativa.'
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao atualizar status do erro.');
    }
  };

  const handleDeleteError = async (id: string) => {
    setErrorBanner(null);
    try {
      const res = await api.deleteCriticalErrorLesson(id);
      if (res.snapshot) onUnifiedMemoryChange(res.snapshot);
      setStatusMessage('Registro de erro removido.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao remover erro.');
    }
  };

  const resetContactForm = () => {
    setEditingContactId(undefined);
    setContactChannel('whatsapp');
    setContactDisplayName('');
    setContactKey('');
    setContactRole('');
    setContactTone('');
    setContactPending('');
    setContactNotes('');
    setContactFormOpen(false);
  };

  const startEditContact = (c: ContactDossierRecord) => {
    setEditingContactId(c.id);
    setContactChannel(c.channel);
    setContactDisplayName(c.displayName);
    setContactKey(c.contactKey);
    setContactRole(c.roleOrRelation);
    setContactTone(c.preferredTone);
    setContactPending(c.pendingItems);
    setContactNotes(c.notes);
    setContactFormOpen(true);
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactDisplayName.trim() || contactBusy) return;
    setContactBusy(true);
    setErrorBanner(null);
    try {
      const res = await api.upsertContactDossier({
        id: editingContactId,
        channel: contactChannel,
        contactKey: contactKey.trim() || contactDisplayName.trim(),
        displayName: contactDisplayName.trim(),
        roleOrRelation: contactRole.trim(),
        preferredTone: contactTone.trim(),
        pendingItems: contactPending.trim(),
        notes: contactNotes.trim(),
      });
      if (res.snapshot) onUnifiedMemoryChange(res.snapshot);
      resetContactForm();
      setStatusMessage('Dossiê de contato salvo.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao salvar contato.');
    } finally {
      setContactBusy(false);
    }
  };

  const handleDeleteContact = async (id: string) => {
    setErrorBanner(null);
    try {
      const res = await api.deleteContactDossier(id);
      if (res.snapshot) onUnifiedMemoryChange(res.snapshot);
      setStatusMessage('Contato removido.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao remover contato.');
    }
  };

  const resetSchedForm = () => {
    setSchedEditingId(undefined);
    setSchedName('');
    setSchedTrigger('interval_minutes');
    setSchedInterval('15');
    setSchedDailyTime('08:00');
    setSchedAction('watchdog_check');
    setSchedPayload('');
    setSchedNotifyWa('');
    setSchedFormOpen(false);
  };

  const handleSaveScheduledTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedName.trim() || schedBusy) return;
    setSchedBusy(true);
    setErrorBanner(null);
    try {
      const res = await api.saveScheduledTask({
        id: schedEditingId,
        name: schedName.trim(),
        trigger: schedTrigger,
        intervalMinutes: schedTrigger === 'daily_time' ? undefined : Math.max(1, Number(schedInterval) || 15),
        dailyTime: schedTrigger === 'daily_time' ? schedDailyTime.trim() || '08:00' : undefined,
        action: schedAction,
        payload: schedPayload.trim(),
        notifyWhatsAppTarget: schedNotifyWa.trim() || undefined,
      });
      setLocalTasks(res.tasks || []);
      onScheduledTasksChange?.(res.tasks || []);
      resetSchedForm();
      setStatusMessage(`Rotina "${res.task.name}" salva no agendador autônomo.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao salvar rotina agendada.');
    } finally {
      setSchedBusy(false);
    }
  };

  const handleToggleTask = async (task: ScheduledTaskRecord) => {
    setErrorBanner(null);
    try {
      const res = await api.toggleScheduledTask(task.id, !task.enabled);
      setLocalTasks(res.tasks || []);
      onScheduledTasksChange?.(res.tasks || []);
      setStatusMessage(
        !task.enabled ? `Rotina "${task.name}" ativada.` : `Rotina "${task.name}" pausada.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao alternar rotina.');
    }
  };

  const handleRunTaskNow = async (task: ScheduledTaskRecord) => {
    setSchedBusy(true);
    setErrorBanner(null);
    try {
      const res = await api.runScheduledTaskNow(task.id);
      setLocalTasks(res.tasks || []);
      if (res.alerts) setSchedulerAlerts(res.alerts);
      onScheduledTasksChange?.(res.tasks || []);
      setStatusMessage(`Rotina "${task.name}" executada (${res.task.lastStatus || 'ok'}).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao executar rotina.');
    } finally {
      setSchedBusy(false);
    }
  };

  const handleDeleteTask = async (id: string) => {
    setErrorBanner(null);
    try {
      const res = await api.deleteScheduledTask(id);
      setLocalTasks(res.tasks || []);
      onScheduledTasksChange?.(res.tasks || []);
      setStatusMessage('Rotina agendada removida.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao remover rotina.');
    }
  };

  const handleRestoreBackup = async (bak: FileBackupSnapshot) => {
    if (restoringBackupId) return;
    setRestoringBackupId(bak.id);
    setErrorBanner(null);
    try {
      const res = await api.restoreFileBackup({ id: bak.id });
      setLocalBackups(res.backups || []);
      onFileBackupsChange?.(res.backups || []);
      setStatusMessage(res.output || `Arquivo ${bak.filePath} revertido.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao restaurar backup.');
    } finally {
      setRestoringBackupId(null);
    }
  };

  const navTabs: Array<{ id: ModalTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'project', label: 'Projeto', icon: FolderGit2 },
    { id: 'facts', label: `Fatos (${facts.length})`, icon: BookOpen },
    { id: 'errors', label: `Erros Críticos (${activeErrorCount})`, icon: AlertTriangle },
    { id: 'contacts', label: `Contatos (${contacts.length})`, icon: Users },
    { id: 'scheduler', label: `Agendamentos (${tasksList.filter((t) => t.enabled).length})`, icon: Clock },
    { id: 'backups', label: `Backups (${backupsList.length})`, icon: History },
    { id: 'server', label: 'Arquivo & Servidor', icon: Server },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Central de Memória e Contexto do Servidor"
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
    >
      <div className="w-full max-w-4xl rounded-xl border border-emerald-500/25 bg-[#080D12] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col min-w-0">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-emerald-500/15 bg-[#05080C] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Database className="w-5 h-5 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-50 truncate">
                Memória Permanente Unificada &amp; Diagnóstico do Servidor
              </h2>
              <p className="text-[11px] font-mono text-slate-400 truncate tabular-nums">
                {stats ? (
                  <>
                    Engine: {stats.storageEngine.toUpperCase()} · {stats.totalFacts} fatos ·{' '}
                    {stats.activeCriticalErrors} erros ativos · {stats.totalEpisodicMessages} turnos indexados
                  </>
                ) : (
                  'Sincronizado entre Painel, Código, Skills, Navegador, Conectores, WhatsApp e Voz Live'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-h-[38px] min-w-[38px] rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/50 text-slate-300 flex items-center justify-center transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Strip */}
        <div className="px-3 sm:px-5 py-2 border-b border-emerald-500/15 bg-[#05080C]/80 flex items-center gap-1.5 overflow-x-auto">
          {navTabs.map((t) => {
            const Icon = t.icon;
            const active = activeModalTab === t.id;
            const highlightError = t.id === 'errors' && activeErrorCount > 0;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveModalTab(t.id)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                  active
                    ? highlightError
                      ? 'border-red-500/50 bg-red-500/15 text-red-200'
                      : 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                    : highlightError
                      ? 'border-red-500/25 bg-[#080D12] text-red-300 hover:border-red-400/45'
                      : 'border-emerald-500/15 bg-[#080D12] text-slate-400 hover:text-slate-100 hover:border-emerald-500/35'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {(errorBanner || statusMessage) && (
          <div
            className={`px-4 py-2 text-xs border-b flex items-center justify-between gap-2 ${
              errorBanner
                ? 'bg-red-950/50 border-red-500/30 text-red-200'
                : 'bg-emerald-950/40 border-emerald-500/25 text-emerald-200'
            }`}
          >
            <span className="truncate">{errorBanner || statusMessage}</span>
            <button
              type="button"
              onClick={() => {
                setErrorBanner(null);
                setStatusMessage(null);
              }}
              className="text-slate-400 hover:text-slate-200 shrink-0"
              aria-label="Dispensar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-5">
          {/* TAB 1: PROJETO */}
          {activeModalTab === 'project' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-[#05080C] border border-emerald-500/20 min-w-0">
                <div className="flex items-center gap-2 flex-1 min-w-0 sm:min-w-[200px]">
                  <span className="text-xs font-mono text-emerald-400/80 shrink-0">PROJETO:</span>
                  <select
                    aria-label="Alternar projeto salvo"
                    value={projectMemory.activeProjectId}
                    onChange={(e) => {
                      void onUpdateMemory({ switchProjectId: e.target.value });
                    }}
                    className="flex-1 min-w-0 w-full min-h-[38px] px-2.5 rounded-md bg-[#080D12] border border-emerald-500/25 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                  >
                    {projectMemory.savedProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => setNewProjectMode((v) => !v)}
                  className="min-h-[38px] px-3 rounded-md border border-emerald-500/25 bg-[#080D12] hover:border-emerald-400/50 text-xs font-medium text-emerald-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{newProjectMode ? 'Cancelar' : 'Novo Projeto'}</span>
                </button>
              </div>

              {newProjectMode && (
                <form
                  onSubmit={handleCreateProject}
                  className="p-3.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 space-y-2.5"
                >
                  <div className="text-xs font-mono font-semibold text-emerald-300">
                    Criar Novo Contexto de Projeto
                  </div>
                  <input
                    type="text"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    placeholder="Nome do projeto (ex: Monitor de Rede Termux)"
                    className="w-full min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/25 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                  />
                  <input
                    type="text"
                    value={newProjectGoal}
                    onChange={(e) => setNewProjectGoal(e.target.value)}
                    placeholder="Objetivo principal que a IA deve lembrar em todas as abas..."
                    className="w-full min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/25 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                  />
                  <button
                    type="submit"
                    disabled={saving || !newProjectName.trim()}
                    className="min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    Iniciar Projeto
                  </button>
                </form>
              )}

              <form onSubmit={handleSaveProject} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300">Nome do Projeto Ativo</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                    <Target className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Objetivo Fixado (Compartilhado entre Todas as Abas)</span>
                  </label>
                  <textarea
                    rows={2}
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder="Ex: Construir automação de varredura com nmap + dashboard SQLite no Termux..."
                    className="w-full p-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300">Resumo Arquitetural &amp; Stack</label>
                  <textarea
                    rows={2}
                    value={arch}
                    onChange={(e) => setArch(e.target.value)}
                    placeholder="Notas sobre linguagens, scripts, dependências e endpoints combinados com a IA..."
                    className="w-full p-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300">Registrar Nova Nota / Marco (opcional)</label>
                  <input
                    type="text"
                    value={newDecision}
                    onChange={(e) => setNewDecision(e.target.value)}
                    placeholder="Ex: Definido uso de FastAPI + WebSocket na porta 8000"
                    className="w-full min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1 min-w-0">
                  <div className="p-3 rounded-lg bg-[#05080C] border border-emerald-500/15 space-y-1 min-w-0">
                    <div className="font-mono text-[11px] text-emerald-400/80">CODE_STUDIO</div>
                    <div className="font-mono text-slate-200 truncate">
                      {projectMemory.codeSnapshot.filePath || '—'} ({projectMemory.codeSnapshot.language})
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#05080C] border border-emerald-500/15 space-y-1 min-w-0">
                    <div className="font-mono text-[11px] text-emerald-400/80">LIVE_BROWSER</div>
                    <div className="font-mono text-slate-200 truncate">
                      {projectMemory.browserSnapshot.lastUrl || 'Nenhuma URL capturada'}
                    </div>
                  </div>
                </div>

                {projectMemory.decisions.length > 0 && (
                  <div className="space-y-2 min-w-0">
                    <div className="text-xs font-mono text-emerald-400/80">
                      TIMELINE ({projectMemory.decisions.length})
                    </div>
                    <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                      {[...projectMemory.decisions].reverse().map((d) => (
                        <div
                          key={d.id}
                          className="px-3 py-2 rounded-lg bg-[#05080C] border border-emerald-500/15 text-[11px] text-slate-300 flex items-start justify-between gap-2 min-w-0"
                        >
                          <span className="min-w-0 break-words">
                            <span className="font-mono text-emerald-400 mr-1.5">[{d.tab}]</span>
                            {d.summary}
                          </span>
                          <span className="text-slate-500 shrink-0 tabular-nums font-mono">
                            {new Date(d.timestamp).toLocaleTimeString('pt-BR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-3 border-t border-emerald-500/15">
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[40px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? 'Salvando...' : 'Salvar Projeto'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 2: FATOS & PERFIL */}
          {activeModalTab === 'facts' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={factSearch}
                      onChange={(e) => setFactSearch(e.target.value)}
                      placeholder="Filtrar fatos permanentes..."
                      className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <select
                    aria-label="Filtrar por categoria"
                    value={factCategoryFilter}
                    onChange={(e) => setFactCategoryFilter(e.target.value as 'all' | MemoryFactCategory)}
                    className="min-h-[38px] px-2.5 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-200 focus:outline-none focus:border-emerald-400"
                  >
                    <option value="all">Todas Categorias</option>
                    {Object.entries(FACT_CATEGORY_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (factFormOpen) resetFactForm();
                    else setFactFormOpen(true);
                  }}
                  className="min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{factFormOpen ? 'Cancelar' : 'Adicionar Fato'}</span>
                </button>
              </div>

              {factFormOpen && (
                <form
                  onSubmit={handleSaveFact}
                  className="p-3.5 rounded-lg border border-emerald-500/30 bg-[#05080C] space-y-3"
                >
                  <div className="text-xs font-semibold text-emerald-300">
                    {editingFactId ? 'Editar Fato Permanente' : 'Novo Fato Permanente'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <select
                      value={factCategory}
                      onChange={(e) => setFactCategory(e.target.value as MemoryFactCategory)}
                      className="min-h-[38px] px-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100"
                    >
                      {Object.entries(FACT_CATEGORY_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={factSubject}
                      onChange={(e) => setFactSubject(e.target.value)}
                      placeholder="Assunto (ex: Fuso horário, Python venv)"
                      className="sm:col-span-1 min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                    <select
                      value={factImportance}
                      onChange={(e) => setFactImportance(Number(e.target.value) as 1 | 2 | 3)}
                      className="min-h-[38px] px-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100"
                    >
                      <option value={3}>Prioridade 3 (Crítica)</option>
                      <option value={2}>Prioridade 2 (Alta)</option>
                      <option value={1}>Prioridade 1 (Normal)</option>
                    </select>
                  </div>
                  <textarea
                    rows={2}
                    value={factContent}
                    onChange={(e) => setFactContent(e.target.value)}
                    placeholder="Informação durável que a IA deve sempre saber em qualquer aba..."
                    className="w-full p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={resetFactForm}
                      className="min-h-[36px] px-3 rounded-lg border border-emerald-500/20 text-xs text-slate-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={factBusy || !factSubject.trim() || !factContent.trim()}
                      className="min-h-[36px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
                    >
                      {factBusy ? 'Gravando...' : 'Salvar Fato'}
                    </button>
                  </div>
                </form>
              )}

              {filteredFacts.length === 0 ? (
                <div className="p-6 rounded-lg border border-emerald-500/15 bg-[#05080C] text-center space-y-2">
                  <p className="text-xs text-slate-300">
                    Nenhum fato permanente registrado com este filtro ainda.
                  </p>
                  <p className="text-[11px] text-slate-500">
                    A IA extrai fatos automaticamente das conversas ou você pode fixar regras manualmente acima.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredFacts.map((fact) => (
                    <div
                      key={fact.id}
                      className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-[11px] font-mono text-emerald-400/90 tabular-nums">
                          {FACT_CATEGORY_LABELS[fact.category]} · P{fact.importance} ({IMPORTANCE_LABELS[fact.importance]}) ·{' '}
                          {fact.sourceTab} · {formatDateTimePtBr(fact.updatedAt)}
                        </div>
                        <div className="text-xs font-semibold text-slate-100 break-words">
                          {fact.subject}
                        </div>
                        <div className="text-xs text-slate-300 break-words whitespace-pre-wrap">
                          {fact.content}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditFact(fact)}
                          aria-label="Editar fato"
                          className="p-2 rounded-md border border-emerald-500/15 hover:border-emerald-400/50 text-slate-300"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteFact(fact.id)}
                          aria-label="Excluir fato"
                          className="p-2 rounded-md border border-red-500/20 hover:border-red-400/60 text-red-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: ERROS CRÍTICOS & LIÇÕES APRENDIDAS */}
          {activeModalTab === 'errors' && (
            <div className="space-y-4">
              <div className="p-3 rounded-lg border border-amber-500/25 bg-[#05080C] flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-300">
                  Erros críticos não resolvidos são injetados como regras obrigatórias em todas as abas, WhatsApp e Gemini Live.
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="text-[11px] text-slate-300 flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showResolvedErrors}
                      onChange={(e) => setShowResolvedErrors(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    <span>Mostrar resolvidos</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (errorFormOpen) resetErrorForm();
                      else setErrorFormOpen(true);
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-red-600/90 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{errorFormOpen ? 'Cancelar' : 'Registrar Erro / Regra'}</span>
                  </button>
                </div>
              </div>

              {errorFormOpen && (
                <form
                  onSubmit={handleSaveErrorLesson}
                  className="p-3.5 rounded-lg border border-red-500/35 bg-[#05080C] space-y-3"
                >
                  <div className="text-xs font-semibold text-red-200">
                    {editingErrorId ? 'Editar Lição de Erro Crítico' : 'Registrar Erro Crítico & Regra de Prevenção'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <select
                      value={errSeverity}
                      onChange={(e) => setErrSeverity(e.target.value as CriticalErrorSeverity)}
                      className="min-h-[38px] px-2.5 rounded-lg bg-[#080D12] border border-red-500/25 text-xs text-slate-100"
                    >
                      <option value="critical">Severidade: Crítico</option>
                      <option value="high">Severidade: Alto</option>
                      <option value="medium">Severidade: Médio</option>
                    </select>
                    <select
                      value={errSourceTab}
                      onChange={(e) =>
                        setErrSourceTab(e.target.value as CriticalErrorLessonRecord['sourceTab'])
                      }
                      className="min-h-[38px] px-2.5 rounded-lg bg-[#080D12] border border-red-500/25 text-xs text-slate-100"
                    >
                      <option value="server">Servidor / Termux</option>
                      <option value="dashboard">Painel</option>
                      <option value="code">Estúdio de Código</option>
                      <option value="skills">Skills</option>
                      <option value="browser">Navegador</option>
                      <option value="connectors">Conectores</option>
                      <option value="videocall">Voz Live</option>
                    </select>
                    <input
                      type="text"
                      value={errToolName}
                      onChange={(e) => setErrToolName(e.target.value)}
                      placeholder="Ferramenta (opcional, ex: executar_comando_a30)"
                      className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-red-500/25 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                  </div>
                  <input
                    type="text"
                    value={errSummary}
                    onChange={(e) => setErrSummary(e.target.value)}
                    placeholder="O que deu errado (ex: Inventou horário sem consultar o relógio oficial)"
                    className="w-full min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-red-500/25 text-xs text-slate-100 placeholder:text-slate-600"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={errWrongAssumption}
                      onChange={(e) => setErrWrongAssumption(e.target.value)}
                      placeholder="Premissa errada da IA (opcional)"
                      className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-red-500/25 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                    <input
                      type="text"
                      value={errRootCause}
                      onChange={(e) => setErrRootCause(e.target.value)}
                      placeholder="Causa raiz (ex: Faltou verificar retorno da ferramenta)"
                      className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-red-500/25 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={errPreventionRule}
                    onChange={(e) => setErrPreventionRule(e.target.value)}
                    placeholder="Regra obrigatória de prevenção (ex: NUNCA chutar horário ou saída de comando; sempre checar contexto real antes)"
                    className="w-full p-2.5 rounded-lg bg-[#080D12] border border-red-500/25 text-xs text-slate-100 placeholder:text-slate-600"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={resetErrorForm}
                      className="min-h-[36px] px-3 rounded-lg border border-emerald-500/20 text-xs text-slate-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={errBusy || !errSummary.trim() || !errPreventionRule.trim()}
                      className="min-h-[36px] px-3.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-white text-xs font-semibold"
                    >
                      {errBusy ? 'Salvando...' : 'Gravar Regra Crítica'}
                    </button>
                  </div>
                </form>
              )}

              {visibleCriticalErrors.length === 0 ? (
                <div className="p-6 rounded-lg border border-emerald-500/15 bg-[#05080C] text-center space-y-2">
                  <p className="text-xs text-slate-300">
                    Nenhum erro crítico pendente registrado.
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Falhas graves de ferramentas, Signal 9, erros de código ou desvios reportados são catalogados aqui automaticamente.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {visibleCriticalErrors.map((rec) => {
                    const borderColor = rec.resolved
                      ? 'border-emerald-500/20'
                      : rec.severity === 'critical'
                        ? 'border-red-500/45'
                        : rec.severity === 'high'
                          ? 'border-amber-500/40'
                          : 'border-slate-600/40';
                    const metaColor = rec.resolved
                      ? 'text-emerald-400'
                      : rec.severity === 'critical'
                        ? 'text-red-400'
                        : rec.severity === 'high'
                          ? 'text-amber-300'
                          : 'text-slate-300';
                    return (
                      <div
                        key={rec.id}
                        className={`p-3.5 rounded-lg border bg-[#05080C] space-y-2 ${borderColor}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className={`text-[11px] font-mono tabular-nums ${metaColor}`}>
                            {rec.resolved ? 'RESOLVIDO' : SEVERITY_LABELS[rec.severity].toUpperCase()} ·{' '}
                            {rec.sourceTab}
                            {rec.toolName ? ` · ${rec.toolName}` : ''} · {rec.occurrences}x ·{' '}
                            {formatDateTimePtBr(rec.lastOccurredAt)}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleToggleErrorResolved(rec)}
                              className="min-h-[30px] px-2.5 rounded border border-emerald-500/25 hover:border-emerald-400/50 text-[11px] text-slate-200 flex items-center gap-1 whitespace-nowrap"
                            >
                              {rec.resolved ? (
                                <>
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Reabrir</span>
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                  <span>Marcar Resolvido</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditError(rec)}
                              aria-label="Editar erro crítico"
                              className="p-1.5 rounded border border-emerald-500/15 hover:border-emerald-400/50 text-slate-300"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteError(rec.id)}
                              aria-label="Excluir erro crítico"
                              className="p-1.5 rounded border border-red-500/20 hover:border-red-400/60 text-red-300"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="text-xs font-semibold text-slate-100 break-words">
                          {rec.errorSummary}
                        </div>
                        {rec.wrongAssumption && (
                          <div className="text-[11px] text-slate-400 break-words">
                            <span className="font-mono text-slate-500">Premissa errada: </span>
                            {rec.wrongAssumption}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-300 break-words">
                          <span className="font-mono text-slate-500">Causa raiz: </span>
                          {rec.rootCause}
                        </div>
                        <div className="p-2.5 rounded bg-[#080D12] border border-emerald-500/20 text-xs text-emerald-200 break-words">
                          <span className="font-mono text-[11px] text-emerald-400 mr-1.5">
                            REGRA DE PREVENÇÃO:
                          </span>
                          {rec.preventionRule}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: CONTATOS (CRM) */}
          {activeModalTab === 'contacts' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-300">
                  Dossiês persistentes usados no WhatsApp (incluindo auto-resposta), Telegram e Gmail.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (contactFormOpen) resetContactForm();
                    else setContactFormOpen(true);
                  }}
                  className="min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{contactFormOpen ? 'Cancelar' : 'Novo Contato'}</span>
                </button>
              </div>

              {contactFormOpen && (
                <form
                  onSubmit={handleSaveContact}
                  className="p-3.5 rounded-lg border border-emerald-500/30 bg-[#05080C] space-y-3"
                >
                  <div className="text-xs font-semibold text-emerald-300">
                    {editingContactId ? 'Editar Dossiê de Contato' : 'Adicionar Dossiê de Contato'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <select
                      value={contactChannel}
                      onChange={(e) =>
                        setContactChannel(e.target.value as 'whatsapp' | 'telegram' | 'gmail' | 'other')
                      }
                      className="min-h-[38px] px-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100"
                    >
                      <option value="whatsapp">WhatsApp</option>
                      <option value="telegram">Telegram</option>
                      <option value="gmail">Gmail</option>
                      <option value="other">Outro</option>
                    </select>
                    <input
                      type="text"
                      value={contactDisplayName}
                      onChange={(e) => setContactDisplayName(e.target.value)}
                      placeholder="Nome (ex: Ronaldo)"
                      className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                    <input
                      type="text"
                      value={contactKey}
                      onChange={(e) => setContactKey(e.target.value)}
                      placeholder="Telefone / @user / Email"
                      className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={contactRole}
                      onChange={(e) => setContactRole(e.target.value)}
                      placeholder="Relação / Papel (ex: Sócio, Cliente VIP, Irmão)"
                      className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                    <input
                      type="text"
                      value={contactTone}
                      onChange={(e) => setContactTone(e.target.value)}
                      placeholder="Tom preferido (ex: Direto e cordial, formal)"
                      className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                  </div>
                  <input
                    type="text"
                    value={contactPending}
                    onChange={(e) => setContactPending(e.target.value)}
                    placeholder="Pendências / Compromissos em aberto"
                    className="w-full min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600"
                  />
                  <textarea
                    rows={2}
                    value={contactNotes}
                    onChange={(e) => setContactNotes(e.target.value)}
                    placeholder="Notas contextuais importantes sobre este contato..."
                    className="w-full p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={resetContactForm}
                      className="min-h-[36px] px-3 rounded-lg border border-emerald-500/20 text-xs text-slate-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={contactBusy || !contactDisplayName.trim()}
                      className="min-h-[36px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
                    >
                      {contactBusy ? 'Salvando...' : 'Salvar Dossiê'}
                    </button>
                  </div>
                </form>
              )}

              {contacts.length === 0 ? (
                <div className="p-6 rounded-lg border border-emerald-500/15 bg-[#05080C] text-center space-y-2">
                  <p className="text-xs text-slate-300">Nenhum dossiê de contato salvo ainda.</p>
                  <p className="text-[11px] text-slate-500">
                    Contatos interagindo no WhatsApp/Telegram ou adicionados aqui são lembrados pela IA automaticamente.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {contacts.map((c) => (
                    <div
                      key={c.id}
                      className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-[11px] font-mono text-emerald-400/90 tabular-nums">
                          {c.channel.toUpperCase()} · {c.contactKey} · {formatDateTimePtBr(c.lastInteractionAt)}
                        </div>
                        <div className="text-xs font-semibold text-slate-100 break-words">
                          {c.displayName}
                          {c.roleOrRelation ? (
                            <span className="text-slate-400 font-normal"> · {c.roleOrRelation}</span>
                          ) : null}
                        </div>
                        {c.preferredTone && (
                          <div className="text-[11px] text-slate-400">
                            <span className="font-mono text-slate-500">Tom: </span>
                            {c.preferredTone}
                          </div>
                        )}
                        {c.pendingItems && (
                          <div className="text-[11px] text-amber-200 break-words">
                            <span className="font-mono text-amber-400">Pendências: </span>
                            {c.pendingItems}
                          </div>
                        )}
                        {c.notes && (
                          <div className="text-xs text-slate-300 break-words whitespace-pre-wrap">
                            {c.notes}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditContact(c)}
                          aria-label="Editar contato"
                          className="p-2 rounded-md border border-emerald-500/15 hover:border-emerald-400/50 text-slate-300"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteContact(c.id)}
                          aria-label="Excluir contato"
                          className="p-2 rounded-md border border-red-500/20 hover:border-red-400/60 text-red-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: ARQUIVO FTS5 & DIAGNÓSTICO COMPLETO DO SERVIDOR */}
          {activeModalTab === 'server' && (
            <div className="space-y-5">
              {/* Server Full Context Inspector */}
              <div className="p-4 rounded-lg border border-emerald-500/25 bg-[#05080C] space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div>
                      <h3 className="text-xs font-semibold text-slate-100">
                        Análise Completa de Contexto do Servidor &amp; Hospedeiro Galaxy A30
                      </h3>
                      <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {serverReport
                          ? `Atualizado: ${serverReport.officialClock} · Veredito: ${
                              serverReport.healthVerdict === 'nominal'
                                ? 'NOMINAL'
                                : serverReport.healthVerdict === 'attention'
                                  ? 'ATENÇÃO'
                                  : 'CRÍTICO'
                            }`
                          : 'Coletando telemetria Node, Termux, Signal 9, Logs, Skills e Conectores...'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadFullServerContext()}
                    disabled={serverLoading}
                    className="min-h-[36px] px-3 rounded-lg border border-emerald-500/30 bg-[#080D12] hover:border-emerald-400/60 text-xs font-medium text-emerald-200 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${serverLoading ? 'animate-spin' : ''}`} />
                    <span>{serverLoading ? 'Analisando...' : 'Atualizar Diagnóstico'}</span>
                  </button>
                </div>

                {serverReport && (
                  <>
                    <div
                      className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                        serverReport.healthVerdict === 'critical'
                          ? 'border-red-500/45 bg-red-950/30 text-red-100'
                          : serverReport.healthVerdict === 'attention'
                            ? 'border-amber-500/40 bg-amber-950/25 text-amber-100'
                            : 'border-emerald-500/30 bg-emerald-950/20 text-emerald-100'
                      }`}
                    >
                      <div className="font-mono text-[11px] font-semibold">
                        DIAGNÓSTICO GLOBAL · {serverReport.healthVerdict.toUpperCase()}
                      </div>
                      {serverReport.diagnosticHighlights.length > 0 ? (
                        <ul className="space-y-1 text-xs">
                          {serverReport.diagnosticHighlights.map((item, idx) => (
                            <li key={idx} className="break-words">
                              · {item}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs">Nenhum alerta operacional detectado.</p>
                      )}
                      {serverReport.recommendedActions.length > 0 && (
                        <div className="pt-1.5 border-t border-white/10 space-y-1 text-[11px] text-slate-200">
                          <div className="font-mono text-slate-400">AÇÕES RECOMENDADAS:</div>
                          {serverReport.recommendedActions.map((act, idx) => (
                            <div key={idx} className="break-words">
                              → {act}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                      <div className="p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/15 space-y-1">
                        <div className="font-mono text-[10px] text-emerald-400/80">NODE_SERVER</div>
                        <div className="font-mono text-slate-100 tabular-nums">
                          RAM {serverReport.serverRuntime.rssMb}MB · Heap {serverReport.serverRuntime.heapUsedMb}/
                          {serverReport.serverRuntime.heapLimitMb ?? serverReport.serverRuntime.heapTotalMb}MB (
                          {serverReport.serverRuntime.heapUsedOfLimitPct ?? 0}%)
                        </div>
                        <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                          Up {serverReport.serverRuntime.uptimeSec}s · Sessões {serverReport.serverRuntime.activeAuthSessions}
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/15 space-y-1">
                        <div className="font-mono text-[10px] text-emerald-400/80">HOST_TARGET</div>
                        <div className="font-mono text-slate-100 tabular-nums">
                          {serverReport.hostBridge.online
                            ? 'ONLINE (' + (serverReport.hostBridge.latencyMs ?? '—') + 'ms)'
                            : serverReport.hostBridge.wsConnected
                              ? 'PARCIAL (HTTP indisponível · WS ativo)'
                              : serverReport.hostBridge.configured
                                ? 'OFFLINE'
                                : 'NÃO CONFIGURADO'}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400 truncate">
                          {serverReport.hostProfile?.platformLabel
                            ? `${serverReport.hostProfile.platformLabel} · ${serverReport.hostProfile.hasRoot ? 'ROOT' : 'SEM_ROOT'}`
                            : `WS ${serverReport.hostBridge.wsConnected ? 'ATIVO' : 'INATIVO'} · ${serverReport.hostBridge.engine || '—'}`}
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/15 space-y-1">
                        <div className="font-mono text-[10px] text-emerald-400/80">SIGNAL9_GUARD</div>
                        <div className="font-mono text-slate-100 tabular-nums">
                          Risco: {serverReport.signal9Guard.currentRisk} · Fonte: {serverReport.signal9Guard.source || 'desconhecida'}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                          Subprocs atuais: {serverReport.signal9Guard.subprocesses ?? '—'} · WakeLock:{' '}
                          {serverReport.signal9Guard.wakeLock ? 'ON' : 'OFF'}
                          {serverReport.signal9Guard.lastKnownRisk && serverReport.signal9Guard.source !== 'live' ? ' · Último snapshot: ' + serverReport.signal9Guard.lastKnownRisk : ''}
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/15 space-y-1">
                        <div className="font-mono text-[10px] text-emerald-400/80">AI_&_CONECTORES</div>
                        <div className="font-mono text-slate-100 tabular-nums">
                          Cache {serverReport.aiEngine.cacheHitRatePct}% · {serverReport.skillsSummary.available ? serverReport.skillsSummary.total + ' skills' : 'skills não consultadas'}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400 truncate tabular-nums">
                          WA: {serverReport.connectorsSummary?.whatsappState ?? 'não verificado'} · TG:{' '}
                          {serverReport.connectorsSummary?.telegramState ?? 'não verificado'}
                        </div>
                      </div>
                    </div>

                    {serverReport.hostLogsTailErrors.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-mono text-amber-300">
                          ERROS RECENTES EM ~/servidor_a30.log ({serverReport.hostLogsTailErrors.length})
                        </div>
                        <div className="max-h-32 overflow-y-auto p-2.5 rounded bg-[#080D12] border border-amber-500/20 font-mono text-[11px] text-amber-100 space-y-1">
                          {serverReport.hostLogsTailErrors.map((line, i) => (
                            <div key={i} className="break-words">
                              {line}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* FTS5 Episodic & Unified Search */}
              <div className="p-4 rounded-lg border border-emerald-500/20 bg-[#05080C] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-100">
                      Arquivo Histórico Indexado (FTS5 Cross-Tab)
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Busque qualquer conversa antiga, comando, código ou transcrição do Painel, Código, Skills, Navegador, Conectores e Voz Live.
                    </p>
                  </div>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runArchiveSearch(archiveQuery, archiveTabFilter);
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={archiveQuery}
                      onChange={(e) => setArchiveQuery(e.target.value)}
                      placeholder="Buscar no histórico completo (deixe vazio para ver recentes)..."
                      className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <select
                    aria-label="Filtrar aba no arquivo"
                    value={archiveTabFilter}
                    onChange={(e) => setArchiveTabFilter(e.target.value)}
                    className="min-h-[38px] px-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-200"
                  >
                    <option value="all">Todas as Abas</option>
                    <option value="dashboard">Painel</option>
                    <option value="code">Código</option>
                    <option value="skills">Skills</option>
                    <option value="browser">Navegador</option>
                    <option value="connectors">Conectores / WA</option>
                    <option value="videocall">Voz Live</option>
                  </select>
                  <button
                    type="submit"
                    disabled={archiveLoading}
                    className="min-h-[38px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    {archiveLoading ? 'Buscando...' : 'Buscar'}
                  </button>
                </form>

                {archiveResults && (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {archiveResults.episodic.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-400 border border-emerald-500/10 rounded-lg">
                        Nenhum turno histórico encontrado para esta busca.
                      </div>
                    ) : (
                      archiveResults.episodic.map((hit) => (
                        <div
                          key={hit.id}
                          className="p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/15 space-y-1 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-emerald-400/90 tabular-nums">
                            <span>
                              {hit.tab} · {hit.role.toUpperCase()}
                              {hit.toolsUsed && hit.toolsUsed.length > 0
                                ? ` · tools: ${hit.toolsUsed.join(', ')}`
                                : ''}
                            </span>
                            <span className="text-slate-500">{formatDateTimePtBr(hit.timestamp)}</span>
                          </div>
                          <div className="text-slate-200 break-words whitespace-pre-wrap">
                            {hit.snippet || hit.content}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 6: AGENDAMENTOS & WATCHDOG AUTÔNOMO */}
          {activeModalTab === 'scheduler' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-100">
                    Agendador Autônomo &amp; Watchdog Termux
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Rotinas recorrentes de monitoramento Signal 9, comandos shell, skills ou resumos diários com alerta opcional via WhatsApp.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void loadSchedulerData()}
                    disabled={schedulerLoading}
                    className="min-h-[36px] px-3 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/50 text-xs text-slate-300 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${schedulerLoading ? 'animate-spin' : ''}`} />
                    <span>Atualizar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (schedFormOpen) {
                        resetSchedForm();
                      } else {
                        setSchedFormOpen(true);
                      }
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{schedFormOpen ? 'Fechar' : 'Nova Rotina'}</span>
                  </button>
                </div>
              </div>

              {schedFormOpen && (
                <form
                  onSubmit={handleSaveScheduledTask}
                  className="p-3.5 rounded-lg border border-emerald-500/30 bg-[#05080C] space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={schedName}
                      onChange={(e) => setSchedName(e.target.value)}
                      placeholder="Nome da rotina (ex: Vigia Signal 9)"
                      className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                    <select
                      aria-label="Tipo de gatilho"
                      value={schedTrigger}
                      onChange={(e) => setSchedTrigger(e.target.value as ScheduledTaskTrigger)}
                      className="min-h-[38px] px-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100"
                    >
                      <option value="interval_minutes">Intervalo em minutos</option>
                      <option value="daily_time">Horário diário (Brasília)</option>
                      <option value="watchdog">Watchdog Contínuo (A30)</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {schedTrigger === 'daily_time' ? (
                      <input
                        type="text"
                        value={schedDailyTime}
                        onChange={(e) => setSchedDailyTime(e.target.value)}
                        placeholder="HH:MM (ex: 08:30)"
                        className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 font-mono tabular-nums"
                      />
                    ) : (
                      <input
                        type="number"
                        min={1}
                        max={1440}
                        value={schedInterval}
                        onChange={(e) => setSchedInterval(e.target.value)}
                        placeholder="Minutos (ex: 15)"
                        className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 font-mono tabular-nums"
                      />
                    )}
                    <select
                      aria-label="Ação agendada"
                      value={schedAction}
                      onChange={(e) => setSchedAction(e.target.value as ScheduledTaskAction)}
                      className="min-h-[38px] px-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100"
                    >
                      <option value="watchdog_check">Watchdog Signal 9 / Bateria / RAM</option>
                      <option value="server_audit">Auditoria Completa do Servidor</option>
                      <option value="command">Comando Shell Termux</option>
                      <option value="skill">Executar Skill</option>
                      <option value="workspace_digest">Resumo Operacional</option>
                    </select>
                    <input
                      type="text"
                      value={schedNotifyWa}
                      onChange={(e) => setSchedNotifyWa(e.target.value)}
                      placeholder="WhatsApp alerta (opcional)"
                      className="min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                  </div>

                  {(schedAction === 'command' || schedAction === 'skill') && (
                    <input
                      type="text"
                      value={schedPayload}
                      onChange={(e) => setSchedPayload(e.target.value)}
                      placeholder={
                        schedAction === 'command'
                          ? 'Comando shell (ex: df -h && free -m)'
                          : 'Nome da skill e argumentos (ex: monitor_rede --rapido)'
                      }
                      className="w-full min-h-[38px] px-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs font-mono text-slate-100 placeholder:text-slate-600"
                    />
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={resetSchedForm}
                      className="min-h-[36px] px-3 rounded-lg border border-emerald-500/20 text-xs text-slate-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={schedBusy || !schedName.trim()}
                      className="min-h-[36px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
                    >
                      {schedBusy ? 'Salvando...' : 'Salvar Rotina'}
                    </button>
                  </div>
                </form>
              )}

              {tasksList.length === 0 ? (
                <div className="p-6 rounded-lg border border-emerald-500/15 bg-[#05080C] text-center space-y-2">
                  <p className="text-xs text-slate-300">Nenhuma rotina agendada cadastrada.</p>
                  <p className="text-[11px] text-slate-500">
                    Crie um watchdog de 5 min ou peça à IA no Painel ou na Chamada de Vídeo para agendar para você.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {tasksList.map((task) => (
                    <div
                      key={task.id}
                      className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-[11px] font-mono text-emerald-400/90 tabular-nums">
                          {task.enabled ? 'ATIVA' : 'PAUSADA'} · {task.trigger}
                          {task.dailyTime ? ` (${task.dailyTime})` : task.intervalMinutes ? ` (${task.intervalMinutes}m)` : ''} ·{' '}
                          {task.action} · execuções: {task.runCount}
                        </div>
                        <div className="text-xs font-semibold text-slate-100 break-words">{task.name}</div>
                        {task.payload && (
                          <div className="text-[11px] font-mono text-slate-400 break-all">{task.payload}</div>
                        )}
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                          Próx.: {formatDateTimePtBr(task.nextRunAt)} · Últ.: {formatDateTimePtBr(task.lastRunAt)}
                          {task.lastStatus ? ` (${task.lastStatus.toUpperCase()})` : ''}
                        </div>
                        {task.lastOutput && (
                          <div className="text-[11px] text-slate-300 bg-[#080D12] border border-emerald-500/15 rounded p-2 whitespace-pre-wrap break-words">
                            {task.lastOutput}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleRunTaskNow(task)}
                          disabled={schedBusy}
                          title="Executar agora"
                          className="min-h-[34px] px-2.5 rounded-md border border-emerald-500/25 hover:border-emerald-400/60 text-xs text-emerald-200 flex items-center gap-1 whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          <span>Rodar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleTask(task)}
                          className="min-h-[34px] px-2.5 rounded-md border border-emerald-500/20 hover:border-emerald-400/50 text-xs text-slate-300 whitespace-nowrap"
                        >
                          {task.enabled ? 'Pausar' : 'Ativar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTask(task.id)}
                          aria-label="Remover rotina"
                          className="p-2 rounded-md border border-red-500/20 hover:border-red-400/60 text-red-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {schedulerAlerts.length > 0 && (
                <div className="p-3.5 rounded-lg border border-amber-500/25 bg-[#05080C] space-y-2">
                  <div className="text-[11px] font-mono font-semibold text-amber-300">
                    ALERTAS RECENTES DO AGENDADOR ({schedulerAlerts.length})
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {schedulerAlerts.map((al) => (
                      <div
                        key={al.id}
                        className="p-2 rounded bg-[#080D12] border border-amber-500/15 text-[11px] text-slate-200 flex items-start justify-between gap-2"
                      >
                        <span className="break-words">
                          <span className="font-mono text-amber-300">{al.taskName}: </span>
                          {al.summary}
                        </span>
                        <span className="font-mono text-slate-500 shrink-0 tabular-nums">
                          {formatDateTimePtBr(al.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 7: BACKUPS .BAK & REVERSÃO INSTANTÂNEA */}
          {activeModalTab === 'backups' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-100">
                    Histórico Automático de Backups (.bak) no Galaxy A30
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Snapshot salvo automaticamente antes de cada edição de arquivo pela IA ou pelo Estúdio de Código.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadBackupsData(backupFilter)}
                  disabled={backupsLoading}
                  className="min-h-[36px] px-3 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400/50 text-xs text-slate-300 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${backupsLoading ? 'animate-spin' : ''}`} />
                  <span>Atualizar</span>
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={backupFilter}
                  onChange={(e) => setBackupFilter(e.target.value)}
                  placeholder="Filtrar backups por caminho ou ferramenta (ex: server.ts, main.py)..."
                  className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                />
              </div>

              {visibleBackups.length === 0 ? (
                <div className="p-6 rounded-lg border border-emerald-500/15 bg-[#05080C] text-center space-y-2">
                  <p className="text-xs text-slate-300">Nenhum backup encontrado.</p>
                  <p className="text-[11px] text-slate-500">
                    Sempre que a IA editar ou sobrescrever um arquivo existente no hospedeiro, o estado anterior ficará salvo aqui para reversão em 1 clique.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {visibleBackups.map((bak) => (
                    <div
                      key={bak.id}
                      className="p-3 rounded-lg border border-emerald-500/20 bg-[#05080C] space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-mono font-semibold text-slate-100 break-all">
                            {bak.filePath}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                            {bak.sourceTool} · {bak.bytesBefore}B → {bak.bytesAfter}B · {formatDateTimePtBr(bak.createdAt)} · ID {bak.id}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRestoreBackup(bak)}
                          disabled={restoringBackupId === bak.id}
                          className="min-h-[34px] px-3 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-40 text-xs font-medium text-amber-200 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{restoringBackupId === bak.id ? 'Revertendo...' : 'Reverter para Anterior'}</span>
                        </button>
                      </div>
                      {bak.previousContent ? (
                        <pre className="p-2 rounded bg-[#080D12] border border-emerald-500/10 font-mono text-[11px] text-slate-400 max-h-24 overflow-y-auto whitespace-pre-wrap break-words">
                          {bak.previousContent.slice(0, 360)}
                          {bak.previousContent.length > 360 ? '\n...' : ''}
                        </pre>
                      ) : (
                        <div className="text-[11px] font-mono text-slate-500">
                          Arquivo era novo (conteúdo anterior vazio).
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-emerald-500/15 bg-[#05080C] flex items-center justify-between gap-3">
          <span className="text-[11px] font-mono text-slate-500 truncate tabular-nums">
            Backup espelhado em ~/agente_a30/unified_memory.json
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/45 text-xs text-slate-300 whitespace-nowrap shrink-0"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
