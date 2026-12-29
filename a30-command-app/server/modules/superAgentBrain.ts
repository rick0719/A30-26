/**
 * A30 × Ultron — Unified Super-Agent Brain Orchestrator
 * Funde diretamente no loop principal do agente (/api/ai/agent):
 * - TimeContext (grounding de fuso/período do dia)
 * - SessionCompression (resumo automático de históricos longos)
 * - HybridSearch (BM25 + vetor + Obsidian injetado na memória do agente)
 * - SkillOverlays (sidecar de patches de prompt sem alterar skills originais)
 * - LoopGuard (proteção contra loops infinitos de tool calling)
 * - TracesStore + CostTracker + EventBus (observabilidade e economia real)
 * - Ferramentas internas Ultron/MCP (Deep Research, Morning Digest, Workflows DAG,
 *   Patch Unificado, Busca Híbrida e MCP externo) direto na conversa principal.
 */
import fs from 'node:fs';
import path from 'node:path';
import { applyUnifiedDiff } from './applyPatch.ts';
import { A30_CODE_GRAPH_ROOT, findSymbolReferences, getCodeIntelSummary, searchCodeSymbols } from './codeKnowledgeGraph.ts';
import { costTracker } from './costTracker.ts';
import { runDeepResearch } from './deepResearch.ts';
import { eventBus } from './eventBus.ts';
import { hybridIndex } from './hybridSearch.ts';
import { loopGuard } from './loopGuard.ts';
import { mcpEngine } from './mcpEngine.ts';
import { generateMorningDigest } from './morningDigest.ts';
import { getOAuthAccessTokenForRequest, type OAuthProviderId } from './oauthConnectors.ts';
import { auditCodeForSandbox } from './sandboxRunner.ts';
import { compressSessionHistory, estimateTokens } from './sessionCompression.ts';
import { skillOverlayStore } from './skillOverlay.ts';
import { buildTimeContext } from './timeContext.ts';
import { tracesStore } from './tracesStore.ts';
import { workflowEngine } from './workflowEngine.ts';
import type { Request } from 'express';

export interface BrainMessageLike {
  role: string;
  content?: string;
  [key: string]: unknown;
}

export interface SuperAgentPrepResult {
  contextBlock: string;
  compressedHistory: BrainMessageLike[];
  compressionSavedTokens: number;
  hybridHitsCount: number;
  activeOverlaysCount: number;
  mcpServersCount: number;
  internalCapabilityTools: Array<{ name: string; outputSummary: string }>;
}

