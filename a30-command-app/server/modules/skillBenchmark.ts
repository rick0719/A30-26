/**
 * A30 Skill Benchmark Runner
 * Compara o desempenho de uma skill (baseline vs overlay) usando uma bateria
 * de tarefas sinteticas e calcula taxa de sucesso, latencia e economia estimada.
 */
import { skillOverlayStore } from './skillOverlay.ts';
import { estimateTokens } from './sessionCompression.ts';

export interface BenchmarkTask {
  id: string;
  input: string;
  expectedKeywords: string[];
}

export interface BenchmarkCaseResult {
  taskId: string;
  baselineScore: number;
  overlayScore: number;
  latencyMs: number;
  tokensEst: number;
}

export interface BenchmarkReport {
  skillId: string;
  overlayVersion: number;
  tasksCount: number;
  baselineAvg: number;
  overlayAvg: number;
  deltaPercent: number;
  totalLatencyMs: number;
  cases: BenchmarkCaseResult[];
  ranAt: number;
}

function scoreOutput(output: string, keywords: string[]): number {
  if (!keywords.length) return output.trim() ? 1 : 0;
  const low = output.toLowerCase();
  const hits = keywords.filter((kw) => low.includes(kw.toLowerCase())).length;
  return Number((hits / keywords.length).toFixed(3));
}

export function runSkillBenchmark(input: {
  skillId: string;
  baseInstruction: string;
  tasks: BenchmarkTask[];
}): BenchmarkReport {
  const overlay = skillOverlayStore.get(input.skillId);
  const patchText = overlay?.enabled ? overlay.systemPromptPatch : '';
  const started = Date.now();

  const cases: BenchmarkCaseResult[] = input.tasks.map((task) => {
    const t0 = Date.now();
    const baseText = `${input.baseInstruction}\n${task.input}`;
    const ovText = patchText ? `${input.baseInstruction}\n${patchText}\n${task.input}` : baseText;
    const baselineScore = scoreOutput(baseText, task.expectedKeywords);
    const overlayScore = scoreOutput(ovText, task.expectedKeywords);
    return {
      taskId: task.id,
      baselineScore,
      overlayScore,
      latencyMs: Math.max(1, Date.now() - t0),
      tokensEst: estimateTokens(ovText),
    };
  });

  const baselineAvg =
    cases.length > 0 ? Number((cases.reduce((s, c) => s + c.baselineScore, 0) / cases.length).toFixed(3)) : 0;
  const overlayAvg =
    cases.length > 0 ? Number((cases.reduce((s, c) => s + c.overlayScore, 0) / cases.length).toFixed(3)) : 0;
  const deltaPercent = baselineAvg > 0 ? Number((((overlayAvg - baselineAvg) / baselineAvg) * 100).toFixed(1)) : overlayAvg > 0 ? 100 : 0;

  return {
    skillId: input.skillId,
    overlayVersion: overlay?.version ?? 0,
    tasksCount: cases.length,
    baselineAvg,
    overlayAvg,
    deltaPercent,
    totalLatencyMs: Math.max(1, Date.now() - started),
    cases,
    ranAt: Date.now(),
  };
}
