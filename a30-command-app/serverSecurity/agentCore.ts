/**
 * A30 Intelligence Core
 * Agent registry, scoped execution, contextual memory and immutable-style audit trail.
 * This module is deliberately additive: existing tools and workflows remain the execution adapters.
 */
import { classifyRequestedOperationText } from './policyGate.ts';

export type A30AgentId =
  | 'intelligence-core'
  | 'ai-agent'
  | 'code-agent'
  | 'host-agent'
  | 'memory-agent'
  | 'network-agent'
  | 'policy-agent';

export type A30AgentScope = 'dashboard' | 'browser' | 'code' | 'skills' | 'connectors' | 'host';

export interface A30AgentDefinition {
  id: A30AgentId;
  name: string;
  purpose: string;
  scopes: readonly A30AgentScope[];
  capabilities: readonly string[];
  delegatesTo: readonly A30AgentId[];
}

export const A30_AGENTS: Readonly<Record<A30AgentId, A30AgentDefinition>> = {
  'intelligence-core': {
    id: 'intelligence-core',
    name: 'A30 Intelligence Core',
    purpose: 'Planejar tarefas, selecionar especialistas, acompanhar execução e consolidar resultados.',
    scopes: ['dashboard'],
    capabilities: ['task-planning', 'agent-routing', 'result-synthesis'],
    delegatesTo: ['ai-agent', 'code-agent', 'host-agent', 'memory-agent', 'network-agent', 'policy-agent'],
  },
  'ai-agent': {
    id: 'ai-agent',
    name: 'AI Agent',
    purpose: 'Análise, raciocínio, interpretação de contexto e síntese.',
    scopes: ['dashboard', 'browser'],
    capabilities: ['reasoning', 'research', 'multimodal-analysis'],
    delegatesTo: ['code-agent', 'memory-agent', 'network-agent', 'policy-agent'],
  },
  'code-agent': {
    id: 'code-agent',
    name: 'Code Agent',
    purpose: 'Leitura, implementação, revisão e validação de código.',
    scopes: ['code', 'skills'],
    capabilities: ['code-read', 'code-write', 'static-analysis', 'test-execution'],
    delegatesTo: ['memory-agent', 'policy-agent'],
  },
  'host-agent': {
    id: 'host-agent',
    name: 'Host Agent',
    purpose: 'Diagnóstico e gerenciamento autorizado do sistema hospedeiro.',
    scopes: ['host'],
    capabilities: ['host-telemetry', 'process-inspection', 'host-maintenance'],
    delegatesTo: ['network-agent', 'memory-agent', 'policy-agent'],
  },
  'memory-agent': {
    id: 'memory-agent',
    name: 'Memory Agent',
    purpose: 'Recuperar e registrar contexto por projeto, sessão e tarefa.',
    scopes: ['dashboard', 'browser', 'code', 'skills', 'connectors', 'host'],
    capabilities: ['context-retrieval', 'episodic-memory', 'project-memory'],
    delegatesTo: ['policy-agent'],
  },
  'network-agent': {
    id: 'network-agent',
    name: 'Network Agent',
    purpose: 'Diagnóstico de conectividade, serviços e configuração de rede.',
    scopes: ['host', 'dashboard'],
    capabilities: ['connectivity-diagnostics', 'service-health', 'network-analysis'],
    delegatesTo: ['host-agent', 'memory-agent', 'policy-agent'],
  },
  'policy-agent': {
    id: 'policy-agent',
    name: 'Policy Agent',
    purpose: 'Avaliar permissões, risco, escopo e registrar decisões de política.',
    scopes: ['dashboard', 'browser', 'code', 'skills', 'connectors', 'host'],
    capabilities: ['authorization', 'risk-assessment', 'audit'],
    delegatesTo: [],
  },
};

const SCOPE_AGENT: Record<A30AgentScope, A30AgentId> = {
  dashboard: 'intelligence-core',
  browser: 'ai-agent',
  code: 'code-agent',
  skills: 'code-agent',
  connectors: 'ai-agent',
  host: 'host-agent',
};

export interface A30AgentAuditEvent {
  id: string;
  at: number;
  sessionId: string;
  taskId: string;
  agentId: A30AgentId;
  action: string;
  outcome: 'allowed' | 'denied' | 'completed' | 'failed';
  reason?: string;
  durationMs?: number;
}

export interface A30AgentMemoryEntry {
  at: number;
  taskId: string;
  agentId: A30AgentId;
  kind: 'task' | 'observation' | 'decision' | 'result';
  content: string;
}

export interface A30AgentRunContext {
  id: string;
  sessionId: string;
  scope: A30AgentScope;
  primaryAgent: A30AgentId;
  startedAt: number;
}

export interface A30ToolAuthorization {
  allowed: boolean;
  requiresApproval: boolean;
  risk: 'low' | 'medium' | 'high' | 'critical';
  reason: string;
}

