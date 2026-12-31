import { createHash, randomUUID } from 'node:crypto';
import {
  getGambiarraAgents,
  getGambiarraModels,
  parseGambiarraModelRef,
  runGambiarraPrompt,
  type GambiarraAgentInfo,
  type GambiarraModel,
  type GambiarraRemoteHostContext,
} from './gambiarraRuntime.ts';
import { buildGambiarraModelAttemptOrder, GAMBIARRA_MODEL_ATTEMPT_TIMEOUT_MS, isGambiarraFallbackEligibleError } from './gambiarraModelQueue.ts';
import { validateToolArguments, type JsonSchemaLike } from './toolSchemaValidation.ts';

export interface GambiarraChatMessage {
  role?: string;
  content?: unknown;
  name?: string;
  tool_call_id?: string;
  tool_calls?: Array<{
    id?: string;
    type?: string;
    function?: { name?: string; arguments?: string };
  }>;
}

export interface GambiarraToolDefinition {
  type?: string;
  function?: {
    name?: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
  name?: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface ParsedGambiarraToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export const GAMBIARRA_MODEL_PREFIX = 'gambiarra::';
const TOOL_START_TAG = '<<<A30_TOOL_CALLS>>>';
const TOOL_END_TAG = '<<<END_A30_TOOL_CALLS>>>';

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
  agent?: string;
  tools?: GambiarraToolDefinition[];
  withTools?: boolean;
  maxPromptChars?: number;
  hostContext?: GambiarraRemoteHostContext;
  workspaceRoot?: string;
}

export function selectGambiarraProviderAgent(agents: readonly Pick<GambiarraAgentInfo, 'id' | 'mode'>[]): string {
  const visible = agents.filter((agent) => String(agent.id || '').trim());
  const build = visible.find((agent) => agent.id.toLowerCase() === 'build');
  if (build) return build.id;
  const plan = visible.find((agent) => agent.id.toLowerCase() === 'plan');
  if (plan) return plan.id;
  const primary = visible.find((agent) => String(agent.mode || '').toLowerCase() === 'primary');
  if (primary) return primary.id;
  throw new Error('GAMBIARRA_AGENT_UNAVAILABLE: nenhum agente prim?rio compat?vel foi encontrado. Verifique o cat?logo /api/agent do GambiarraFree.');
}

function stripInternalReminderBlocks(value: string): string {
  return value
    .replace(/<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder\s*>/gi, '')
    .replace(/<system-reminder\b[^>]*>[\s\S]*$/gi, '')
    .trim();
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

function extractCompactToolsCatalog(tools: GambiarraToolDefinition[]): {
  names: Set<string>;
  text: string;
} {
  const names = new Set<string>();
  const lines: string[] = [];
  for (const t of tools) {
    const fn = t.function || t;
    const name = String(fn?.name || '').trim();
    if (!name) continue;
    names.add(name);
    const desc = String(fn?.description || '').replace(/\s+/g, ' ').slice(0, 140);
    const schema = (fn?.parameters || {}) as {
      properties?: Record<string, { type?: string; description?: string }>;
      required?: string[];
    };
    const reqSet = new Set(Array.isArray(schema.required) ? schema.required : []);
    const props = schema.properties && typeof schema.properties === 'object' ? Object.entries(schema.properties) : [];
    const argsSummary = props
      .slice(0, 10)
      .map(([k, v]) => `${k}${reqSet.has(k) ? '*' : ''}:${v?.type || 'any'}`)
      .join(', ');
    lines.push(`- ${name}(${argsSummary}): ${desc}`);
  }
  return { names, text: lines.join('\n') };
}

export function buildGambiarraPrompt(
  messages: GambiarraChatMessage[],
  maxChars = 15_500,
  options?: { tools?: GambiarraToolDefinition[]; withTools?: boolean }
): string {
  const withTools = Boolean(options?.withTools && Array.isArray(options.tools) && options.tools.length > 0);
  const instructions = messages
    .filter((message) => ['system', 'developer'].includes(String(message.role || '').toLowerCase()))
    .map((message) => stripInternalReminderBlocks(normalizeMessageContent(message.content)))
    .filter(Boolean)
    .join('\n\n');

  // Preserve recent user / assistant / tool turns so multi-step tool loops retain tool results
  const conversationLines: string[] = [];
  const recentMsgs = messages
    .filter((m) => ['user', 'assistant', 'tool'].includes(String(m.role || '').toLowerCase()))
    .slice(-12);

  for (const m of recentMsgs) {
    const role = String(m.role || '').toLowerCase();
    const rawContent = normalizeMessageContent(m.content);
    // OpenCode continuation reminders are internal control context, never conversational output.
    const content = role === 'assistant' ? stripInternalReminderBlocks(rawContent) : rawContent;
    if (role === 'tool') {
      const toolLabel = m.name ? `TOOL(${m.name})` : 'TOOL_RESULT';
      conversationLines.push(`[${toolLabel}]: ${content.slice(0, 1800)}`);
    } else if (role === 'assistant') {
      if (Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
        const calls = m.tool_calls
          .map((c) => `${c.function?.name || 'tool'}(${String(c.function?.arguments || '{}').slice(0, 300)})`)
          .join(', ');
        conversationLines.push(`[ASSISTENTE CHAMOU]: ${calls}`);
      } else if (content) {
        conversationLines.push(`[ASSISTENTE]: ${content.slice(0, 900)}`);
      }
    } else if (content) {
      conversationLines.push(`[USUÁRIO]: ${content}`);
    }
  }

  // The provider adapter must not inject a second persona or engineering contract.
  // OpenCode owns task instructions; this module adds only the wire protocol when tools are enabled.
  const guardParts: string[] = [];

  let toolsBlock = '';
  if (withTools && options?.tools) {
    const catalog = extractCompactToolsCatalog(options.tools);
    guardParts.push(
      '[A30 PROVIDER ADAPTER - OPENAI TOOL-CALL PROTOCOL]',
      'PROTOCOLO DE TOOL-CALLS:',
      `Se precisar executar uma ou mais ferramentas abaixo para responder ou agir, retorne APENAS um bloco neste formato exato:`,
      `${TOOL_START_TAG}`,
      `{"calls":[{"name":"nome_da_ferramenta","arguments":{}}]}`,
      `${TOOL_END_TAG}`,
      'Após receber os resultados [TOOL(...)], responda normalmente ao usuário em português brasileiro (ou emita nova chamada se precisar de mais um passo).',
      'Não invente resultados de ferramentas: se precisar agir, emita o bloco de tool-calls.'
    );
    toolsBlock = `[FERRAMENTAS A30 DISPONÍVEIS]\n${catalog.text}`;
  }

  const guard = guardParts.length > 0 ? guardParts.join('\n') + '\n\n' : '';
  const transcript = [
    instructions ? `[INSTRUÇÕES]\n${instructions.slice(0, 4200)}` : '',
    toolsBlock,
    conversationLines.length > 0 ? `[CONVERSA & RESULTADOS]\n${conversationLines.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const budget = Math.max(200, maxChars - guard.length);
  if (transcript.length <= budget) {
    return guard + transcript;
  }
  // Always keep the tools block + tail of conversation when trimming
  if (toolsBlock && toolsBlock.length < budget - 400) {
    const remaining = budget - toolsBlock.length - 40;
    const convText = conversationLines.join('\n');
    const tailConv = convText.slice(-Math.max(300, remaining));
    return `${guard}${toolsBlock}\n\n[CONVERSA RECENTE]\n${tailConv}`;
  }
  return guard + transcript.slice(-budget);
}

function normalizeParsedCalls(
  rawCalls: unknown,
  allowedNames: Set<string>,
  schemas?: Map<string, JsonSchemaLike>
): ParsedGambiarraToolCall[] {
  if (!Array.isArray(rawCalls)) throw new Error('GAMBIARRA_TOOL_PROTOCOL_INVALID: lista de chamadas ausente ou inválida.');
  const calls: ParsedGambiarraToolCall[] = [];
  if (rawCalls.length === 0 || rawCalls.length > 8) {
    throw new Error('GAMBIARRA_TOOL_PROTOCOL_INVALID: quantidade de chamadas fora do limite (1-8).');
  }
  for (const item of rawCalls) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('GAMBIARRA_TOOL_PROTOCOL_INVALID: chamada de ferramenta malformada.');
    }
    const rec = item as Record<string, unknown>;
    const fnObj = rec.function && typeof rec.function === 'object' ? (rec.function as Record<string, unknown>) : rec;
    const name = String(fnObj.name || '').trim();
    if (!name || !allowedNames.has(name)) {
      throw new Error('GAMBIARRA_TOOL_UNKNOWN: ferramenta ausente ou não autorizada no catálogo.');
    }
    let argsObj: Record<string, unknown> = {};
    const rawArgs = fnObj.arguments ?? rec.arguments ?? rec.args ?? {};
    if (typeof rawArgs === 'string') {
      let parsedArgs: unknown;
      try {
        parsedArgs = JSON.parse(rawArgs);
      } catch {
        throw new Error(`GAMBIARRA_TOOL_ARGUMENTS_INVALID: JSON inválido para ${name}.`);
      }
      if (!parsedArgs || typeof parsedArgs !== 'object' || Array.isArray(parsedArgs)) {
        throw new Error(`GAMBIARRA_TOOL_ARGUMENTS_INVALID: argumentos de ${name} devem ser um objeto JSON.`);
      }
      argsObj = parsedArgs as Record<string, unknown>;
    } else if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
      argsObj = rawArgs as Record<string, unknown>;
    } else {
      throw new Error(`GAMBIARRA_TOOL_ARGUMENTS_INVALID: argumentos ausentes ou inválidos para ${name}.`);
    }
    const schema = schemas?.get(name);
    if (schema) {
      const validationErrors = validateToolArguments(argsObj, schema);
      if (validationErrors.length) {
        throw new Error(`GAMBIARRA_TOOL_SCHEMA_INVALID: ${name}: ${validationErrors.slice(0, 8).join('; ')}`);
      }
    }
    calls.push({
      id: `call_gb_${randomUUID().slice(0, 8)}`,
      type: 'function',
      function: {
        name,
        arguments: JSON.stringify(argsObj),
      },
    });
  }
  return calls;
}

export function parseGambiarraToolCalls(
  rawText: string,
  allowedNames: Set<string>,
  toolDefinitions?: GambiarraToolDefinition[]
): { toolCalls: ParsedGambiarraToolCall[]; cleanedText: string } {
  const text = String(rawText || '');
  const schemas = new Map<string, JsonSchemaLike>();
  for (const tool of toolDefinitions || []) {
    const fn = tool.function || tool;
    const name = String(fn.name || '').trim();
    if (name && fn.parameters && typeof fn.parameters === 'object') schemas.set(name, fn.parameters as JsonSchemaLike);
  }
  if (allowedNames.size === 0 || !text.trim()) {
    return { toolCalls: [], cleanedText: text.trim() };
  }

  // 1. Primary delimiter protocol
  const startIdx = text.indexOf(TOOL_START_TAG);
  const endIdx = text.indexOf(TOOL_END_TAG);
  if (startIdx !== -1 && endIdx > startIdx) {
    const jsonPart = text.slice(startIdx + TOOL_START_TAG.length, endIdx).trim();
    const cleaned = (text.slice(0, startIdx) + '\n' + text.slice(endIdx + TOOL_END_TAG.length)).trim();
    try {
      const stripped = jsonPart.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      const parsed = JSON.parse(stripped) as Record<string, unknown> | unknown[];
      const arr = Array.isArray(parsed)
        ? parsed
        : (parsed.calls ?? parsed.tool_calls ?? (parsed.name ? [parsed] : []));
      const calls = normalizeParsedCalls(arr, allowedNames, schemas);
      if (calls.length > 0) {
        return { toolCalls: calls, cleanedText: cleaned };
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('GAMBIARRA_')) throw error;
      throw new Error('GAMBIARRA_TOOL_PROTOCOL_INVALID: bloco A30_TOOL_CALLS contém JSON inválido.');
    }
  }

  // 2. Fallback: fenced JSON block containing { "calls": [...] } or { "tool_calls": [...] }
  const fenceMatch = text.match(/```(?:json)?\s*(\{[\s\S]*?"(?:calls|tool_calls)"[\s\S]*?\})\s*```/i);
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1]) as Record<string, unknown>;
      const calls = normalizeParsedCalls(parsed.calls ?? parsed.tool_calls, allowedNames, schemas);
      if (calls.length > 0) {
        const cleaned = text.replace(fenceMatch[0], '').trim();
        return { toolCalls: calls, cleanedText: cleaned };
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('GAMBIARRA_')) throw error;
      throw new Error('GAMBIARRA_TOOL_PROTOCOL_INVALID: bloco JSON de ferramenta inválido.');
    }
  }

  if (text.includes(TOOL_START_TAG) || text.includes(TOOL_END_TAG)) {
    throw new Error('GAMBIARRA_TOOL_PROTOCOL_INVALID: delimitadores de chamada incompletos.');
  }
  return { toolCalls: [], cleanedText: stripInternalReminderBlocks(text) };
}

export async function generateGambiarraCompletion(
  options: GambiarraCompletionOptions
): Promise<Record<string, unknown>> {
  const hasNonTextParts = options.messages.some(
    (message) =>
      Array.isArray(message.content) &&
      message.content.some(
        (part) => !part || typeof part !== 'object' || (part as Record<string, unknown>).type !== 'text'
      )
  );
  if (hasNonTextParts) {
    throw new Error(
      'GAMBIARRA_TEXT_ONLY: anexos visuais/áudio precisam ser convertidos em texto ou analisados por um modelo multimodal.'
    );
  }

  const toolsActive = Boolean(options.withTools && Array.isArray(options.tools) && options.tools.length > 0);
  const catalog = toolsActive && options.tools ? extractCompactToolsCatalog(options.tools) : { names: new Set<string>(), text: '' };
  const prompt = buildGambiarraPrompt(options.messages, options.maxPromptChars ?? 15_500, {
    tools: options.tools,
    withTools: toolsActive,
  });
  if (!prompt.trim()) throw new Error('GAMBIARRA_EMPTY_PROMPT: nenhuma mensagem textual foi fornecida.');

  const requested = String(options.requestedModel || '').trim();
  const scope = String(options.scope || 'general').replace(/[^a-z0-9_-]/gi, '_').slice(0, 32) || 'general';
  const identity = String(options.sessionId || 'shared').slice(0, 100);
  const sessionKey = 'a30-' + scope + '-' + createHash('sha256').update(identity).digest('hex').slice(0, 16);
  const availableAgents = await getGambiarraAgents(options.hostContext);
  const selectedAgent = selectGambiarraProviderAgent(availableAgents);
  const attempts = buildGambiarraModelAttemptOrder(requested);
  const errors: string[] = [];
  let result: Awaited<ReturnType<typeof runGambiarraPrompt>> | undefined;
  let model = '';
  for (let index = 0; index < attempts.length; index++) {
    const candidate = attempts[index];
    try {
      if (!parseGambiarraModelRef(candidate)) throw new Error('Modelo inv?lido no cat?logo aprovado: ' + candidate);
      result = await runGambiarraPrompt({ a30SessionId: sessionKey + '-attempt-' + (index + 1) + '-' + createHash('sha256').update(candidate).digest('hex').slice(0, 8), text: prompt, model: candidate, title: 'A30 ' + scope + ' ? Gambiarra ? Provider Adapter', agent: selectedAgent, scope, hostContext: options.hostContext, workspaceRoot: options.workspaceRoot, permissionProfile: 'provider-adapter', timeoutMs: GAMBIARRA_MODEL_ATTEMPT_TIMEOUT_MS });
      model = candidate; break;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error); errors.push(candidate + ': ' + message.slice(0, 500));
      if (!isGambiarraFallbackEligibleError(error)) throw error;
    }
  }
  if (!result) throw new Error('GAMBIARRA_MODEL_QUEUE_EXHAUSTED: nenhuma das ' + attempts.length + ' tentativas concluiu. ' + errors.join(' | '));

  const { toolCalls, cleanedText } = toolsActive
    ? parseGambiarraToolCalls(result.text, catalog.names, options.tools)
    : { toolCalls: [], cleanedText: stripInternalReminderBlocks(result.text) };

  if (toolCalls.length === 0 && !cleanedText.trim()) {
    throw new Error('GAMBIARRA_EMPTY_ASSISTANT_RESPONSE: o modelo não produziu conteúdo visível após remover eventos internos.');
  }

  if (toolCalls.length > 0) {
    return {
      id: `chatcmpl-gambiarra-${randomUUID()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: result.model || model || 'gambiarra/default',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: cleanedText || null,
            tool_calls: toolCalls,
          },
          finish_reason: 'tool_calls',
        },
      ],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      _provider: 'gambiarra',
      _fallbackAttempts: errors.length + 1,
      _fallbackErrors: errors,
      _transport: result.transport,
      _agent: result.agent,
      _actualModel: result.model || model || 'gambiarra/default',
      _gambiarraSessionId: result.sessionId,
      _gambiarraWorkspaceRoot: result.workspaceRoot,
      _gambiarraToolSteps: result.toolSteps,
    };
  }

  return {
    id: `chatcmpl-gambiarra-${randomUUID()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: result.model || model || 'gambiarra/default',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: cleanedText },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    _provider: 'gambiarra',
    _fallbackAttempts: errors.length + 1,
    _fallbackErrors: errors,
    _transport: result.transport,
    _agent: result.agent,
    _actualModel: result.model || model || 'gambiarra/default',
    _gambiarraSessionId: result.sessionId,
    _gambiarraWorkspaceRoot: result.workspaceRoot,
    _gambiarraToolSteps: result.toolSteps,
  };
}
