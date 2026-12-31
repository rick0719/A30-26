/**
 * A30 Intelligence Core
 * Agent registry, scoped execution, contextual memory and immutable-style audit trail.
 * This module is deliberately additive: existing tools and workflows remain the execution adapters.
 */
import { authorizePolicyTool, createPolicyApprovalRequest, decidePolicyApproval, waitForPolicyApproval, type PolicyApprovalRequest } from './policyGate.ts';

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
  context:A30AgentRunContext; toolName:string; args:Record<string,unknown>; allowedToolNames:ReadonlySet<string>;
}):A30ToolAuthorization {
  const {context,toolName,args,allowedToolNames}=input;
  const decision=authorizePolicyTool({toolName,args,allowedToolNames});
  recordAgentAudit(context,'policy-agent',toolName,decision.allowed?'allowed':'denied',decision.reason);
  return decision;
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

export interface A30AgentApprovalRequest extends PolicyApprovalRequest {}
export function createAgentApprovalRequest(context:A30AgentRunContext,toolName:string,args:Record<string,unknown>):A30AgentApprovalRequest {
  const request=createPolicyApprovalRequest({sessionId:context.sessionId,taskId:context.id,agentId:context.primaryAgent,toolName,argsPreview:JSON.stringify(args).slice(0,1200)});
  recordAgentAudit(context,'policy-agent','approval_requested:'+toolName,'allowed','Aguardando aprovação explícita.');
  return request;
}
export function waitForAgentApproval(requestId:string,timeoutMs=120_000):Promise<'approved'|'denied'|'expired'> {
  return waitForPolicyApproval(requestId,timeoutMs).then(status=>status==='approved'||status==='denied'||status==='expired'?status:'denied');
}
export function decideAgentApproval(sessionId:string,requestId:string,decision:'approved'|'denied'):{ok:boolean;request?:A30AgentApprovalRequest;error?:string} {
  return decidePolicyApproval(sessionId,requestId,decision);
}
