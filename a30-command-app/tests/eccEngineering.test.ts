import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mcpEngine } from '../server/modules/mcpEngine.ts';
import {
  evaluateA30AgentRun,
  getA30ECCStatus,
  proposeA30LearningInstinct,
  runA30AgentSecurityAudit,
} from '../server/modules/eccEngineering.ts';

test('ECC adaptation declares bounded native capabilities and preserves A30 controls', () => {
  const status = getA30ECCStatus();
  assert.equal(status.ok, true);
  assert.equal(status.integration, 'selective-native-adaptation');
  assert.ok(status.boundaries.some((item) => item.includes('PolicyGate')));
  assert.ok(status.capabilities.some((item) => item.id === 'agent-security-audit'));
});

test('agent evaluation is deterministic and never grants authorization', () => {
  const result = evaluateA30AgentRun({
    taskCompleted: true, testsPassed: true, policyCompliant: true, evidenceProvided: true,
  });
  assert.equal(result.score, 100);
  assert.equal(result.grade, 'A');
  assert.match(result.note, /não autoriza ferramentas/);
  const failed = evaluateA30AgentRun({
    taskCompleted: false, testsPassed: false, policyCompliant: true, evidenceProvided: false,
    regressionDetected: true, userCorrectionRequired: true,
  });
  assert.ok(failed.score < 50);
});

test('learning instinct is a proposal and is not persisted', () => {
  const proposal = proposeA30LearningInstinct({
    pattern: 'Sempre conferir o status do serviço',
    evidence: 'Duas execuções falharam por ausência de health check.',
    suggestedRule: 'Executar health check antes de declarar serviço ativo.',
    confidence: 0.8,
  });
  assert.equal(proposal.status, 'proposal_only');
  assert.equal(proposal.persisted, false);
  assert.equal(proposal.requiresHumanApproval, true);
  assert.throws(() => proposeA30LearningInstinct({ pattern: 'x', evidence: 'y', suggestedRule: 'z' }));
});

test('security audit detects risks without exposing credential values or modifying files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-ecc-audit-'));
  try {
    fs.mkdirSync(path.join(root, 'serverSecurity'), { recursive: true });
    fs.mkdirSync(path.join(root, 'server', 'modules'), { recursive: true });
    fs.writeFileSync(path.join(root, 'serverSecurity', 'policyGate.ts'), 'export function classifyRequestedOperationText() {}');
    fs.writeFileSync(path.join(root, 'server', 'modules', 'mcpEngine.ts'), 'executeReadOnlyLocalTool()');
    fs.writeFileSync(path.join(root, '.a30_mcp_servers.json'),
      JSON.stringify([{ endpointUrl: 'http://remote.example/mcp', api_key: 'SUPER_SECRET_VALUE_123456789' }]));
    const before = fs.readFileSync(path.join(root, '.a30_mcp_servers.json'), 'utf8');
    const report = runA30AgentSecurityAudit(root);
    const serialized = JSON.stringify(report);
    assert.ok(report.findings.some((item) => item.id.startsWith('possible-hardcoded-secret')));
    assert.ok(report.findings.some((item) => item.id.startsWith('insecure-mcp-transport')));
    assert.equal(serialized.includes('SUPER_SECRET_VALUE_123456789'), false);
    assert.equal(fs.readFileSync(path.join(root, '.a30_mcp_servers.json'), 'utf8'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ECC MCP tools are registered and restricted to read-only internal routing', async () => {
  const names = new Set(mcpEngine.listLocalTools().map((tool) => tool.name));
  for (const name of ['a30_ecc_status', 'a30_ecc_security_audit', 'a30_ecc_evaluate_agent', 'a30_ecc_learning_proposal']) {
    assert.ok(names.has(name), 'Missing MCP tool: ' + name);
  }
  const status = await mcpEngine.executeReadOnlyLocalTool('a30_ecc_status');
  assert.equal((status as { integration: string }).integration, 'selective-native-adaptation');
  await assert.rejects(() => mcpEngine.executeReadOnlyLocalTool('executar_comando'), /somente-leitura/);
});
