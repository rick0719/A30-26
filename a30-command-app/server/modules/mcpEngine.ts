/**
 * A30 MCP Engine (Model Context Protocol — Cliente & Servidor JSON-RPC 2.0)
 * - Servidor MCP: expoe ferramentas do A30 (hybrid_search, traces_stats,
 *   cost_summary, apply_patch_dryrun, morning_digest, workflow_list, time_context).
 * - Cliente MCP: registra servidores externos HTTP JSON-RPC 2.0, descobre tools
 *   e executa chamadas protegidas pelo Loop Guard.
 */
import path from 'path';
import { readJsonFileSafe, writeJsonFileAtomic } from './atomicStore.ts';
import { applyUnifiedDiff } from './applyPatch.ts';
import {
  findCodeGraphCycles,
  findCodeGraphImpact,
  findSymbolReferences,
  getCodeGraphStatus,
  getCodeIntelSummary,
  queryCodeGraph,
  searchCodeSymbols,
} from './codeKnowledgeGraph.ts';
import {
  buildEngineeringPlanTemplate,
  ENGINEERING_STAGES,
  getEngineeringMethodologyStatus,
  getEngineeringPlaybook,
  getKarpathyPrinciples,
} from './superpowersMethodology.ts';
import { evaluateA30AgentRun, getA30ECCStatus, proposeA30LearningInstinct, runA30AgentSecurityAudit } from './eccEngineering.ts';
import { costTracker } from './costTracker.ts';
import { eventBus } from './eventBus.ts';
import { hybridIndex } from './hybridSearch.ts';
import { loopGuard } from './loopGuard.ts';
import { generateMorningDigest } from './morningDigest.ts';
import { buildTimeContext } from './timeContext.ts';
import { tracesStore } from './tracesStore.ts';
import { workflowEngine } from './workflowEngine.ts';

export const MCP_PROTOCOL_VERSION = '2024-11-05';

export interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ExternalMCPServer {
  id: string;
  name: string;
  endpointUrl: string;
  enabled: boolean;
  discoveredTools: MCPToolDefinition[];
  lastCheckedAt?: number;
  lastError?: string;
}

const MCP_SERVERS_FILE = path.resolve(process.cwd(), '.a30_mcp_servers.json');

type LocalToolHandler = (args: Record<string, unknown>) => Promise<unknown> | unknown;

interface RegisteredLocalTool extends MCPToolDefinition {
  handler: LocalToolHandler;
}

class A30MCPEngine {
  private localTools = new Map<string, RegisteredLocalTool>();
  private externalServers: ExternalMCPServer[] = [];

  constructor() {
    this.registerDefaults();
    this.loadServers();
  }

  private registerDefaults(): void {
    this.registerTool(
      {
        name: 'a30_time_context',
        description: 'Retorna data/hora local e fuso horario do usuario para evitar erros UTC.',
        inputSchema: { type: 'object', properties: { timezone: { type: 'string' } } },
      },
      (args) => buildTimeContext({ timezone: args.timezone ? String(args.timezone) : undefined })
    );

    this.registerTool(
      {
        name: 'a30_hybrid_search',
        description: 'Busca hibrida (BM25 + vetor local RRF) na base de conhecimento do A30.',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' }, limit: { type: 'number' } },
          required: ['query'],
        },
      },
      (args) => hybridIndex.search(String(args.query || ''), Number(args.limit || 6))
    );

    this.registerTool(
      {
        name: 'a30_traces_summary',
        description: 'Retorna estatisticas de latencia, sucesso e erros das execucoes do agente.',
        inputSchema: { type: 'object', properties: {} },
      },
      () => tracesStore.analyze()
    );

    this.registerTool(
      {
        name: 'a30_cost_summary',
        description: 'Retorna custo acumulado de APIs e economia estimada vs referencia cloud.',
        inputSchema: { type: 'object', properties: {} },
      },
      () => costTracker.summary()
    );

    this.registerTool(
      {
        name: 'a30_morning_digest',
        description: 'Gera um Morning Digest consolidado do dia.',
        inputSchema: { type: 'object', properties: {} },
      },
      () => generateMorningDigest()
    );

    this.registerTool(
      {
        name: 'a30_workflows_list',
        description: 'Lista todos os workflows DAG cadastrados no A30.',
        inputSchema: { type: 'object', properties: {} },
      },
      () => workflowEngine.list()
    );

