import { createHash } from 'node:crypto';
import { executionCore, type ExecutionTask } from './executionCore.ts';

export type IntelligenceEngine = 'dashboard' | 'code-studio' | 'gambiarra' | 'opencode' | 'system';

export interface IntelligenceTaskContext {
  taskId: string;
  conversationId: string;
  ownerSessionId: string;
}

export interface IntelligenceExecution<T> {
  value: T;
  task: ExecutionTask;
  conversationId: string;
  reused: boolean;
}

export function getIntelligenceConversationId(ownerSessionId: string, source: IntelligenceEngine): string {
  const digest = createHash('sha256').update(ownerSessionId).update('\0').update(source).digest('hex').slice(0, 24);
  return 'a30conv_' + digest;
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error || 'Falha desconhecida.')).slice(0, 4000);
}

/**
 * A30 Intelligence Core is the single task lifecycle boundary shared by the
 * dashboard, Code Studio, Gambiarra and OpenCode adapters. Engines execute work;
 * this core owns task identity, session scoping, persistence and final outcomes.
 */
export class A30IntelligenceCore {
  constructor(private readonly ledger = executionCore) {}

  async beginTask(input: {
    ownerSessionId: string;
    source: IntelligenceEngine;
    prompt: string;
    metadata?: Record<string, unknown>;
  }): Promise<IntelligenceExecution<undefined>> {
    const ownerSessionId = String(input.ownerSessionId || '').trim();
    const prompt = String(input.prompt || '').trim();
    if (!ownerSessionId || !prompt) {
      throw new Error('INTELLIGENCE_INPUT_INVALID: sessão e solicitação são obrigatórias.');
    }
    const started = await this.ledger.startTask({
      ownerSessionId,
      source: input.source,
      prompt,
      conversationId: getIntelligenceConversationId(ownerSessionId, input.source),
      metadata: { engine: input.source, executionMode: 'managed', ...(input.metadata || {}) },
    });
    if (started.reused) {
      throw new Error('INTELLIGENCE_TASK_ALREADY_EXISTS: já existe uma tarefa para esta chave de idempotência.');
    }
    const task = await this.ledger.transitionTask(started.task.id, 'running', {
      metadata: { phase: 'execution-started' },
    });
    return {
      value: undefined,
      task,
      conversationId: started.conversation.id,
      reused: false,
    };
  }

  async completeTask(taskId: string, output: string, source?: string): Promise<ExecutionTask> {
    const normalized = String(output || '').trim();
    if (!normalized) {
      throw new Error('INTELLIGENCE_EMPTY_RESULT: a execução terminou sem resultado verificável.');
    }
    const current = this.ledger.getTask(taskId);
    if (!current) throw new Error('INTELLIGENCE_TASK_NOT_FOUND: tarefa inexistente.');
    if (current.status === 'completed' || current.status === 'failed' || current.status === 'cancelled') {
      return current;
    }
    await this.ledger.completeTask(taskId, normalized, source || current.source);
    const completed = this.ledger.getTask(taskId);
    if (!completed) throw new Error('INTELLIGENCE_TASK_STATE_LOST: tarefa não encontrada após conclusão.');
    return completed;
  }

  async failTask(taskId: string, error: unknown): Promise<ExecutionTask | undefined> {
    const current = this.ledger.getTask(taskId);
    if (!current || current.status === 'completed' || current.status === 'failed' || current.status === 'cancelled') {
      return current;
    }
    return this.ledger.transitionTask(taskId, 'failed', {
      error: errorMessage(error),
      metadata: { phase: 'execution-failed' },
    });
  }

  async startExternal<T>(input: {
    ownerSessionId: string;
    source: IntelligenceEngine;
    prompt: string;
    metadata?: Record<string, unknown>;
    start: (context: IntelligenceTaskContext) => Promise<T>;
    externalIdOf: (value: T) => string;
  }): Promise<IntelligenceExecution<T>> {
    const ownerSessionId = String(input.ownerSessionId || '').trim();
    const prompt = String(input.prompt || '').trim();
    if (!ownerSessionId || !prompt) {
      throw new Error('INTELLIGENCE_INPUT_INVALID: sessão e solicitação são obrigatórias.');
    }

    const started = await this.ledger.startTask({
      ownerSessionId,
      source: input.source,
      prompt,
      conversationId: getIntelligenceConversationId(ownerSessionId, input.source),
      metadata: { engine: input.source, executionMode: 'external', ...(input.metadata || {}) },
    });
    await this.ledger.transitionTask(started.task.id, 'running', {
      metadata: { phase: 'external-starting' },
    });

    try {
      const value = await input.start({
        taskId: started.task.id,
        conversationId: started.conversation.id,
        ownerSessionId,
      });
      const externalId = String(input.externalIdOf(value) || '').trim();
      if (!externalId) throw new Error('INTELLIGENCE_EXTERNAL_ID_MISSING: o motor externo não retornou um identificador de sessão.');
      await this.ledger.updateTaskMetadata(started.task.id, {
        externalSessionId: externalId,
        phase: 'external-running',
      });
      const task = await this.ledger.transitionTask(started.task.id, 'waiting', {
        metadata: { phase: 'external-running' },
      });
      return { value, task, conversationId: started.conversation.id, reused: false };
    } catch (error) {
      const current = this.ledger.getTask(started.task.id);
      if (current && (current.status === 'running' || current.status === 'waiting')) {
        await this.ledger.transitionTask(started.task.id, 'failed', { error: errorMessage(error) });
      }
      throw error;
    }
  }

