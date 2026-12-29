import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAgentFallbackText, ensureNonEmptyAgentText, isToolOutputFailure } from '../server/modules/agentResponseQuality.ts';

test('empty model response never claims an unverified action succeeded', () => {
  const result = ensureNonEmptyAgentText('', []);
  assert.match(result, /Não consegui produzir/);
  assert.doesNotMatch(result, /Ação concluída/);
});

test('empty model response falls back to observed tool results only', () => {
  const result = buildAgentFallbackText([{ name: 'analisar_contexto_servidor', outputSummary: '{"hostBridge":{"online":false}}' }]);
  assert.match(result, /analisar_contexto_servidor/);
  assert.match(result, /online/);
  assert.match(result, /não produziu um resumo final/);
});

test('non-empty model response is preserved', () => {
  assert.equal(ensureNonEmptyAgentText('  Resposta confirmada.  ', []), 'Resposta confirmada.');
});

test('tool errors are detected in text and JSON outputs', () => {
  assert.equal(isToolOutputFailure('Erro ao conectar'), true);
  assert.equal(isToolOutputFailure('{"ok":false,"error":"offline"}'), true);
  assert.equal(isToolOutputFailure('{"isError":true}'), true);
  assert.equal(isToolOutputFailure('{"ok":true,"data":"ready"}'), false);
  assert.equal(isToolOutputFailure('Arquivo salvo com sucesso'), false);
  assert.equal(isToolOutputFailure(''), true);
});
