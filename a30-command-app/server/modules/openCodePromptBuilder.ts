export type OpenCodeAgentMode = 'build' | 'plan';

export interface OpenCodePromptInput {
  prompt: string;
  agent?: OpenCodeAgentMode;
  projectName?: string;
  workspaceRoot?: string;
  projectGoal?: string;
  language?: string;
  currentFile?: string;
  currentCode?: string;
  workspaceTree?: string[];
  graphifyReport?: string;
  graphifyMode?: 'cli' | 'fallback';
}

export function normalizeOpenCodeAgent(raw: unknown): OpenCodeAgentMode {
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'plan' ? 'plan' : 'build';
}

const SENIOR_BUILD_CONTRACT = [
  'CONTRATO DE ENGENHEIRO DE SOFTWARE SÊNIOR (PADRÃO OPENCODE):',
  '1. REGRAS DO PROJETO: Primeiro inspecione se existe `AGENTS.md`, `package.json`, `README.md` ou arquivos existentes no workspace antes de decidir a estrutura.',
  '2. PASTA RAIZ OBRIGATÓRIA: Trabalhe EXCLUSIVAMENTE dentro da pasta raiz oficial informada abaixo. NUNCA procure ou crie arquivos em outra pasta (como `sessao_principal` ou diretório padrão).',
  '3. ARQUITETURA MODULAR: Para projetos novos, crie uma subpasta própria e bem nomeada (ex.: `calculadora/`, `todo-app/`, `api-vendas/`) e separe responsabilidades em arquivos limpos (ex.: `index.html`, `styles.css`, `app.js` ou `src/` modular) — NUNCA jogue tudo num único arquivo cru e preguiçoso.',
  '4. ESCOLHA DE STACK INTELIGENTE (AUTÔNOMA):',
  '   - App web visual/utilitário (calculadora, conversor, dashboard leve): HTML5 semântico + CSS moderno (variáveis, Grid/Flex, responsivo, tema escuro/claro ou visual refinado) + JS modular ES6+.',
  '   - App SPA/complexo: React/Vite/TypeScript quando houver `package.json` ou complexidade de estado justificando.',
  '   - Automação/CLI/dados: Python 3 organizado com funções claras, tratamento de erros, `requirements.txt` e README curto.',
  '5. QUALIDADE DE PRODUTO (PROIBIDO MVP PREGUIÇOSO):',
  '   - Entregue código 100% completo e funcional — SEM placeholders, SEM `TODO`, SEM funções vazias.',
  '   - Capriche em UX e acabamento: visual moderno e limpo, responsividade mobile/desktop, feedback visual (hover/active/transições), acessibilidade (`aria-label`, foco de teclado), atalhos de teclado e estados vazios/erro.',
  '   - Exemplo: uma calculadora deve ter visor claro com expressão + resultado, suporte total ao teclado, histórico de cálculos, funções úteis (ex.: `%`, `±`, backspace, copiar resultado, modo científico ou alternável) e tratamento de divisão por zero/decimais.',
  '6. EVOLUÇÃO INCREMENTAL: Use o grafo Graphify abaixo para localizar exatamente os arquivos e projetos existentes. Se já existirem arquivos relacionados ao pedido, EVOLUA-os em vez de criar pastas duplicadas.',
  '7. CICLO OBRIGATÓRIO BUILD → REVISAR → TESTAR → CORRIGIR:',
  '   - Depois de escrever os arquivos, revise os caminhos criados, imports e referências (`href`/`src`).',
  '   - Execute validação real via shell quando disponível (ex.: `node --check app.js`, `python -m py_compile arquivo.py`, `npm run build` ou `tsc --noEmit`).',
  '   - Se encontrar qualquer erro de sintaxe, referência ou caso de borda, corrija imediatamente antes de concluir.',
  '8. RESPOSTA FINAL OBJETIVA (EM PORTUGUÊS): Informe exatamente a pasta criada/atualizada, os arquivos criados/alterados, o que foi validado e os recursos implementados.',
].join('\n');

const PLAN_MODE_CONTRACT = [
  'MODO PLAN (SOMENTE LEITURA · ARQUITETO OPENCODE):',
  '- Trabalhe EXCLUSIVAMENTE dentro da pasta raiz oficial informada abaixo.',
  '- NÃO crie, edite, mova ou delete arquivos do projeto neste modo.',
  '- NÃO execute comandos destrutivos nem altere o estado do workspace.',
  '- Use o grafo Graphify e leitura pontual de arquivos para entender o código real.',
  '- Entregue um plano técnico claro e acionável (em português) contendo:',
  '  1. Diagnóstico do estado atual do workspace (arquivos e pontos relevantes).',
  '  2. Arquitetura e estrutura de pastas/arquivos recomendada.',
  '  3. Etapas numeradas de implementação em ordem lógica.',
  '  4. Riscos, casos de borda e como validar/testar.',
  '- Termine perguntando se o usuário deseja mudar para o modo **Build** para executar o plano.',
].join('\n');

export function buildOpenCodeAgentPrompt(input: OpenCodePromptInput): string {
  const agent = normalizeOpenCodeAgent(input.agent);
  const ws = input.workspaceRoot?.trim() || '~/Documents/A30-OpenCode-Workspaces';
  const graphReport = input.graphifyReport?.trim();
  const treeLines = (input.workspaceTree || [])
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 120);

  const header =
    agent === 'plan'
      ? 'OPENCODE // AGENTE PLAN (EXPLORAÇÃO, ARQUITETURA E PLANEJAMENTO — SOMENTE LEITURA)'
      : 'OPENCODE // AGENTE BUILD (EXECUÇÃO AUTÔNOMA COMPLETA NO WORKSPACE)';

  const sections: string[] = [
    header,
    agent === 'plan' ? PLAN_MODE_CONTRACT : SENIOR_BUILD_CONTRACT,
    [
      'CONTEXTO DO WORKSPACE:',
      input.projectName?.trim() ? `- Projeto/Sessão: ${input.projectName.trim()}` : '',
      `- PASTA RAIZ OFICIAL (USE EXATAMENTE ESTA): ${ws}`,
      input.projectGoal?.trim() ? `- Objetivo ativo: ${input.projectGoal.trim()}` : '',
      input.language && input.language !== 'auto' ? `- Preferência explícita de linguagem: ${input.language}` : '',
      input.currentFile?.trim() ? `- Arquivo aberto no editor: ${input.currentFile.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  ];

  if (graphReport) {
    const modeTag = input.graphifyMode === 'cli' ? 'Graphify AST CLI' : 'Graphify estrutural';
    sections.push(`GRAFO DE CONHECIMENTO (${modeTag} · graphify-out/GRAPH_REPORT.md):\n${graphReport.slice(0, 3500)}`);
  } else if (treeLines.length > 0) {
    sections.push(`ESTRUTURA ATUAL DO WORKSPACE (${treeLines.length} itens):\n${treeLines.join('\n')}`);
  } else {
    sections.push('GRAFO DO WORKSPACE: (pasta vazia ou ainda não indexada — inspecione a pasta raiz oficial antes de agir)');
  }

  if (input.currentCode && input.currentCode.trim()) {
    sections.push(`CONTEÚDO ATUAL DO ARQUIVO EM FOCO (referência):\n${input.currentCode.slice(0, 12_000)}`);
  }

  sections.push(`TAREFA DO USUÁRIO:\n${input.prompt.trim()}`);

  return sections.join('\n\n');
}
