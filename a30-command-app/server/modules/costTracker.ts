/**
 * A30 Cost Calculator, Local/Cache Savings Tracker & Budget Guard (Omega-inspired)
 * Estima custo mensal de APIs em nuvem, economia obtida via cache/Ollama local
 * e impoe limites diarios/por missao para evitar estouro silencioso de cota.
 */
import path from 'path';
import { readJsonFileSafe, writeJsonFileAtomic } from './atomicStore.ts';
import { eventBus } from './eventBus.ts';

export interface ModelPricing {
  id: string;
  label: string;
  inputPer1M: number;
  outputPer1M: number;
  isLocal?: boolean;
}

export const MODEL_PRICING: ModelPricing[] = [
  { id: 'gemini-4-live', label: 'Gemini Live', inputPer1M: 0.35, outputPer1M: 1.5 },
  { id: 'gemini-2.5-flash', label: 'Gemini Flash', inputPer1M: 0.15, outputPer1M: 0.6 },
  { id: 'nvidia-nemotron', label: 'NVIDIA Nemotron (Free Tier)', inputPer1M: 0.0, outputPer1M: 0.0 },
  { id: 'deepseek-r1', label: 'DeepSeek R1', inputPer1M: 0.55, outputPer1M: 2.19 },
  { id: 'gpt-4o', label: 'GPT-4o (Ref. Comparacao)', inputPer1M: 2.5, outputPer1M: 10.0 },
  { id: 'ollama-local', label: 'Ollama Local', inputPer1M: 0.0, outputPer1M: 0.0, isLocal: true },
];

export interface UsageEntry {
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  savedVsCloudUsd: number;
  cached?: boolean;
  timestamp: number;
}

export interface BudgetConfig {
  enforce: boolean;
  maxDailyCalls: number;
  maxDailyTokens: number;
  maxDailyImages: number;
  maxMissionTokens: number;
}

interface PersistedBudgetState {
  dayKey: string;
  config: BudgetConfig;
  dailyCalls: number;
  dailyTokens: number;
  dailyImages: number;
}

const REFERENCE_INPUT_PER_1M = 2.5;
const REFERENCE_OUTPUT_PER_1M = 10.0;
const BUDGET_FILE = path.resolve(process.cwd(), '.a30_budget.json');

const DEFAULT_BUDGET_CONFIG: BudgetConfig = {
  enforce: true,
  maxDailyCalls: 250,
  maxDailyTokens: 600_000,
  maxDailyImages: 25,
  maxMissionTokens: 60_000,
};

function todayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function calculateCallCost(modelId: string, tokensIn: number, tokensOut: number, cached = false): {
  costUsd: number;
  savedVsCloudUsd: number;
} {
  const refCost = (tokensIn / 1_000_000) * REFERENCE_INPUT_PER_1M + (tokensOut / 1_000_000) * REFERENCE_OUTPUT_PER_1M;
  if (cached) {
    return { costUsd: 0, savedVsCloudUsd: Number(refCost.toFixed(6)) };
  }
  const pricing = MODEL_PRICING.find((m) => m.id === modelId || modelId.toLowerCase().includes(m.id.split('-')[0]));
  const inRate = pricing ? pricing.inputPer1M : 0.25;
  const outRate = pricing ? pricing.outputPer1M : 0.8;
  const cost = (tokensIn / 1_000_000) * inRate + (tokensOut / 1_000_000) * outRate;
  return {
    costUsd: Number(cost.toFixed(6)),
    savedVsCloudUsd: Number(Math.max(0, refCost - cost).toFixed(6)),
  };
}

class CostTracker {
  private entries: UsageEntry[] = [];
  private missionTokens = new Map<string, number>();
  private state: PersistedBudgetState;

  constructor() {
    this.state = this.loadState();
  }

  private loadState(): PersistedBudgetState {
    const raw = readJsonFileSafe<Partial<PersistedBudgetState>>(BUDGET_FILE, {});
    const dayKey = todayUtcKey();
    const sameDay = raw.dayKey === dayKey;
    return {
      dayKey,
      config: {
        enforce: typeof raw.config?.enforce === 'boolean' ? raw.config.enforce : DEFAULT_BUDGET_CONFIG.enforce,
        maxDailyCalls: Math.max(10, Number(raw.config?.maxDailyCalls || DEFAULT_BUDGET_CONFIG.maxDailyCalls)),
        maxDailyTokens: Math.max(5_000, Number(raw.config?.maxDailyTokens || DEFAULT_BUDGET_CONFIG.maxDailyTokens)),
        maxDailyImages: Math.max(1, Number(raw.config?.maxDailyImages || DEFAULT_BUDGET_CONFIG.maxDailyImages)),
        maxMissionTokens: Math.max(2_000, Number(raw.config?.maxMissionTokens || DEFAULT_BUDGET_CONFIG.maxMissionTokens)),
      },
      dailyCalls: sameDay ? Math.max(0, Number(raw.dailyCalls || 0)) : 0,
      dailyTokens: sameDay ? Math.max(0, Number(raw.dailyTokens || 0)) : 0,
      dailyImages: sameDay ? Math.max(0, Number(raw.dailyImages || 0)) : 0,
    };
  }

