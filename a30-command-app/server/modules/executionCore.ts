import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { readJsonFileSafe, writeJsonFileAtomic } from './atomicStore.ts';

export type ExecutionTaskStatus = 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
export type ExecutionMessageRole = 'system' | 'developer' | 'user' | 'assistant' | 'tool';

export interface ExecutionMessage {
  id: string;
  conversationId: string;
  taskId?: string;
  role: ExecutionMessageRole;
  content: string;
  source: string;
  createdAt: number;
  metadata?: Record<string, unknown>;
}

export interface ExecutionConversation {
  id: string;
  ownerSessionId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageIds: string[];
  metadata: Record<string, unknown>;
}

export interface ExecutionTask {
  id: string;
  conversationId: string;
  ownerSessionId: string;
  source: string;
  status: ExecutionTaskStatus;
  idempotencyKey?: string;
  inputMessageId?: string;
  outputMessageId?: string;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  metadata: Record<string, unknown>;
}

export interface ExecutionEvent {
  id: string;
  sequence: number;
  conversationId: string;
  taskId?: string;
  type: string;
  timestamp: number;
  payload: Record<string, unknown>;
}

interface ExecutionState {
  schemaVersion: 1;
  nextSequence: number;
  conversations: Record<string, ExecutionConversation>;
  messages: Record<string, ExecutionMessage>;
  tasks: Record<string, ExecutionTask>;
  events: ExecutionEvent[];
}

const TERMINAL = new Set<ExecutionTaskStatus>(['completed', 'failed', 'cancelled']);
const TRANSITIONS: Record<ExecutionTaskStatus, ReadonlySet<ExecutionTaskStatus>> = {
  queued: new Set(['running', 'cancelled', 'failed']),
  running: new Set(['waiting', 'completed', 'failed', 'cancelled']),
  waiting: new Set(['running', 'completed', 'failed', 'cancelled']),
  completed: new Set(),
  failed: new Set(),
  cancelled: new Set(),
};

