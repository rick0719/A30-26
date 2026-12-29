export type Signal9DiagnosticSource = 'live' | 'cached' | 'stale-cache' | 'unavailable';

export interface Signal9Diagnostic {
  currentRisk: 'nominal' | 'atencao' | 'critico' | 'desconhecido';
  source: Signal9DiagnosticSource;
  lastKnownRisk: 'nominal' | 'atencao' | 'critico' | 'desconhecido';
  cacheAgeMs?: number;
  subprocesses: number | null;
  lastKnownSubprocesses: number | null;
  phantomKillerActive: boolean | null;
  batteryWhitelist: boolean | null;
  wakeLock?: boolean;
}

/**
 * Separates current host telemetry from a persisted pre-crash snapshot.
 * Cached values are historical evidence and must never be promoted to current state.
 */
export function resolveSignal9Diagnostic(
  liveTelemetry: Record<string, unknown> | null,
  cache: Record<string, unknown> | null | undefined,
  cacheUpdatedAt: number | undefined,
  now = Date.now(),
  maxCacheAgeMs = 5 * 60 * 1000
): Signal9Diagnostic {
  const liveGuard = liveTelemetry?.signal9_guard && typeof liveTelemetry.signal9_guard === 'object'
    ? liveTelemetry.signal9_guard as Record<string, unknown>
    : null;
  const validRisk = (value: unknown): Signal9Diagnostic['currentRisk'] | null => {
    const risk = String(value || '').trim().toLowerCase();
    return risk === 'nominal' || risk === 'atencao' || risk === 'critico' ? risk : null;
  };
  const summary = cache?.telemetrySummary && typeof cache.telemetrySummary === 'object'
    ? cache.telemetrySummary as Record<string, unknown>
    : null;
  const lastSnapshot = cache?.lastSnapshot && typeof cache.lastSnapshot === 'object'
    ? cache.lastSnapshot as Record<string, unknown>
    : null;
  const cachedGuard = (summary?.signal9_guard || lastSnapshot?.signal9_guard) as Record<string, unknown> | undefined;
  const lastKnownRisk = validRisk(cachedGuard?.risco || summary?.risco || lastSnapshot?.risco || cache?.risco);
  const cacheAgeMs = cacheUpdatedAt && cacheUpdatedAt > 0 ? Math.max(0, now - cacheUpdatedAt) : undefined;
  const liveRisk = validRisk(liveGuard?.risco);
  const source: Signal9DiagnosticSource = liveGuard
    ? 'live'
    : lastKnownRisk && cacheAgeMs !== undefined
      ? (cacheAgeMs <= maxCacheAgeMs ? 'cached' : 'stale-cache')
      : 'unavailable';
  const lastKnownSubprocesses = typeof cachedGuard?.termux_subprocs === 'number'
    ? cachedGuard.termux_subprocs
    : typeof summary?.termux_subprocs === 'number'
      ? summary.termux_subprocs
      : null;

  return {
    currentRisk: liveRisk || 'desconhecido',
    source,
    lastKnownRisk: lastKnownRisk || 'desconhecido',
    cacheAgeMs,
    subprocesses: typeof liveGuard?.termux_subprocs === 'number' ? liveGuard.termux_subprocs : null,
    lastKnownSubprocesses,
    phantomKillerActive: typeof liveGuard?.phantom_killer_ativo === 'boolean' ? liveGuard.phantom_killer_ativo : null,
    batteryWhitelist: typeof liveGuard?.bateria_whitelist === 'boolean' ? liveGuard.bateria_whitelist : null,
    wakeLock: typeof liveGuard?.wake_lock === 'boolean' ? liveGuard.wake_lock : undefined,
  };
}