  findExternalTask(ownerSessionId: string, source: IntelligenceEngine, externalId: string): ExecutionTask | undefined {
    const task = this.ledger.findTaskByMetadata('externalSessionId', externalId, ownerSessionId);
    return task?.source === source ? task : undefined;
  }

  async syncExternalProgress(input: {
    taskId: string;
    done: boolean;
    output?: string;
    error?: string;
    metadata?: Record<string, unknown>;
  }): Promise<ExecutionTask | undefined> {
    const current = this.ledger.getTask(input.taskId);
    if (!current || current.status === 'completed' || current.status === 'failed' || current.status === 'cancelled') {
      return current;
    }
    if (input.done) {
      if (input.error) {
        return this.ledger.transitionTask(current.id, 'failed', {
          error: input.error,
          metadata: { phase: 'external-failed', ...(input.metadata || {}) },
        });
      }
      const output = String(input.output || '').trim();
      if (!output) {
        return this.ledger.transitionTask(current.id, 'failed', {
          error: 'INTELLIGENCE_EMPTY_EXTERNAL_RESULT: a sessão externa terminou sem resultado verificável.',
          metadata: { phase: 'external-empty-result', ...(input.metadata || {}) },
        });
      }
      await this.ledger.updateTaskMetadata(current.id, {
        phase: 'external-completing',
        ...(input.metadata || {}),
      });
      await this.ledger.completeTask(current.id, output, current.source);
      return this.ledger.getTask(current.id);
    }
    if (input.metadata) {
      return this.ledger.updateTaskMetadata(current.id, {
        phase: 'external-running',
        ...input.metadata,
      });
    }
    return current;
  }

  async execute<T>(input: {
    ownerSessionId: string;
    source: IntelligenceEngine;
    prompt: string;
    idempotencyKey?: string;
    metadata?: Record<string, unknown>;
    run: (context: IntelligenceTaskContext) => Promise<T>;
    outputOf: (value: T) => string;
  }): Promise<IntelligenceExecution<T>> {
    const ownerSessionId = String(input.ownerSessionId || '').trim();
    const prompt = String(input.prompt || '').trim();
    if (!ownerSessionId || !prompt) {
      throw new Error('INTELLIGENCE_INPUT_INVALID: sessão e solicitação são obrigatórias.');
    }

    const started = await this.ledger.startTask({
      ownerSessionId,
      source: input.source,
      prompt,
      conversationId: getIntelligenceConversationId(ownerSessionId, input.source),
      idempotencyKey: input.idempotencyKey,
      metadata: { engine: input.source, ...(input.metadata || {}) },
    });

    if (started.reused) {
      if (started.task.status === 'completed') {
        throw new Error('INTELLIGENCE_TASK_ALREADY_COMPLETED: esta solicitação já foi concluída; não execute novamente.');
      }
      if (started.task.status === 'failed') {
        throw new Error('INTELLIGENCE_TASK_PREVIOUSLY_FAILED: ' + (started.task.error || 'a tentativa anterior falhou.'));
      }
      throw new Error('INTELLIGENCE_TASK_IN_PROGRESS: esta solicitação já está em execução.');
    }

    await this.ledger.transitionTask(started.task.id, 'running', {
      metadata: { engine: input.source, phase: 'execution-started' },
    });

    try {
      const value = await input.run({
        taskId: started.task.id,
        conversationId: started.conversation.id,
        ownerSessionId,
      });
      const output = String(input.outputOf(value) || '').trim();
      if (!output) {
        throw new Error('INTELLIGENCE_EMPTY_RESULT: o motor concluiu sem produzir um resultado verificável.');
      }
      await this.ledger.completeTask(started.task.id, output, input.source);
      const task = this.ledger.getTask(started.task.id);
      if (!task) throw new Error('INTELLIGENCE_TASK_STATE_LOST: tarefa não encontrada após conclusão.');
      return { value, task, conversationId: started.conversation.id, reused: false };
    } catch (error) {
      const current = this.ledger.getTask(started.task.id);
      if (current && (current.status === 'running' || current.status === 'waiting')) {
        await this.ledger.transitionTask(started.task.id, 'failed', { error: errorMessage(error) });
      }
      throw error;
    }
  }
}

export const a30IntelligenceCore = new A30IntelligenceCore();
