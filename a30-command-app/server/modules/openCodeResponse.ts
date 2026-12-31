export interface OpenCodeAssistantResponse {
  text: string;
  model?: string;
  finish?: string;
  error?: string;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : undefined;
}

function assistantMessage(value: unknown): boolean {
  const item = asRecord(value);
  const info = asRecord(item?.info);
  return item?.type === 'assistant' || item?.role === 'assistant' || info?.role === 'assistant';
}

function readError(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  const error = asRecord(value);
  if (!error) return '';
  const data = asRecord(error.data);
  return String(error.message || data?.message || error.name || '').trim();
}

/**
 * Adapts the actual OpenCode SDK SessionMessagesResponse to the A30 result
 * contract. Historical messages can be excluded by passing their IDs.
 */
export function extractOpenCodeAssistantResponse(
  response: unknown,
  baselineIds: ReadonlySet<string> = new Set(),
): OpenCodeAssistantResponse {
  const envelope = asRecord(response);
  const items = Array.isArray(response)
    ? response
    : Array.isArray(envelope?.data)
      ? envelope.data
      : Array.isArray(envelope?.messages)
        ? envelope.messages
        : [];

  const latest = [...items].reverse().find((item) => {
    if (!assistantMessage(item)) return false;
    const record = asRecord(item);
    const id = String(record?.id || '').trim();
    return !id || !baselineIds.has(id);
  });
  const record = asRecord(latest);
  if (!record) return { text: '' };

  const info = asRecord(record.info);
  const rawContent = record.content ?? record.parts;
  let text = '';
  if (typeof rawContent === 'string') {
    text = rawContent.trim();
  } else if (Array.isArray(rawContent)) {
    text = rawContent
      .filter((part) => {
        const item = asRecord(part);
        return item?.type === 'text' || (!item?.type && typeof item?.text === 'string');
      })
      .map((part) => String(asRecord(part)?.text || '').trim())
      .filter(Boolean)
      .join('\n')
      .trim();
  } else if (typeof record.text === 'string') {
    text = record.text.trim();
  }

  const finish = String(record.finish || info?.finish || '').trim();
  const error = readError(record.error || info?.error);
  const modelRecord = asRecord(record.model) || asRecord(info?.model);
  const model = String(modelRecord?.modelID || modelRecord?.id || record.model || info?.model || '').trim();

  return {
    text,
    ...(model ? { model } : {}),
    ...(finish ? { finish } : {}),
    ...(error ? { error } : {}),
  };
}
