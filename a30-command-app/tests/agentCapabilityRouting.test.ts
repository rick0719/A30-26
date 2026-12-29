import assert from 'node:assert/strict';
import test from 'node:test';
import { mcpEngine } from '../server/modules/mcpEngine.ts';
import { prepareSuperAgentTurn } from '../server/modules/superAgentBrain.ts';

test('A30 routes Superpowers questions to the live read-only MCP status', async () => {
  const question = 'Vc esta com repositorio superpoder?';
  const prepared = await prepareSuperAgentTurn({
    agentScope: 'dashboard',
    historyInput: [{ role: 'user', content: question }],
    lastUserText: question,
  });

  assert.deepEqual(prepared.internalCapabilityTools.map((tool) => tool.name), [
    'a30_superpowers_status',
  ]);
  assert.match(prepared.contextBlock, /native-read-only-playbooks/);
  assert.match(prepared.contextBlock, /obra\/superpowers/);
  assert.match(prepared.contextBlock, /nao significa clone integral/);
});

test('A30 does not invoke capability status tools for unrelated chat', async () => {
  const prepared = await prepareSuperAgentTurn({
    agentScope: 'dashboard',
    historyInput: [{ role: 'user', content: 'Bom dia!' }],
    lastUserText: 'Bom dia!',
  });
  assert.deepEqual(prepared.internalCapabilityTools, []);
});

test('internal capability dispatcher refuses non-read-only MCP tools', async () => {
  await assert.rejects(
    () => mcpEngine.executeReadOnlyLocalTool('a30_workflow_run'),
    /somente-leitura/,
  );
});

test('A30 routes ECC and AgentShield questions to native status and bounded security audit', async () => {
  const question = 'O ECC e o AgentShield estao integrados? Faça auditoria de segurança.';
  const prepared = await prepareSuperAgentTurn({
    agentScope: 'dashboard',
    historyInput: [{ role: 'user', content: question }],
    lastUserText: question,
  });
  assert.ok(prepared.internalCapabilityTools.some((tool) => tool.name === 'a30_ecc_status'));
  assert.ok(prepared.internalCapabilityTools.some((tool) => tool.name === 'a30_ecc_security_audit'));
  assert.match(prepared.contextBlock, /adaptação seletiva nativa|Adaptação seletiva nativa/i);
  assert.match(prepared.contextBlock, /AgentShield upstream completo/);
});

test('Graphify capability questions include live graph status', async () => {
  const question = 'O Graphify esta integrado no A30?';
  const prepared = await prepareSuperAgentTurn({
    agentScope: 'dashboard',
    historyInput: [{ role: 'user', content: question }],
    lastUserText: question,
  });
  assert.ok(prepared.internalCapabilityTools.some((tool) => tool.name === 'a30_code_graph_status'));
  assert.match(prepared.contextBlock, /GRAPHIFY - ESTADO REAL CONSULTADO/);
});
