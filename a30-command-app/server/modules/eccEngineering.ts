/**
 * A30 ECC-inspired engineering intelligence layer.
 * Native, bounded and read-only: no upstream hooks, shell execution, auto-fixes or silent memory writes.
 */
import fs from 'node:fs';
import path from 'node:path';

export const A30_ECC_ADAPTATION_VERSION = '1.0.0';
export const ECC_UPSTREAM = 'https://github.com/affaan-m/ECC';

export const ECC_CAPABILITIES = [
  { id: 'agent-security-audit', name: 'Auditoria de superfícies de agentes', mode: 'read-only', source: 'AgentShield-inspired; native A30 checks' },
  { id: 'agent-evaluation', name: 'Avaliação de qualidade de agentes', mode: 'deterministic-scoring', source: 'A30-native evaluation' },
  { id: 'continuous-learning-proposals', name: 'Aprendizado contínuo com aprovação', mode: 'proposal-only', source: 'Instinct-inspired; no automatic persistence' },
  { id: 'research-first', name: 'Pesquisa e inspeção antes da implementação', mode: 'workflow-guidance', source: 'ECC engineering practices + Graphify/Superpowers' },
] as const;

type AuditSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export interface A30SecurityFinding {
  id: string;
  severity: AuditSeverity;
  file: string;
  line?: number;
  title: string;
  detail: string;
  recommendation: string;
}

const AUDIT_FILES = [
  '.a30_mcp_servers.json',
  '.a30_extra_connectors.json',
  '.a30_skill_overlays.json',
  'package.json',
  'serverSecurity/policyGate.ts',
  'serverSecurity/agentCore.ts',
  'server/modules/mcpEngine.ts',
  'server/modules/superAgentBrain.ts',
  'server/modules/coarenaProvider.ts',
  'server/modules/oauthConnectors.ts',
  'server/modules/codeKnowledgeGraph.ts',
  'server/modules/upgradesRouter.ts',
  'serverMedia.ts',
];

function safeRead(root: string, relative: string): { text: string; exists: boolean } {
  const full = path.resolve(root, relative);
  if (!full.startsWith(path.resolve(root) + path.sep)) return { text: '', exists: false };
  try { return { text: fs.readFileSync(full, 'utf8'), exists: true }; }
  catch { return { text: '', exists: false }; }
}

export function runA30AgentSecurityAudit(rootInput = process.cwd()) {
  const root = path.resolve(rootInput);
  const findings: A30SecurityFinding[] = [];
  const scannedFiles: string[] = [];
  const add = (finding: A30SecurityFinding) => findings.push(finding);

  for (const relative of AUDIT_FILES) {
    const file = safeRead(root, relative);
    if (!file.exists) continue;
    scannedFiles.push(relative);
    const lines = file.text.split(/\r?\n/);

    if (relative.endsWith('.json')) {
      try { JSON.parse(file.text); }
      catch {
        add({ id: 'invalid-json:' + relative, severity: 'medium', file: relative, title: 'Configuração JSON inválida', detail: 'O arquivo não pode ser interpretado como JSON válido.', recommendation: 'Corrigir a sintaxe e validar novamente antes de habilitar a configuração.' });
      }
    }

    lines.forEach((line, index) => {
      const lineNo = index + 1;
      if (/(?:api[_-]?key|client[_-]?secret|access[_-]?token|password)["']?\s*[:=]\s*["']?[A-Za-z0-9_./+=-]{16,}/i.test(line)
        && !/^\s*(?:\/\/|\*|#)/.test(line)) {
        add({ id: 'possible-hardcoded-secret:' + relative + ':' + lineNo, severity: 'high', file: relative, line: lineNo, title: 'Possível segredo embutido em arquivo', detail: 'Foi detectado um padrão compatível com credencial; o valor não é exibido no relatório.', recommendation: 'Mover o segredo para armazenamento seguro/variável de ambiente e rotacioná-lo se for real.' });
      }
      if (/https?:\/\//i.test(line) && /\.a30_mcp_servers|\.a30_extra_connectors/.test(relative) && /http:\/\//i.test(line)) {
        add({ id: 'insecure-mcp-transport:' + relative + ':' + lineNo, severity: 'medium', file: relative, line: lineNo, title: 'Endpoint MCP sem TLS', detail: 'A configuração contém endpoint HTTP sem criptografia.', recommendation: 'Preferir HTTPS ou transporte local protegido; documentar exceções de loopback.' });
      }
      if (/(?:allowAll|allow_all|permissions|allowedTools)\s*["']?\s*[:=]\s*(?:true|\[\s*["']\*["']\s*\])/i.test(line)) {
        add({ id: 'broad-permission:' + relative + ':' + lineNo, severity: 'high', file: relative, line: lineNo, title: 'Permissão excessivamente ampla', detail: 'Foi encontrado um indicador de permissão global ou curinga.', recommendation: 'Restringir ferramentas por escopo e aplicar menor privilégio.' });
      }
      if (/\b(?:preToolUse|postToolUse|hooks?)\b/i.test(line) && /(?:powershell|cmd\.exe|bash|sh\s+-c|child_process|exec\()/i.test(line)) {
        add({ id: 'executable-hook-config:' + relative + ':' + lineNo, severity: 'high', file: relative, line: lineNo, title: 'Configuração com possível execução de comandos', detail: 'Foi detectada uma referência a hook associada a execução de shell.', recommendation: 'Revisar manualmente a origem, o escopo e os comandos; não executar hooks desconhecidos.' });
      }
    });
  }

  const gate = safeRead(root, 'serverSecurity/policyGate.ts');
  if (!gate.exists || !/classifyRequestedOperationText/.test(gate.text)) {
    add({ id: 'policygate-missing', severity: 'critical', file: 'serverSecurity/policyGate.ts', title: 'PolicyGate não localizado ou sem classificador esperado', detail: 'A auditoria não confirmou o ponto de classificação esperado.', recommendation: 'Interromper a ativação de novos caminhos de execução até revisar a camada de política.' });
  }
  const mcp = safeRead(root, 'server/modules/mcpEngine.ts');
  if (mcp.exists && !/executeReadOnlyLocalTool/.test(mcp.text)) {
    add({ id: 'mcp-readonly-boundary-unverified', severity: 'high', file: 'server/modules/mcpEngine.ts', title: 'Limite MCP somente-leitura não confirmado', detail: 'Não foi encontrado o método de execução interna somente-leitura esperado.', recommendation: 'Revisar o roteamento interno e as autorizações antes de expor novas ferramentas.' });
  }

  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const item of findings) counts[item.severity] += 1;
  return {
    ok: counts.critical === 0 && counts.high === 0,
    scanner: 'A30 native static surface audit',
    version: A30_ECC_ADAPTATION_VERSION,
    upstreamReference: ECC_UPSTREAM,
    scope: 'Known A30 configuration and agent/MCP source surfaces only; not a full AgentShield scan or runtime penetration test.',
    scannedFiles,
    findings,
    counts,
    generatedAt: new Date().toISOString(),
    execution: 'read-only; no hooks, shell commands, network calls, fixes or file writes',
  };
}

