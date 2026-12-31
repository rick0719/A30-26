import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ExecutionCore } from '../server/modules/executionCore.ts';
import { A30IntelligenceCore, getIntelligenceConversationId } from '../server/modules/intelligenceCore.ts';

function isolatedCore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-intelligence-core-'));
  const stateFile = path.join(dir, 'execution.json');
  const execution = new ExecutionCore(stateFile);
  const coordinator = new A30IntelligenceCore(execution);
  return { dir, execution, coordinator, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('begins and completes a dashboard turn in the canonical conversation ledger', async () => {
  const ctx = isolatedCore();
  try {
    const started = await ctx.coordinator.beginTask({
      ownerSessionId: 'dashboard-session',
      source: 'dashboard',
      prompt: 'Olá, A30',
      metadata: { model: 'test-model' },
    });
    assert.equal(started.task.status, 'running');
    const completed = await ctx.coordinator.completeTask(started.task.id, 'Olá! Como posso ajudar?', 'dashboard');
    assert.equal(completed.status, 'completed');
    const conversation = ctx.execution.getConversation(started.conversationId);
    assert.equal(conversation?.messages.length, 2);
    assert.equal(conversation?.messages[0].content, 'Olá, A30');
    assert.equal(conversation?.messages[1].content, 'Olá! Como posso ajudar?');
    assert.equal(conversation?.tasks[0].metadata.model, 'test-model');
  } finally { ctx.cleanup(); }
});

test('fails a dashboard turn without writing a successful assistant message', async () => {
  const ctx = isolatedCore();
  try {
    const started = await ctx.coordinator.beginTask({
      ownerSessionId: 'dashboard-session',
      source: 'dashboard',
      prompt: 'Verifique o servidor',
    });
    const failed = await ctx.coordinator.failTask(started.task.id, new Error('Provider indisponível'));
    assert.equal(failed?.status, 'failed');
    assert.match(failed?.error || '', /Provider indisponível/);
    assert.equal(ctx.execution.getConversation(started.conversationId)?.messages.length, 1);
  } finally { ctx.cleanup(); }
});

test('coordinates one task lifecycle and persists the validated engine result', async () => {
  const ctx = isolatedCore();
  try {
    const result = await ctx.coordinator.execute({
      ownerSessionId: 'session-a',
      source: 'code-studio',
      prompt: 'Corrija o projeto existente',
      run: async ({ taskId }) => ({ taskId, text: 'Build aprovado.' }),
      outputOf: value => value.text,
    });
    assert.equal(result.value.text, 'Build aprovado.');
    assert.equal(result.task.status, 'completed');
    assert.equal(ctx.execution.getConversation(result.conversationId)?.messages.length, 2);
  } finally { ctx.cleanup(); }
});

test('isolates canonical conversations by session and product scope', async () => {
  const ctx = isolatedCore();
  try {
    const a = await ctx.coordinator.execute({
      ownerSessionId: 'session-a', source: 'dashboard', prompt: 'Olá',
      run: async () => 'Resposta A', outputOf: value => value,
    });
    const b = await ctx.coordinator.execute({
      ownerSessionId: 'session-a', source: 'code-studio', prompt: 'Inspecione o workspace',
      run: async () => 'Resposta B', outputOf: value => value,
    });
    const c = await ctx.coordinator.execute({
      ownerSessionId: 'session-b', source: 'dashboard', prompt: 'Olá',
      run: async () => 'Resposta C', outputOf: value => value,
    });
    assert.notEqual(a.conversationId, b.conversationId);
    assert.notEqual(a.conversationId, c.conversationId);
  } finally { ctx.cleanup(); }
});

test('does not run an idempotent request twice', async () => {
  const ctx = isolatedCore();
  try {
    let runs = 0;
    const input = {
      ownerSessionId: 'session-a', source: 'gambiarra' as const,
      prompt: 'Execute uma tarefa', idempotencyKey: 'request-123',
      run: async () => { runs += 1; return 'Concluído.'; },
      outputOf: (value: string) => value,
    };
    await ctx.coordinator.execute(input);
    await assert.rejects(ctx.coordinator.execute(input), /INTELLIGENCE_TASK_ALREADY_COMPLETED/);
    assert.equal(runs, 1);
  } finally { ctx.cleanup(); }
});

test('marks failed engine executions and preserves the error', async () => {
  const ctx = isolatedCore();
  try {
    await assert.rejects(ctx.coordinator.execute({
      ownerSessionId: 'session-a', source: 'opencode', prompt: 'Execute testes',
      run: async () => { throw new Error('Build failed'); },
      outputOf: value => String(value),
    }), /Build failed/);
    const conversationId = getIntelligenceConversationId('session-a', 'opencode');
    const task = ctx.execution.getConversation(conversationId)?.tasks[0];
    assert.equal(task?.status, 'failed');
    assert.match(task?.error || '', /Build failed/);
  } finally { ctx.cleanup(); }
});

test('tracks an external engine from start through polling to one canonical completion', async () => {
  const ctx = isolatedCore();
  try {
    const started = await ctx.coordinator.startExternal({
      ownerSessionId: 'session-a',
      source: 'code-studio',
      prompt: 'Implemente a tarefa no workspace remoto',
      metadata: { agent: 'build' },
      start: async () => ({ sessionId: 'remote-session-42' }),
      externalIdOf: value => value.sessionId,
    });
    assert.equal(started.task.status, 'waiting');
    assert.equal(ctx.coordinator.findExternalTask('session-a', 'code-studio', 'remote-session-42')?.id, started.task.id);
    assert.equal(ctx.coordinator.findExternalTask('session-b', 'code-studio', 'remote-session-42'), undefined);

    await ctx.coordinator.syncExternalProgress({
      taskId: started.task.id, done: false, metadata: { toolStepCount: 2 },
    });
    assert.equal(ctx.execution.getTask(started.task.id)?.status, 'waiting');

    const completed = await ctx.coordinator.syncExternalProgress({
      taskId: started.task.id, done: true, output: 'Projeto atualizado e validado.',
      metadata: { toolStepCount: 4 },
    });
    assert.equal(completed?.status, 'completed');
    assert.equal(ctx.execution.getConversation(started.conversationId)?.messages.length, 2);
    assert.equal(ctx.execution.getConversation(started.conversationId)?.messages[1].content, 'Projeto atualizado e validado.');
  } finally { ctx.cleanup(); }
});

test('marks failed external sessions without recording a successful assistant result', async () => {
  const ctx = isolatedCore();
  try {
    const started = await ctx.coordinator.startExternal({
      ownerSessionId: 'session-a', source: 'code-studio', prompt: 'Execute remotamente',
      start: async () => ({ sessionId: 'remote-session-error' }),
      externalIdOf: value => value.sessionId,
    });
    const failed = await ctx.coordinator.syncExternalProgress({
      taskId: started.task.id, done: true, error: 'Falha no motor remoto.',
    });
    assert.equal(failed?.status, 'failed');
    assert.match(failed?.error || '', /Falha no motor remoto/);
    assert.equal(ctx.execution.getConversation(started.conversationId)?.messages.length, 1);
  } finally { ctx.cleanup(); }
});

test('rejects empty engine output rather than recording a false success', async () => {
  const ctx = isolatedCore();
  try {
    await assert.rejects(ctx.coordinator.execute({
      ownerSessionId: 'session-a', source: 'dashboard', prompt: 'Responda',
      run: async () => '   ', outputOf: value => value,
    }), /INTELLIGENCE_EMPTY_RESULT/);
  } finally { ctx.cleanup(); }
});
