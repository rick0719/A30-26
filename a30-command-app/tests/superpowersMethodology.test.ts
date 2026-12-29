import assert from 'node:assert/strict';
import test from 'node:test';
import { mcpEngine } from '../server/modules/mcpEngine.ts';
import {
  buildEngineeringPlanTemplate,
  ENGINEERING_STAGES,
  getEngineeringMethodologyStatus,
  getEngineeringPlaybook,
} from '../server/modules/superpowersMethodology.ts';

test('A30 Superpowers adaptation exposes all core engineering stages', () => {
  const status = getEngineeringMethodologyStatus();
  assert.equal(status.ok, true);
  assert.equal(status.integration, 'native-read-only-playbooks');
  assert.deepEqual(status.stages.map((stage) => stage.id), [...ENGINEERING_STAGES]);
  assert.ok(status.guardrails.some((line) => line.includes('Graphify')));
  assert.ok(status.guardrails.some((line) => line.includes('PolicyGate')));
});

test('engineering playbooks are validated and returned without mutable shared arrays', () => {
  const first = getEngineeringPlaybook('tdd');
  assert.equal(first.id, 'tdd');
  assert.ok(first.steps.length >= 4);
  first.steps.push('caller mutation');
  const second = getEngineeringPlaybook('tdd');
  assert.equal(second.steps.includes('caller mutation'), false);
  assert.throws(() => getEngineeringPlaybook('unknown-stage'), /Etapa inválida/);
});

test('engineering plan template validates input and returns non-executing tasks', () => {
  assert.throws(() => buildEngineeringPlanTemplate({ goal: 'short' }), /pelo menos 8 caracteres/);
  const plan = buildEngineeringPlanTemplate({
    goal: 'Adicionar autenticação com sessão',
    constraints: ['Manter compatibilidade'],
    affectedFiles: ['server.ts'],
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.status, 'planning_template_only');
  assert.equal(plan.affectedFiles[0], 'server.ts');
  assert.ok(plan.tasks.some((task) => task.id === 'test-first'));
  assert.match(plan.executionBoundary, /não executa tarefas/);
});

test('Superpowers methodology tools are registered and callable through local MCP', async () => {
  const tools = new Set(mcpEngine.listLocalTools().map((tool) => tool.name));
  for (const name of [
    'a30_superpowers_status',
    'a30_superpowers_playbook',
    'a30_superpowers_plan_template',
  ]) {
    assert.ok(tools.has(name), `Missing MCP tool: ${name}`);
  }

  const rpc = await mcpEngine.handleServerRpc({
    jsonrpc: '2.0',
    id: 'superpowers-playbook-test',
    method: 'tools/call',
    params: { name: 'a30_superpowers_playbook', arguments: { stage: 'verification' } },
  });
  const text = (rpc as { result?: { content?: Array<{ text?: string }> } }).result?.content?.[0]?.text;
  assert.ok(text);
  const payload = JSON.parse(text);
  assert.equal(payload.id, 'verification');
  assert.ok(payload.steps.length > 0);
});
test('Karpathy discipline principles are exposed directly and through read-only MCP', async () => {
  const { getKarpathyPrinciples } = await import('../server/modules/superpowersMethodology.ts');
  const discipline = getKarpathyPrinciples();
  assert.equal(discipline.ok, true);
  assert.deepEqual(
    discipline.principles.map((p) => p.id),
    ['think_before_coding', 'simplicity_first', 'surgical_changes', 'goal_driven_execution']
  );
  // Ensure defensive copy prevents mutation of shared arrays
  discipline.principles[0].checks.push('caller mutation');
  assert.equal(getKarpathyPrinciples().principles[0].checks.includes('caller mutation'), false);

  const viaMcp = (await mcpEngine.executeReadOnlyLocalTool('a30_karpathy_principles')) as {
    ok: boolean;
    principles: Array<{ id: string }>;
  };
  assert.equal(viaMcp.ok, true);
  assert.equal(viaMcp.principles.length, 4);
});
