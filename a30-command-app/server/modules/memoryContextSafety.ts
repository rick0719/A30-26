import { safeSlice } from '../../src/lib/skillHelpers.ts';

type DashboardDigestMessage = {
  role?: string;
  content?: string;
  toolSteps?: Array<{ name?: string }>;
};

type EpisodicPromptEntry = {
  role: string;
  tab: string;
  content: string;
  snippet?: string;
  toolsUsed?: string[];
  timestamp: number;
};

export function buildDashboardMemoryDigestTranscript(messages: DashboardDigestMessage[]): string {
  const entries = messages.map((message) => {
    if (message.role === 'user') {
      return {
        source: 'historical_user_message',
        content: safeSlice(String(message.content || '').replace(/\\s+/g, ' ').trim(), 0, 380),
      };
    }
    return {
      source: 'assistant_observed_actions_only',
      actions: [...new Set((message.toolSteps || []).map((step) => String(step.name || '').trim()).filter(Boolean))].slice(0, 12),
    };
  }).filter((entry) => entry.source === 'assistant_observed_actions_only'
    ? Boolean((entry as { actions?: string[] }).actions?.length)
    : Boolean((entry as { content?: string }).content));
  return JSON.stringify(entries);
}

export function formatEpisodicMemoryPromptEntry(hit: EpisodicPromptEntry): string {
  const dateStr = new Date(hit.timestamp).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  if (hit.role === 'assistant') {
    const actions = [...new Set((hit.toolsUsed || []).map((name) => String(name).trim()).filter(Boolean))].slice(0, 8);
    return `- [${hit.tab} · ${dateStr} · IA anterior] conteúdo da resposta omitido${actions.length ? ` · ações observadas: ${actions.join(', ')}` : ''}`;
  }
  return `- [${hit.tab} · ${dateStr} · usuário] ${safeSlice(hit.snippet || hit.content, 0, 220)}`;
}