  private rollDayIfNeeded(): void {
    const key = todayUtcKey();
    if (this.state.dayKey !== key) {
      this.state.dayKey = key;
      this.state.dailyCalls = 0;
      this.state.dailyTokens = 0;
      this.state.dailyImages = 0;
      this.saveState();
    }
  }

  private saveState(): void {
    try {
      writeJsonFileAtomic(BUDGET_FILE, this.state);
    } catch (err) {
      console.warn('[Budget] Falha ao salvar limites:', err instanceof Error ? err.message : err);
    }
  }

  getBudgetConfig(): BudgetConfig {
    return { ...this.state.config };
  }

  updateBudgetConfig(patch: Partial<BudgetConfig>): BudgetConfig {
    if (typeof patch.enforce === 'boolean') this.state.config.enforce = patch.enforce;
    if (patch.maxDailyCalls !== undefined && Number.isFinite(Number(patch.maxDailyCalls))) {
      this.state.config.maxDailyCalls = Math.min(10_000, Math.max(1, Math.floor(Number(patch.maxDailyCalls))));
    }
    if (patch.maxDailyTokens !== undefined && Number.isFinite(Number(patch.maxDailyTokens))) {
      this.state.config.maxDailyTokens = Math.min(50_000_000, Math.max(1_000, Math.floor(Number(patch.maxDailyTokens))));
    }
    if (patch.maxDailyImages !== undefined && Number.isFinite(Number(patch.maxDailyImages))) {
      this.state.config.maxDailyImages = Math.min(500, Math.max(1, Math.floor(Number(patch.maxDailyImages))));
    }
    if (patch.maxMissionTokens !== undefined && Number.isFinite(Number(patch.maxMissionTokens))) {
      this.state.config.maxMissionTokens = Math.min(5_000_000, Math.max(1_000, Math.floor(Number(patch.maxMissionTokens))));
    }
    this.saveState();
    eventBus.emit('budget.updated', 'costTracker', this.getBudgetConfig());
    return this.getBudgetConfig();
  }

  checkBudget(
    missionId?: string,
    delta?: { calls?: number; tokens?: number; images?: number }
  ): {
    allowed: boolean;
    reason?: string;
    usage: { dailyCalls: number; dailyTokens: number; dailyImages: number; missionTokens: number };
    limits: BudgetConfig;
    dayKey: string;
    maxRatio: number;
  } {
    this.rollDayIfNeeded();
    const cfg = this.state.config;
    const dCalls = Math.max(0, Number(delta?.calls || 0));
    const dTokens = Math.max(0, Number(delta?.tokens || 0));
    const dImages = Math.max(0, Number(delta?.images || 0));
    const mTokens = missionId ? this.missionTokens.get(missionId) || 0 : 0;

    const usage = {
      dailyCalls: this.state.dailyCalls,
      dailyTokens: this.state.dailyTokens,
      dailyImages: this.state.dailyImages,
      missionTokens: mTokens,
    };

    const ratios = [
      this.state.dailyCalls / cfg.maxDailyCalls,
      this.state.dailyTokens / cfg.maxDailyTokens,
      this.state.dailyImages / cfg.maxDailyImages,
    ];
    const maxRatio = Number(Math.max(...ratios).toFixed(3));

    if (!cfg.enforce) {
      return { allowed: true, usage, limits: { ...cfg }, dayKey: this.state.dayKey, maxRatio };
    }
    if (this.state.dailyCalls + dCalls > cfg.maxDailyCalls) {
      return {
        allowed: false,
        reason: `Limite diario de chamadas atingido (${this.state.dailyCalls}/${cfg.maxDailyCalls}).`,
        usage,
        limits: { ...cfg },
        dayKey: this.state.dayKey,
        maxRatio,
      };
    }
    if (this.state.dailyTokens + dTokens > cfg.maxDailyTokens) {
      return {
        allowed: false,
        reason: `Limite diario de tokens atingido (${this.state.dailyTokens}/${cfg.maxDailyTokens}).`,
        usage,
        limits: { ...cfg },
        dayKey: this.state.dayKey,
        maxRatio,
      };
    }
    if (this.state.dailyImages + dImages > cfg.maxDailyImages) {
      return {
        allowed: false,
        reason: `Limite diario de imagens atingido (${this.state.dailyImages}/${cfg.maxDailyImages}).`,
        usage,
        limits: { ...cfg },
        dayKey: this.state.dayKey,
        maxRatio,
      };
    }
    if (missionId && mTokens + dTokens > cfg.maxMissionTokens) {
      return {
        allowed: false,
        reason: `Limite de tokens da missao atingido (${mTokens}/${cfg.maxMissionTokens}).`,
        usage,
        limits: { ...cfg },
        dayKey: this.state.dayKey,
        maxRatio,
      };
    }
    return { allowed: true, usage, limits: { ...cfg }, dayKey: this.state.dayKey, maxRatio };
  }

