/**
 * A30 Morning Digest Synthesizer (LifeOS + Omega evolution)
 * Consolida resumo diario usando horario local, tarefas agendadas, aprovacao humana
 * pendente, saude de cota/orcamento, traces recentes e itens indexados entre fontes.
 */
import { costTracker } from './costTracker.ts';
import { eventBus } from './eventBus.ts';
import { hybridIndex } from './hybridSearch.ts';
import { timeContextSafe } from './selfDevHelpers.ts';
import { tracesStore } from './tracesStore.ts';
import { workflowEngine } from './workflowEngine.ts';

export interface MorningDigestReport {
  dateLabel: string;
  timezone: string;
  sections: Array<{ title: string; items: string[] }>;
  markdown: string;
  createdAt: number;
}

export function generateMorningDigest(input?: {
  timezone?: string;
  scheduledTasks?: Array<{ name: string; enabled: boolean; nextRunAt?: number }>;
  memoryFacts?: string[];
  topApps?: Array<{ app: string; minutes: number }>;
  unreadHighlights?: string[];
}): MorningDigestReport {
  const tc = timeContextSafe(input?.timezone);
  const traceStats = tracesStore.analyze();
  const cost = costTracker.summary();
  const budget = costTracker.getBudgetStatus();
  const pendingApprovals = workflowEngine.getPendingApprovals();
  const recentBySource = hybridIndex.getRecentBySource(2);

  const taskItems = (input?.scheduledTasks || [])
    .filter((t) => t.enabled)
    .slice(0, 6)
    .map((t) => `Tarefa ativa: ${t.name}`);

  const appItems = (input?.topApps || [])
    .slice(0, 5)
    .map((a) => `${a.app}: ${a.minutes} min`);

  const factItems = (input?.memoryFacts || []).slice(0, 5);
  const unreadItems = (input?.unreadHighlights || []).slice(0, 5);

  const crossSourceItems = Object.entries(recentBySource)
    .flatMap(([bucket, items]) => items.map((it) => `[${bucket}] ${it.source}: ${it.text}`))
    .slice(0, 6);

  const budgetLine = `Cota diaria: ${budget.usage.dailyCalls}/${budget.limits.maxDailyCalls} chamadas · ${budget.usage.dailyTokens}/${budget.limits.maxDailyTokens} tokens · ${budget.usage.dailyImages}/${budget.limits.maxDailyImages} imagens${budget.maxRatio >= 0.8 ? ' [ATENCAO]' : ''}`;

  const sections: Array<{ title: string; items: string[] }> = [
    {
      title: 'Agenda & Automacoes',
      items: taskItems.length ? taskItems : ['Nenhuma tarefa agendada ativa no momento.'],
    },
    {
      title: 'Saude do Agente (Traces, Custos & Cota)',
      items: [
        `Execucoes registradas: ${traceStats.total} (${traceStats.successRate}% sucesso, media ${traceStats.avgLatencyMs}ms)`,
        `Custo acumulado: US$ ${cost.totalCostUsd} | Economia vs nuvem ref.: US$ ${cost.totalSavedUsd}`,
        budgetLine,
      ],
    },
  ];

  if (pendingApprovals.length > 0) {
    sections.push({
      title: 'Aprovacoes Pendentes (Acao Humana)',
      items: pendingApprovals
        .slice(0, 5)
        .map((r) => `${r.workflowName} -> aguardando "${r.pendingNodeLabel || r.pendingNodeId}" (run ${r.runId})`),
    });
  }
  if (appItems.length) sections.push({ title: 'Uso de Aplicativos', items: appItems });
  if (unreadItems.length) sections.push({ title: 'Mensagens & Destaques', items: unreadItems });
  if (crossSourceItems.length) sections.push({ title: 'Contexto Unificado (LifeOS Local)', items: crossSourceItems });
  if (factItems.length) sections.push({ title: 'Lembretes na Memoria', items: factItems });

  const markdown = [
    `# Morning Digest A30 — ${tc.localFormatted}`,
    `Fuso: ${tc.timezone} (${tc.offsetLabel})`,
    '',
    ...sections.flatMap((s) => [`## ${s.title}`, ...s.items.map((i) => `- ${i}`), '']),
  ].join('\n');

  const report: MorningDigestReport = {
    dateLabel: tc.localFormatted,
    timezone: tc.timezone,
    sections,
    markdown,
    createdAt: Date.now(),
  };
  eventBus.emit('digest.generated', 'morningDigest', {
    sections: sections.length,
    pendingApprovals: pendingApprovals.length,
  });
  return report;
}