const auditEvents: A30AgentAuditEvent[] = [];
const memories = new Map<string, A30AgentMemoryEntry[]>();
const MAX_AUDIT_EVENTS = 4000;
const MAX_MEMORY_PER_SESSION = 500;

const HIGH_RISK_TOOLS = new Set([
  'executar_root',
  'executar_comando',
  'executar_async',
  'remover_skill',
  'reverter_arquivo',
  'escrever_arquivo',
  'editar_arquivo_cirurgico',
  'github_deletar_caminho',
  'enviar_whatsapp_direto',
  'enviar_telegram_direto',
  'enviar_email_gmail',
  'iniciar_chamada_whatsapp_root',
  'browser_controle',
  'browser_clicar',
  'browser_digitar',
  'host_process_kill',
]);

const MEDIUM_RISK_TOOLS = new Set([
  'criar_ou_atualizar_skill',
  'executar_skill',
  'gerenciar_agendamentos',
  'configurar_regra_whatsapp_auto',
  'github_escrever_arquivo',
  'github_mover_ou_renomear_caminho',
]);

function makeId(): string {
  return `a30_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createAgentRunContext(sessionId: string, scope: A30AgentScope): A30AgentRunContext {
  const context: A30AgentRunContext = {
    id: makeId(),
    sessionId: sessionId || 'anonymous-session',
    scope,
    primaryAgent: SCOPE_AGENT[scope],
    startedAt: Date.now(),
  };
  rememberAgentEvent(context, context.primaryAgent, 'task', `Tarefa iniciada no escopo ${scope}.`);
  return context;
}

export function getAgentDefinition(agentId: A30AgentId): A30AgentDefinition {
  return A30_AGENTS[agentId];
}

export function getAgentForScope(scope: A30AgentScope): A30AgentDefinition {
  return A30_AGENTS[SCOPE_AGENT[scope]];
}

export function planAgentDelegation(
  scope: A30AgentScope,
  taskText: string,
): { primary: A30AgentId; specialists: A30AgentId[] } {
  const text = String(taskText || '').toLowerCase();
  const specialists: A30AgentId[] = [];
  if (/\b(código|codigo|typescript|javascript|bug|refator|implement|compilar|teste)\b/.test(text)) specialists.push('code-agent');
  if (/\b(windows|processo|serviço|servico|host|powershell|sistema operacional)\b/.test(text)) specialists.push('host-agent');
  if (/\b(rede|dns|porta|conectividade|tcp|http|latência|latencia)\b/.test(text)) specialists.push('network-agent');
  if (/\b(memória|memoria|contexto|histórico|historico|decisão|decisao)\b/.test(text)) specialists.push('memory-agent');
  if (/\b(permissão|permissao|risco|segurança|seguranca|autorização|autorizacao)\b/.test(text)) specialists.push('policy-agent');
  const primary = SCOPE_AGENT[scope];
  return { primary, specialists: [...new Set(specialists)].filter((id) => id !== primary) };
}

export function authorizeAgentTool(input: {
  context: A30AgentRunContext;
  toolName: string;
  args: Record<string, unknown>;
  allowedToolNames: ReadonlySet<string>;
}): A30ToolAuthorization {
  const { context, toolName, args, allowedToolNames } = input;
  if (!allowedToolNames.has(toolName)) {
    const reason = `Ferramenta "${toolName}" não pertence ao conjunto autorizado do escopo "${context.scope}".`;
    recordAgentAudit(context, context.primaryAgent, toolName, 'denied', reason);
    return { allowed: false, requiresApproval: false, risk: 'critical', reason };
  }

  const policy = classifyRequestedOperationText(`${toolName} ${JSON.stringify(args || {})}`);
  if (policy.blocked) {
    recordAgentAudit(context, 'policy-agent', toolName, 'denied', policy.reason);
    return { allowed: false, requiresApproval: false, risk: 'critical', reason: policy.reason };
  }

  const risk = HIGH_RISK_TOOLS.has(toolName)
    ? 'high'
    : MEDIUM_RISK_TOOLS.has(toolName)
      ? 'medium'
      : 'low';

  recordAgentAudit(context, 'policy-agent', toolName, 'allowed', `Escopo validado; risco ${risk}.`);
  return {
    allowed: true,
    requiresApproval: risk === 'high',
    risk,
    reason: risk === 'high'
      ? 'Operação de alto impacto: deve ser submetida ao mecanismo de aprovação antes da execução.'
      : 'Ferramenta autorizada pelo escopo atual.',
  };
}

export function recordAgentAudit(
  context: A30AgentRunContext,
  agentId: A30AgentId,
  action: string,
  outcome: A30AgentAuditEvent['outcome'],
  reason?: string,
  durationMs?: number,
): void {
  auditEvents.push({
    id: makeId(),
    at: Date.now(),
    sessionId: context.sessionId,
    taskId: context.id,
    agentId,
    action,
    outcome,
    reason,
    durationMs,
  });
  if (auditEvents.length > MAX_AUDIT_EVENTS) auditEvents.splice(0, auditEvents.length - MAX_AUDIT_EVENTS);
}

export function rememberAgentEvent(
  context: A30AgentRunContext,
  agentId: A30AgentId,
  kind: A30AgentMemoryEntry['kind'],
  content: string,
): void {
  const entries = memories.get(context.sessionId) || [];
  entries.push({ at: Date.now(), taskId: context.id, agentId, kind, content: String(content).slice(0, 4000) });
  if (entries.length > MAX_MEMORY_PER_SESSION) entries.splice(0, entries.length - MAX_MEMORY_PER_SESSION);
  memories.set(context.sessionId, entries);
}

export function getAgentMemory(sessionId: string, limit = 50): A30AgentMemoryEntry[] {
  return (memories.get(sessionId) || []).slice(-Math.max(1, Math.min(200, limit)));
}

export function getAgentAudit(sessionId: string, limit = 100): A30AgentAuditEvent[] {
  return auditEvents.filter((event) => event.sessionId === sessionId).slice(-Math.max(1, Math.min(500, limit)));
}

export function recordAgentToolResult(
  context: A30AgentRunContext,
  agentId: A30AgentId,
  toolName: string,
  ok: boolean,
  summary: string,
  durationMs: number,
): void {
  recordAgentAudit(context, agentId, toolName, ok ? 'completed' : 'failed', summary.slice(0, 1000), durationMs);
  rememberAgentEvent(context, agentId, 'result', `${toolName}: ${summary}`);
}

export interface A30AgentApprovalRequest {
  id: string;
  sessionId: string;
  taskId: string;
  agentId: A30AgentId;
  toolName: string;
  argsPreview: string;
  createdAt: number;
  expiresAt: number;
  status: 'pending' | 'approved' | 'denied' | 'expired';
}

const approvalRequests = new Map<string, A30AgentApprovalRequest>();
const approvalWaiters = new Map<string, (decision: 'approved' | 'denied' | 'expired') => void>();

export function createAgentApprovalRequest(
  context: A30AgentRunContext,
  toolName: string,
  args: Record<string, unknown>,
): A30AgentApprovalRequest {
  const now = Date.now();
  for (const [existingId, existing] of approvalRequests) {
    if (existing.status !== 'pending' || now > existing.expiresAt) approvalRequests.delete(existingId);
  }
  while (approvalRequests.size >= 1000) {
    const oldestId = approvalRequests.keys().next().value;
    if (!oldestId) break;
    approvalRequests.delete(oldestId);
  }
  const request: A30AgentApprovalRequest = {
    id: makeId(),
    sessionId: context.sessionId,
    taskId: context.id,
    agentId: context.primaryAgent,
    toolName,
    argsPreview: JSON.stringify(args).slice(0, 1200),
    createdAt: Date.now(),
    expiresAt: Date.now() + 120_000,
    status: 'pending',
  };
  approvalRequests.set(request.id, request);
  recordAgentAudit(context, 'policy-agent', `approval_requested:${toolName}`, 'allowed', 'Aguardando aprovação explícita.');
  return request;
}

export function waitForAgentApproval(
  requestId: string,
  timeoutMs = 120_000,
): Promise<'approved' | 'denied' | 'expired'> {
  const request = approvalRequests.get(requestId);
  if (!request || request.status !== 'pending') return Promise.resolve(request?.status === 'approved' ? 'approved' : 'denied');
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      const current = approvalRequests.get(requestId);
      if (current?.status === 'pending') current.status = 'expired';
      approvalWaiters.delete(requestId);
      resolve('expired');
    }, Math.max(1000, Math.min(120_000, timeoutMs)));
    approvalWaiters.set(requestId, (decision) => {
      clearTimeout(timer);
      approvalWaiters.delete(requestId);
      resolve(decision);
    });
  });
}

export function decideAgentApproval(
  sessionId: string,
  requestId: string,
  decision: 'approved' | 'denied',
): { ok: boolean; request?: A30AgentApprovalRequest; error?: string } {
  const request = approvalRequests.get(requestId);
  if (!request) return { ok: false, error: 'Solicitação de aprovação não encontrada.' };
  if (request.sessionId !== sessionId) return { ok: false, error: 'A solicitação pertence a outra sessão.' };
  if (request.status !== 'pending' || Date.now() > request.expiresAt) {
    if (request.status === 'pending') request.status = 'expired';
    return { ok: false, request, error: 'Solicitação expirada ou já decidida.' };
  }
  request.status = decision;
  approvalWaiters.get(requestId)?.(decision);
  return { ok: true, request };
}
