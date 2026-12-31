/**
 * Pure, testable WhatsApp auto-reply rule normalization and wildcard helpers.
 * Extracted from serverConnectors.ts to keep connector routing cohesive and clean.
 */

export interface WhatsAppRuleLike {
  id: string;
  name: string;
  enabled: boolean;
  contactFilter: string;
  keywordFilter: string;
  instruction: string;
  resolvedName?: string;
  resolvedPhone?: string;
  resolvedJid?: string;
  repliedCount?: number;
  lastTriggeredAt?: number;
  lastReplyPreview?: string;
  lastError?: string;
}

const WILDCARD_CONTACTS = new Set([
  'todos',
  'todas',
  'todo mundo',
  'todos os contatos',
  'todos contatos',
  'qualquer',
  'qualquer contato',
  'qualquer pessoa',
  'geral',
  'all',
  'any',
  'everyone',
  'all contacts',
]);

const WILDCARD_KEYWORDS = new Set([
  'todos',
  'todas',
  'tudo',
  'qualquer',
  'qualquer mensagem',
  'qualquer mensagen',
  'qualquer coisa',
  'todas mensagens',
  'todas as mensagens',
  'all',
  'any',
  'anything',
]);

export function normalizeWhatsAppRuleText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9@._+\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isWildcardContactFilter(raw: string | undefined): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === '*') return true;
  const norm = normalizeWhatsAppRuleText(trimmed);
  return !norm || WILDCARD_CONTACTS.has(norm);
}

export function isWildcardKeywordFilter(raw: string | undefined): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === '*') return true;
  const norm = normalizeWhatsAppRuleText(trimmed);
  return !norm || WILDCARD_KEYWORDS.has(norm);
}

export function sanitizeWhatsAppRule<T extends WhatsAppRuleLike>(rule: T): T {
  if (isWildcardContactFilter(rule.contactFilter)) {
    return {
      ...rule,
      contactFilter: '*',
      keywordFilter: isWildcardKeywordFilter(rule.keywordFilter) ? '' : rule.keywordFilter,
      resolvedName: undefined,
      resolvedPhone: undefined,
      resolvedJid: undefined,
    };
  }
  if (isWildcardKeywordFilter(rule.keywordFilter)) {
    return { ...rule, keywordFilter: '' };
  }
  return rule;
}

export function createDefaultCatchAllWhatsAppRule(): WhatsAppRuleLike {
  return {
    id: 'wa-rule-todos-como-eu',
    name: 'Responder como Eu (Todos)',
    enabled: true,
    contactFilter: '*',
    keywordFilter: '',
    instruction:
      'Responda naturalmente em primeira pessoa como se fosse eu mesmo, usando o histórico recente da conversa, em português do Brasil, de forma educada, objetiva e direta. Não diga que é uma IA ou assistente. Se não tiver certeza sobre algum dado, horário, pagamento ou compromisso, diga que vou confirmar e já retorno.',
  };
}
