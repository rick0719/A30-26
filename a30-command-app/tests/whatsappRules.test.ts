import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultCatchAllWhatsAppRule,
  isWildcardContactFilter,
  isWildcardKeywordFilter,
  normalizeWhatsAppRuleText,
  sanitizeWhatsAppRule,
} from '../server/modules/whatsappRules.ts';

test('normalizes Portuguese accents and casing cleanly', () => {
  assert.equal(normalizeWhatsAppRuleText('Todos os Contatos!!'), 'todos os contatos');
  assert.equal(normalizeWhatsAppRuleText('  Qualquer   Menságem '), 'qualquer mensagem');
});

test('recognizes wildcard contact and keyword filters including typos', () => {
  assert.equal(isWildcardContactFilter('*'), true);
  assert.equal(isWildcardContactFilter('todos'), true);
  assert.equal(isWildcardContactFilter('Todos os contatos'), true);
  assert.equal(isWildcardContactFilter('Maria Silva'), false);

  assert.equal(isWildcardKeywordFilter(''), true);
  assert.equal(isWildcardKeywordFilter('qualquer mensagen'), true);
  assert.equal(isWildcardKeywordFilter('qualquer mensagem'), true);
  assert.equal(isWildcardKeywordFilter('orçamento'), false);
});

test('sanitizes wildcard rule by stripping stale contact bindings', () => {
  const sanitized = sanitizeWhatsAppRule({
    id: 'rule-broken',
    name: 'Todos',
    enabled: true,
    contactFilter: 'todos',
    keywordFilter: 'qualquer mensagen',
    instruction: 'Responda como eu.',
    resolvedName: 'Contato Errado',
    resolvedPhone: '5511999999999',
    resolvedJid: '5511999999999@s.whatsapp.net',
  });
  assert.equal(sanitized.contactFilter, '*');
  assert.equal(sanitized.keywordFilter, '');
  assert.equal(sanitized.resolvedName, undefined);
  assert.equal(sanitized.resolvedPhone, undefined);
  assert.equal(sanitized.resolvedJid, undefined);
});

test('preserves specific contact bindings while clearing wildcard keywords', () => {
  const sanitized = sanitizeWhatsAppRule({
    id: 'rule-specific',
    name: 'Cliente VIP',
    enabled: true,
    contactFilter: 'Carlos',
    keywordFilter: 'todas as mensagens',
    instruction: 'Responda educadamente.',
    resolvedName: 'Carlos Souza',
    resolvedPhone: '5511888888888',
  });
  assert.equal(sanitized.contactFilter, 'Carlos');
  assert.equal(sanitized.keywordFilter, '');
  assert.equal(sanitized.resolvedName, 'Carlos Souza');
  assert.equal(sanitized.resolvedPhone, '5511888888888');
});

test('default catch-all WhatsApp rule replies as first-person wildcard', () => {
  const rule = createDefaultCatchAllWhatsAppRule();
  assert.equal(rule.id, 'wa-rule-todos-como-eu');
  assert.equal(rule.enabled, true);
  assert.equal(rule.contactFilter, '*');
  assert.equal(rule.keywordFilter, '');
  assert.match(rule.instruction, /primeira pessoa/i);
});
