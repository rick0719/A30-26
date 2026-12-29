import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractGambiarraAssistantText,
  parseGambiarraModelRef,
} from '../server/modules/gambiarraRuntime.ts';
import { buildGambiarraPrompt, parseGambiarraSelection, toGambiarraSelection } from '../server/modules/gambiarraProvider.ts';

test('parses provider/model references without losing nested model identifiers', () => {
  assert.deepEqual(parseGambiarraModelRef('opencode/deepseek-v4.1-flash-free'), {
    providerID: 'opencode',
    id: 'deepseek-v4.1-flash-free',
  });
  assert.deepEqual(parseGambiarraModelRef('beaverai/AgnesTachyon/gemma-4-e4b-it'), {
    providerID: 'beaverai',
    id: 'AgnesTachyon/gemma-4-e4b-it',
  });
});

test('encodes and decodes globally selected Gambiarra models without losing provider/model IDs', () => {
  const selected = toGambiarraSelection('opencode/deepseek-v4.1-flash-free');
  assert.equal(selected, 'gambiarra::opencode/deepseek-v4.1-flash-free');
  assert.equal(parseGambiarraSelection(selected), 'opencode/deepseek-v4.1-flash-free');
  assert.equal(parseGambiarraSelection('nvidia/nemotron-3.5-lightning-30b-a3b'), undefined);
  assert.equal(parseGambiarraSelection('gambiarra::invalid'), undefined);
});

test('rejects malformed model references', () => {
  assert.equal(parseGambiarraModelRef(''), null);
  assert.equal(parseGambiarraModelRef('provider-only'), null);
  assert.equal(parseGambiarraModelRef('/missing-provider'), null);
  assert.equal(parseGambiarraModelRef('missing-model/'), null);
});

test('extracts only assistant text and ignores reasoning and tool payloads', () => {
  const result = extractGambiarraAssistantText({
    data: [
      { type: 'user', text: 'hello' },
      {
        type: 'assistant',
        finish: 'tool-calls',
        content: [
          { type: 'reasoning', text: 'private reasoning' },
          { type: 'tool', name: 'search', state: { status: 'completed' } },
          { type: 'text', text: 'First part' },
        ],
      },
      {
        type: 'assistant',
        finish: 'stop',
        content: [{ type: 'text', text: 'Final answer' }],
      },
    ],
  });

  assert.equal(result.text, 'Final answer');
  assert.equal(result.finish, 'stop');
  assert.doesNotMatch(result.text, /private reasoning|search/);
});

test('selects the newest assistant reply when Gambiarra returns messages newest-first', () => {
  const result = extractGambiarraAssistantText({
    data: [
      {
        type: 'assistant',
        time: { created: 200 },
        finish: 'stop',
        content: [{ type: 'text', text: 'Resposta atual e completa' }],
      },
      {
        type: 'user',
        time: { created: 150 },
        content: [{ type: 'text', text: 'Pergunta atual' }],
      },
      {
        type: 'assistant',
        time: { created: 100 },
        finish: 'stop',
        content: [{ type: 'text', text: 'Saudação antiga e irrelevante' }],
      },
    ],
  });
  assert.equal(result.text, 'Resposta atual e completa');
  assert.equal(result.finish, 'stop');
});

test('returns an empty response when no assistant text exists', () => {
  assert.deepEqual(extractGambiarraAssistantText({ data: [{ type: 'user', text: 'hello' }] }), {
    text: '',
    finish: undefined,
  });
});

test('builds a bounded A30 conversation prompt and preserves read-only safety rules', () => {
  const prompt = buildGambiarraPrompt([
    { role: 'system', content: 'Use project context and answer in Portuguese.' },
    { role: 'user', content: 'Analise este módulo.' },
    { role: 'assistant', content: 'Vou analisar sem modificar.' },
  ]);
  assert.match(prompt, /MODO DE INTEGRAÇÃO A30/);
  assert.match(prompt, /somente leitura/);
  assert.match(prompt, /Analise este módulo/);
  assert.doesNotMatch(prompt, /Vou analisar sem modificar/);
  assert.match(prompt, /Operações de escrita/);
});

test('bounds oversized prompts without dropping the integration guard', () => {
  const prompt = buildGambiarraPrompt([{ role: 'user', content: 'x'.repeat(5000) }], 1200);
  assert.ok(prompt.length <= 1200);
  assert.match(prompt, /MODO DE INTEGRAÇÃO A30/);
});

test('keeps default Gambiarra CLI payloads below the Windows process argument limit', () => {
  const prompt = buildGambiarraPrompt([
    { role: 'system', content: 'Contexto extenso. '.repeat(5000) },
    { role: 'user', content: 'Responda considerando o contexto.' },
  ]);
  assert.ok(prompt.length <= 12_000);
  assert.match(prompt, /MODO DE INTEGRAÇÃO A30/);
  assert.match(prompt, /Responda considerando o contexto/);
});
