/**
 * A30 DAG Workflow Engine (with Omega-inspired durable runs & human approval gates)
 * Define, valida (deteccao de ciclos + ordenacao topologica), persiste atomicamente,
 * executa fluxos duraveis com checkpoint por passo, retoma apos falha/reinicio e
 * pausa para aprovacao humana antes de acoes criticas.
 */
import path from 'path';
import { readJsonFileSafe, writeJsonFileAtomic } from './atomicStore.ts';
import { eventBus } from './eventBus.ts';
import { tracesStore } from './tracesStore.ts';

export interface WorkflowNode {
  id: string;
  label: string;
  kind: 'prompt' | 'tool' | 'notify' | 'condition' | 'delay' | 'approval';
  config: Record<string, string | number | boolean>;
  dependsOn: string[];
  condition?: string;
  requiresApproval?: boolean;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  nodes: WorkflowNode[];
  updatedAt: number;
}

export interface WorkflowStepResult {
  nodeId: string;
  label: string;
  status: 'ok' | 'skipped' | 'error' | 'awaiting_approval' | 'rejected';
  output: string;
  latencyMs: number;
}

export interface WorkflowRunResult {
  workflowId: string;
  workflowName: string;
  order: string[];
  steps: WorkflowStepResult[];
  status: 'ok' | 'error' | 'awaiting_approval' | 'cancelled';
  durationMs: number;
  finishedAt: number;
  runId?: string;
  pendingNodeId?: string;
}

export interface DurableWorkflowRun {
  runId: string;
  workflowId: string;
  workflowName: string;
  order: string[];
  currentIndex: number;
  status: 'running' | 'awaiting_approval' | 'completed' | 'error' | 'cancelled';
  pendingNodeId?: string;
  pendingNodeLabel?: string;
  approvalNote?: string;
  context: Record<string, string>;
  steps: WorkflowStepResult[];
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
}

const WORKFLOWS_FILE = path.resolve(process.cwd(), '.a30_workflows.json');
const WORKFLOW_RUNS_FILE = path.resolve(process.cwd(), '.a30_workflow_runs.json');
const MAX_STORED_RUNS = 40;

