import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ExecutionCore } from '../server/modules/executionCore.ts';

function createCore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-execution-core-'));
  const file = path.join(dir, 'state.json');
  return { core: new ExecutionCore(file), file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('creates one conversation, user message and queued task as a single execution record', async () => {
  const ctx = createCore();
  try {
    const started = await ctx.core.startTask({
      ownerSessionId: 'session-a', source: 'dashboard', prompt: 'Crie uma calculadora',
      idempotencyKey: 'request-1',
    });
    assert.equal(started.task.status, 'queued');
    assert.equal(started.message.role, 'user');
    assert.equal(started.conversation.messageIds.length, 1);
    assert.equal(started.reused, false);
    assert.deepEqual(ctx.core.getEvents(started.conversation.id).map(event => event.type), [
      'conversation.created', 'task.queued',
    ]);
  } finally { ctx.cleanup(); }
});

test('deduplicates retries using owner session and idempotency key', async () => {
  const ctx = createCore();
  try {
    const input = { ownerSessionId: 'session-a', source: 'code-studio', prompt: 'Edite app.ts', idempotencyKey: 'same-request' };
    const first = await ctx.core.startTask(input);
    const retry = await ctx.core.startTask({ ...input, prompt: 'payload repetido' });
    assert.equal(retry.reused, true);
    assert.equal(retry.task.id, first.task.id);
    assert.equal(retry.message.id, first.message.id);
    assert.equal(retry.message.content, 'Edite app.ts');
  } finally { ctx.cleanup(); }
});

test('prevents cross-session access to a conversation', async () => {
  const ctx = createCore();
  try {
    const first = await ctx.core.startTask({ ownerSessionId: 'session-a', source: 'dashboard', prompt: 'Olá', conversationId: 'conversation-1' });
    await assert.rejects(
      ctx.core.startTask({ ownerSessionId: 'session-b', source: 'code-studio', prompt: 'Acesso indevido', conversationId: first.conversation.id }),
      /EXECUTION_CONVERSATION_FORBIDDEN/,
    );
  } finally { ctx.cleanup(); }
});

test('enforces task lifecycle and records the final assistant message exactly once', async () => {
  const ctx = createCore();
  try {
    const started = await ctx.core.startTask({ ownerSessionId: 'session-a', source: 'dashboard', prompt: 'Status do servidor' });
    await ctx.core.transitionTask(started.task.id, 'running');
    const output = await ctx.core.completeTask(started.task.id, 'Servidor operacional.');
    assert.equal(output.role, 'assistant');
    assert.equal(ctx.core.getTask(started.task.id)?.status, 'completed');
    assert.equal(ctx.core.getConversation(started.conversation.id)?.messages.length, 2);
    await assert.rejects(ctx.core.transitionTask(started.task.id, 'running'), /EXECUTION_TRANSITION_INVALID/);
  } finally { ctx.cleanup(); }
});

test('persists conversations, task state and ordered events across core restart', async () => {
  const ctx = createCore();
  try {
    const started = await ctx.core.startTask({ ownerSessionId: 'session-a', source: 'opencode', prompt: 'Corrija o build' });
    await ctx.core.transitionTask(started.task.id, 'running');
    await ctx.core.completeTask(started.task.id, 'Build corrigido.');
    const restarted = new ExecutionCore(ctx.file);
    const restored = restarted.getConversation(started.conversation.id);
    assert.equal(restored?.messages.length, 2);
    assert.equal(restored?.tasks[0].status, 'completed');
    assert.deepEqual(restarted.getEvents(started.conversation.id).map(event => event.sequence), [1, 2, 3, 4, 5]);
  } finally { ctx.cleanup(); }
});

test('indexes external sessions by owner and persists lifecycle metadata', async () => {
  const ctx = createCore();
  try {
    const started = await ctx.core.startTask({
      ownerSessionId: 'session-a', source: 'code-studio', prompt: 'Execute remotamente',
      metadata: { externalSessionId: 'remote-session-1' },
    });
    assert.equal(ctx.core.findTaskByMetadata('externalSessionId', 'remote-session-1', 'session-a')?.id, started.task.id);
    assert.equal(ctx.core.findTaskByMetadata('externalSessionId', 'remote-session-1', 'session-b'), undefined);
    await ctx.core.updateTaskMetadata(started.task.id, { phase: 'external-running' });
    const restored = new ExecutionCore(ctx.file);
    assert.equal(restored.getTask(started.task.id)?.metadata.phase, 'external-running');
  } finally { ctx.cleanup(); }
});

test('rejects empty prompts and invalid task transitions', async () => {
  const ctx = createCore();
  try {
    await assert.rejects(ctx.core.startTask({ ownerSessionId: 'session-a', source: 'dashboard', prompt: ' ' }), /EXECUTION_INPUT_INVALID/);
    const started = await ctx.core.startTask({ ownerSessionId: 'session-a', source: 'dashboard', prompt: 'Teste' });
    await assert.rejects(ctx.core.transitionTask(started.task.id, 'completed'), /EXECUTION_TRANSITION_INVALID/);
  } finally { ctx.cleanup(); }
});
