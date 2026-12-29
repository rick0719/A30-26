/**
 * A30 Optional Local Ollama Router
 * Verifica se o Ollama esta ativo localmente e oferece execucao offline
 * sem remover ou alterar o Gemini Live ou a IA da NVIDIA.
 */

export async function probeOllama(baseUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434') {
  const clean = baseUrl.replace(/\/+$/, '');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const resp = await fetch(`${clean}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) return { online: false, baseUrl: clean, models: [] };
    const data = (await resp.json()) as { models?: Array<{ name: string; size?: number }> };
    return {
      online: true,
      baseUrl: clean,
      models: (data.models || []).map((m) => m.name),
    };
  } catch {
    return { online: false, baseUrl: clean, models: [] };
  }
}