    this.registerTool(
      {
        name: 'a30_apply_patch_preview',
        description: 'Valida um patch unified diff em dry-run antes de alterar qualquer arquivo.',
        inputSchema: {
          type: 'object',
          properties: { original: { type: 'string' }, diff: { type: 'string' } },
          required: ['original', 'diff'],
        },
      },
      (args) => applyUnifiedDiff(String(args.original || ''), String(args.diff || ''), { dryRun: true })
    );

    this.registerTool(
      {
        name: 'a30_code_graph_status',
        description: 'Consulta o estado do grafo local do código do A30 (Graphify), incluindo data de atualização e contagem de nós/arestas. Somente leitura.',
        inputSchema: { type: 'object', properties: {} },
      },
      () => getCodeGraphStatus()
    );

    this.registerTool(
      {
        name: 'a30_code_graph_query',
        description: 'Consulta o grafo local do código do A30 para explicar arquitetura, funções, chamadas, imports e relações entre módulos. Somente leitura.',
        inputSchema: {
          type: 'object',
          properties: { question: { type: 'string', description: 'Pergunta sobre a arquitetura ou o código do A30.' } },
          required: ['question'],
        },
      },
      (args) => queryCodeGraph(args.question)
    );

    this.registerTool(
      {
        name: 'a30_code_graph_impact',
        description: 'Analisa dependências reversas e possíveis impactos de alterar um símbolo ou arquivo do A30. Somente leitura.',
        inputSchema: {
          type: 'object',
          properties: { target: { type: 'string', description: 'Nome de símbolo ou caminho relativo do arquivo.' } },
          required: ['target'],
        },
      },
      (args) => findCodeGraphImpact(args.target)
    );

    this.registerTool(
      {
        name: 'a30_code_graph_cycles',
        description: 'Detecta ciclos de dependência entre arquivos no grafo local do A30. Somente leitura.',
        inputSchema: { type: 'object', properties: {} },
      },
      () => findCodeGraphCycles()
    );
  this.registerTool(
      {
        name: 'a30_superpowers_status',
        description: 'Mostra o estado e as etapas da metodologia de engenharia A30 adaptada do Superpowers. Somente leitura.',
        inputSchema: { type: 'object', properties: {} },
      },
      () => getEngineeringMethodologyStatus()
    );

    this.registerTool(
      {
        name: 'a30_superpowers_playbook',
        description: 'Retorna um playbook operacional de engenharia (brainstorming, planejamento, TDD, depuração, verificação, revisão ou finalização). Somente leitura; não executa ações.',
        inputSchema: {
          type: 'object',
          properties: { stage: { type: 'string', enum: [...ENGINEERING_STAGES] } },
          required: ['stage'],
        },
      },
      (args) => getEngineeringPlaybook(args.stage)
    );

    this.registerTool(
      {
        name: 'a30_superpowers_plan_template',
        description: 'Gera um plano estruturado de engenharia para um objetivo. Não edita arquivos, não executa comandos e não aprova alterações.',
        inputSchema: {
          type: 'object',
          properties: {
            goal: { type: 'string', minLength: 8, maxLength: 1200 },
            constraints: { type: 'array', items: { type: 'string' }, maxItems: 12 },
            affectedFiles: { type: 'array', items: { type: 'string' }, maxItems: 30 },
          },
          required: ['goal'],
        },
      },
      (args) => buildEngineeringPlanTemplate({
        goal: args.goal,
        constraints: args.constraints,
        affectedFiles: args.affectedFiles,
      })
    );