export interface BrainToolSpec {
  [key: string]: unknown;
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const SUPER_AGENT_TOOL_NAMES = new Set([
  'buscar_memoria_hibrida',
  'buscar_contexto_lifeos',
  'buscar_simbolos_codigo',
  'status_orcamento_aprovacoes',
  'pesquisa_profunda_ultron',
  'gerar_morning_digest',
  'executar_workflow_dag',
  'listar_workflows_dag',
  'aplicar_patch_unificado',
  'auditar_sandbox',
  'chamar_mcp',
  'spotify_agora',
  'spotify_controlar',
  'dropbox_listar',
]);

export interface ScopeRoutingProfile {
  scope: string;
  label: string;
  maxHybridHits: number;
  includeDiscipline: boolean;
  preferGraphify: boolean;
  preferSymbols: boolean;
  readWorkspaceProfileFiles: boolean;
  hint: string;
}

export function resolveScopeRoutingProfile(agentScope: string, lastUserText: string): ScopeRoutingProfile {
  const scope = String(agentScope || 'dashboard').toLowerCase().trim();
  const isCodePrompt = /\b(refator|implement|bug|erro|corrig|debug|arquitet|patch|diff|m[oó]dulo|fun[cç][aã]o|rota|endpoint|typescript|python|testes?|s[ií]mbolo)\b/i.test(
    lastUserText || ''
  );

  if (scope === 'code') {
    return {
      scope: 'code',
      label: 'Engenharia Refinada (Code)',
      maxHybridHits: 5,
      includeDiscipline: true,
      preferGraphify: true,
      preferSymbols: true,
      readWorkspaceProfileFiles: true,
      hint: 'Priorize leitura cirúrgica, símbolos/referências (CodeIntel-lite + Graphify), unified diff e validação verificável por testes/build.',
    };
  }
  if (scope === 'skills') {
    return {
      scope: 'skills',
      label: 'Skills & Automação',
      maxHybridHits: 3,
      includeDiscipline: true,
      preferGraphify: false,
      preferSymbols: isCodePrompt,
      readWorkspaceProfileFiles: false,
      hint: 'Priorize skills declarativas (manifesto SKILL.md), testes em sandbox e mudanças mínimas.',
    };
  }
  if (scope === 'connectors') {
    return {
      scope: 'connectors',
      label: 'Canais & Conectores',
      maxHybridHits: 4,
      includeDiscipline: false,
      preferGraphify: false,
      preferSymbols: false,
      readWorkspaceProfileFiles: false,
      hint: 'Rota leve e direta para mensageria, OAuth e busca cruzada LifeOS.',
    };
  }
  return {
    scope: scope || 'dashboard',
    label: isCodePrompt ? 'Assistente Principal (Modo Técnico)' : 'Assistente Principal (Rápido)',
    maxHybridHits: 3,
    includeDiscipline: isCodePrompt,
    preferGraphify: isCodePrompt,
    preferSymbols: isCodePrompt,
    readWorkspaceProfileFiles: false,
    hint: isCodePrompt
      ? 'Pergunta técnica detectada: use evidência do código e mudanças mínimas.'
      : 'Rota enxuta: responda com rapidez e acione ferramentas apenas quando necessário.',
  };
}

function loadWorkspaceProfileSnippets(): string {
  const candidates = ['AGENTS.md', 'SOUL.md', 'USER.md'];
  const snippets: string[] = [];
  for (const fileName of candidates) {
    const abs = path.join(A30_CODE_GRAPH_ROOT, fileName);
    if (!fs.existsSync(abs)) continue;
    try {
      const content = fs.readFileSync(abs, 'utf8').trim();
      if (content) {
        snippets.push(`[${fileName}]\n${content.slice(0, 420)}`);
      }
    } catch {
      // ignore unreadable profile file
    }
  }
  return snippets.join('\n\n');
}

export function getSuperAgentBrainToolSpecs(): BrainToolSpec[] {
  return [
    {
      type: 'function',
      function: {
        name: 'buscar_memoria_hibrida',
        description:
          'Busca na memória híbrida unificada (BM25 + vetor) incluindo notas do Obsidian, Gmail, Calendar, WhatsApp e documentos indexados.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Termo ou pergunta para buscar.' },
            limit: { type: 'number', description: 'Máximo de resultados (padrão 6).' },
          },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'buscar_contexto_lifeos',
        description:
          'Cruza todas as fontes locais indexadas (Gmail, Calendar, WhatsApp, Drive, Obsidian, notas) sobre uma pessoa, projeto ou assunto.',
        parameters: {
          type: 'object',
          properties: {
            entidade: { type: 'string', description: 'Nome da pessoa, projeto ou assunto.' },
            limit: { type: 'number', description: 'Máximo de itens (padrão 8).' },
          },
          required: ['entidade'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'buscar_simbolos_codigo',
        description:
          'Busca rápida por símbolos (funções, classes, tipos, exports) ou referências no repositório local (CodeIntel-lite, sem infra externa).',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Nome do símbolo ou parte dele.' },
            references: { type: 'boolean', description: 'Se true, busca todas as referências exatas ao símbolo.' },
          },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'status_orcamento_aprovacoes',
        description:
          'Retorna o status da cota diária (chamadas, tokens, imagens) e workflows pausados aguardando aprovação humana.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'pesquisa_profunda_ultron',
        description:
          'Executa pesquisa multi-etapas (Deep Research) cruzando memória híbrida e fontes extras para sintetizar uma resposta fundamentada.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Pergunta ou tema de pesquisa.' },
            maxHops: { type: 'number', description: 'Profundidade (1 a 4, padrão 3).' },
          },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'gerar_morning_digest',
        description: 'Gera o Morning Digest consolidado do dia (agenda, status, eventos e economia).',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'listar_workflows_dag',
        description: 'Lista todos os Workflows DAG cadastrados no cérebro do super agente.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'executar_workflow_dag',
        description: 'Executa um Workflow DAG existente pelo ID.',
        parameters: {
          type: 'object',
          properties: {
            workflowId: { type: 'string', description: 'ID do workflow DAG.' },
          },
          required: ['workflowId'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'aplicar_patch_unificado',
        description:
          'Valida ou aplica um diff unificado (estilo git patch) em um conteúdo de arquivo sem reescrevê-lo inteiro.',
        parameters: {
          type: 'object',
          properties: {
            original: { type: 'string', description: 'Conteúdo original do arquivo.' },
            diff: { type: 'string', description: 'Patch em formato unified diff.' },
            dryRun: { type: 'boolean', description: 'Se true, apenas valida sem aplicar.' },
          },
          required: ['original', 'diff'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'auditar_sandbox',
        description: 'Audita um script/comando antes de executar para detectar ações destrutivas ou perigosas.',
        parameters: {
          type: 'object',
          properties: {
            code: { type: 'string', description: 'Código ou comando a auditar.' },
          },
          required: ['code'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'chamar_mcp',
        description: 'Invoca uma ferramenta do servidor MCP local do A30 ou de um servidor MCP externo cadastrado.',
        parameters: {
          type: 'object',
          properties: {
            toolName: { type: 'string', description: 'Nome da tool MCP.' },
            serverId: { type: 'string', description: 'Opcional: ID do servidor MCP externo.' },
            arguments: { type: 'object', description: 'Argumentos JSON da tool.' },
          },
          required: ['toolName'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'spotify_agora',
        description: 'Consulta o que está tocando agora no Spotify conectado via OAuth.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'spotify_controlar',
        description: 'Controla reprodução do Spotify conectado via OAuth (play, pause, next, previous).',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['play', 'pause', 'next', 'previous'] },
          },
          required: ['action'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'dropbox_listar',
        description: 'Lista arquivos e pastas do Dropbox conectado via OAuth.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Caminho (vazio para raiz).' },
          },
        },
      },
    },
  ];
}

async function fetchGoogleJsonWithTimeout(url: string, token: string, timeoutMs = 4500) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ac.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as Record<string, any>;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchGoogleWorkspaceSummaryForBrain(gmailToken: string): Promise<string> {
  if (!gmailToken.trim()) return '';
  const nowIso = encodeURIComponent(new Date().toISOString());
  const [calR, driveR, tasksR, contactsR, classroomR, chatR] = await Promise.allSettled([
    fetchGoogleJsonWithTimeout(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${nowIso}&maxResults=6&singleEvents=true&orderBy=startTime`,
      gmailToken
    ),
    fetchGoogleJsonWithTimeout(
      'https://www.googleapis.com/drive/v3/files?pageSize=8&fields=files(id,name,mimeType)&orderBy=modifiedTime%20desc',
      gmailToken
    ),
    fetchGoogleJsonWithTimeout('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?maxResults=6', gmailToken),
    fetchGoogleJsonWithTimeout(
      'https://people.googleapis.com/v1/people/me/connections?pageSize=6&personFields=names,emailAddresses',
      gmailToken
    ),
    fetchGoogleJsonWithTimeout('https://classroom.googleapis.com/v1/courses?pageSize=6', gmailToken),
    fetchGoogleJsonWithTimeout('https://chat.googleapis.com/v1/spaces?pageSize=6', gmailToken),
  ]);

  const lines: string[] = [
    'GOOGLE WORKSPACE CONECTADO NESTA SESSÃO (15 escopos ativos: Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks, Contatos, Forms, Meet, Chat e Classroom):',
  ];

  if (calR.status === 'fulfilled') {
    const items = Array.isArray(calR.value.items) ? calR.value.items : [];
    lines.push(
      `- Calendar: CONECTADO (${items.length} próximo(s) evento(s))${
        items.length > 0
          ? ` -> ${items
              .slice(0, 4)
              .map((ev: any) => `${ev.summary || '(Sem título)'} (${ev.start?.dateTime || ev.start?.date || ''})`)
              .join(' | ')}`
          : ''
      }`
    );
  }
  if (driveR.status === 'fulfilled') {
    const files = Array.isArray(driveR.value.files) ? driveR.value.files : [];
    lines.push(
      `- Drive/Docs/Sheets/Slides: CONECTADO (${files.length} arquivo(s) recentes)${
        files.length > 0 ? ` -> ${files.slice(0, 5).map((f: any) => f.name).join(', ')}` : ''
      }`
    );
  }
  if (tasksR.status === 'fulfilled') {
    const tasks = Array.isArray(tasksR.value.items) ? tasksR.value.items : [];
    lines.push(
      `- Google Tasks: CONECTADO (${tasks.length} tarefa(s))${
        tasks.length > 0 ? ` -> ${tasks.slice(0, 4).map((t: any) => t.title).join(', ')}` : ''
      }`
    );
  }
  if (contactsR.status === 'fulfilled') {
    const conns = Array.isArray(contactsR.value.connections) ? contactsR.value.connections : [];
    lines.push(`- Google Contatos: CONECTADO (${conns.length} contato(s) carregado(s))`);
  }
  if (classroomR.status === 'fulfilled') {
    const courses = Array.isArray(classroomR.value.courses) ? classroomR.value.courses : [];
    lines.push(`- Google Classroom: CONECTADO (${courses.length} turma(s))`);
  }
  if (chatR.status === 'fulfilled') {
    const spaces = Array.isArray(chatR.value.spaces) ? chatR.value.spaces : [];
    lines.push(`- Google Chat Spaces: CONECTADO (${spaces.length} espaço(s))`);
  }

  return lines.join('\n');
}

async function collectInternalCapabilityContext(lastUserText: string, agentScope = ''): Promise<{
  contextBlock: string;
  tools: Array<{ name: string; outputSummary: string }>;
}> {
  const text = String(lastUserText || '');
  const isCodeWorkflow =
    agentScope === 'code' ||
    agentScope === 'skills' ||
    /\b(refator|implement|bug|erro|corrig|debug|arquitet|patch|diff|m[oó]dulo|fun[cç][aã]o|rota|endpoint|typescript|python|testes?)\b/i.test(text);
  const blocks: string[] = [];
  const tools: Array<{ name: string; outputSummary: string }> = [];
  if (/superpowers?|superpoder(?:es)?/i.test(text)) {
    const status = await mcpEngine.executeReadOnlyLocalTool('a30_superpowers_status');
    const serialized = JSON.stringify(status, null, 2);
    blocks.push('SUPERPOWERS / METODOLOGIA DE ENGENHARIA - ESTADO REAL CONSULTADO NO MCP LOCAL:', serialized, 'Interpretacao obrigatoria: native-read-only-playbooks significa adaptacao nativa de playbooks no A30; nao significa clone integral do repositorio upstream nem conexao autenticada ao GitHub. A URL upstream e referencia de origem.');
    tools.push({ name: 'a30_superpowers_status', outputSummary: serialized.slice(0, 260) });
  }
  if (/karpathy|disciplina\s+de\s+engenharia/i.test(text)) {
    const principles = await mcpEngine.executeReadOnlyLocalTool('a30_karpathy_principles');
    const serialized = JSON.stringify(principles, null, 2);
    blocks.push('DISCIPLINA DE ENGENHARIA (KARPATHY-INSPIRED) - MCP LOCAL:', serialized);
    tools.push({ name: 'a30_karpathy_principles', outputSummary: serialized.slice(0, 260) });
  } else if (isCodeWorkflow) {
    blocks.push(
      'DISCIPLINA DE ENGENHARIA ATIVA (modo código/skills): (1) pensar antes de codar e confirmar fatos nos arquivos; (2) simplicidade primeiro sem abstrações especulativas; (3) mudanças cirúrgicas preservando código saudável; (4) execução orientada a critério verificável (testes/lint/build reais).'
    );
  }
  if (/graphify|grafo.*(codigo|arquitetura)/i.test(text) || isCodeWorkflow) {
    try {
      const status = (await mcpEngine.executeReadOnlyLocalTool('a30_code_graph_status')) as Record<string, unknown>;
      if (/graphify|grafo.*(codigo|arquitetura)/i.test(text)) {
        const serialized = JSON.stringify(status, null, 2);
        blocks.push('GRAPHIFY - ESTADO REAL CONSULTADO NO MCP LOCAL:', serialized);
        tools.push({ name: 'a30_code_graph_status', outputSummary: serialized.slice(0, 260) });
      } else if (status.ready && status.cliAvailable) {
        blocks.push(
          `GRAPHIFY PRONTO (${String(status.nodeCount ?? '?')} nós · ${String(status.edgeCount ?? '?')} arestas): use a30_code_graph_impact ou a30_code_graph_query via chamar_mcp antes de refatorações amplas.`
        );
        tools.push({ name: 'a30_code_graph_status', outputSummary: `ready=true cli=true nodes=${String(status.nodeCount ?? '?')}` });
      }
    } catch {
      // ignore non-fatal Graphify status check during normal code turns
    }
  }
  if (/\becc\b|agentshield|continuous.learning|aprendizado.cont[ií]nuo|instincts?/i.test(text)) {
    const status = await mcpEngine.executeReadOnlyLocalTool('a30_ecc_status');
    const serialized = JSON.stringify(status, null, 2);
    blocks.push('ECC - CAPACIDADES REALMENTE INTEGRADAS NO A30 (MCP LOCAL):', serialized,
      'Adaptação seletiva nativa. A auditoria é limitada às superfícies A30 enumeradas e não equivale ao AgentShield upstream completo. Avaliação é heurística. Aprendizado é apenas proposta, nunca persistido/ativado automaticamente. PolicyGate e aprovação humana permanecem obrigatórios.');
    tools.push({ name: 'a30_ecc_status', outputSummary: serialized.slice(0, 260) });
    if (/security|seguran[cç]a|auditoria|audit|agentshield/i.test(text)) {
      const audit = await mcpEngine.executeReadOnlyLocalTool('a30_ecc_security_audit');
      const auditText = JSON.stringify(audit, null, 2);
      blocks.push('AUDITORIA ESTÁTICA A30 - RESULTADO REAL:', auditText);
      tools.push({ name: 'a30_ecc_security_audit', outputSummary: auditText.slice(0, 260) });
    }
  }
  return { contextBlock: blocks.join(String.fromCharCode(10)), tools };
}

export async function prepareSuperAgentTurn(params: {
  agentScope: string;
  historyInput: BrainMessageLike[];
  lastUserText: string;
  workspaceSummaryBlock?: string;
  connectedOAuthProviders?: Array<{ id: OAuthProviderId; label: string }>;
  hasGmailToken?: boolean;
}): Promise<SuperAgentPrepResult> {
  const {
    agentScope,
    historyInput,
    lastUserText,
    workspaceSummaryBlock,
    connectedOAuthProviders,
    hasGmailToken,
  } = params;
  const timeCtx = buildTimeContext();
  const internalCapability = await collectInternalCapabilityContext(lastUserText, agentScope);

  // Automatic session compression when conversation history grows long
  let compressedHistory: BrainMessageLike[] = historyInput;
  let compressionSummary = '';
  let compressionSavedTokens = 0;

  if (historyInput.length > 14) {
    const comp = compressSessionHistory(
      historyInput.map((m) => ({
        role: (m.role === 'assistant' || m.role === 'system' ? m.role : 'user') as
          | 'user'
          | 'assistant'
          | 'system',
        content: typeof m.content === 'string' ? m.content : '',
      })),
      { keepRecent: 10, maxSummaryChars: 900 }
    );
    if (comp.compressedCount < comp.originalCount && comp.summary) {
      compressionSummary = comp.summary;
      compressionSavedTokens = comp.savedTokensEst;
      // Preserve attachments on the kept tail messages
      compressedHistory = historyInput.slice(-10);
    }
  }

  const routing = resolveScopeRoutingProfile(agentScope, lastUserText);
  const budget = costTracker.getBudgetStatus();
  const pendingApprovals = workflowEngine.getPendingApprovals();

  // Hybrid knowledge lookup (BM25 + vector + LifeOS sources)
  const hybridHits =
    lastUserText.trim().length >= 3 ? hybridIndex.search(lastUserText.trim(), routing.maxHybridHits) : [];

  // Active Skill Overlays (sidecar prompt patches)
  const overlays = skillOverlayStore.list().filter((o) => o.enabled && o.systemPromptPatch.trim());

  // MCP awareness
  const localTools = mcpEngine.listLocalTools();
  const extServers = mcpEngine.listExternalServers().filter((s) => s.enabled);

  // CodeIntel-lite summary for refined Code tab
  let codeIntelLine = '';
  let workspaceProfileText = '';
  if (routing.preferSymbols) {
    try {
      const ci = getCodeIntelSummary(false);
      codeIntelLine = `CodeIntel-lite ativo: ${ci.filesIndexed} arquivos · ${ci.totalSymbols} símbolos · ${ci.totalImports} imports (use \`buscar_simbolos_codigo\` para ir direto à definição/referências).`;
    } catch {
      // non-fatal
    }
  }
  if (routing.readWorkspaceProfileFiles) {
    workspaceProfileText = loadWorkspaceProfileSnippets();
  }

  const lines: string[] = [
    '=== CÉREBRO UNIFICADO A30 × ULTRON (SUPER AGENTE ÚNICO) ===',
    `Contexto temporal: ${timeCtx.localFormatted} (${timeCtx.timezone} · ${timeCtx.offsetLabel}).`,
    `Rota ativa: ${routing.label} (escopo=${routing.scope}). ${routing.hint}`,
    `Proteção LoopGuard ativa | Cota diária: ${budget.usage.dailyCalls}/${budget.limits.maxDailyCalls} chamadas, ${budget.usage.dailyImages}/${budget.limits.maxDailyImages} imagens${pendingApprovals.length > 0 ? ` | ${pendingApprovals.length} aprovação(ões) humana(s) pendente(s)` : ''}.`,
    `MCP disponível: ${localTools.length} tools locais e ${extServers.length} servidor(es) externo(s)${
      extServers.length > 0 ? ` (${extServers.map((s) => `${s.name}:${s.id}`).join(', ')})` : ''
    }.`,
    'Ferramentas internas do cérebro: `buscar_memoria_hibrida`, `buscar_contexto_lifeos`, `buscar_simbolos_codigo`, `status_orcamento_aprovacoes`, `pesquisa_profunda_ultron`, `gerar_morning_digest`, `listar_workflows_dag`, `executar_workflow_dag`, `aplicar_patch_unificado`, `auditar_sandbox`, `chamar_mcp`, `spotify_agora`, `spotify_controlar`, `dropbox_listar`. Para compreender a estrutura do código, use via `chamar_mcp`: `a30_code_graph_status`, `a30_code_graph_query`, `a30_code_graph_impact`, `a30_code_graph_cycles` (Graphify local, somente leitura).',
    ...(codeIntelLine ? [codeIntelLine] : []),
    ...(workspaceProfileText ? ['--- Perfil do Workspace (OpenClaw-style) ---', workspaceProfileText] : []),
    ...(internalCapability.contextBlock ? [
      '=== VERIFICACAO DETERMINISTICA DE CAPACIDADES INTERNAS ===',
      internalCapability.contextBlock,
      'Responda perguntas sobre integracoes e capacidades usando os resultados acima. Diferencie implementacao/adaptacao local de clone integral, repositorio remoto e conexao autenticada. Nunca invente identidade do modelo, conexao GitHub ou estado de integracao.'
    ] : []),
    'Para qualquer tarefa de engenharia: consulte a30_superpowers_status e o playbook apropriado via chamar_mcp; antes de implementar, inspecione o código e o impacto com Graphify; use TDD, depuração sistemática, revisão e verificação baseada em evidências. Playbooks são orientação, não autorização: alterações, comandos privilegiados, commits, publicação e deploy continuam sujeitos aos controles e aprovações do A30.',
    'Use a30_ecc_status para capacidades ECC; para auditoria de segurança, execute a30_ecc_security_audit e descreva seu escopo limitado. Use avaliação de agente e propostas de aprendizado somente com evidências; nunca persista/ative instincts sem aprovação humana. ECC não substitui PolicyGate nem aprovação.',
  ];

  if (workspaceSummaryBlock) {
    lines.push('--- Status Ao Vivo: Google Workspace ---');
    lines.push(workspaceSummaryBlock);
  } else if (hasGmailToken === false) {
    lines.push(
      '--- Status Ao Vivo: Google Workspace ---\nToken Google Workspace NÃO recebido neste turno (provável recarga de página: peça para clicar em "Entrar com Google" no painel ou em Conectores).'
    );
  }

  if (connectedOAuthProviders && connectedOAuthProviders.length > 0) {
    lines.push(
      `--- Conectores OAuth 3P CONECTADOS nesta sessão ---\n${connectedOAuthProviders.map((p) => `- ${p.label} (${p.id}): CONECTADO`).join('\n')}`
    );
  }

  if (compressionSummary) {
    lines.push(
      `[Histórico compactado automaticamente · ~${compressionSavedTokens} tokens economizados]\n${compressionSummary}`
    );
  }

  if (hybridHits.length > 0) {
    lines.push('--- Memória Híbrida & Obsidian relevantes para este turno ---');
    for (const h of hybridHits) {
      lines.push(`- [${h.source} · rrf ${h.rrfScore.toFixed(3)}] ${h.text.slice(0, 260)}`);
    }
  }

  if (overlays.length > 0) {
    lines.push('--- Skill Overlays Ativos (sidecar sem alterar skills originais) ---');
    for (const ov of overlays.slice(0, 6)) {
      lines.push(`- (${ov.skillId}) ${ov.systemPromptPatch.slice(0, 240)}`);
    }
  }

  return {
    contextBlock: lines.join('\n'),
    compressedHistory,
    compressionSavedTokens,
    hybridHitsCount: hybridHits.length,
    activeOverlaysCount: overlays.length,
    mcpServersCount: extServers.length,
    internalCapabilityTools: internalCapability.tools,
  };
}

export function guardBrainToolCall(sessionId: string, toolName: string, args: unknown) {
  const check = loopGuard.checkAndRecord(sessionId || 'default', toolName, args);
  if (check.level === 'blocked') {
    tracesStore.record({
      sessionId: sessionId || 'default',
      source: 'super-agent',
      toolName,
      status: 'blocked',
      latencyMs: 0,
      tokensIn: 0,
      tokensOut: 0,
      summary: `LoopGuard bloqueou chamada repetida: ${toolName}`,
      error: check.message,
    });
  }
  return check;
}

export async function tryExecuteSuperAgentBrainTool(
  toolName: string,
  args: Record<string, unknown>,
  req?: Request
): Promise<{ handled: boolean; output: string }> {
  if (!SUPER_AGENT_TOOL_NAMES.has(toolName)) {
    return { handled: false, output: '' };
  }

  try {
    if (toolName === 'spotify_agora') {
      const token = req ? getOAuthAccessTokenForRequest(req, 'spotify') : null;
      if (!token) {
        return { handled: true, output: JSON.stringify({ ok: false, error: 'Spotify não conectado nesta sessão.' }) };
      }
      const resp = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.status === 204) return { handled: true, output: JSON.stringify({ ok: true, is_playing: false }) };
      if (!resp.ok) return { handled: true, output: JSON.stringify({ ok: false, error: `Spotify HTTP ${resp.status}` }) };
      return { handled: true, output: JSON.stringify({ ok: true, data: await resp.json() }) };
    }

    if (toolName === 'spotify_controlar') {
      const token = req ? getOAuthAccessTokenForRequest(req, 'spotify') : null;
      if (!token) {
        return { handled: true, output: JSON.stringify({ ok: false, error: 'Spotify não conectado nesta sessão.' }) };
      }
      const action = String(args.action || '');
      const map: Record<string, { method: string; url: string }> = {
        play: { method: 'PUT', url: 'https://api.spotify.com/v1/me/player/play' },
        pause: { method: 'PUT', url: 'https://api.spotify.com/v1/me/player/pause' },
        next: { method: 'POST', url: 'https://api.spotify.com/v1/me/player/next' },
        previous: { method: 'POST', url: 'https://api.spotify.com/v1/me/player/previous' },
      };
      const cfg = map[action];
      if (!cfg) return { handled: true, output: JSON.stringify({ ok: false, error: 'Ação Spotify inválida.' }) };
      const resp = await fetch(cfg.url, { method: cfg.method, headers: { Authorization: `Bearer ${token}` } });
      return { handled: true, output: JSON.stringify({ ok: resp.ok || resp.status === 204, status: resp.status }) };
    }

    if (toolName === 'dropbox_listar') {
      const token = req ? getOAuthAccessTokenForRequest(req, 'dropbox') : null;
      if (!token) {
        return { handled: true, output: JSON.stringify({ ok: false, error: 'Dropbox não conectado nesta sessão.' }) };
      }
      const resp = await fetch('https://api.dropboxapi.com/2/files/list_folder', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: String(args.path || ''), limit: 25 }),
      });
      const data = await resp.json().catch(() => ({}));
      return { handled: true, output: JSON.stringify({ ok: resp.ok, entries: data?.entries || [], error: data?.error_summary }) };
    }

    if (toolName === 'buscar_memoria_hibrida') {
      const q = String(args.query || '').trim();
      const limit = Number(args.limit || 6);
      const hits = hybridIndex.search(q, Number.isFinite(limit) ? limit : 6);
      return { handled: true, output: JSON.stringify({ ok: true, count: hits.length, hits }) };
    }

    if (toolName === 'buscar_contexto_lifeos') {
      const entity = String(args.entidade || args.entity || '').trim();
      const limit = Number(args.limit || 8);
      return { handled: true, output: JSON.stringify({ ok: true, ...hybridIndex.findEntityContext(entity, Number.isFinite(limit) ? limit : 8) }) };
    }

    if (toolName === 'buscar_simbolos_codigo') {
      const query = String(args.query || '').trim();
      const wantRefs = Boolean(args.references);
      const res = wantRefs ? findSymbolReferences(query, 25) : searchCodeSymbols(query, 20);
      return { handled: true, output: JSON.stringify(res) };
    }

    if (toolName === 'status_orcamento_aprovacoes') {
      return {
        handled: true,
        output: JSON.stringify({
          ok: true,
          budget: costTracker.getBudgetStatus(),
          pendingApprovals: workflowEngine.getPendingApprovals().map((r) => ({
            runId: r.runId,
            workflowName: r.workflowName,
            pendingNodeId: r.pendingNodeId,
            pendingNodeLabel: r.pendingNodeLabel,
            updatedAt: r.updatedAt,
          })),
        }),
      };
    }

    if (toolName === 'pesquisa_profunda_ultron') {
      const q = String(args.query || '').trim();
      const maxHops = Number(args.maxHops || 3);
      const report = await runDeepResearch({ query: q, maxHops });
      return { handled: true, output: JSON.stringify({ ok: true, report }) };
    }

    if (toolName === 'gerar_morning_digest') {
      const report = generateMorningDigest();
      return { handled: true, output: JSON.stringify({ ok: true, report }) };
    }

    if (toolName === 'listar_workflows_dag') {
      return { handled: true, output: JSON.stringify({ ok: true, workflows: workflowEngine.list() }) };
    }

    if (toolName === 'executar_workflow_dag') {
      const wfId = String(args.workflowId || '').trim();
      const result = await workflowEngine.run(wfId, {});
      return {
        handled: true,
        output: result
          ? JSON.stringify({ ok: result.status === 'ok', result })
          : JSON.stringify({ ok: false, error: 'Workflow DAG não encontrado.' }),
      };
    }

    if (toolName === 'aplicar_patch_unificado') {
      const res = applyUnifiedDiff(String(args.original || ''), String(args.diff || ''), {
        dryRun: Boolean(args.dryRun),
      });
      return { handled: true, output: JSON.stringify(res) };
    }

    if (toolName === 'auditar_sandbox') {
      return {
        handled: true,
        output: JSON.stringify({ ok: true, ...auditCodeForSandbox(String(args.code || '')) }),
      };
    }

    if (toolName === 'chamar_mcp') {
      const name = String(args.toolName || '').trim();
      const serverId = typeof args.serverId === 'string' ? args.serverId.trim() : '';
      const toolArgs =
        args.arguments && typeof args.arguments === 'object'
          ? (args.arguments as Record<string, unknown>)
          : {};
      if (serverId) {
        const res = await mcpEngine.callExternalTool(serverId, name, toolArgs);
        return { handled: true, output: JSON.stringify(res) };
      }
      const rpc = await mcpEngine.handleServerRpc({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name, arguments: toolArgs },
      });
      return { handled: true, output: JSON.stringify(rpc) };
    }