  recordMissionUsage(
    missionId: string | undefined,
    usage: { calls?: number; tokensIn?: number; tokensOut?: number; images?: number }
  ): void {
    this.rollDayIfNeeded();
    const totalTok = Math.max(0, Number(usage.tokensIn || 0) + Number(usage.tokensOut || 0));
    this.state.dailyCalls += Math.max(0, Number(usage.calls || 0));
    this.state.dailyTokens += totalTok;
    this.state.dailyImages += Math.max(0, Number(usage.images || 0));
    if (missionId && totalTok > 0) {
      this.missionTokens.set(missionId, (this.missionTokens.get(missionId) || 0) + totalTok);
      if (this.missionTokens.size > 100) {
        const oldest = this.missionTokens.keys().next().value;
        if (oldest) this.missionTokens.delete(oldest);
      }
    }
    this.saveState();
  }

  resetMission(missionId?: string): void {
    if (missionId) this.missionTokens.delete(missionId);
    else this.missionTokens.clear();
  }

  resetDailyUsage(): void {
    this.state.dayKey = todayUtcKey();
    this.state.dailyCalls = 0;
    this.state.dailyTokens = 0;
    this.state.dailyImages = 0;
    this.saveState();
  }

  getBudgetStatus(missionId?: string) {
    return this.checkBudget(missionId);
  }

  record(model: string, tokensIn: number, tokensOut: number, cached = false): UsageEntry {
    const { costUsd, savedVsCloudUsd } = calculateCallCost(model, tokensIn, tokensOut, cached);
    const entry: UsageEntry = { model, tokensIn, tokensOut, costUsd, savedVsCloudUsd, cached, timestamp: Date.now() };
    this.entries.unshift(entry);
    if (this.entries.length > 500) this.entries.length = 500;
    if (!cached) {
      this.recordMissionUsage(undefined, { calls: 1, tokensIn, tokensOut });
    }
    eventBus.emit('cost.recorded', 'costTracker', entry);
    return entry;
  }

  summary() {
    const totalIn = this.entries.reduce((s, e) => s + e.tokensIn, 0);
    const totalOut = this.entries.reduce((s, e) => s + e.tokensOut, 0);
    const totalCostUsd = this.entries.reduce((s, e) => s + e.costUsd, 0);
    const totalSavedUsd = this.entries.reduce((s, e) => s + e.savedVsCloudUsd, 0);
    const cacheHits = this.entries.filter((e) => e.cached).length;
    return {
      calls: this.entries.length,
      cacheHits,
      totalTokensIn: totalIn,
      totalTokensOut: totalOut,
      totalCostUsd: Number(totalCostUsd.toFixed(5)),
      totalSavedUsd: Number(totalSavedUsd.toFixed(5)),
      budget: this.getBudgetStatus(),
      pricingCatalog: MODEL_PRICING,
      recent: this.entries.slice(0, 20),
    };
  }

  projectMonthly(callsPerDay: number, avgTokensIn: number, avgTokensOut: number, modelId: string) {
    const single = calculateCallCost(modelId, avgTokensIn, avgTokensOut, false);
    const monthlyCalls = Math.max(0, callsPerDay) * 30;
    return {
      modelId,
      monthlyCalls,
      estimatedMonthlyUsd: Number((single.costUsd * monthlyCalls).toFixed(2)),
      estimatedMonthlySavingsVsRefUsd: Number((single.savedVsCloudUsd * monthlyCalls).toFixed(2)),
    };
  }
}

export const costTracker = new CostTracker();

