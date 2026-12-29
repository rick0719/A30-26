import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SuperAgentInlineDrawer } from './SuperAgentInlineDrawer';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Globe,
  Package,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Shield,
  Sparkles,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  a30SelfHealingEngine,
  type SelfHealingProposal,
  type StagedHealPipelineResult,
  type StagedProgressEvent,
} from '../lib/selfHealing';
import { useSessionPersistedState } from '../lib/useSessionState';
import { useVoiceChat } from '../lib/useVoiceChat';
import {
  MicSendButton,
  SpeakMessageButton,
  VoiceStatusStrip,
  VoiceToggleButton,
} from './VoiceControls';
import { DynamicNextStepsBar, extractNextStepSuggestions } from './DynamicNextStepsBar';
import {
  AttachFileButton,
  AttachmentPreviewTray,
  MessageAttachmentsList,
  extractClipboardFiles,
  processFilesForChat,
  toApiChatMessages,
  trimMessagesForStorage,
} from './ChatAttachmentControls';
import type {
  A30Skill,
  ChatAttachment,
  ChatMessage,
  CodeBuffer,
  HostStatus,
  TabDispatchOrder,
  ToolTraceStep,
  WorkspaceTab,
} from '../types/a30';

interface SkillsManagerViewProps {
  hostStatus: HostStatus;
  hasNvidiaKey: boolean;
  selectedModel: string;
  skills: A30Skill[];
  skillsLoading: boolean;
  syncedFromHost: boolean;
  onSkillsChange: (skills: A30Skill[]) => void;
  onRefreshSkills: () => Promise<void>;
  onOpenInCodeStudio: (updater: (prev: CodeBuffer) => CodeBuffer) => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
  pendingDispatch?: TabDispatchOrder | null;
  onConsumeDispatch?: (id: string) => void;
}

const CATEGORIES = [
  'Todas',
  'Rede & Segurança',
  'Automação Web',
  'Sistema & Root',
  'Dados & OSINT',
  'Personalizada',
];

const SKILL_IDEAS = [
  'Skill de varredura de rede e detecção de serviços com nmap',
  'Auditoria de cabeçalhos HTTP, TLS e portas web',
  'Monitor de processos, uso de bateria e conexões ativas root',
  'Coletor DNS, WHOIS e subdomínios em Python/Bash',
];