    return { handled: false, output: '' };
  } catch (err) {
    return {
      handled: true,
      output: JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }),
    };
  }
}

export function recordBrainToolTrace(params: {
  sessionId: string;
  toolName: string;
  latencyMs: number;
  output: string;
}) {
  const isErr = /^(?:erro|falha)\b/i.test(params.output.trim()) || /"ok"\s*:\s*false/.test(params.output);
  tracesStore.record({
    sessionId: params.sessionId || 'default',
    source: 'super-agent',
    toolName: params.toolName,
    status: isErr ? 'error' : 'ok',
    latencyMs: Math.max(1, params.latencyMs),
    tokensIn: 0,
    tokensOut: estimateTokens(params.output),
    summary: params.output.slice(0, 180),
  });
}

export function recordBrainTurnCost(params: {
  sessionId: string;
  model: string;
  promptText: string;
  outputText: string;
  latencyMs: number;
  cached?: boolean;
}) {
  const tokensIn = estimateTokens(params.promptText);
  const tokensOut = estimateTokens(params.outputText);
  costTracker.record(params.model, tokensIn, tokensOut, Boolean(params.cached));
  tracesStore.record({
    sessionId: params.sessionId || 'default',
    source: 'super-agent',
    toolName: `llm:${params.model}`,
    status: 'ok',
    latencyMs: Math.max(1, params.latencyMs),
    tokensIn,
    tokensOut,
    summary: `Turno concluído (${params.model})${params.cached ? ' [cache]' : ''}`,
  });
  eventBus.emit('trace.recorded', 'super-agent', {
    sessionId: params.sessionId,
    model: params.model,
    tokensIn,
    tokensOut,
    latencyMs: params.latencyMs,
    cached: Boolean(params.cached),
  });
}

export function checkBrainImageBudget(sessionId: string) {
  return costTracker.checkBudget(sessionId || 'default', { images: 1 });
}

export function recordBrainImageUsage(sessionId: string) {
  costTracker.recordMissionUsage(sessionId || 'default', { images: 1 });
}

