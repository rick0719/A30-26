import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authorizeAgentTool,
  createAgentApprovalRequest,
  createAgentRunContext,
  decideAgentApproval,
  getAgentAudit,
  getAgentMemory,
  recordAgentToolResult,
  waitForAgentApproval,
} from '../serverSecurity/agentCore.ts';

test('blocks tools outside the active scope', () => {
  const context = createAgentRunContext('session-scope-test', 'code');
  const result = authorizeAgentTool({
    context,
    toolName: 'enviar_email_gmail',
    args: {},
    allowedToolNames: new Set(['ler_arquivo']),
  });
  assert.equal(result.allowed, false);
  assert.match(result.reason, /não pertence ao conjunto autorizado/i);
});

test('classifies privileged operations as approval-required', () => {
  const context = createAgentRunContext('session-approval-test', 'host');
  const result = authorizeAgentTool({
    context,
    toolName: 'executar_root',
    args: { command: 'Get-Process' },
    allowedToolNames: new Set(['executar_root']),
  });
  assert.equal(result.allowed, true);
  assert.equal(result.requiresApproval, true);
  assert.equal(result.risk, 'high');
});

test('approval is bound to its originating session', async () => {
  const context = createAgentRunContext('session-owner', 'host');
  const request = createAgentApprovalRequest(context, 'executar_root', { command: 'Get-Process' });
  const wrongSession = decideAgentApproval('other-session', request.id, 'approved');
  assert.equal(wrongSession.ok, false);
  const waiting = waitForAgentApproval(request.id, 5000);
  const accepted = decideAgentApproval('session-owner', request.id, 'approved');
  assert.equal(accepted.ok, true);
  assert.equal(await waiting, 'approved');
});

test('records bounded contextual memory and tool audit events', () => {
  const context = createAgentRunContext('session-audit-test', 'code');
  recordAgentToolResult(context, 'code-agent', 'ler_arquivo', true, 'Arquivo analisado.', 12);
  assert.ok(getAgentMemory('session-audit-test').some((entry) => entry.kind === 'result'));
  assert.ok(getAgentAudit('session-audit-test').some((entry) => entry.action === 'ler_arquivo' && entry.outcome === 'completed'));
});
