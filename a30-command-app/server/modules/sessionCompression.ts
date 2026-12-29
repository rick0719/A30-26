/**
 * A30 Session Compression
 * Compacta historicos longos de conversa preservando turnos recentes,
 * decisoes-chave e resumo condensado sem estourar o limite de tokens.
 */

export interface CompressibleMessage {
  role: 'user' | 'assistant' | 'system' | string;
  content: string;
  timestamp?: number;
}

export interface CompressionResult {
  originalCount: number;
  compressedCount: number;
  originalTokensEst: number;
  compressedTokensEst: number;
  savedTokensEst: number;
  ratio: number;
  summary: string;
  messages: CompressibleMessage[];
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function extractKeySentences(messages: CompressibleMessage[], maxItems = 12): string[] {
  const highlights: string[] = [];
  const seen = new Set<string>();
  const keyPattern = /(decid|lembr|importan|configur|erro|corrig|crie|criad|tarefa|agend|url|porta|arquivo|senha|token|backup|skill|projeto)/i;

  for (const m of messages) {
    const clean = String(m.content || '').replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const parts = clean.split(/(?<=[.!?])\s+/);
    for (const part of parts) {
      const s = part.trim();
      if (s.length < 18 || s.length > 220) continue;
      if (keyPattern.test(s) || highlights.length < 4) {
        const norm = s.toLowerCase();
        if (!seen.has(norm)) {
          seen.add(norm);
          highlights.push(`[${m.role}] ${s}`);
          if (highlights.length >= maxItems) return highlights;
        }
      }
    }
  }
  return highlights;
}

export function compressSessionHistory(
  messages: CompressibleMessage[],
  opts?: { keepRecent?: number; maxSummaryChars?: number }
): CompressionResult {
  const keepRecent = Math.max(2, opts?.keepRecent ?? 6);
  const maxSummaryChars = Math.max(300, opts?.maxSummaryChars ?? 1600);

  const originalTokensEst = messages.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  if (messages.length <= keepRecent) {
    return {
      originalCount: messages.length,
      compressedCount: messages.length,
      originalTokensEst,
      compressedTokensEst: originalTokensEst,
      savedTokensEst: 0,
      ratio: 1,
      summary: '',
      messages: [...messages],
    };
  }

  const systemPinned = messages.filter((m) => m.role === 'system');
  const nonSystem = messages.filter((m) => m.role !== 'system');
  const splitAt = Math.max(0, nonSystem.length - keepRecent);
  const oldTurns = nonSystem.slice(0, splitAt);
  const recentTurns = nonSystem.slice(splitAt);

  const oldChars = oldTurns.reduce((sum, m) => sum + (m.content?.length || 0), 0);
  const dynamicBudget = Math.max(80, Math.min(maxSummaryChars, Math.floor(oldChars * 0.65)));
  const bullets = extractKeySentences(oldTurns, 14);
  let summary = bullets.length
    ? `Resumo (${oldTurns.length} msgs):\n- ${bullets.join('\n- ')}`
    : `Resumo: ${oldTurns.length} mensagens anteriores.`;
  if (summary.length > dynamicBudget) {
    summary = `${summary.slice(0, Math.max(40, dynamicBudget - 12))}... (resumo)`;
  }

  const compressed: CompressibleMessage[] = [
    ...systemPinned,
    { role: 'system', content: summary, timestamp: Date.now() },
    ...recentTurns,
  ];
  const compressedTokensEst = compressed.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  const savedTokensEst = Math.max(0, originalTokensEst - compressedTokensEst);

  return {
    originalCount: messages.length,
    compressedCount: compressed.length,
    originalTokensEst,
    compressedTokensEst,
    savedTokensEst,
    ratio: originalTokensEst > 0 ? Number((compressedTokensEst / originalTokensEst).toFixed(3)) : 1,
    summary,
    messages: compressed,
  };
}