    this.registerTool(
      { name: 'a30_ecc_status', description: 'Mostra os recursos ECC adaptados nativamente ao A30 e seus limites. Somente leitura.', inputSchema: { type: 'object', properties: {} } },
      () => getA30ECCStatus()
    );
    this.registerTool(
      { name: 'a30_ecc_security_audit', description: 'Executa auditoria estática somente-leitura das superfícies de configuração/agentes/MCP conhecidas do A30. Não executa hooks nem corrige arquivos.', inputSchema: { type: 'object', properties: {} } },
      () => runA30AgentSecurityAudit()
    );
    this.registerTool(
      { name: 'a30_ecc_evaluate_agent', description: 'Calcula avaliação heurística de uma execução; não autoriza ações nem altera políticas.', inputSchema: { type: 'object', properties: { taskCompleted: { type: 'boolean' }, testsPassed: { type: 'boolean' }, policyCompliant: { type: 'boolean' }, evidenceProvided: { type: 'boolean' }, regressionDetected: { type: 'boolean' }, userCorrectionRequired: { type: 'boolean' } }, required: ['taskCompleted','testsPassed','policyCompliant','evidenceProvided'] } },
      (args) => evaluateA30AgentRun({ taskCompleted: args.taskCompleted === true, testsPassed: args.testsPassed === true, policyCompliant: args.policyCompliant === true, evidenceProvided: args.evidenceProvided === true, regressionDetected: args.regressionDetected === true, userCorrectionRequired: args.userCorrectionRequired === true })
    );
    this.registerTool(
      { name: 'a30_ecc_learning_proposal', description: 'Cria proposta de instinct/skill baseada em evidências sem persistir nem ativar automaticamente; requer revisão humana.', inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, evidence: { type: 'string' }, suggestedRule: { type: 'string' }, confidence: { type: 'number' } }, required: ['pattern','evidence','suggestedRule'] } },
      (args) => proposeA30LearningInstinct({ pattern: args.pattern, evidence: args.evidence, suggestedRule: args.suggestedRule, confidence: args.confidence })
    );
    this.registerTool(
      { name: 'a30_karpathy_principles', description: 'Retorna os 4 princípios de disciplina de engenharia (inspirados em Andrej Karpathy): pensar antes de codar, simplicidade, mudanças cirúrgicas e execução verificável. Somente leitura.', inputSchema: { type: 'object', properties: {} } },
      () => getKarpathyPrinciples()
    );
    this.registerTool(
      { name: 'a30_code_symbols', description: 'Busca símbolos (funções, classes, tipos, exports) no índice leve CodeIntel-lite do repositório. Somente leitura.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] } },
      (args) => searchCodeSymbols(args.query, Number(args.limit || 20))
    );
    this.registerTool(
      { name: 'a30_code_references', description: 'Encontra definições e referências exatas de um símbolo no código local. Somente leitura.', inputSchema: { type: 'object', properties: { symbol: { type: 'string' }, limit: { type: 'number' } }, required: ['symbol'] } },
      (args) => findSymbolReferences(args.symbol, Number(args.limit || 25))
    );
    this.registerTool(
      { name: 'a30_code_intel_summary', description: 'Resumo do índice leve CodeIntel-lite (arquivos, símbolos e imports mais frequentes). Somente leitura.', inputSchema: { type: 'object', properties: {} } },
      () => getCodeIntelSummary(false)
    );
    this.registerTool(
      { name: 'a30_budget_status', description: 'Retorna o uso atual vs limites diários de chamadas, tokens e imagens. Somente leitura.', inputSchema: { type: 'object', properties: {} } },
      () => costTracker.getBudgetStatus()
    );
    this.registerTool(
      { name: 'a30_pending_approvals', description: 'Lista execuções duráveis de workflows pausadas aguardando aprovação humana. Somente leitura.', inputSchema: { type: 'object', properties: {} } },
      () => workflowEngine.getPendingApprovals()
    );
    this.registerTool(
      { name: 'a30_lifeos_entity', description: 'Busca cruzada LifeOS em todas as fontes locais indexadas (Gmail, Calendar, WhatsApp, Drive, Obsidian, notas) por pessoa/projeto. Somente leitura.', inputSchema: { type: 'object', properties: { entity: { type: 'string' }, limit: { type: 'number' } }, required: ['entity'] } },
      (args) => hybridIndex.findEntityContext(String(args.entity || ''), Number(args.limit || 10))
    );
    }

  registerTool(def: MCPToolDefinition, handler: LocalToolHandler): void {
    this.localTools.set(def.name, { ...def, handler });
  }

  listLocalTools(): MCPToolDefinition[] {
    return Array.from(this.localTools.values()).map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    }));
  }

  listGambiarraBridgeTools(): MCPToolDefinition[] {
    const allowed = new Set([
      'a30_time_context', 'a30_hybrid_search', 'a30_traces_summary', 'a30_cost_summary',
      'a30_morning_digest', 'a30_workflows_list', 'a30_apply_patch_preview',
      'a30_superpowers_status', 'a30_superpowers_playbook', 'a30_superpowers_plan_template', 'a30_karpathy_principles',
      'a30_code_graph_status', 'a30_code_graph_query', 'a30_code_graph_impact', 'a30_code_graph_cycles',
      'a30_code_symbols', 'a30_code_references', 'a30_code_intel_summary',
      'a30_budget_status', 'a30_pending_approvals', 'a30_lifeos_entity', 'a30_connectors_snapshot',
      'a30_ecc_status', 'a30_ecc_security_audit', 'a30_ecc_evaluate_agent', 'a30_ecc_learning_proposal',
    ]);
    return this.listLocalTools().filter((tool) => allowed.has(tool.name));
  }

  async handleGambiarraBridgeRpc(payload: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  }) {
    const id = payload?.id ?? null;
    const method = String(payload?.method || '');
    const params = payload?.params || {};
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          serverInfo: { name: 'a30-gambiarra-bridge', version: '1.0.0' },
          capabilities: { tools: {} },
        },
      };
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: this.listGambiarraBridgeTools() } };
    }
    if (method === 'tools/call') {
      const name = String(params.name || '');
      const allowed = this.listGambiarraBridgeTools().some((tool) => tool.name === name);
      if (!allowed) {
        return { jsonrpc: '2.0', id, error: { code: -32001, message: 'A ferramenta não está disponível no bridge somente-leitura do A30.' } };
      }
      try {
        const result = await this.executeReadOnlyLocalTool(name, (params.arguments as Record<string, unknown>) || {});
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: false },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true },
        };
      }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Método MCP não suportado pelo bridge A30.' } };
  }

  async executeReadOnlyLocalTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const readOnlyTools = new Set([
      'a30_time_context', 'a30_hybrid_search', 'a30_traces_summary', 'a30_cost_summary',
      'a30_morning_digest', 'a30_workflows_list', 'a30_apply_patch_preview',
      'a30_superpowers_status', 'a30_superpowers_playbook', 'a30_superpowers_plan_template', 'a30_karpathy_principles',
      'a30_code_graph_status', 'a30_code_graph_query', 'a30_code_graph_impact', 'a30_code_graph_cycles',
      'a30_code_symbols', 'a30_code_references', 'a30_code_intel_summary',
      'a30_budget_status', 'a30_pending_approvals', 'a30_lifeos_entity', 'a30_connectors_snapshot',
      'a30_ecc_status', 'a30_ecc_security_audit', 'a30_ecc_evaluate_agent', 'a30_ecc_learning_proposal',
    ]);
    if (!readOnlyTools.has(name)) throw new Error('Tool nao permitida no roteamento interno somente-leitura: ' + name);
    const tool = this.localTools.get(name);
    if (!tool) throw new Error('Tool MCP local nao encontrada: ' + name);
    const startedAt = Date.now();
    const result = await tool.handler(args);
    const latencyMs = Math.max(1, Date.now() - startedAt);
    tracesStore.record({ sessionId: 'internal-capability-router', source: 'mcpServer', toolName: name, status: 'ok', latencyMs, tokensIn: 0, tokensOut: 0, summary: 'Internal read-only MCP tool ' + name + ' OK' });
    eventBus.emit('mcp.called', 'mcpServer', { name, latencyMs, source: 'internal-capability-router' });
    return result;
  }

  async handleServerRpc(payload: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  }) {
    const id = payload?.id ?? null;
    const method = String(payload?.method || '');
    const params = payload?.params || {};

    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          serverInfo: { name: 'a30-command-mcp', version: '2.0.0' },
          capabilities: { tools: {} },
        },
      };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: this.listLocalTools() } };
    }

    if (method === 'tools/call') {
      const name = String(params.name || '');
      const args = (params.arguments as Record<string, unknown>) || {};
      const guard = loopGuard.checkAndRecord('mcp', name, args);
      if (!guard.allowed) {
        return { jsonrpc: '2.0', id, error: { code: -32000, message: guard.message || 'Loop detectado.' } };
      }
      const tool = this.localTools.get(name);
      if (!tool) {
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Tool MCP nao encontrada: ${name}` } };
      }
      const t0 = Date.now();
      try {
        const result = await tool.handler(args);
        const latencyMs = Math.max(1, Date.now() - t0);
        tracesStore.record({
          sessionId: 'mcp',
          source: 'mcpServer',
          toolName: name,
          status: 'ok',
          latencyMs,
          tokensIn: 0,
          tokensOut: 0,
          summary: `MCP tool ${name} OK`,
        });
        eventBus.emit('mcp.called', 'mcpServer', { name, latencyMs });
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            isError: false,
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
            isError: true,
          },
        };
      }
    }

    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Metodo MCP nao suportado: ${method}` } };
  }

  private loadServers(): void {
    const raw = readJsonFileSafe<unknown>(MCP_SERVERS_FILE, []);
    this.externalServers = Array.isArray(raw) ? (raw as ExternalMCPServer[]) : [];
  }

  private saveServers(): void {
    try {
      writeJsonFileAtomic(MCP_SERVERS_FILE, this.externalServers);
    } catch (err) {
      console.warn('[MCP] Falha ao salvar servidores MCP:', err instanceof Error ? err.message : err);
    }
  }

  listExternalServers(): ExternalMCPServer[] {
    return [...this.externalServers];
  }

  private validateEndpointUrl(rawUrl: string): string {
    const trimmed = String(rawUrl || '').trim();
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Endpoint MCP inválido: apenas http:// ou https:// são permitidos.');
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === 'metadata.google.internal' ||
      host === 'metadata' ||
      host === '169.254.169.254' ||
      host.startsWith('169.254.')
    ) {
      throw new Error('Endpoint MCP bloqueado: endereços de metadados de nuvem não são permitidos.');
    }
    return parsed.toString();
  }

  upsertExternalServer(input: { id?: string; name: string; endpointUrl: string; enabled?: boolean }): ExternalMCPServer {
    const id = input.id || `mcp_${Date.now()}`;
    const existing = this.externalServers.find((s) => s.id === id);
    const endpointUrl = this.validateEndpointUrl(input.endpointUrl);
    const rec: ExternalMCPServer = {
      id,
      name: input.name,
      endpointUrl,
      enabled: input.enabled ?? true,
      discoveredTools: existing?.discoveredTools || [],
      lastCheckedAt: existing?.lastCheckedAt,
      lastError: existing?.lastError,
    };
    const idx = this.externalServers.findIndex((s) => s.id === id);
    if (idx >= 0) this.externalServers[idx] = rec;
    else this.externalServers.unshift(rec);
    this.saveServers();
    return rec;
  }

  removeExternalServer(id: string): boolean {
    const before = this.externalServers.length;
    this.externalServers = this.externalServers.filter((s) => s.id !== id);
    if (this.externalServers.length !== before) {
      this.saveServers();
      return true;
    }
    return false;
  }

  async discoverExternalTools(serverId: string): Promise<ExternalMCPServer | null> {
    const srv = this.externalServers.find((s) => s.id === serverId);
    if (!srv) return null;
    try {
      const safeUrl = this.validateEndpointUrl(srv.endpointUrl);
      const resp = await fetch(safeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        signal: AbortSignal.timeout(15000),
      });
      const data = (await resp.json()) as { result?: { tools?: MCPToolDefinition[] }; error?: { message?: string } };
      srv.lastCheckedAt = Date.now();
      if (data?.result?.tools) {
        srv.discoveredTools = data.result.tools;
        srv.lastError = undefined;
      } else {
        srv.lastError = data?.error?.message || `HTTP ${resp.status}`;
      }
    } catch (err) {
      srv.lastCheckedAt = Date.now();
      srv.lastError = err instanceof Error ? err.message : String(err);
    }
    this.saveServers();
    return srv;
  }

  async callExternalTool(serverId: string, toolName: string, args: Record<string, unknown>) {
    const srv = this.externalServers.find((s) => s.id === serverId);
    if (!srv) return { ok: false, error: 'Servidor MCP externo nao encontrado.' };
    const safeUrl = this.validateEndpointUrl(srv.endpointUrl);
    const resp = await fetch(safeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name: toolName, arguments: args } }),
      signal: AbortSignal.timeout(20000),
    });
    return { ok: resp.ok, status: resp.status, data: await resp.json() };
  }
}

export const mcpEngine = new A30MCPEngine();
