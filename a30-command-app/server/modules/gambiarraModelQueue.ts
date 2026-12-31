export interface GambiarraRankedModel { model: string; latencyMs: number; }
export const GAMBIARRA_APPROVED_MODELS: readonly GambiarraRankedModel[] = [
  {
    "model": "opencode/iceman-free",
    "latencyMs": 3807
  },
  {
    "model": "kilo-free/openrouter/free",
    "latencyMs": 3812
  },
  {
    "model": "opencode/mimo-v2.6-flash-free",
    "latencyMs": 4117
  },
  {
    "model": "kilo-free/nvidia/nemotron-3.5-super-vl:free",
    "latencyMs": 4153
  },
  {
    "model": "kilo-free/particle-ai/particle-1:free",
    "latencyMs": 4181
  },
  {
    "model": "opencode/hy4-flash-free",
    "latencyMs": 4388
  },
  {
    "model": "pollinations/openai-fast",
    "latencyMs": 4494
  },
  {
    "model": "beaverai/bolle/nvfp4",
    "latencyMs": 4537
  },
  {
    "model": "apisfreellm/free-ai",
    "latencyMs": 4700
  },
  {
    "model": "opencode/big-pickle",
    "latencyMs": 4801
  },
  {
    "model": "aihorde/aphrodite/TheDrummer/Skyfall-31B-v4.2",
    "latencyMs": 4926
  },
  {
    "model": "opencode/nemotron-3.5-lightning-free",
    "latencyMs": 5190
  },
  {
    "model": "kilo-free/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    "latencyMs": 5694
  },
  {
    "model": "ovhcloud/gemma-4-26b-a4b",
    "latencyMs": 5923
  },
  {
    "model": "ovhcloud/qwen3-vl-30b-a3b",
    "latencyMs": 6063
  },
  {
    "model": "kilo-free/nvidia/nemotron-3.5-lightning:free",
    "latencyMs": 6458
  },
  {
    "model": "opencode/crux-alpha-free",
    "latencyMs": 6915
  },
  {
    "model": "opencode/flint-v1.1-free",
    "latencyMs": 6946
  },
  {
    "model": "jarvisclaw/auto/free",
    "latencyMs": 7806
  },
  {
    "model": "kilo-free/stealth/glyph-cluster",
    "latencyMs": 8366
  },
  {
    "model": "aihorde/Qwen/Qwen3.8-Flash-Next",
    "latencyMs": 9778
  },
  {
    "model": "aihorde/koboldcpp/Orion-26B-A4B-v1.1",
    "latencyMs": 9982
  },
  {
    "model": "yqcloud/yqcloud-gpt",
    "latencyMs": 10075
  },
  {
    "model": "aihorde/Qwen/Qwen4-35B-A3B",
    "latencyMs": 10980
  },
  {
    "model": "aihorde/koboldcpp/gemma-4-31B-it-heretic",
    "latencyMs": 13671
  },
  {
    "model": "ovhcloud/Qwen3.6-27B",
    "latencyMs": 16943
  },
  {
    "model": "kilo-free/baidu/ernie-5.5-flash-preview:free",
    "latencyMs": 17867
  },
  {
    "model": "ovhcloud/gpt-oss-20b",
    "latencyMs": 18030
  },
  {
    "model": "ovhcloud/nemotron3-omni-30b",
    "latencyMs": 19357
  },
  {
    "model": "kilo-free/recursive/flint-v1.1:free",
    "latencyMs": 21842
  },
  {
    "model": "ovhcloud/laguna-xs-2.1",
    "latencyMs": 22272
  },
  {
    "model": "ovhcloud/Qwen3.5-9B",
    "latencyMs": 28647
  },
  {
    "model": "llm7/fast",
    "latencyMs": 30184
  },
  {
    "model": "ovhcloud/qwen3.6-35b-a3b",
    "latencyMs": 30673
  },
  {
    "model": "ovhcloud/nemotron3-nano-30b",
    "latencyMs": 31170
  },
  {
    "model": "ovhcloud/Qwen3.8-27B",
    "latencyMs": 31630
  },
  {
    "model": "kilo-free/kilo-auto/free",
    "latencyMs": 32589
  },
  {
    "model": "ovhcloud/gpt-oss-120b",
    "latencyMs": 33053
  },
  {
    "model": "ovhcloud/Qwen2.5-VL-72B-Instruct",
    "latencyMs": 33119
  },
  {
    "model": "llm7/default",
    "latencyMs": 33364
  },
  {
    "model": "kilo-free/stealth/tinsel-alpha",
    "latencyMs": 35327
  },
  {
    "model": "ovhcloud/Meta-Llama-3_3-70B-Instruct",
    "latencyMs": 36727
  },
  {
    "model": "ovhcloud/Mistral-Small-3.2-24B-Instruct-2506",
    "latencyMs": 38806
  },
  {
    "model": "vireonix/vireonix-default",
    "latencyMs": 41805
  },
  {
    "model": "ovhcloud/DeepSeek-V4.1-Flash-1017",
    "latencyMs": 44159
  }
];
export const GAMBIARRA_MODEL_ATTEMPT_TIMEOUT_MS = 180_000;
export const GAMBIARRA_MODEL_MAX_ATTEMPTS = 3;
export function isGambiarraFallbackEligibleError(error: unknown): boolean {
 const message = error instanceof Error ? error.message : String(error ?? '');
 if (/\bPOLICY_[A-Z_]+\b|GAMBIARRA_TIMEOUT_ABORT_UNCONFIRMED|USER_CANCELLED|ABORT_ERR/i.test(message)) return false;
 return /GAMBIARRA_MODEL_TIMEOUT|GAMBIARRA_CLI_TIMEOUT|GAMBIARRA_PROVIDER_ERROR|provider\.|timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNABORTED|ECONN|fetch failed|network|socket|connection reset|connection refused|500|502|503|504|internal server error|service unavailable|bad gateway|404|unknown model|model.*not found|sem uma resposta textual|empty response/i.test(message);
}
export function buildGambiarraModelAttemptOrder(requestedModel?: string): string[] {
 const ranked = GAMBIARRA_APPROVED_MODELS.map(x => x.model);
 const rawRequested = String(requestedModel || '').trim();
 const requested = /^(?:gambiarra::)?(?:auto|a30-auto)$/i.test(rawRequested) ? '' : rawRequested;
 // Preserve manual selection first, then use distinct benchmark-ranked fallbacks.
 const ordered = requested ? [requested, ...ranked] : ranked;
 return [...new Set(ordered)].slice(0, GAMBIARRA_MODEL_MAX_ATTEMPTS);
}