export function validateAndSortDAG(nodes: WorkflowNode[]): { ok: boolean; order: string[]; error?: string } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    for (const dep of n.dependsOn || []) {
      if (!byId.has(dep)) {
        return { ok: false, order: [], error: `No "${n.id}" depende de "${dep}", que nao existe.` };
      }
      if (dep === n.id) {
        return { ok: false, order: [], error: `Auto-ciclo detectado no no "${n.id}".` };
      }
    }
  }

  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const n of nodes) {
    for (const dep of n.dependsOn || []) {
      adj.get(dep)!.push(n.id);
      inDegree.set(n.id, (inDegree.get(n.id) || 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  const order: string[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    order.push(cur);
    for (const nxt of adj.get(cur) || []) {
      const nextDeg = (inDegree.get(nxt) || 0) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) queue.push(nxt);
    }
  }

  if (order.length !== nodes.length) {
    return { ok: false, order: [], error: 'Ciclo detectado no grafo DAG — remova dependencias circulares.' };
  }
  return { ok: true, order };
}

class WorkflowEngine {
  private items: WorkflowDefinition[] = [];
  private runs: DurableWorkflowRun[] = [];

  constructor() {
    this.load();
  }

  private load(): void {
    const rawDefs = readJsonFileSafe<unknown>(WORKFLOWS_FILE, []);
    this.items = Array.isArray(rawDefs) ? (rawDefs as WorkflowDefinition[]) : [];
    const rawRuns = readJsonFileSafe<unknown>(WORKFLOW_RUNS_FILE, []);
    this.runs = Array.isArray(rawRuns) ? (rawRuns as DurableWorkflowRun[]) : [];
  }

  private save(): void {
    try {
      writeJsonFileAtomic(WORKFLOWS_FILE, this.items);
    } catch (err) {
      console.warn('[Workflow] Falha ao salvar definicoes:', err instanceof Error ? err.message : err);
    }
  }

  private saveRuns(): void {
    try {
      if (this.runs.length > MAX_STORED_RUNS) {
        this.runs = this.runs.slice(0, MAX_STORED_RUNS);
      }
      writeJsonFileAtomic(WORKFLOW_RUNS_FILE, this.runs);
    } catch (err) {
      console.warn('[Workflow] Falha ao salvar checkpoints:', err instanceof Error ? err.message : err);
    }
  }

  list(): WorkflowDefinition[] {
    return [...this.items];
  }

  listRuns(limit = 20): DurableWorkflowRun[] {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 20), MAX_STORED_RUNS);
    return this.runs.slice(0, safeLimit).map((r) => ({ ...r, steps: [...r.steps], context: { ...r.context } }));
  }

  getRun(runId: string): DurableWorkflowRun | null {
    const found = this.runs.find((r) => r.runId === runId);
    return found ? { ...found, steps: [...found.steps], context: { ...found.context } } : null;
  }

  getPendingApprovals(): DurableWorkflowRun[] {
    return this.runs
      .filter((r) => r.status === 'awaiting_approval')
      .map((r) => ({ ...r, steps: [...r.steps], context: { ...r.context } }));
  }

  upsert(def: Omit<WorkflowDefinition, 'updatedAt'>): { ok: boolean; workflow?: WorkflowDefinition; error?: string; order?: string[] } {
    const validation = validateAndSortDAG(def.nodes || []);
    if (!validation.ok) return { ok: false, error: validation.error };
    const saved: WorkflowDefinition = { ...def, updatedAt: Date.now() };
    const idx = this.items.findIndex((i) => i.id === saved.id);
    if (idx >= 0) this.items[idx] = saved;
    else this.items.unshift(saved);
    this.save();
    return { ok: true, workflow: saved, order: validation.order };
  }

  remove(id: string): boolean {
    const before = this.items.length;
    this.items = this.items.filter((i) => i.id !== id);
    if (this.items.length !== before) {
      this.save();
      return true;
    }
    return false;
  }

  private async advanceDurableRun(
    run: DurableWorkflowRun,
    def: WorkflowDefinition,
    executor?: (node: WorkflowNode, ctx: Record<string, string>) => Promise<string>,
    approvedNodeId?: string
  ): Promise<WorkflowRunResult> {
    const byId = new Map(def.nodes.map((n) => [n.id, n]));
    let failed = false;

    while (run.currentIndex < run.order.length) {
      const nodeId = run.order[run.currentIndex];
      const node = byId.get(nodeId);
      if (!node) {
        run.currentIndex += 1;
        continue;
      }

      if (node.condition && node.condition.trim()) {
        const needle = node.condition.trim().toLowerCase();
        const combined = Object.values(run.context).join(' ').toLowerCase();
        if (!combined.includes(needle)) {
          run.steps.push({
            nodeId,
            label: node.label,
            status: 'skipped',
            output: `Condicao nao satisfeita: "${node.condition}"`,
            latencyMs: 0,
          });
          run.currentIndex += 1;
          run.updatedAt = Date.now();
          this.saveRuns();
          continue;
        }
      }

      const needsApproval = Boolean(node.requiresApproval || node.kind === 'approval');
      if (needsApproval && approvedNodeId !== nodeId) {
        run.status = 'awaiting_approval';
        run.pendingNodeId = nodeId;
        run.pendingNodeLabel = node.label;
        run.updatedAt = Date.now();
        run.steps.push({
          nodeId,
          label: node.label,
          status: 'awaiting_approval',
          output: `Aguardando aprovacao humana para: ${node.label}`,
          latencyMs: 0,
        });
        this.saveRuns();
        eventBus.emit('workflow.awaiting_approval', 'workflowEngine', {
          runId: run.runId,
          workflowId: def.id,
          nodeId,
          label: node.label,
        });
        return {
          workflowId: def.id,
          workflowName: def.name,
          order: run.order,
          steps: [...run.steps],
          status: 'awaiting_approval',
          durationMs: Math.max(1, Date.now() - run.startedAt),
          finishedAt: Date.now(),
          runId: run.runId,
          pendingNodeId: nodeId,
        };
      }

      const t0 = Date.now();
      try {
        let output = '';
        if (executor) {
          output = await executor(node, run.context);
        } else if (node.kind === 'delay') {
          const ms = Math.min(2000, Math.max(10, Number(node.config.ms || 100)));
          await new Promise((r) => setTimeout(r, ms));
          output = `Aguardou ${ms}ms`;
        } else if (node.kind === 'approval') {
          output = `Aprovacao humana concedida${run.approvalNote ? `: ${run.approvalNote}` : '.'}`;
        } else {
          output = `[${node.kind}] ${node.label} executado com sucesso.`;
        }
        run.context[nodeId] = output;
        const latencyMs = Math.max(1, Date.now() - t0);
        // Replace trailing awaiting_approval placeholder if resuming that exact node
        const lastIdx = run.steps.length - 1;
        if (lastIdx >= 0 && run.steps[lastIdx].nodeId === nodeId && run.steps[lastIdx].status === 'awaiting_approval') {
          run.steps[lastIdx] = { nodeId, label: node.label, status: 'ok', output, latencyMs };
        } else {
          run.steps.push({ nodeId, label: node.label, status: 'ok', output, latencyMs });
        }
        run.pendingNodeId = undefined;
        run.pendingNodeLabel = undefined;
        run.currentIndex += 1;
        run.updatedAt = Date.now();
        this.saveRuns();
        eventBus.emit('workflow.step', 'workflowEngine', { runId: run.runId, workflowId: def.id, nodeId, status: 'ok' });
        tracesStore.record({
          sessionId: `wf_${def.id}`,
          source: 'workflowEngine',
          toolName: `dag:${node.kind}`,
          status: 'ok',
          latencyMs,
          tokensIn: 0,
          tokensOut: 0,
          summary: `${node.label}: ${output.slice(0, 80)}`,
        });
        if (approvedNodeId === nodeId) {
          approvedNodeId = undefined;
        }
      } catch (err) {
        failed = true;
        const msg = err instanceof Error ? err.message : String(err);
        run.steps.push({ nodeId, label: node.label, status: 'error', output: msg, latencyMs: Math.max(1, Date.now() - t0) });
        run.currentIndex += 1;
        run.updatedAt = Date.now();
        this.saveRuns();
      }
    }

    run.status = failed ? 'error' : 'completed';
    run.pendingNodeId = undefined;
    run.pendingNodeLabel = undefined;
    run.finishedAt = Date.now();
    run.updatedAt = run.finishedAt;
    this.saveRuns();

    const result: WorkflowRunResult = {
      workflowId: def.id,
      workflowName: def.name,
      order: run.order,
      steps: [...run.steps],
      status: failed ? 'error' : 'ok',
      durationMs: Math.max(1, run.finishedAt - run.startedAt),
      finishedAt: run.finishedAt,
      runId: run.runId,
    };
    eventBus.emit('workflow.completed', 'workflowEngine', result);
    return result;
  }

  async startDurable(
    workflowId: string,
    context: Record<string, string>,
    executor?: (node: WorkflowNode, ctx: Record<string, string>) => Promise<string>
  ): Promise<WorkflowRunResult | null> {
    const def = this.items.find((i) => i.id === workflowId);
    if (!def) return null;
    const validation = validateAndSortDAG(def.nodes);
    if (!validation.ok) {
      return {
        workflowId: def.id,
        workflowName: def.name,
        order: [],
        steps: [{ nodeId: 'dag', label: 'Validacao', status: 'error', output: validation.error || 'DAG invalido', latencyMs: 0 }],
        status: 'error',
        durationMs: 0,
        finishedAt: Date.now(),
      };
    }

    const now = Date.now();
    const run: DurableWorkflowRun = {
      runId: `wfr_${now}_${Math.random().toString(36).slice(2, 7)}`,
      workflowId: def.id,
      workflowName: def.name,
      order: validation.order,
      currentIndex: 0,
      status: 'running',
      context: { ...context },
      steps: [],
      startedAt: now,
      updatedAt: now,
    };
    this.runs.unshift(run);
    this.saveRuns();
    eventBus.emit('workflow.started', 'workflowEngine', { runId: run.runId, workflowId: def.id, order: validation.order });
    return this.advanceDurableRun(run, def, executor);
  }

  async resumeDurable(
    runId: string,
    executor?: (node: WorkflowNode, ctx: Record<string, string>) => Promise<string>
  ): Promise<WorkflowRunResult | null> {
    const run = this.runs.find((r) => r.runId === runId);
    if (!run) return null;
    const def = this.items.find((i) => i.id === run.workflowId);
    if (!def) return null;
    if (run.status === 'completed' || run.status === 'cancelled') {
      return {
        workflowId: run.workflowId,
        workflowName: run.workflowName,
        order: run.order,
        steps: [...run.steps],
        status: run.status === 'completed' ? 'ok' : 'cancelled',
        durationMs: Math.max(1, (run.finishedAt || Date.now()) - run.startedAt),
        finishedAt: run.finishedAt || Date.now(),
        runId: run.runId,
      };
    }
    if (run.status === 'awaiting_approval') {
      return {
        workflowId: run.workflowId,
        workflowName: run.workflowName,
        order: run.order,
        steps: [...run.steps],
        status: 'awaiting_approval',
        durationMs: Math.max(1, Date.now() - run.startedAt),
        finishedAt: Date.now(),
        runId: run.runId,
        pendingNodeId: run.pendingNodeId,
      };
    }
    run.status = 'running';
    run.updatedAt = Date.now();
    this.saveRuns();
    return this.advanceDurableRun(run, def, executor);
  }

  async decideApproval(
    runId: string,
    decision: 'approve' | 'reject',
    note?: string,
    executor?: (node: WorkflowNode, ctx: Record<string, string>) => Promise<string>
  ): Promise<WorkflowRunResult | null> {
    const run = this.runs.find((r) => r.runId === runId);
    if (!run || run.status !== 'awaiting_approval' || !run.pendingNodeId) return null;
    const def = this.items.find((i) => i.id === run.workflowId);
    if (!def) return null;

    const pendingId = run.pendingNodeId;
    run.approvalNote = note ? String(note).trim().slice(0, 300) : undefined;

    if (decision === 'reject') {
      const lastIdx = run.steps.length - 1;
      const reason = `Rejeitado pelo usuario${run.approvalNote ? `: ${run.approvalNote}` : '.'}`;
      if (lastIdx >= 0 && run.steps[lastIdx].nodeId === pendingId && run.steps[lastIdx].status === 'awaiting_approval') {
        run.steps[lastIdx] = { ...run.steps[lastIdx], status: 'rejected', output: reason };
      } else {
        run.steps.push({ nodeId: pendingId, label: run.pendingNodeLabel || pendingId, status: 'rejected', output: reason, latencyMs: 0 });
      }
      run.status = 'cancelled';
      run.pendingNodeId = undefined;
      run.pendingNodeLabel = undefined;
      run.finishedAt = Date.now();
      run.updatedAt = run.finishedAt;
      this.saveRuns();
      eventBus.emit('workflow.rejected', 'workflowEngine', { runId: run.runId, workflowId: def.id, nodeId: pendingId });
      return {
        workflowId: def.id,
        workflowName: def.name,
        order: run.order,
        steps: [...run.steps],
        status: 'cancelled',
        durationMs: Math.max(1, run.finishedAt - run.startedAt),
        finishedAt: run.finishedAt,
        runId: run.runId,
      };
    }

    run.status = 'running';
    run.updatedAt = Date.now();
    this.saveRuns();
    eventBus.emit('workflow.approved', 'workflowEngine', { runId: run.runId, workflowId: def.id, nodeId: pendingId });
    return this.advanceDurableRun(run, def, executor, pendingId);
  }

  async run(
    workflowId: string,
    context: Record<string, string>,
    executor?: (node: WorkflowNode, ctx: Record<string, string>) => Promise<string>
  ): Promise<WorkflowRunResult | null> {
    return this.startDurable(workflowId, context, executor);
  }
}

export const workflowEngine = new WorkflowEngine();

