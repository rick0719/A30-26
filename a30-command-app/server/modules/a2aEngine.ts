/**
 * A30 A2A Engine (Agent-to-Agent Protocol — Google A2A JSON-RPC 2.0)
 * Expoe /.well-known/agent.json e /api/a2a/rpc para interoperabilidade entre agentes.
 */
import { eventBus } from './eventBus.ts';
import { hybridIndex } from './hybridSearch.ts';
import { generateMorningDigest } from './morningDigest.ts';
import { mcpEngine } from './mcpEngine.ts';

export interface A2AAgentCard {
  name: string;
  description: string;
  url: string;
  version: string;
  capabilities: { streaming: boolean; pushNotifications: boolean };
  skills: Array<{ id: string; name: string; description: string }>;
}

export function buildAgentCard(baseUrl: string): A2AAgentCard {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  return {
    name: 'A30 Command Agent',
    description: 'Assistente remoto multimodal com Pilot AXTree, MCP, Workflows DAG, memoria hibrida e Self-Dev.',
    url: `${cleanUrl}/api/a2a/rpc`,
    version: '2.0.0',
    capabilities: { streaming: false, pushNotifications: false },
    skills: [
      { id: 'hybrid_search', name: 'Busca Hibrida', description: 'Pesquisa BM25 + vetorial RRF no conhecimento local.' },
      { id: 'morning_digest', name: 'Morning Digest', description: 'Sintetiza o resumo diario do usuario.' },
      { id: 'mcp_tools', name: 'MCP Tools', description: 'Lista e executa ferramentas registradas no servidor MCP A30.' },
    ],
  };
}

export async function handleA2ARpc(payload: {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}) {
  const id = payload?.id ?? null;
  const method = String(payload?.method || '');
  const params = payload?.params || {};

  eventBus.emit('a2a.called', 'a2aServer', { method });

  if (method === 'agent/capabilities' || method === 'agent/info') {
    return {
      jsonrpc: '2.0',
      id,
      result: buildAgentCard(String(params.baseUrl || 'http://127.0.0.1:3000')),
    };
  }

  if (method === 'tasks/send') {
    const taskId = String(params.id || `a2a_${Date.now()}`);
    const text = String(params.message || params.text || '').trim();
    let answer = '';
    if (/digest|resumo/i.test(text)) {
      answer = generateMorningDigest().markdown;
    } else if (/tools|mcp/i.test(text)) {
      answer = JSON.stringify(mcpEngine.listLocalTools().map((t) => t.name));
    } else {
      const hits = hybridIndex.search(text || 'a30', 3);
      answer = hits.length
        ? hits.map((h, i) => `[${i + 1}] (${h.source}) ${h.text}`).join('\n\n')
        : `Tarefa recebida pelo A30 A2A (${taskId}): "${text}".`;
    }
    return {
      jsonrpc: '2.0',
      id,
      result: {
        id: taskId,
        status: { state: 'completed' },
        artifacts: [{ type: 'text', text: answer }],
      },
    };
  }

  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Metodo A2A nao suportado: ${method}` } };
}
