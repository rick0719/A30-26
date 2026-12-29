import { createHash, randomUUID } from 'node:crypto';
import {
  getGambiarraModels,
  parseGambiarraModelRef,
  runGambiarraPrompt,
  type GambiarraModel,
} from './gambiarraRuntime.ts';

export interface GambiarraChatMessage {
  role?: string;
  content?: unknown;
}

export const GAMBIARRA_MODEL_PREFIX = 'gambiarra::';

export function parseGambiarraSelection(value: string): string | undefined {
  const raw = String(value || '').trim();
  if (!raw.startsWith(GAMBIARRA_MODEL_PREFIX)) return undefined;
  const modelRef = raw.slice(GAMBIARRA_MODEL_PREFIX.length);
  return parseGambiarraModelRef(modelRef) ? modelRef : undefined;
}

export function toGambiarraSelection(modelRef: string): string {
  return `${GAMBIARRA_MODEL_PREFIX}${modelRef}`;
}

export interface GambiarraCompletionOptions {
  messages: GambiarraChatMessage[];
  requestedModel?: string;
  sessionId?: string;
  scope?: string;
  maxPromptChars?: number;
}

let modelCache: { expiresAt: number; models: GambiarraModel[] } | null = null;

async function getActiveModelRef(): Promise<string | undefined> {
  const configured = String(process.env.GAMBIARRA_DEFAULT_MODEL || '').trim();
  if (configured && parseGambiarraModelRef(configured)) return configured;

  if (!modelCache || modelCache.expiresAt <= Date.now()) {
    modelCache = { expiresAt: Date.now() + 60_000, models: await getGambiarraModels() };
  }
  const active = modelCache.models.filter((item) => item.enabled && item.status === 'active');
  const preferred = active.find((item) => /deepseek-v4\.1-flash-free/i.test(item.id));
  const selected = preferred || active[0];
  return selected ? `${selected.providerID}/${selected.id}` : undefined;
}

function normalizeMessageContent(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value
      .filter((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text')
      .map((part) => String((part as Record<string, unknown>).text || ''))
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return '';
}

export function buildGambiarraPrompt(messages: GambiarraChatMessage[], maxChars = 12_000): string {
  const instructions = messages
    .filter((message) => ['system', 'developer'].includes(String(message.role || '').toLowerCase()))
    .map((message) => normalizeMessageContent(message.content))
    .filter(Boolean)
    .join('\n\n');
  const currentUser = [...messages].reverse().find((message) => String(message.role || '').toLowerCase() === 'user');
  const currentText = normalizeMessageContent(currentUser?.content);
  const safe = [
    instructions ? `[INSTRUÇÕES ATUALIZADAS]\n${instructions}` : '',
    currentText ? `[MENSAGEM ATUAL DO USUÁRIO]\n${currentText}` : '',
  ].filter(Boolean);

  const guard = [
    '[MODO DE INTEGRAÇÃO A30]',
    'Você é o motor de inteligência do A30. Responda em português brasileiro, preserve o contexto fornecido e seja tecnicamente preciso.',
    'Esta rota usa o agente Plan em modo somente leitura. Você pode analisar, pesquisar e propor código, mas não deve afirmar que executou ações, alterou arquivos ou enviou mensagens.',
    'Operações de escrita, execução no hospedeiro e envio por conectores continuam sob controle do A30, PolicyGate e aprovação humana.',
    '',
  ].join('\n');
  const transcript = safe.join('\n\n');
  const budget = Math.max(0, maxChars - guard.length);
  return guard + (transcript.length > budget ? transcript.slice(-budget) : transcript);
}

export async function generateGambiarraCompletion(options: GambiarraCompletionOptions): Promise<Record<string, unknown>> {
  const hasNonTextParts = options.messages.some((message) =>
    Array.isArray(message.content) && message.content.some((part) =>
      !part || typeof part !== 'object' || (part as Record<string, unknown>).type !== 'text'
    )
  );
  if (hasNonTextParts) {
    throw new Error('GAMBIARRA_TEXT_ONLY: esta rota ainda não encaminha imagens/áudio/vídeo. Configure um provedor multimodal para analisar anexos.');
  }
  const prompt = buildGambiarraPrompt(options.messages, options.maxPromptChars);
  if (!prompt.trim()) throw new Error('GAMBIARRA_EMPTY_PROMPT: nenhuma mensagem textual foi fornecida.');

  const requested = String(options.requestedModel || '').trim();
  const model = parseGambiarraModelRef(requested) ? requested : await getActiveModelRef();
  const scope = String(options.scope || 'general').replace(/[^a-z0-9_-]/gi, '_').slice(0, 32) || 'general';
  const identity = String(options.sessionId || 'shared').slice(0, 100);
  const sessionKey = `a30-${scope}-${createHash('sha256').update(identity).digest('hex').slice(0, 16)}`;

  const result = await runGambiarraPrompt({
    a30SessionId: sessionKey,
    text: prompt,
    model,
    title: `A30 ${scope} · Gambiarra`,
    agent: 'plan',
    scope,
  });

  return {
    id: `chatcmpl-gambiarra-${randomUUID()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: result.model || model || 'gambiarra/default',
    choices: [{
      index: 0,
      message: { role: 'assistant', content: result.text },
      finish_reason: 'stop',
    }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    _provider: 'gambiarra',
    _actualModel: result.model || model || 'gambiarra/default',
    _gambiarraSessionId: result.sessionId,
  };
}
