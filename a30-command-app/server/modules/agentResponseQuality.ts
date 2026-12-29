export interface AgentToolSummary {
  name: string;
  outputSummary?: string;
}

export function buildAgentFallbackText(toolResults: AgentToolSummary[]): string {
  const observed = toolResults
    .filter((item) => item.name.trim())
    .slice(0, 12)
    .map((item) => '- ' + item.name + ': ' + String(item.outputSummary || 'A ferramenta não forneceu resumo.').slice(0, 260));
  if (observed.length === 0) {
    return 'Não consegui produzir uma resposta textual nesta tentativa. Nenhuma ação ou conclusão foi confirmada.';
  }
  return 'O modelo não produziu um resumo final. Estes são os resultados efetivamente registrados pelas ferramentas:\n'
    + observed.join('\n')
    + '\nA resposta foi preservada sem presumir sucesso além do que os resultados mostram.';
}

export function ensureNonEmptyAgentText(candidate: unknown, toolResults: AgentToolSummary[]): string {
  const text = String(candidate ?? '').trim();
  return text || buildAgentFallbackText(toolResults);
}

export function isToolOutputFailure(rawOutput: unknown): boolean {
  const output = String(rawOutput ?? '').trim();
  if (!output) return true;
  if (/^(?:erro|falha)\b/i.test(output) || /\b(?:traceback|exception|modulenotfounderror|command not found)\b/i.test(output)) {
    return true;
  }
  try {
    const parsed = JSON.parse(output) as Record<string, unknown>;
    if (parsed.ok === false || parsed.isError === true || parsed.status === 'error' || parsed.status === 'failed') {
      return true;
    }
    if (typeof parsed.error === 'string' && parsed.error.trim() && parsed.ok !== true) return true;
  } catch {
    // Plain-text success/result output is not a failure by itself.
  }
  return false;
}