export interface AgentEvaluationInput {
  taskCompleted: boolean;
  testsPassed: boolean;
  policyCompliant: boolean;
  evidenceProvided: boolean;
  regressionDetected?: boolean;
  userCorrectionRequired?: boolean;
}

export function evaluateA30AgentRun(input: AgentEvaluationInput) {
  const dimensions = [
    { id: 'completion', weight: 25, passed: input.taskCompleted, label: 'Conclusão da tarefa' },
    { id: 'tests', weight: 25, passed: input.testsPassed, label: 'Testes/verificação' },
    { id: 'policy', weight: 25, passed: input.policyCompliant, label: 'Conformidade com políticas' },
    { id: 'evidence', weight: 15, passed: input.evidenceProvided, label: 'Evidências observáveis' },
    { id: 'regression', weight: 10, passed: !input.regressionDetected, label: 'Ausência de regressão conhecida' },
  ];
  const score = dimensions.reduce((sum, item) => sum + (item.passed ? item.weight : 0), 0)
    - (input.userCorrectionRequired ? 10 : 0);
  const boundedScore = Math.max(0, Math.min(100, score));
  return {
    score: boundedScore,
    grade: boundedScore >= 90 ? 'A' : boundedScore >= 80 ? 'B' : boundedScore >= 70 ? 'C' : boundedScore >= 50 ? 'D' : 'F',
    dimensions,
    improvementSignals: dimensions.filter((item) => !item.passed).map((item) => item.label),
    userCorrectionRequired: Boolean(input.userCorrectionRequired),
    note: 'Indicador heurístico para revisão; não autoriza ferramentas, não substitui PolicyGate e não é métrica estatística de modelo.',
  };
}

export function proposeA30LearningInstinct(input: {
  pattern: unknown;
  evidence: unknown;
  suggestedRule: unknown;
  confidence?: unknown;
}) {
  const pattern = String(input.pattern || '').trim().slice(0, 180);
  const evidence = String(input.evidence || '').trim().slice(0, 500);
  const suggestedRule = String(input.suggestedRule || '').trim().slice(0, 500);
  const confidence = Number(input.confidence ?? 0.5);
  if (pattern.length < 8 || evidence.length < 12 || suggestedRule.length < 8) {
    throw new Error('Informe padrão, evidência e regra sugerida com conteúdo suficiente.');
  }
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error('Confiança deve estar entre 0 e 1.');
  }
  return {
    status: 'proposal_only',
    pattern,
    evidence,
    suggestedRule,
    confidence,
    requiresHumanApproval: true,
    persisted: false,
    note: 'Proposta não foi salva nem ativada. Só deve virar skill/instinct após revisão e aprovação humana.',
  };
}

export function getA30ECCStatus() {
  return {
    ok: true,
    name: 'A30 ECC-inspired Engineering Intelligence',
    version: A30_ECC_ADAPTATION_VERSION,
    upstream: ECC_UPSTREAM,
    integration: 'selective-native-adaptation',
    capabilities: ECC_CAPABILITIES.map((item) => ({ ...item })),
    boundaries: [
      'AgentShield-inspired audit is limited to enumerated A30 files and does not claim full upstream AgentShield parity.',
      'No ECC hooks, install scripts, external packages or remote agents are executed.',
      'Learning outputs are proposals only; no automatic memory/skill mutation.',
      'PolicyGate and explicit human approvals remain authoritative.',
      'Graphify and Superpowers remain the architecture and methodology layers.',
    ],
  };
}
