import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpenCodeAgentPrompt,
  normalizeOpenCodeAgent,
} from '../server/modules/openCodePromptBuilder.ts';
import { extractOpenCodeAssistantResponse } from '../server/modules/openCodeResponse.ts';

test('normalizes OpenCode agent modes strictly to build or plan', () => {
  assert.equal(normalizeOpenCodeAgent('plan'), 'plan');
  assert.equal(normalizeOpenCodeAgent('PLAN'), 'plan');
  assert.equal(normalizeOpenCodeAgent('build'), 'build');
  assert.equal(normalizeOpenCodeAgent('unknown'), 'build');
  assert.equal(normalizeOpenCodeAgent(undefined), 'build');
});

test('builds senior Build contract with workspace tree and validation protocol', () => {
  const prompt = buildOpenCodeAgentPrompt({
    agent: 'build',
    prompt: 'crie uma calculadora moderna',
    projectName: 'CalcLab',
    workspaceRoot: 'C:\\Users\\dev\\Documents\\A30-OpenCode-Workspaces',
    workspaceTree: ['[DIR] calculadora', '[FILE] calculadora/index.html'],
    currentFile: 'calculadora/index.html',
    currentCode: '<html></html>',
  });

  assert.match(prompt, /AGENTE BUILD/);
  assert.match(prompt, /CONTRATO DE ENGENHEIRO DE SOFTWARE SÊNIOR/);
  assert.match(prompt, /AGENTS\.md/);
  assert.match(prompt, /BUILD → REVISAR → TESTAR → CORRIGIR/);
  assert.match(prompt, /\[DIR\] calculadora/);
  assert.match(prompt, /crie uma calculadora moderna/);
});

test('builds read-only Plan contract forbidding file edits', () => {
  const prompt = buildOpenCodeAgentPrompt({
    agent: 'plan',
    prompt: 'planeje um app de finanças',
    workspaceRoot: 'C:\\Workspaces\\Finance',
  });

  assert.match(prompt, /AGENTE PLAN/);
  assert.match(prompt, /SOMENTE LEITURA/);
  assert.match(prompt, /NÃO crie, edite, mova ou delete/);
  assert.match(prompt, /planeje um app de finanças/);
});

test('prefers Graphify report over raw workspaceTree when provided', () => {
  const prompt = buildOpenCodeAgentPrompt({
    agent: 'build',
    prompt: 'melhore o visual da calculadora',
    workspaceRoot: 'C:\\Users\\snop0\\Documents\\A30-OpenCode-Workspaces',
    workspaceTree: ['[FILE] should-not-appear.txt'],
    graphifyReport: '# GRAPH_REPORT\n- `calculadora-padrao/index.html` -> style.css, script.js',
    graphifyMode: 'cli',
  });

  assert.match(prompt, /GRAFO DE CONHECIMENTO \(Graphify AST CLI/);
  assert.match(prompt, /calculadora-padrao\/index\.html/);
  assert.match(prompt, /PASTA RAIZ OFICIAL/);
  assert.doesNotMatch(prompt, /should-not-appear\.txt/);
});

test('extracts assistant text from the actual OpenCode SDK message contract', () => {
  const response = extractOpenCodeAssistantResponse({
    data: [
      { id: 'old-assistant', type: 'assistant', content: [{ type: 'text', text: 'Resposta antiga.' }] },
      { id: 'new-user', type: 'user', content: [] },
      {
        id: 'new-assistant',
        type: 'assistant',
        model: { providerID: 'a30-gambiarra', modelID: 'iceman-free' },
        finish: 'stop',
        content: [
          { type: 'reasoning', text: 'não expor raciocínio interno' },
          { type: 'text', text: 'A30-OPENCODE-E2E-OK' },
          { type: 'tool', name: 'read', state: { status: 'completed' } },
        ],
      },
    ],
  }, new Set(['old-assistant']));

  assert.equal(response.text, 'A30-OPENCODE-E2E-OK');
  assert.equal(response.model, 'iceman-free');
  assert.equal(response.finish, 'stop');
});

test('does not reuse historical assistant text when the current OpenCode turn is empty', () => {
  const response = extractOpenCodeAssistantResponse({
    data: [
      { id: 'old-assistant', type: 'assistant', content: [{ type: 'text', text: 'Resposta antiga.' }] },
      { id: 'new-assistant', type: 'assistant', finish: 'stop', content: [{ type: 'tool', name: 'read' }] },
    ],
  }, new Set(['old-assistant']));

  assert.equal(response.text, '');
});

test('surfaces OpenCode assistant execution errors instead of returning a generic success', () => {
  const response = extractOpenCodeAssistantResponse({
    data: [{
      id: 'failed-assistant',
      type: 'assistant',
      finish: 'error',
      error: { name: 'ProviderError', message: 'Provedor indisponível.' },
      content: [],
    }],
  });

  assert.equal(response.finish, 'error');
  assert.equal(response.error, 'Provedor indisponível.');
  assert.equal(response.text, '');
});