export const SkillsManagerView: React.FC<SkillsManagerViewProps> = ({
  hostStatus,
  hasNvidiaKey,
  selectedModel,
  skills,
  skillsLoading,
  syncedFromHost,
  onSkillsChange,
  onRefreshSkills,
  onOpenInCodeStudio,
  onNavigateTab,
  pendingDispatch,
  onConsumeDispatch,
}) => {
  const [selectedId, setSelectedId] = useState<string>(skills[0]?.id || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todas');

  // AI Architect state
  const [architectGoal, setArchitectGoal] = useState('');
  const [searchWebFirst, setSearchWebFirst] = useState(true);
  const [architecting, setArchitecting] = useState(false);
  const [archNotice, setArchNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Selected skill runner & editor state
  const [runArgs, setRunArgs] = useState('');
  const [runningSkill, setRunningSkill] = useState(false);
  const [installingDeps, setInstallingDeps] = useState(false);
  const [savingSkill, setSavingSkill] = useState(false);
  const [editorMode, setEditorMode] = useState<'runner' | 'edit'>('runner');

  // A30SelfHealingEngine state (detect EXIT != 0, diagnose stderr, review & apply patch)
  const [healingProposal, setHealingProposal] = useState<SelfHealingProposal | null>(null);
  const [healingCodeDraft, setHealingCodeDraft] = useState('');
  const [analyzingHeal, setAnalyzingHeal] = useState(false);
  const [applyingPatch, setApplyingPatch] = useState(false);

  // Staged 2-phase 6-attempt Sandbox Pipeline & Batch Audit state (always unconditional hooks)
  const [stagedRunning, setStagedRunning] = useState(false);
  const [stagedProgressLines, setStagedProgressLines] = useState<
    Array<StagedProgressEvent & { skillName?: string; ts: number }>
  >([]);
  const [stagedResult, setStagedResult] = useState<{
    skillName: string;
    approved: boolean;
    validationResult: StagedHealPipelineResult;
  } | null>(null);
  const [expandedAttempts, setExpandedAttempts] = useState<Record<number, boolean>>({});
  const [batchAuditing, setBatchAuditing] = useState(false);
  const [batchAuditInfo, setBatchAuditInfo] = useState<{
    totalTargets: number;
    targetNames: string[];
    currentIndex: number;
    currentSkillName: string;
    currentSkillTitle: string;
    results: Array<{
      name: string;
      title: string;
      approved: boolean;
      attemptsUsed: number;
      phaseReached: string;
      diagnosis: string;
      validationResult?: StagedHealPipelineResult;
    }>;
    doneSummary?: { healedCount: number; blockedCount: number };
  } | null>(null);

  // Editable draft for active skill
  const activeSkill = useMemo(
    () => skills.find((s) => s.id === selectedId) || skills[0] || null,
    [skills, selectedId]
  );

  const [draft, setDraft] = useState<Partial<A30Skill> | null>(null);
  const currentDraft: A30Skill | null = useMemo(() => {
    if (!activeSkill && !draft) return null;
    if (draft && (!activeSkill || draft.id === activeSkill.id || draft.id === '__new__')) {
      return {
        id: draft.id || '__new__',
        name: draft.name ?? '',
        title: draft.title ?? '',
        description: draft.description ?? '',
        category: draft.category ?? 'Personalizada',
        language: draft.language ?? 'bash',
        scriptPath: draft.scriptPath ?? '~/agente_a30/skills/nova_skill.sh',
        commandTemplate: draft.commandTemplate ?? 'bash "$HOME/agente_a30/skills/nova_skill.sh" {{args}}',
        dependencies: draft.dependencies ?? [],
        requiresRoot: Boolean(draft.requiresRoot),
        code: draft.code ?? '',
        createdBy: draft.createdBy ?? 'user',
        createdAt: draft.createdAt ?? Date.now(),
        updatedAt: draft.updatedAt ?? Date.now(),
        lastRunOutput: draft.lastRunOutput,
        lastRunAt: draft.lastRunAt,
      };
    }
    return activeSkill;
  }, [activeSkill, draft]);

  // Co-pilot AI chat inside Skills tab (persisted across tab switches)
  const [chatMessages, setChatMessages] = useSessionPersistedState<ChatMessage[]>(
    'a30_skills_chat',
    [],
    trimMessagesForStorage
  );
  const [chatInput, setChatInput] = useState('');
  const [chatStreaming, setChatStreaming] = useState(false);
  const [chatPhase, setChatPhase] = useState('');
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attProcessing, setAttProcessing] = useState(false);
  const [attError, setAttError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const voice = useVoiceChat();
  const wasStreamingRef = useRef(false);
  const lastSpokenIdRef = useRef<string | null>(null);

  const handleAddFiles = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;
    setAttProcessing(true);
    setAttError(null);
    try {
      const res = await processFilesForChat(files, pendingAttachments.length);
      if (res.attachments.length > 0) {
        setPendingAttachments((prev) => [...prev, ...res.attachments].slice(0, 5));
      }
      if (res.errors.length > 0) {
        setAttError(res.errors.join(' · '));
      }
    } finally {
      setAttProcessing(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const files = extractClipboardFiles(e);
    if (files.length > 0) {
      e.preventDefault();
      void handleAddFiles(files);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void handleAddFiles(e.dataTransfer.files);
    }
  };

  useEffect(() => {
    const finished = wasStreamingRef.current && !chatStreaming;
    wasStreamingRef.current = chatStreaming;
    if (!finished || !voice.voiceEnabled) return;
    const last = chatMessages[chatMessages.length - 1];
    if (last && last.role === 'assistant' && last.content && lastSpokenIdRef.current !== last.id) {
      lastSpokenIdRef.current = last.id;
      voice.speakMessage(last.id, extractNextStepSuggestions(last.content).cleanText);
    }
  }, [chatStreaming, chatMessages, voice]);

  const filteredSkills = useMemo(() => {
    return skills.filter((s) => {
      const matchCat = selectedCategory === 'Todas' || s.category === selectedCategory;
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        !q ||
        s.title.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.dependencies.some((d) => d.toLowerCase().includes(q));
      return matchCat && matchSearch;
    });
  }, [skills, selectedCategory, searchQuery]);

  const dynamicSkillNextSteps = useMemo(() => {
    const lastAssistant = [...chatMessages].reverse().find((m) => m.role === 'assistant' && m.content);
    if (lastAssistant) {
      const parsed = extractNextStepSuggestions(lastAssistant.content);
      if (parsed.suggestions.length > 0) return parsed.suggestions;
    }
    const items: string[] = [];
    if (currentDraft) {
      const out = currentDraft.lastRunOutput || '';
      const hasErr = /\[EXIT\s+[1-9]\d*\]|traceback|error|exception|modulenotfound|not found|falha/i.test(out);
      if (hasErr) {
        items.push(`Executar Auto-Cura Supremo na skill "${currentDraft.name}" e validar no Termux`);
      } else {
        items.push(
          `Executar "${currentDraft.name}"${runArgs.trim() ? ` com "${runArgs.trim()}"` : ''} e analisar o resultado`
        );
      }
      if (currentDraft.dependencies.length > 0) {
        items.push(`Verificar se as dependências (${currentDraft.dependencies.join(', ')}) estão instaladas no Termux`);
      }
      items.push(`Melhorar a skill "${currentDraft.name}" com pesquisa na web e GitHub`);
    } else {
      items.push('Listar todas as skills e identificar quais precisam de atualização');
      items.push('Criar uma nova skill de monitoramento em Python para Termux');
    }
    return [...new Set([...items, ...SKILL_IDEAS.map((idea) => `Criar ${idea}`)])].slice(0, 4);
  }, [chatMessages, currentDraft, runArgs]);

  const handleSelectSkill = (sk: A30Skill) => {
    setSelectedId(sk.id);
    setDraft(null);
    setArchNotice(null);
    setHealingProposal(null);
    setHealingCodeDraft('');
  };

  const handleNewManualSkill = () => {
    setDraft({
      id: '__new__',
      name: 'minha_skill',
      title: 'Nova Skill Personalizada',
      description: 'Descreva quando a IA deve escolher e executar esta skill.',
      category: 'Personalizada',
      language: 'bash',
      scriptPath: '~/agente_a30/skills/minha_skill.sh',
      commandTemplate: 'bash "$HOME/agente_a30/skills/minha_skill.sh" {{args}}',
      dependencies: [],
      requiresRoot: false,
      code: '#!/usr/bin/env bash\nALVO="${1:-}"\necho "Executando skill com alvo: $ALVO"\n',
      createdBy: 'user',
    });
    setEditorMode('edit');
  };

  const failingSkillsCount = useMemo(
    () =>
      skills.filter(
        (s) =>
          Boolean(s.lastRunOutput) &&
          a30SelfHealingEngine.detectExecutionError(s.lastRunOutput || '', s.language).hasError
      ).length,
    [skills]
  );

  const handleArchitectSkill = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const goal = architectGoal.trim();
    if (!goal || architecting) return;
    setArchitecting(true);
    setArchNotice(null);
    setStagedResult(null);
    setStagedProgressLines([]);
    try {
      const res = await api.architectSkill({
        goal,
        searchWebFirst,
        model: selectedModel || 'nvidia/nemotron-3.5-lightning-30b-a3b',
      });
      onSkillsChange(res.skills);
      setSelectedId(res.skill.id);
      setDraft(null);
      setEditorMode('runner');
      setArchitectGoal('');
      if (res.validationResult) {
        setStagedResult({
          skillName: res.skill.name,
          approved: res.validationResult.approvedForSave,
          validationResult: res.validationResult,
        });
      }
      setArchNotice({
        type: 'ok',
        text: `Skill "${res.skill.title}" (${res.skill.language}) validada em Sandbox, criada e registrada${
          res.cacheHit ? ' [Cache Local NVIDIA]' : ''
        }${res.architectureNotes ? ` · ${res.architectureNotes}` : '.'}`,
      });
    } catch (err) {
      const vr = (err as { data?: { validationResult?: StagedHealPipelineResult } })?.data
        ?.validationResult;
      if (vr) {
        setStagedResult({
          skillName: goal,
          approved: false,
          validationResult: vr,
        });
        setExpandedAttempts({ [vr.attempts[vr.attempts.length - 1]?.attempt || 1]: true });
      }
      setArchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao criar skill com IA.',
      });
    } finally {
      setArchitecting(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!currentDraft || savingSkill) return;
    setSavingSkill(true);
    setArchNotice(null);
    setStagedResult(null);
    setStagedProgressLines([]);
    try {
      const payload = {
        ...currentDraft,
        id: currentDraft.id === '__new__' ? undefined : currentDraft.id,
        testArgs: runArgs.trim() || undefined,
        model: selectedModel || 'nvidia/nemotron-3.5-lightning-30b-a3b',
      };
      const res = await api.saveSkill(payload);
      onSkillsChange(res.skills);
      setSelectedId(res.skill.id);
      setDraft(null);
      if (res.validationResult) {
        setStagedResult({
          skillName: res.skill.name,
          approved: res.validationResult.approvedForSave,
          validationResult: res.validationResult,
        });
      }
      setArchNotice({
        type: 'ok',
        text: hostStatus.online
          ? `Skill "${res.skill.title}" validada, testada em Sandbox e salva em ${res.skill.scriptPath} no hospedeiro.`
          : `Skill "${res.skill.title}" validada e salva na sessão local.`,
      });
    } catch (err) {
      const vr = (err as { data?: { validationResult?: StagedHealPipelineResult } })?.data
        ?.validationResult;
      if (vr) {
        setStagedResult({
          skillName: currentDraft.name,
          approved: false,
          validationResult: vr,
        });
        setExpandedAttempts({ [vr.attempts[vr.attempts.length - 1]?.attempt || 1]: true });
      }
      setArchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao validar/salvar skill.',
      });
    } finally {
      setSavingSkill(false);
    }
  };

  const handleRunStagedSelfHeal = async () => {
    if (!currentDraft || stagedRunning || batchAuditing) return;
    if (currentDraft.id === '__new__') {
      await handleSaveDraft();
      return;
    }
    setStagedRunning(true);
    setArchNotice(null);
    setHealingProposal(null);
    setStagedProgressLines([]);
    setStagedResult(null);
    try {
      await api.streamSkillSelfHeal(
        {
          id: currentDraft.id,
          name: currentDraft.name,
          testArgs: runArgs.trim() || undefined,
          model: selectedModel || 'nvidia/nemotron-3.5-lightning-30b-a3b',
          draftCode: draft ? currentDraft.code : undefined,
          draftLanguage: draft ? currentDraft.language : undefined,
        },
        {
          onProgress: (ev) => {
            setStagedProgressLines((prev) => [...prev.slice(-30), { ...ev, ts: Date.now() }]);
          },
          onDone: (ev) => {
            if (Array.isArray(ev.skills)) {
              onSkillsChange(ev.skills);
            }
            if (ev.approved && ev.skill) {
              setSelectedId(ev.skill.id);
              setDraft(null);
            }
            setStagedResult({
              skillName: ev.skill?.name || currentDraft.name,
              approved: ev.approved,
              validationResult: ev.validationResult,
            });
            const lastAttemptNum =
              ev.validationResult?.attempts[ev.validationResult.attempts.length - 1]?.attempt || 1;
            setExpandedAttempts({ [lastAttemptNum]: true });
            setArchNotice({
              type: ev.approved ? 'ok' : 'err',
              text: ev.approved
                ? `Skill "${ev.skill.title}" curada e aprovada em Sandbox (${ev.validationResult.attemptsUsed}/6 tentativas · ${ev.validationResult.phaseReached === 'web_research' ? 'Fase 2 Web+Fóruns' : 'Fase 1 Local'}) e salva com backup!`
                : `Bloqueada após ${ev.validationResult.attemptsUsed}/6 tentativas (3 locais + 3 Web/Fóruns): o código oficial anterior foi preservado intacto.`,
            });
          },
          onError: (errMsg) => {
            setArchNotice({ type: 'err', text: errMsg });
          },
        }
      );
    } catch (err) {
      setArchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha no pipeline de Sandbox.',
      });
    } finally {
      setStagedRunning(false);
    }
  };

  const handleRunBatchAudit = async (includeAll = false) => {
    if (batchAuditing || stagedRunning) return;
    setBatchAuditing(true);
    setArchNotice(null);
    setStagedProgressLines([]);
    setBatchAuditInfo({
      totalTargets: 0,
      targetNames: [],
      currentIndex: 0,
      currentSkillName: '',
      currentSkillTitle: '',
      results: [],
    });
    try {
      await api.streamSkillsBatchAudit(
        {
          model: selectedModel || 'nvidia/nemotron-3.5-lightning-30b-a3b',
          includeAll,
        },
        {
          onAuditStart: (ev) => {
            setBatchAuditInfo((prev) =>
              prev
                ? {
                    ...prev,
                    totalTargets: ev.totalTargets,
                    targetNames: ev.targetNames,
                  }
                : null
            );
          },
          onSkillStart: (ev) => {
            setBatchAuditInfo((prev) =>
              prev
                ? {
                    ...prev,
                    currentIndex: ev.index,
                    currentSkillName: ev.skillName,
                    currentSkillTitle: ev.skillTitle,
                  }
                : null
            );
          },
          onProgress: (ev) => {
            setStagedProgressLines((prev) => [...prev.slice(-30), { ...ev, ts: Date.now() }]);
          },
          onSkillResult: (ev) => {
            setBatchAuditInfo((prev) =>
              prev
                ? {
                    ...prev,
                    results: [...prev.results, ev],
                  }
                : null
            );
          },
          onDone: (ev) => {
            if (Array.isArray(ev.skills)) {
              onSkillsChange(ev.skills);
            }
            setBatchAuditInfo((prev) =>
              prev
                ? {
                    ...prev,
                    doneSummary: { healedCount: ev.healedCount, blockedCount: ev.blockedCount },
                  }
                : null
            );
            setArchNotice({
              type: ev.blockedCount > 0 && ev.healedCount === 0 ? 'err' : 'ok',
              text:
                ev.summary.length === 0
                  ? 'Auditoria concluída: nenhuma skill com falha detectada.'
                  : `Auditoria concluída: ${ev.healedCount} skill(s) validadas/curadas em Sandbox e salvas · ${ev.blockedCount} bloqueada(s) sem alterar código oficial.`,
            });
          },
          onError: (errMsg) => {
            setArchNotice({ type: 'err', text: errMsg });
          },
        }
      );
    } catch (err) {
      setArchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha na auditoria em lote.',
      });
    } finally {
      setBatchAuditing(false);
    }
  };

  const handleDeleteSkill = async (sk: A30Skill) => {
    try {
      const res = await api.deleteSkill(sk.id);
      onSkillsChange(res.skills);
      if (selectedId === sk.id) {
        setSelectedId(res.skills[0]?.id || '');
        setDraft(null);
      }
    } catch (err) {
      setArchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao remover skill.',
      });
    }
  };

  const handleRunSkill = async (targetSkill?: A30Skill) => {
    const sk = targetSkill || currentDraft;
    if (!sk || runningSkill) return;
    setRunningSkill(true);
    setArchNotice(null);
    setHealingProposal(null);
    try {
      if (draft) {
        await api.saveSkill({
          ...sk,
          id: sk.id === '__new__' ? undefined : sk.id,
        });
      }
      const res = await api.runSkill(
        sk.name,
        runArgs.trim() || undefined,
        selectedModel || 'nvidia/nemotron-3.5-lightning-30b-a3b'
      );
      onSkillsChange(res.skills);
      setSelectedId(res.skill.id);
      setDraft(null);
      setEditorMode('runner');
      if (res.healingProposal) {
        setHealingProposal(res.healingProposal);
        setHealingCodeDraft(res.healingProposal.proposedCode);
      }
    } catch (err) {
      const vr = (err as { data?: { validationResult?: StagedHealPipelineResult } })?.data
        ?.validationResult;
      if (vr) {
        setStagedResult({
          skillName: sk.name,
          approved: false,
          validationResult: vr,
        });
      }
      setArchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao executar skill no hospedeiro.',
      });
    } finally {
      setRunningSkill(false);
    }
  };

  const handleAnalyzeSelfHeal = async () => {
    if (!currentDraft || analyzingHeal) return;
    setAnalyzingHeal(true);
    setArchNotice(null);
    try {
      const res = await api.analyzeSkillSelfHeal({
        id: currentDraft.id === '__new__' ? undefined : currentDraft.id,
        name: currentDraft.name,
        rawOutput: currentDraft.lastRunOutput,
        model: selectedModel || 'nvidia/nemotron-3.5-lightning-30b-a3b',
      });
      if (res.detected && res.proposal) {
        setHealingProposal(res.proposal);
        setHealingCodeDraft(res.proposal.proposedCode);
      } else {
        setArchNotice({
          type: 'ok',
          text: 'Nenhum erro de execução (EXIT != 0) foi encontrado na última saída desta skill.',
        });
      }
    } catch (err) {
      setArchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao analisar erro com A30SelfHealingEngine.',
      });
    } finally {
      setAnalyzingHeal(false);
    }
  };

  const handleApplySelfHealPatch = async (reRun: boolean) => {
    if (!currentDraft || !healingProposal || applyingPatch) return;
    const finalCode = healingCodeDraft.trim() || healingProposal.proposedCode;
    if (!finalCode) return;
    setApplyingPatch(true);
    setArchNotice(null);
    try {
      const res = await api.applySkillSelfHeal({
        id: currentDraft.id === '__new__' ? undefined : currentDraft.id,
        name: currentDraft.name,
        proposedCode: finalCode,
        dependencies: healingProposal.dependenciesToInstall,
        installDependencies: healingProposal.dependenciesToInstall.length > 0,
        reRun,
        runArgs: runArgs.trim() || undefined,
      });
      onSkillsChange(res.skills);
      setSelectedId(res.skill.id);
      setDraft(null);
      setHealingProposal(null);
      setHealingCodeDraft('');
      setArchNotice({
        type: 'ok',
        text: reRun
          ? `Patch revisado aplicado em "${res.skill.title}" e re-executado no hospedeiro.`
          : `Patch revisado aplicado e salvo em "${res.skill.title}".`,
      });
    } catch (err) {
      setArchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao aplicar patch de Auto-Cura.',
      });
    } finally {
      setApplyingPatch(false);
    }
  };

  const handleInstallDeps = async (deps: string[]) => {
    if (!hostStatus.online || deps.length === 0 || installingDeps) return;
    setInstallingDeps(true);
    setArchNotice(null);
    const safePkgs = deps
      .map((d) => d.replace(/[^a-zA-Z0-9._-]/g, ''))
      .filter(Boolean)
      .join(' ');
    try {
      const res = await api.executeHostCommand(`pkg install -y ${safePkgs}`, 'normal');
      setArchNotice({
        type: 'ok',
        text: `Instalação de (${safePkgs}) executada: ${(res.saida || 'concluída').slice(0, 260)}`,
      });
    } catch (err) {
      setArchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao instalar dependências.',
      });
    } finally {
      setInstallingDeps(false);
    }
  };

  const hasSkillError = Boolean(
    currentDraft?.lastRunOutput &&
      a30SelfHealingEngine.detectExecutionError(currentDraft.lastRunOutput, currentDraft.language).hasError
  );

  const handleSendChat = async (overridePrompt?: string) => {
    const rawText = (overridePrompt ?? chatInput).trim();
    const usedAttachments = pendingAttachments;
    if ((!rawText && usedAttachments.length === 0) || chatStreaming) return;
    const prompt = rawText || 'Analise este anexo e explique o que você vê.';

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: prompt,
      timestamp: Date.now(),
      ...(usedAttachments.length > 0 ? { attachments: usedAttachments } : {}),
    };
    const assistantId = crypto.randomUUID();
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages([
      ...nextHistory,
      {
        id: assistantId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
        model: selectedModel,
        toolSteps: [],
      },
    ]);
    if (!overridePrompt) setChatInput('');
    if (usedAttachments.length > 0) setPendingAttachments([]);
    setAttError(null);
    setChatStreaming(true);
    setChatPhase('Conectando à IA NVIDIA...');

    const trimmedOutput = currentDraft?.lastRunOutput
      ? currentDraft.lastRunOutput.length > 4800
        ? `${currentDraft.lastRunOutput.slice(0, 900)}\n...[meio omitido]...\n${currentDraft.lastRunOutput.slice(-3800)}`
        : currentDraft.lastRunOutput
      : undefined;

    const recentSkillRuns = skills
      .filter((s) => s.id !== currentDraft?.id && Boolean(s.lastRunOutput))
      .slice(0, 5)
      .map((s) => ({
        name: s.name,
        title: s.title,
        language: s.language,
        lastRunAt: s.lastRunAt,
        lastRunOutputTail: s.lastRunOutput ? s.lastRunOutput.slice(-600) : '',
      }));

    try {
      await api.streamAgentChat(
        {
          messages: toApiChatMessages(nextHistory),
          model: selectedModel,
          autoTools: true,
          agentScope: 'skills',
          bypassCache: true,
          systemContext: {
            selectedSkill: currentDraft
              ? {
                  id: currentDraft.id,
                  name: currentDraft.name,
                  title: currentDraft.title,
                  description: currentDraft.description,
                  category: currentDraft.category,
                  language: currentDraft.language,
                  scriptPath: currentDraft.scriptPath,
                  commandTemplate: currentDraft.commandTemplate,
                  dependencies: currentDraft.dependencies,
                  requiresRoot: currentDraft.requiresRoot,
                  hasUnsavedChanges: Boolean(draft),
                  code: currentDraft.code.slice(0, 12000),
                  lastRunAt: currentDraft.lastRunAt,
                  lastRunOutput: trimmedOutput,
                }
              : null,
            skillsUiState: {
              editorMode,
              runArgs: runArgs.trim(),
              architectGoal: architectGoal.trim(),
              archNotice,
              recentSkillRuns,
            },
          },
        },
        {
          onStatus: (s) => {
            if (s.phase === 'thinking') {
              setChatMessages((prev) =>
                prev.map((m) => (m.id === assistantId && m.content ? { ...m, content: '' } : m))
              );
            }
            setChatPhase(
              s.phase === 'analyzing_image'
                ? `Lendo imagem/print com Visão IA (${s.detail || 'NIM'})...`
                : s.phase === 'thinking'
                ? 'Analisando skill e contexto...'
                : s.phase
            );
          },
          onToken: (tk) => {
            if (!tk?.delta) return;
            setChatPhase(tk.model ? `Respondendo (${tk.model})...` : 'Respondendo ao vivo...');
            setChatMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: `${m.content || ''}${tk.delta}`,
                      ...(tk.model ? { model: tk.model } : {}),
                    }
                  : m
              )
            );
          },
          onToolCall: (tc) => {
            setChatPhase(`Executando ${tc.name}...`);
            const step: ToolTraceStep = {
              id: tc.id,
              name: tc.name,
              args: tc.args,
              status: 'running',
              timestamp: Date.now(),
            };
            setChatMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, toolSteps: [...(m.toolSteps || []), step] } : m
              )
            );
          },
          onToolResult: (tr) => {
            setChatMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      toolSteps: (m.toolSteps || []).map((s) =>
                        s.id === tr.id
                          ? {
                              ...s,
                              output: tr.output,
                              status: tr.output.startsWith('Erro') ? 'error' : 'completed',
                            }
                          : s
                      ),
                    }
                  : m
              )
            );
          },
          onSkillUpdated: () => {
            setDraft(null);
            void onRefreshSkills();
          },
          onAssistantAttachments: (atts) => {
            if (!Array.isArray(atts) || atts.length === 0) return;
            setChatMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, attachments: [...(m.attachments || []), ...atts] }
                  : m
              )
            );
          },
          onMessage: (data) => {
            setChatMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: data.content,
                      model: data.model,
                      cacheHit: Boolean(data.cacheHit),
                      ...(Array.isArray(data.attachments) && data.attachments.length > 0
                        ? { attachments: data.attachments }
                        : {}),
                    }
                  : m
              )
            );
          },
          onError: (err) => {
            setChatMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: `Erro: ${err}` } : m
              )
            );
          },
        }
      );
    } catch (err) {
      setChatMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, content: `Falha: ${err instanceof Error ? err.message : String(err)}` }
            : m
        )
      );
    } finally {
      setChatStreaming(false);
      setChatPhase('');
    }
  };

  const sendChatRef = useRef(handleSendChat);
  sendChatRef.current = handleSendChat;
  const handledDispatchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingDispatch || handledDispatchIdRef.current === pendingDispatch.id) return;
    handledDispatchIdRef.current = pendingDispatch.id;
    onConsumeDispatch?.(pendingDispatch.id);

    const orderText = `[Ordem do Painel] ${pendingDispatch.instruction}`;
    if (pendingDispatch.autoExecute) {
      void sendChatRef.current(orderText);
    } else {
      setChatInput(orderText);
    }
  }, [pendingDispatch, onConsumeDispatch]);

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <SuperAgentInlineDrawer mode="skills" />
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-[0.22em] text-emerald-400/80 mb-0.5">
            SYS // MODULOS &amp; ARSENAL
          </div>
          <h1 className="text-xl sm:text-2xl font-display font-semibold text-slate-50">
            Gerenciador Autônomo de Skills
          </h1>
          <p className="text-xs font-mono text-slate-400 mt-0.5">
            {syncedFromHost
              ? 'SYNC: ~/agente_a30/skills_registry.json · IA pronta para executar'
              : 'LOCAL_REGISTRY · conecte o hospedeiro para gravar e executar no celular'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRunBatchAudit(failingSkillsCount === 0)}
            disabled={batchAuditing || stagedRunning}
            className={`min-h-[40px] px-3.5 rounded-lg border text-xs font-mono flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
              failingSkillsCount > 0
                ? 'border-amber-500/45 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200'
                : 'border-emerald-500/25 bg-[#080D12] hover:border-emerald-400/50 text-emerald-200'
            }`}
            title="Valida em Sandbox, tenta curar em até 6 tentativas (3 locais + 3 Web/Fóruns) e só salva após EXIT 0"
          >
            <Wrench className={`w-4 h-4 ${batchAuditing ? 'animate-spin' : ''}`} />
            <span>
              {batchAuditing
                ? 'AUDITANDO_6X...'
                : failingSkillsCount > 0
                  ? `CURAR_FALHAS (${failingSkillsCount})`
                  : 'AUDITAR_TODAS'}
            </span>
          </button>
          <button
            type="button"
            onClick={onRefreshSkills}
            disabled={skillsLoading}
            className="min-h-[40px] px-3.5 rounded-lg border border-emerald-500/25 bg-[#080D12] hover:border-emerald-400/50 text-xs font-mono text-emerald-200 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-4 h-4 ${skillsLoading ? 'animate-spin' : ''}`} />
            <span>SYNC</span>
          </button>
          <button
            type="button"
            onClick={handleNewManualSkill}
            className="min-h-[40px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono font-semibold flex items-center gap-1.5 shadow-[0_0_16px_rgba(16,185,129,0.2)]"
          >
            <Plus className="w-4 h-4" />
            <span>NOVA_SKILL</span>
          </button>
        </div>
      </div>

      {/* Batch Audit Live Progress Monitor */}
      {batchAuditInfo && (
        <section className="rounded-xl border border-amber-500/30 bg-[#080D12]/95 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wrench className={`w-4 h-4 text-amber-400 ${batchAuditing ? 'animate-spin' : ''}`} />
              <h2 className="text-xs sm:text-sm font-mono font-semibold text-amber-100">
                AUDITORIA_SANDBOX // VALIDAR → TESTAR → SALVAR (3 LOCAIS + 3 WEB/FÓRUNS)
              </h2>
            </div>
            {!batchAuditing && (
              <button
                type="button"
                onClick={() => setBatchAuditInfo(null)}
                className="text-[11px] font-mono text-slate-400 hover:text-slate-200"
              >
                Fechar
              </button>
            )}
          </div>

          {batchAuditInfo.totalTargets > 0 ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-300">
                <span>
                  {batchAuditing
                    ? `Processando ${batchAuditInfo.currentIndex}/${batchAuditInfo.totalTargets}: ${batchAuditInfo.currentSkillTitle || batchAuditInfo.currentSkillName}`
                    : batchAuditInfo.doneSummary
                      ? `Concluído: ${batchAuditInfo.doneSummary.healedCount} aprovadas/salvas · ${batchAuditInfo.doneSummary.blockedCount} bloqueadas`
                      : `Alvos: ${batchAuditInfo.targetNames.join(', ')}`}
                </span>
                <span className="text-emerald-300 tabular-nums">
                  {batchAuditInfo.results.length}/{batchAuditInfo.totalTargets}
                </span>
              </div>

              {stagedProgressLines.length > 0 && batchAuditing && (
                <div className="p-2.5 rounded-lg bg-[#05080C] border border-emerald-500/15 font-mono text-[11px] text-slate-300 space-y-1 max-h-28 overflow-y-auto">
                  {stagedProgressLines.slice(-4).map((ev, idx) => (
                    <div key={`${ev.ts}-${idx}`} className="truncate">
                      <span className="text-emerald-400">
                        [{ev.skillName || 'skill'} · {ev.attempt}/{ev.maxAttempts} ·{' '}
                        {ev.phase === 'web_research' ? 'WEB/FÓRUNS' : 'LOCAL'}]
                      </span>{' '}
                      {ev.message}
                    </div>
                  ))}
                </div>
              )}

              {batchAuditInfo.results.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {batchAuditInfo.results.map((r) => (
                    <div
                      key={r.name}
                      onClick={() => {
                        const target = skills.find((s) => s.name === r.name);
                        if (target) handleSelectSkill(target);
                        if (r.validationResult) {
                          setStagedResult({
                            skillName: r.name,
                            approved: r.approved,
                            validationResult: r.validationResult,
                          });
                        }
                      }}
                      className={`p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                        r.approved
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100'
                          : 'bg-red-500/10 border-red-500/30 text-red-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="font-semibold truncate">{r.title || r.name}</span>
                        <span className="shrink-0 flex items-center gap-1">
                          {r.approved ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-red-400" />
                          )}
                          {r.approved ? 'APROVADA' : 'BLOQUEADA'} ({r.attemptsUsed}/6)
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-300 mt-1 line-clamp-2">
                        {r.diagnosis}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs font-mono text-slate-400">
              {batchAuditing
                ? 'Inspecionando catálogo de skills para identificar erros de sintaxe e execução...'
                : 'Nenhuma skill com falha pendente encontrada no catálogo.'}
            </div>
          )}
        </section>
      )}

      {/* Autonomous AI Skill Architect Bar */}
      <section className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            <h2 className="text-xs sm:text-sm font-mono font-semibold text-emerald-100">
              SKILL_ARCHITECT // PESQUISA WEB &amp; IA
            </h2>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={searchWebFirst}
              onChange={(e) => setSearchWebFirst(e.target.checked)}
              className="rounded border-emerald-500/40 bg-[#05080C] text-emerald-500 focus:ring-emerald-500"
            />
            <Globe className="w-3.5 h-3.5 text-emerald-400/70" />
            <span>Pesquisar ferramenta/pacotes na internet antes</span>
          </label>
        </div>

        <form onSubmit={handleArchitectSkill} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={architectGoal}
            onChange={(e) => setArchitectGoal(e.target.value)}
            placeholder="Descreva a capacidade desejada (ex: varredura de rede com nmap e detecção de portas)..."
            className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-lg bg-[#05080C] border border-emerald-500/25 text-xs sm:text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
          />
          <button
            type="submit"
            disabled={architecting || !architectGoal.trim() || !hasNvidiaKey}
            className="min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-mono font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            {architecting ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>{architecting ? 'CRIANDO...' : 'CRIAR_SKILL_IA'}</span>
          </button>
        </form>

        {archNotice && (
          <div
            className={`p-3 rounded-lg text-xs font-mono border ${
              archNotice.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/10 border-red-500/30 text-red-300'
            }`}
          >
            {archNotice.text}
          </div>
        )}
      </section>

      {/* Main Split: Skills List (Left) + Runner/Editor & AI Copilot (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Catalog Column */}
        <section className="lg:col-span-5 min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 overflow-hidden">
          <div className="p-3.5 border-b border-emerald-500/15 bg-[#05080C] space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-emerald-500/60 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar skill, ferramenta (nmap) ou comando..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-lg bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 border transition-colors ${
                    selectedCategory === cat
                      ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300'
                      : 'bg-[#080D12] border-emerald-500/15 text-slate-400 hover:text-emerald-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-emerald-500/10 max-h-[620px] overflow-y-auto">
            {filteredSkills.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Nenhuma skill encontrada para este filtro. Peça à IA acima para criar uma nova!
              </div>
            ) : (
              filteredSkills.map((sk) => {
                const isSelected = currentDraft?.id === sk.id;
                const skHasErr =
                  Boolean(sk.lastRunOutput) &&
                  a30SelfHealingEngine.detectExecutionError(sk.lastRunOutput || '', sk.language).hasError;
                const skVerified = sk.validationMeta?.status === 'verified' && !skHasErr;
                return (
                  <div
                    key={sk.id}
                    onClick={() => handleSelectSkill(sk)}
                    className={`p-3.5 cursor-pointer transition-colors ${
                      isSelected ? 'bg-emerald-500/10' : 'hover:bg-emerald-500/5'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-100 truncate">
                            {sk.title}
                          </span>
                          {sk.requiresRoot && (
                            <Shield
                              className="w-3.5 h-3.5 text-amber-400 shrink-0"
                              aria-label="Requer Root"
                            />
                          )}
                          {skHasErr ? (
                            <span className="px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/35 font-mono text-[9px] text-red-300 shrink-0">
                              ERRO
                            </span>
                          ) : skVerified ? (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 font-mono text-[9px] text-emerald-300 shrink-0">
                              SANDBOX_OK
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[11px] font-mono text-emerald-400 mt-0.5 truncate">
                          {sk.name} · {sk.language}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteSkill(sk);
                        }}
                        className="p-1.5 rounded-md text-slate-500 hover:text-red-400 hover:bg-slate-800"
                        title="Excluir skill"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <p className="text-xs text-slate-400 mt-1.5 line-clamp-2">{sk.description}</p>

                    {sk.dependencies.length > 0 && (
                      <div className="mt-2 text-[11px] text-slate-500 font-mono truncate">
                        Deps: {sk.dependencies.join(', ')}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right Workspace: Selected Skill Runner/Editor + Co-Pilot AI */}
        <div className="lg:col-span-7 min-w-0 space-y-5">
          {currentDraft ? (
            <section className="rounded-xl border border-emerald-500/20 bg-[#080D12]/95 overflow-hidden">
              <div className="p-4 border-b border-emerald-500/15 bg-[#05080C] flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-slate-50 truncate">
                      {currentDraft.title}
                    </h2>
                    <span className="text-[11px] font-mono text-emerald-400/80">
                      [{currentDraft.language}]
                    </span>
                    {currentDraft.validationMeta?.status === 'verified' ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 font-mono text-[10px] text-emerald-300">
                        VALIDADA ({currentDraft.validationMeta.attemptsUsed}/6)
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-slate-800/80 border border-slate-700 font-mono text-[10px] text-slate-400">
                        NÃO_VALIDADA
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-mono text-slate-400 truncate mt-0.5">
                    {currentDraft.scriptPath}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditorMode('runner')}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-medium border whitespace-nowrap ${
                      editorMode === 'runner'
                        ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#080D12] border-emerald-500/20 text-slate-300 hover:border-emerald-400/40'
                    }`}
                  >
                    Executar
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorMode('edit')}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-medium border whitespace-nowrap ${
                      editorMode === 'edit'
                        ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#080D12] border-emerald-500/20 text-slate-300 hover:border-emerald-400/40'
                    }`}
                  >
                    Editar Código
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenInCodeStudio((prev) => ({
                        ...prev,
                        filePath: currentDraft.scriptPath,
                        language: currentDraft.language,
                        projectGoal: currentDraft.description,
                        content: currentDraft.code,
                      }));
                      onNavigateTab('code');
                    }}
                    className="min-h-[40px] px-3 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/40 text-xs text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>Estúdio</span>
                  </button>
                </div>
              </div>

              {editorMode === 'runner' ? (
                <div className="p-4 space-y-4">
                  <p className="text-xs text-slate-300 leading-relaxed">{currentDraft.description}</p>

                  {/* Dependencies & Install Bar */}
                  {currentDraft.dependencies.length > 0 && (
                    <div className="p-3 rounded-lg bg-[#05080C] border border-emerald-500/20 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs text-slate-300 flex items-center gap-2">
                        <Package className="w-4 h-4 text-emerald-400/70 shrink-0" />
                        <span>
                          Dependências:{' '}
                          <code className="font-mono text-emerald-300">
                            {currentDraft.dependencies.join(', ')}
                          </code>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleInstallDeps(currentDraft.dependencies)}
                        disabled={!hostStatus.online || installingDeps}
                        className="min-h-[36px] px-3 rounded-lg border border-emerald-500/25 bg-[#080D12] hover:border-emerald-400/50 disabled:opacity-50 text-xs text-emerald-200 font-medium whitespace-nowrap"
                      >
                        {installingDeps ? 'Instalando...' : 'Instalar via pkg'}
                      </button>
                    </div>
                  )}

                  {/* Argument Input + Execute Button */}
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      value={runArgs}
                      onChange={(e) => setRunArgs(e.target.value)}
                      placeholder="Argumento / Alvo opcional (ex: 192.168.1.0/24 ou dominio.com)"
                      className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-lg bg-[#05080C] border border-emerald-500/25 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                    />
                    <button
                      type="button"
                      onClick={() => handleRunSkill()}
                      disabled={!hostStatus.online || runningSkill}
                      className="min-h-[44px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                    >
                      {runningSkill ? (
                        <RefreshCw className="w-4 h-4 animate-spin" />
                      ) : (
                        <Play className="w-4 h-4" />
                      )}
                      <span>{runningSkill ? 'Executando...' : 'Executar Skill'}</span>
                    </button>
                  </div>

                  {/* Output Console */}
                  <div className="rounded-lg border border-emerald-500/20 bg-[#05080C] overflow-hidden">
                    <div className="px-3.5 py-2 border-b border-emerald-500/15 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="font-mono truncate">{currentDraft.commandTemplate}</span>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleRunStagedSelfHeal()}
                          disabled={stagedRunning || batchAuditing}
                          className={`px-2.5 py-1 rounded border text-[11px] font-mono font-medium flex items-center gap-1 disabled:opacity-50 ${
                            hasSkillError
                              ? 'border-amber-500/50 bg-amber-500/20 hover:bg-amber-500/30 text-amber-100'
                              : 'border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-200'
                          }`}
                          title="Executa o pipeline completo: Validar → Testar Sandbox (até 3 tentativas locais + 3 Web/Fóruns) → Salvar só se passar"
                        >
                          <Wrench className={`w-3 h-3 ${stagedRunning ? 'animate-spin' : ''}`} />
                          <span>
                            {stagedRunning
                              ? 'Curando em Sandbox (6x)...'
                              : hasSkillError
                                ? 'Auto-Curar em Sandbox (6x)'
                                : 'Validar & Testar Sandbox'}
                          </span>
                        </button>
                        {hasSkillError && (
                          <button
                            type="button"
                            onClick={() => void handleAnalyzeSelfHeal()}
                            disabled={analyzingHeal || stagedRunning}
                            className="px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] text-amber-200 font-medium"
                          >
                            {analyzingHeal ? 'Diagnosticando...' : 'Proposta Manual'}
                          </button>
                        )}
                        {currentDraft.lastRunAt && (
                          <span>
                            Última execução: {new Date(currentDraft.lastRunAt).toLocaleTimeString('pt-BR')}
                          </span>
                        )}
                      </div>
                    </div>
                    <pre className="p-3.5 font-mono text-xs text-slate-200 whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                      {currentDraft.lastRunOutput ||
                        (hostStatus.online
                          ? 'Clique em "Executar Skill" ou peça à IA abaixo para rodar esta skill no celular hospedeiro.'
                          : 'Conecte o celular hospedeiro na aba Hospedeiro para executar.')}
                    </pre>
                  </div>

                  {/* A30SelfHealingEngine Proposal Review Panel */}
                  {healingProposal && healingProposal.skillName === currentDraft.name && (
                    <div className="rounded-lg border border-amber-500/40 bg-[#05080C] p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                          <Wrench className="w-4 h-4" />
                          <span>
                            A30SelfHealingEngine · Proposta de Patch (EXIT{' '}
                            {healingProposal.exitCode ?? 'erro'} · confiança {healingProposal.confidence})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setHealingProposal(null);
                            setHealingCodeDraft('');
                          }}
                          className="text-[11px] text-slate-400 hover:text-slate-200"
                        >
                          Descartar
                        </button>
                      </div>

                      <div className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
                        {healingProposal.diagnosis}
                      </div>

                      <div className="text-[11px] font-mono text-emerald-300">
                        {healingProposal.diffSummary}
                        {healingProposal.dependenciesToInstall.length > 0
                          ? ` · Deps: ${healingProposal.dependenciesToInstall.join(', ')}`
                          : ''}
                      </div>

                      {healingProposal.webFindings.length > 0 && (
                        <div className="text-[11px] text-slate-400 space-y-1">
                          <div className="font-medium text-slate-300">Fontes Web consultadas:</div>
                          <ul className="space-y-0.5 list-disc list-inside">
                            {healingProposal.webFindings.slice(0, 3).map((wf, idx) => (
                              <li key={`${wf.url}-${idx}`} className="truncate">
                                <span className="text-slate-300">[{wf.source || 'Web'}]</span> {wf.title}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div className="space-y-1">
                        <div className="text-[11px] text-slate-400">
                          Código proposto para revisão (edite antes de aplicar se desejar):
                        </div>
                        <textarea
                          rows={8}
                          value={healingCodeDraft}
                          onChange={(e) => setHealingCodeDraft(e.target.value)}
                          spellCheck={false}
                          className="w-full p-2.5 rounded-lg bg-[#080D12] border border-emerald-500/20 font-mono text-[11px] text-slate-100 focus:outline-none focus:border-emerald-400"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleApplySelfHealPatch(true)}
                          disabled={applyingPatch}
                          className="min-h-[38px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold"
                        >
                          {applyingPatch ? 'Aplicando & Testando...' : 'Aplicar Patch & Re-executar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleApplySelfHealPatch(false)}
                          disabled={applyingPatch}
                          className="min-h-[38px] px-3 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/40 disabled:opacity-50 text-xs text-slate-200"
                        >
                          Apenas Aplicar Patch
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleSendChat(
                              `Revise esta proposta do A30SelfHealingEngine para "${currentDraft.name}", ajuste se precisar, aplique via criar_ou_atualizar_skill e execute com executar_skill para confirmar que resolveu:\n\nDiagnóstico: ${healingProposal.diagnosis}\nStderr: ${healingProposal.stderrExcerpt.slice(0, 1000)}\nCódigo proposto:\n${(healingCodeDraft || healingProposal.proposedCode).slice(0, 5000)}`
                            )
                          }
                          disabled={chatStreaming || !hasNvidiaKey}
                          className="min-h-[38px] px-3 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-50 text-xs text-amber-200"
                        >
                          Enviar p/ IA Revisar & Aplicar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={currentDraft.title}
                      onChange={(e) => setDraft({ ...currentDraft, title: e.target.value })}
                      placeholder="Título da Skill"
                      className="w-full min-w-0 min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                    <input
                      type="text"
                      value={currentDraft.name}
                      onChange={(e) => setDraft({ ...currentDraft, name: e.target.value })}
                      placeholder="identificador_snake_case"
                      className="w-full min-w-0 min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                    <select
                      value={currentDraft.language}
                      onChange={(e) =>
                        setDraft({
                          ...currentDraft,
                          language: e.target.value as A30Skill['language'],
                        })
                      }
                      className="w-full min-w-0 min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    >
                      <option value="bash">Bash</option>
                      <option value="python">Python</option>
                      <option value="typescript">TypeScript</option>
                      <option value="javascript">JavaScript</option>
                      <option value="go">Go</option>
                      <option value="sql">SQL</option>
                    </select>
                    <input
                      type="text"
                      value={currentDraft.dependencies.join(', ')}
                      onChange={(e) =>
                        setDraft({
                          ...currentDraft,
                          dependencies: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="Dependências (ex: nmap, python3)"
                      className="w-full min-w-0 min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                  </div>

                  <input
                    type="text"
                    value={currentDraft.description}
                    onChange={(e) => setDraft({ ...currentDraft, description: e.target.value })}
                    placeholder="Descrição (explica para a IA quando escolher esta skill)"
                    className="w-full min-w-0 min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={currentDraft.commandTemplate}
                      onChange={(e) =>
                        setDraft({ ...currentDraft, commandTemplate: e.target.value })
                      }
                      placeholder='Comando (ex: bash "$HOME/agente_a30/skills/x.sh" {{args}})'
                      className="w-full min-w-0 min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                    <label className="w-full min-w-0 min-h-[40px] px-3 rounded-lg bg-[#05080C] border border-emerald-500/20 flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={currentDraft.requiresRoot}
                        onChange={(e) =>
                          setDraft({ ...currentDraft, requiresRoot: e.target.checked })
                        }
                      />
                      <span>Executar como Root (su)</span>
                    </label>
                  </div>

                  <textarea
                    rows={11}
                    value={currentDraft.code}
                    onChange={(e) => setDraft({ ...currentDraft, code: e.target.value })}
                    spellCheck={false}
                    className="w-full p-3 rounded-lg bg-[#05080C] border border-emerald-500/20 font-mono text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                  />

                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => void handleRunStagedSelfHeal()}
                      disabled={stagedRunning || savingSkill || batchAuditing}
                      className="min-h-[42px] px-4 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 text-amber-100 text-xs font-mono font-semibold flex items-center gap-2"
                    >
                      <Wrench className={`w-4 h-4 ${stagedRunning ? 'animate-spin' : ''}`} />
                      <span>
                        {stagedRunning ? 'Curando em Sandbox (6x)...' : 'Auto-Curar (6x) & Salvar'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveDraft}
                      disabled={savingSkill || stagedRunning}
                      className="min-h-[42px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
                    >
                      <Save className="w-4 h-4" />
                      <span>
                        {savingSkill ? 'Validando em Sandbox...' : 'Validar, Testar & Salvar'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Staged 2-Phase 6-Attempt Pipeline Monitor (Validar -> Testar Sandbox -> Salvar) */}
              {(stagedRunning ||
                (stagedResult &&
                  (stagedResult.skillName === currentDraft.name ||
                    stagedResult.skillName === currentDraft.title ||
                    !stagedResult.approved))) && (
                <div className="mx-4 mb-4 rounded-lg border border-emerald-500/25 bg-[#05080C] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-mono font-semibold">
                      {stagedRunning ? (
                        <RefreshCw className="w-4 h-4 text-emerald-400 animate-spin" />
                      ) : stagedResult?.approved ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-400" />
                      )}
                      <span className="text-slate-100">
                        PIPELINE_SANDBOX // VALIDAR → TESTAR → SALVAR
                      </span>
                    </div>
                    {!stagedRunning && stagedResult && (
                      <button
                        type="button"
                        onClick={() => setStagedResult(null)}
                        className="text-[11px] font-mono text-slate-400 hover:text-slate-200"
                      >
                        Ocultar Monitor
                      </button>
                    )}
                  </div>

                  {stagedProgressLines.length > 0 && (
                    <div className="p-2.5 rounded bg-[#080D12] border border-emerald-500/15 font-mono text-[11px] text-slate-300 space-y-1 max-h-36 overflow-y-auto">
                      {stagedProgressLines.map((ev, idx) => (
                        <div key={`${ev.ts}-${idx}`} className="break-words">
                          <span
                            className={
                              ev.phase === 'web_research' ? 'text-amber-300' : 'text-emerald-400'
                            }
                          >
                            [{ev.attempt}/{ev.maxAttempts} ·{' '}
                            {ev.phase === 'web_research' ? 'WEB+FÓRUNS' : 'LOCAL'}]
                          </span>{' '}
                          {ev.message}
                        </div>
                      ))}
                    </div>
                  )}

                  {stagedResult && (
                    <div className="space-y-2.5">
                      <div
                        className={`p-2.5 rounded border text-xs font-mono ${
                          stagedResult.approved
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                            : 'bg-red-500/10 border-red-500/35 text-red-200'
                        }`}
                      >
                        <div className="font-semibold">
                          {stagedResult.approved
                            ? `APROVADA & PROMOVIDA (${stagedResult.validationResult.attemptsUsed}/${stagedResult.validationResult.maxAttempts} · ${stagedResult.validationResult.verifiedScope})`
                            : `SALVAMENTO BLOQUEADO (${stagedResult.validationResult.attemptsUsed}/${stagedResult.validationResult.maxAttempts} tentativas · código oficial preservado)`}
                        </div>
                        <div className="text-[11px] mt-1 text-slate-200 font-sans">
                          {stagedResult.validationResult.finalDiagnosis}
                        </div>
                        {stagedResult.validationResult.checksSummary.length > 0 && (
                          <div className="text-[10px] mt-1.5 text-slate-300">
                            Checks: {stagedResult.validationResult.checksSummary.join(' | ')}
                          </div>
                        )}
                      </div>

                      {/* Expandable Attempt Journal (Full stdout/stderr/exit/web logs) */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-mono text-slate-400">
                          DIÁRIO DE TENTATIVAS & LOGS COMPLETOS (
                          {stagedResult.validationResult.attempts.length}):
                        </div>
                        {stagedResult.validationResult.attempts.map((att) => {
                          const isOpen = Boolean(expandedAttempts[att.attempt]);
                          return (
                            <div
                              key={att.attempt}
                              className="rounded border border-emerald-500/20 bg-[#080D12] text-[11px]"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedAttempts((p) => ({
                                    ...p,
                                    [att.attempt]: !p[att.attempt],
                                  }))
                                }
                                className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left"
                              >
                                <span className="font-mono flex items-center gap-2 truncate">
                                  <span
                                    className={
                                      att.passed ? 'text-emerald-400' : 'text-amber-300'
                                    }
                                  >
                                    #{att.attempt} [{att.phase === 'web_research' ? 'WEB/FÓRUNS' : 'LOCAL'}]
                                  </span>
                                  <span className="text-slate-200 truncate">
                                    {att.changeSummary}
                                  </span>
                                </span>
                                <span className="font-mono shrink-0 flex items-center gap-1.5 text-slate-400">
                                  <span
                                    className={
                                      att.passed ? 'text-emerald-300' : 'text-red-300'
                                    }
                                  >
                                    {att.passed ? 'PASSOU' : `EXIT ${att.exitCode ?? 'ERR'}`}
                                  </span>
                                  {isOpen ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </span>
                              </button>
                              {isOpen && (
                                <div className="p-2.5 border-t border-emerald-500/15 space-y-2 font-mono text-[10px] text-slate-300">
                                  {att.webQueriesUsed.length > 0 && (
                                    <div className="text-amber-200">
                                      Web/Fóruns buscados: {att.webQueriesUsed.join(' · ')}
                                    </div>
                                  )}
                                  {att.webSources.length > 0 && (
                                    <div className="text-slate-400 truncate">
                                      Fontes: {att.webSources.slice(0, 3).join(' | ')}
                                    </div>
                                  )}
                                  {att.stdoutExcerpt && (
                                    <div>
                                      <div className="text-emerald-400 mb-0.5">[STDOUT]</div>
                                      <pre className="p-2 rounded bg-[#05080C] whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                                        {att.stdoutExcerpt}
                                      </pre>
                                    </div>
                                  )}
                                  {att.stderrExcerpt && (
                                    <div>
                                      <div className="text-red-300 mb-0.5">[STDERR / FALHA]</div>
                                      <pre className="p-2 rounded bg-[#05080C] whitespace-pre-wrap break-words max-h-32 overflow-y-auto text-red-200">
                                        {att.stderrExcerpt}
                                      </pre>
                                    </div>
                                  )}
                                  {att.logsSummary && (
                                    <div>
                                      <div className="text-slate-400 mb-0.5">[LOGS HOSPEDEIRO]</div>
                                      <pre className="p-2 rounded bg-[#05080C] whitespace-pre-wrap break-words max-h-24 overflow-y-auto text-slate-400">
                                        {att.logsSummary}
                                      </pre>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          ) : null}

          {/* Co-Pilot NVIDIA AI Chat inside Skills Tab */}
          <section
            onDragOver={(e) => {
              e.preventDefault();
              if (!isDragging) setIsDragging(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setIsDragging(false);
              }
            }}
            onDrop={handleDrop}
            className={`rounded-xl border bg-[#080D12]/95 flex flex-col min-w-0 max-w-full overflow-hidden transition-colors ${
              isDragging ? 'border-emerald-400/70 ring-1 ring-emerald-400/40' : 'border-emerald-500/20'
            }`}
          >
            <div className="p-3.5 border-b border-emerald-500/15 bg-[#05080C] rounded-t-xl space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Bot className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-xs sm:text-sm font-mono font-semibold text-emerald-100">
                    SKILLS_OPS // IA NVIDIA
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <VoiceToggleButton
                    voiceEnabled={voice.voiceEnabled}
                    onToggle={voice.toggleVoiceEnabled}
                    compact
                  />
                  {currentDraft && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          handleSendChat(
                            `Execute o protocolo AUTO-CURA SUPREMO na skill "${currentDraft.name}": inspecione o código-fonte, a última saída/erro e ~/servidor_a30.log se necessário, pesquise soluções na web e em fóruns (StackOverflow, GitHub Issues, Reddit), corrija o código e dependências via criar_ou_atualizar_skill e execute um teste real com executar_skill até funcionar perfeitamente.`
                          )
                        }
                        disabled={chatStreaming || !hasNvidiaKey}
                        className={`px-2.5 py-1 rounded-md border font-mono text-[11px] font-medium flex items-center gap-1 transition-colors ${
                          hasSkillError
                            ? 'border-amber-500/50 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200'
                            : 'border-emerald-500/35 bg-[#080D12] hover:border-emerald-400 text-emerald-300'
                        }`}
                      >
                        <Wrench className="w-3 h-3" />
                        <span>Auto-Cura</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleSendChat(
                            `Execute a skill "${currentDraft.name}" no hospedeiro${runArgs.trim() ? ` com os argumentos: ${runArgs.trim()}` : ''}, verifique se falta alguma ferramenta (pesquisando/instalando se precisar) e valide o resultado.`
                          )
                        }
                        disabled={chatStreaming || !hasNvidiaKey}
                        className="px-2.5 py-1 rounded-md border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/50 font-mono text-[11px] text-emerald-300"
                      >
                        Rodar c/ IA
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleSendChat(
                            'Analise a saída e o código desta skill e sugira ou crie novas skills complementares se necessário.'
                          )
                        }
                        disabled={chatStreaming || !hasNvidiaKey}
                        className="px-2.5 py-1 rounded-md border border-emerald-500/20 bg-[#080D12] hover:border-emerald-400/40 font-mono text-[11px] text-slate-300"
                      >
                        Expandir
                      </button>
                    </>
                  )}
                </div>
              </div>
              {currentDraft && (
                <div className="text-[11px] text-slate-400 font-mono truncate">
                  CTX: {currentDraft.name} · {currentDraft.code.length}B · runner + output
                  {hasSkillError ? ' · ERR_DETECTED' : ''}
                </div>
              )}
            </div>

            <div className="p-3.5 space-y-3 max-h-72 overflow-y-auto">
              {chatMessages.length === 0 ? (
                <p className="text-xs text-slate-400 leading-relaxed">
                  Peça à IA para escolher e rodar uma skill, pesquisar ferramentas na internet (como{' '}
                  <code className="text-emerald-300">nmap</code>, <code className="text-emerald-300">masscan</code>,{' '}
                  <code className="text-emerald-300">sqlite3</code>) ou use <span className="font-mono text-emerald-300">&gt;_ Sugestões</span> acima da barra.
                </p>
              ) : (
                chatMessages.map((msg) => {
                  const timeStr = new Date(msg.timestamp).toLocaleTimeString('pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  return (
                    <div
                      key={msg.id}
                      className={`rounded-lg px-3 py-2.5 text-xs leading-relaxed border-l-2 ${
                        msg.role === 'user'
                          ? 'bg-emerald-500/10 border border-emerald-500/25 border-l-emerald-400 text-emerald-50 ml-4'
                          : 'bg-[#05080C]/90 border border-emerald-500/15 border-l-emerald-500/50 text-slate-200 mr-2'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5 font-mono text-[10px]">
                        <span className={msg.role === 'user' ? 'text-emerald-300' : 'text-slate-400'}>
                          {msg.role === 'user'
                            ? `VOCÊ // ${timeStr}`
                            : `A30_SKILLS // ${(msg.model || 'NIM').split('/').pop()} · ${timeStr}`}
                        </span>
                        {msg.role === 'assistant' && msg.cacheHit && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[9px] text-emerald-300">
                            CACHE
                          </span>
                        )}
                      </div>
                      {msg.role === 'assistant' && msg.toolSteps && msg.toolSteps.length > 0 && (
                        <div className="mb-2 space-y-1.5">
                          {msg.toolSteps.map((step) => {
                            const open = Boolean(expandedTools[step.id]);
                            return (
                              <div
                                key={step.id}
                                className="rounded-md border border-emerald-500/20 bg-[#080D12] text-[11px]"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedTools((p) => ({ ...p, [step.id]: !p[step.id] }))
                                  }
                                  className="w-full px-2.5 py-1.5 flex items-center justify-between text-emerald-200"
                                >
                                  <span className="flex items-center gap-1.5 font-mono">
                                    <Wrench className="w-3 h-3 text-emerald-400" />
                                    [EXEC] {step.name}
                                  </span>
                                  {open ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                {open && (
                                  <pre className="p-2 border-t border-emerald-500/15 font-mono text-[10px] text-slate-300 whitespace-pre-wrap break-words max-h-36 overflow-y-auto">
                                    {step.output || JSON.stringify(step.args)}
                                  </pre>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      <MessageAttachmentsList attachments={msg.attachments} />
                      <div className="whitespace-pre-wrap break-words">
                        {msg.role === 'assistant'
                          ? extractNextStepSuggestions(msg.content).cleanText
                          : msg.content}
                      </div>
                      {msg.role === 'assistant' && Boolean(msg.content) && (
                        <div className="mt-2 flex items-center justify-end gap-2">
                          <SpeakMessageButton
                            isSpeaking={voice.speakingId === msg.id}
                            onClick={() =>
                              voice.speakMessage(
                                msg.id,
                                extractNextStepSuggestions(msg.content).cleanText
                              )
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendChat();
              }}
              className="p-3 border-t border-emerald-500/15 bg-[#05080C] rounded-b-xl space-y-2"
            >
              {chatStreaming && chatPhase && (
                <div className="text-[11px] font-mono text-emerald-400 px-1">
                  {chatPhase}
                </div>
              )}
              <VoiceStatusStrip
                isRecording={voice.isRecording}
                isTranscribing={voice.isTranscribing}
                liveTranscript={voice.liveTranscript}
                voiceError={voice.voiceError}
                onDismissError={voice.clearVoiceError}
              />
              <AttachmentPreviewTray
                attachments={pendingAttachments}
                onRemove={(id) => setPendingAttachments((prev) => prev.filter((a) => a.id !== id))}
                isProcessing={attProcessing}
                errorText={attError}
              />
              <div className="flex items-center justify-between gap-2">
                <DynamicNextStepsBar
                  placement="top"
                  align="left"
                  contextLabel={currentDraft?.name || 'Skills & Tools'}
                  suggestions={dynamicSkillNextSteps}
                  disabled={chatStreaming || !hasNvidiaKey}
                  onSelectPrompt={(p) => void handleSendChat(p)}
                />
                <span className="font-mono text-[10px] text-emerald-400/70 hidden sm:inline truncate">
                  {currentDraft ? `skill://${currentDraft.name}` : 'skills://console'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <AttachFileButton
                  onFilesSelected={(files) => void handleAddFiles(files)}
                  disabled={chatStreaming || !hasNvidiaKey}
                  isProcessing={attProcessing}
                />
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onPaste={handlePaste}
                  placeholder="Pergunte sobre skills, cole print (Ctrl+V) ou anexe um arquivo..."
                  className="flex-1 min-w-0 min-h-[44px] px-3 sm:px-3.5 rounded-lg bg-[#080D12] border border-emerald-500/25 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                />
                <MicSendButton
                  isRecording={voice.isRecording}
                  isTranscribing={voice.isTranscribing}
                  disabled={chatStreaming || !hasNvidiaKey}
                  onClick={() => voice.toggleRecording((spoken) => void handleSendChat(spoken))}
                />
                <button
                  type="submit"
                  aria-label="Enviar"
                  disabled={
                    chatStreaming ||
                    (!chatInput.trim() && pendingAttachments.length === 0) ||
                    !hasNvidiaKey
                  }
                  className="min-h-[44px] min-w-[44px] px-3.5 sm:px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-mono font-semibold flex items-center justify-center gap-1.5 shrink-0 shadow-[0_0_14px_rgba(16,185,129,0.22)] whitespace-nowrap"
                >
                  {chatStreaming ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span className="hidden sm:inline">ENVIAR</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
};