function emptyState(): ExecutionState {
  return { schemaVersion: 1, nextSequence: 1, conversations: {}, messages: {}, tasks: {}, events: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isValidState(value: unknown): value is ExecutionState {
  if (!isRecord(value) || value.schemaVersion !== 1) return false;
  return Number.isSafeInteger(value.nextSequence)
    && isRecord(value.conversations) && isRecord(value.messages)
    && isRecord(value.tasks) && Array.isArray(value.events);
}

export class ExecutionCore {
  private state: ExecutionState;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath = path.resolve(process.cwd(), '.a30_execution_state.json')) {
    const loaded = readJsonFileSafe<unknown>(filePath, null);
    this.state = isValidState(loaded) ? loaded : emptyState();
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(this.state);
    const write = this.writeQueue.then(() => writeJsonFileAtomic(this.filePath, JSON.parse(snapshot)));
    this.writeQueue = write.catch(() => undefined);
    return write;
  }

  private addEvent(conversationId: string, taskId: string | undefined, type: string, payload: Record<string, unknown> = {}): ExecutionEvent {
    const event: ExecutionEvent = {
      id: `exev_${randomUUID()}`,
      sequence: this.state.nextSequence++,
      conversationId,
      ...(taskId ? { taskId } : {}),
      type,
      timestamp: Date.now(),
      payload,
    };
    this.state.events.push(event);
    if (this.state.events.length > 10_000) this.state.events.splice(0, this.state.events.length - 10_000);
    return event;
  }

  async startTask(input: {
    ownerSessionId: string;
    source: string;
    prompt: string;
    conversationId?: string;
    taskId?: string;
    idempotencyKey?: string;
    title?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ conversation: ExecutionConversation; task: ExecutionTask; message: ExecutionMessage; reused: boolean }> {
    const ownerSessionId = String(input.ownerSessionId || '').trim();
    const prompt = String(input.prompt || '').trim();
    if (!ownerSessionId || !prompt) throw new Error('EXECUTION_INPUT_INVALID: sessão e prompt são obrigatórios.');
    if (input.idempotencyKey) {
      const prior = Object.values(this.state.tasks).find(task =>
        task.ownerSessionId === ownerSessionId && task.idempotencyKey === input.idempotencyKey
      );
      if (prior) {
        const conversation = this.state.conversations[prior.conversationId];
        const message = prior.inputMessageId ? this.state.messages[prior.inputMessageId] : undefined;
        if (conversation && message) return { conversation, task: prior, message, reused: true };
      }
    }

    const now = Date.now();
    const conversationId = input.conversationId || `conv_${randomUUID()}`;
    let conversation = this.state.conversations[conversationId];
    if (conversation && conversation.ownerSessionId !== ownerSessionId) {
      throw new Error('EXECUTION_CONVERSATION_FORBIDDEN: conversa pertence a outra sessão.');
    }
    if (!conversation) {
      conversation = {
        id: conversationId, ownerSessionId, title: String(input.title || prompt.slice(0, 80)),
        createdAt: now, updatedAt: now, messageIds: [], metadata: {},
      };
      this.state.conversations[conversationId] = conversation;
      this.addEvent(conversationId, undefined, 'conversation.created', { source: input.source });
    }

    const taskId = input.taskId || `task_${randomUUID()}`;
    if (this.state.tasks[taskId]) throw new Error('EXECUTION_TASK_EXISTS: identificador de tarefa já utilizado.');
    const message: ExecutionMessage = {
      id: `msg_${randomUUID()}`, conversationId, taskId, role: 'user', content: prompt,
      source: input.source, createdAt: now,
    };
    const task: ExecutionTask = {
      id: taskId, conversationId, ownerSessionId, source: input.source, status: 'queued',
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
      inputMessageId: message.id, createdAt: now, updatedAt: now, metadata: input.metadata || {},
    };
    this.state.messages[message.id] = message;
    this.state.tasks[task.id] = task;
    conversation.messageIds.push(message.id);
    conversation.updatedAt = now;
    this.addEvent(conversationId, taskId, 'task.queued', { source: input.source, messageId: message.id });
    await this.persist();
    return { conversation, task, message, reused: false };
  }

  async transitionTask(taskId: string, next: ExecutionTaskStatus, details: { error?: string; metadata?: Record<string, unknown> } = {}): Promise<ExecutionTask> {
    const task = this.state.tasks[taskId];
    if (!task) throw new Error('EXECUTION_TASK_NOT_FOUND: tarefa inexistente.');
    if (task.status === next) return task;
    if (!TRANSITIONS[task.status].has(next)) {
      throw new Error(`EXECUTION_TRANSITION_INVALID: ${task.status} -> ${next}`);
    }
    const now = Date.now();
    task.status = next;
    task.updatedAt = now;
    if (next === 'running' && !task.startedAt) task.startedAt = now;
    if (TERMINAL.has(next)) task.finishedAt = now;
    if (details.error) task.error = details.error.slice(0, 4_000);
    if (details.metadata) task.metadata = { ...task.metadata, ...details.metadata };
    this.addEvent(task.conversationId, task.id, `task.${next}`, {
      ...(details.error ? { error: details.error.slice(0, 500) } : {}),
      ...(details.metadata ? { metadata: details.metadata } : {}),
    });
    await this.persist();
    return task;
  }

  async appendMessage(input: {
    conversationId: string; role: ExecutionMessageRole; content: string; source: string;
    taskId?: string; metadata?: Record<string, unknown>;
  }): Promise<ExecutionMessage> {
    const conversation = this.state.conversations[input.conversationId];
    if (!conversation) throw new Error('EXECUTION_CONVERSATION_NOT_FOUND: conversa inexistente.');
    const content = String(input.content || '');
    if (!content.trim()) throw new Error('EXECUTION_MESSAGE_EMPTY: mensagem vazia.');
    if (input.taskId && !this.state.tasks[input.taskId]) throw new Error('EXECUTION_TASK_NOT_FOUND: tarefa inexistente.');
    const message: ExecutionMessage = {
      id: `msg_${randomUUID()}`, conversationId: input.conversationId,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      role: input.role, content, source: input.source, createdAt: Date.now(),
      ...(input.metadata ? { metadata: input.metadata } : {}),
    };
    this.state.messages[message.id] = message;
    conversation.messageIds.push(message.id);
    conversation.updatedAt = message.createdAt;
    this.addEvent(conversation.id, input.taskId, 'message.appended', { messageId: message.id, role: message.role, source: message.source });
    await this.persist();
    return message;
  }

  async completeTask(taskId: string, output: string, source = 'execution-core'): Promise<ExecutionMessage> {
    const task = this.state.tasks[taskId];
    if (!task) throw new Error('EXECUTION_TASK_NOT_FOUND: tarefa inexistente.');
    if (task.status !== 'running' && task.status !== 'waiting') {
      throw new Error(`EXECUTION_TASK_NOT_RUNNING: não é possível concluir tarefa em estado ${task.status}.`);
    }
    const message = await this.appendMessage({
      conversationId: task.conversationId, taskId, role: 'assistant', content: output, source,
    });
    task.outputMessageId = message.id;
    await this.transitionTask(taskId, 'completed');
    return message;
  }

  getTask(taskId: string): ExecutionTask | undefined {
    const task = this.state.tasks[taskId];
    return task ? structuredClone(task) : undefined;
  }

  findTaskByMetadata(key: string, value: string, ownerSessionId?: string): ExecutionTask | undefined {
    const task = Object.values(this.state.tasks).find(item =>
      (!ownerSessionId || item.ownerSessionId === ownerSessionId)
      && item.metadata[key] === value
    );
    return task ? structuredClone(task) : undefined;
  }

  async updateTaskMetadata(taskId: string, metadata: Record<string, unknown>): Promise<ExecutionTask> {
    const task = this.state.tasks[taskId];
    if (!task) throw new Error('EXECUTION_TASK_NOT_FOUND: tarefa inexistente.');
    task.metadata = { ...task.metadata, ...metadata };
    task.updatedAt = Date.now();
    this.addEvent(task.conversationId, task.id, 'task.metadata_updated', { metadata });
    await this.persist();
    return structuredClone(task);
  }

  getConversation(conversationId: string): { conversation: ExecutionConversation; messages: ExecutionMessage[]; tasks: ExecutionTask[] } | undefined {
    const conversation = this.state.conversations[conversationId];
    if (!conversation) return undefined;
    return {
      conversation: structuredClone(conversation),
      messages: conversation.messageIds.map(id => this.state.messages[id]).filter(Boolean).map(item => structuredClone(item)),
      tasks: Object.values(this.state.tasks).filter(task => task.conversationId === conversationId).map(item => structuredClone(item)),
    };
  }

  getEvents(conversationId: string, afterSequence = 0): ExecutionEvent[] {
    return this.state.events.filter(event => event.conversationId === conversationId && event.sequence > afterSequence).map(event => structuredClone(event));
  }
}

export const executionCore = new ExecutionCore();
