import test from 'node:test';
import assert from 'node:assert/strict';

import { workflowEngine } from '../server/modules/workflowEngine.ts';
import { costTracker } from '../server/modules/costTracker.ts';
import { hybridIndex } from '../server/modules/hybridSearch.ts';
import { generateMorningDigest } from '../server/modules/morningDigest.ts';
import {
  findSymbolReferences,
  getCodeIntelSummary,
  searchCodeSymbols,
} from '../server/modules/codeKnowledgeGraph.ts';
import {
  formatSkillManifest,
  parseSkillManifest,
} from '../server/modules/superpowersMethodology.ts';
import { resolveScopeRoutingProfile } from '../server/modules/superAgentBrain.ts';
import { mcpEngine } from '../server/modules/mcpEngine.ts';

test('Omega evolution: durable workflow pauses for human approval, resumes on approve, cancels on reject', async () => {
  const wfId = `wf_evo_${Date.now()}`;
  const up = workflowEngine.upsert({
    id: wfId,
    name: 'Fluxo com Aprovacao',
    description: 'Teste duravel',
    nodes: [
      { id: 'prep', label: 'Preparar', kind: 'prompt', config: {}, dependsOn: [] },
      { id: 'gate', label: 'Aprovar Deploy', kind: 'approval', config: {}, dependsOn: ['prep'], requiresApproval: true },
      { id: 'done', label: 'Concluir', kind: 'notify', config: {}, dependsOn: ['gate'] },
    ],
  });
  assert.equal(up.ok, true);

  try {
    const first = await workflowEngine.startDurable(wfId, { env: 'staging' });
    assert.ok(first?.runId);
    assert.equal(first?.status, 'awaiting_approval');
    assert.equal(first?.pendingNodeId, 'gate');

    const pending = workflowEngine.getPendingApprovals().find((r) => r.runId === first!.runId);
    assert.ok(pending);

    const approved = await workflowEngine.decideApproval(first!.runId!, 'approve', 'Liberado');
    assert.equal(approved?.status, 'ok');
    assert.equal(approved?.steps.length, 3);

    const second = await workflowEngine.startDurable(wfId, { env: 'prod' });
    assert.equal(second?.status, 'awaiting_approval');
    const rejected = await workflowEngine.decideApproval(second!.runId!, 'reject', 'Aguardar janela');
    assert.equal(rejected?.status, 'cancelled');
  } finally {
    workflowEngine.remove(wfId);
  }
});

test('Omega evolution: budget guard enforces daily image/call limits and resets cleanly', () => {
  const prev = costTracker.getBudgetConfig();
  try {
    costTracker.resetDailyUsage();
    costTracker.updateBudgetConfig({ enforce: true, maxDailyImages: 2, maxDailyCalls: 100, maxDailyTokens: 100_000, maxMissionTokens: 50_000 });
    assert.equal(costTracker.checkBudget('m1', { images: 1 }).allowed, true);
    costTracker.recordMissionUsage('m1', { images: 2 });
    const blocked = costTracker.checkBudget('m1', { images: 1 });
    assert.equal(blocked.allowed, false);
    assert.match(blocked.reason || '', /imagens/i);
  } finally {
    costTracker.resetDailyUsage();
    costTracker.updateBudgetConfig(prev);
  }
});

test('OpenClaw evolution: scope routing refines Code tab and SKILL.md manifest round-trips', () => {
  const codeRoute = resolveScopeRoutingProfile('code', 'refatore esta funcao');
  assert.equal(codeRoute.scope, 'code');
  assert.equal(codeRoute.preferSymbols, true);
  assert.equal(codeRoute.preferGraphify, true);
  assert.equal(codeRoute.readWorkspaceProfileFiles, true);

  const dashRoute = resolveScopeRoutingProfile('dashboard', 'oi tudo bem');
  assert.equal(dashRoute.preferSymbols, false);
  assert.equal(dashRoute.includeDiscipline, false);

  const md = formatSkillManifest(
    { name: 'audit-code', description: 'Audita arquivos TS', scope: 'code', requiresApproval: true, tags: ['code', 'security'] },
    'Passo 1: rodar testes.'
  );
  const parsed = parseSkillManifest(md);
  assert.equal(parsed.hasFrontmatter, true);
  assert.equal(parsed.meta.name, 'audit-code');
  assert.equal(parsed.meta.scope, 'code');
  assert.equal(parsed.meta.requiresApproval, true);
  assert.deepEqual(parsed.meta.tags, ['code', 'security']);
  assert.match(parsed.body, /Passo 1/);
});

test('LifeOS evolution: replaceSource avoids duplicates, entity lookup groups cross-source, digest includes LifeOS context', () => {
  hybridIndex.clear();
  try {
    hybridIndex.replaceSource('gmail:thread-1', 'Joao pediu revisao da proposta comercial ate sexta.', undefined, {
      sourceType: 'gmail',
      entity: 'Joao',
      persist: false,
    });
    hybridIndex.replaceSource('whatsapp:chat-1', 'Joao confirmou reuniao sexta as 15h.', undefined, {
      sourceType: 'whatsapp',
      entity: 'Joao',
      persist: false,
    });
    hybridIndex.replaceSource('gmail:thread-1', 'Joao atualizou o prazo da proposta para segunda.', undefined, {
      sourceType: 'gmail',
      entity: 'Joao',
      persist: false,
    });

    const filtered = hybridIndex.searchBySources('proposta', ['gmail'], 5);
    assert.equal(filtered.length, 1);
    assert.match(filtered[0].text, /segunda/);

    const entityCtx = hybridIndex.findEntityContext('Joao', 10);
    assert.ok(entityCtx.groupedBySource.gmail);
    assert.ok(entityCtx.groupedBySource.whatsapp);

    const digest = generateMorningDigest();
    assert.ok(digest.sections.some((s) => s.title.includes('LifeOS')));
    assert.ok(digest.markdown.includes('Cota diaria'));
  } finally {
    hybridIndex.clear();
  }
});

test('CodeIntel-lite evolution: indexes symbols, searches definitions, finds references, and exposes MCP tools', async () => {
  const summary = getCodeIntelSummary(true);
  assert.equal(summary.ok, true);
  assert.ok(summary.filesIndexed > 10);
  assert.ok(summary.totalSymbols > 20);

  const sym = searchCodeSymbols('validateAndSortDAG', 5);
  assert.equal(sym.ok, true);
  assert.ok(sym.matches.some((m) => m.name === 'validateAndSortDAG' && m.file.includes('workflowEngine')));

  const refs = findSymbolReferences('validateAndSortDAG', 10);
  assert.equal(refs.ok, true);
  assert.ok(refs.definitions.length >= 1);
  assert.ok(refs.references.length >= 1);

  const mcpIntel = (await mcpEngine.executeReadOnlyLocalTool('a30_code_intel_summary')) as { ok?: boolean };
  assert.equal(mcpIntel.ok, true);
  const mcpBudget = (await mcpEngine.executeReadOnlyLocalTool('a30_budget_status')) as { allowed?: boolean };
  assert.equal(typeof mcpBudget.allowed, 'boolean');
});
