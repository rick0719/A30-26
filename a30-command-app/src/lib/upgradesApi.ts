import { getSessionToken } from './api';

async function reqJson<T = Record<string, unknown>>(
  path: string,
  method: 'GET' | 'POST' | 'DELETE' = 'GET',
  body?: unknown
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const tok = getSessionToken();
  if (tok) headers['X-A30-Session'] = tok;
  const resp = await fetch(path, {
    method,
    headers,
    credentials: 'include',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return (await resp.json()) as T;
}

export const upgradesApi = {
  overview: () => reqJson<Record<string, any>>('/api/upgrades/overview'),
  events: () => reqJson<{ ok: boolean; events: any[] }>('/api/upgrades/events'),
  timeContext: () => reqJson<Record<string, any>>('/api/upgrades/time-context'),

  // Pilot / AXTree / OCR / App Tracker
  pilotStatus: () => reqJson<Record<string, any>>('/api/pilot/status'),
  pilotStart: (step = 'Piloto A30 ativo') => reqJson<Record<string, any>>('/api/pilot/start', 'POST', { step }),
  pilotEsc: () => reqJson<Record<string, any>>('/api/pilot/esc', 'POST', {}),
  pilotStop: () => reqJson<Record<string, any>>('/api/pilot/stop', 'POST', {}),
  pilotAxTree: () => reqJson<Record<string, any>>('/api/pilot/axtree', 'POST', { interactiveOnly: true }),
  pilotClickRef: (ref: string) => reqJson<Record<string, any>>('/api/pilot/click-axref', 'POST', { ref }),
  ocrScreen: (image_base64: string) => reqJson<Record<string, any>>('/api/ocr/screen', 'POST', { image_base64 }),
  appsUsage: () => reqJson<Record<string, any>>('/api/apps/usage'),
  appsUsageStart: () => reqJson<Record<string, any>>('/api/apps/usage/start', 'POST', {}),
  appsUsageStop: () => reqJson<Record<string, any>>('/api/apps/usage/stop', 'POST', {}),

  // Loop guard & compression
  loopStats: () => reqJson<Record<string, any>>('/api/loop-guard/stats'),
  loopReset: () => reqJson<Record<string, any>>('/api/loop-guard/reset', 'POST', {}),
  compressSession: (messages: Array<{ role: string; content: string }>, keepRecent = 4) =>
    reqJson<Record<string, any>>('/api/session/compress', 'POST', { messages, keepRecent }),

  // Patch & Self-Dev
  applyPatch: (original: string, diff: string, dryRun = true) =>
    reqJson<Record<string, any>>('/api/patch/apply', 'POST', { original, diff, dryRun }),
  selfDevList: () => reqJson<{ ok: boolean; proposals: any[] }>('/api/self-dev/proposals'),
  selfDevPropose: (payload: { title: string; filePath: string; originalContent: string; diffText: string; plan: string[] }) =>
    reqJson<Record<string, any>>('/api/self-dev/propose', 'POST', payload),
  selfDevApply: (id: string) => reqJson<Record<string, any>>(`/api/self-dev/apply/${id}`, 'POST', {}),
  selfDevRevert: (id: string) => reqJson<Record<string, any>>(`/api/self-dev/revert/${id}`, 'POST', {}),

  // Hybrid search & Research & Digest
  hybridIngest: (source: string, text: string) =>
    reqJson<Record<string, any>>('/api/hybrid/ingest', 'POST', { source, text }),
  hybridSearch: (query: string) =>
    reqJson<{ ok: boolean; hits: any[] }>('/api/hybrid/search', 'POST', { query }),
  runResearch: (query: string, maxHops = 3) =>
    reqJson<Record<string, any>>('/api/research/run', 'POST', { query, maxHops }),
  generateDigest: () => reqJson<Record<string, any>>('/api/digest/generate', 'POST', {}),

  // Traces & Cost & Overlays & Benchmarks
  traces: () => reqJson<Record<string, any>>('/api/traces'),
  tracesClear: () => reqJson<Record<string, any>>('/api/traces/clear', 'POST', {}),
  costSummary: () => reqJson<Record<string, any>>('/api/cost/summary'),
  costProject: (callsPerDay: number, avgTokensIn: number, avgTokensOut: number, modelId: string) =>
    reqJson<Record<string, any>>('/api/cost/project', 'POST', { callsPerDay, avgTokensIn, avgTokensOut, modelId }),
  overlaysList: () => reqJson<{ ok: boolean; overlays: any[] }>('/api/skill-overlays'),
  overlaySave: (skillId: string, systemPromptPatch: string, notes = '') =>
    reqJson<Record<string, any>>('/api/skill-overlays', 'POST', { skillId, systemPromptPatch, notes }),
  overlayDelete: (skillId: string) => reqJson<Record<string, any>>(`/api/skill-overlays/${skillId}`, 'DELETE'),
  runBenchmark: (skillId: string, baseInstruction: string, tasks: any[]) =>
    reqJson<Record<string, any>>('/api/skill-benchmark/run', 'POST', { skillId, baseInstruction, tasks }),

  // Workflows DAG
  workflowsList: () => reqJson<{ ok: boolean; workflows: any[] }>('/api/workflows'),
  workflowSave: (wf: { id?: string; name: string; description: string; nodes: any[] }) =>
    reqJson<Record<string, any>>('/api/workflows', 'POST', wf),
  workflowRun: (id: string) => reqJson<Record<string, any>>(`/api/workflows/${id}/run`, 'POST', {}),
  workflowDelete: (id: string) => reqJson<Record<string, any>>(`/api/workflows/${id}`, 'DELETE'),

  // MCP & A2A
  mcpList: () => reqJson<Record<string, any>>('/api/mcp/tools'),
  mcpCallLocal: (name: string, args: Record<string, unknown> = {}) =>
    reqJson<Record<string, any>>('/api/mcp', 'POST', { jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name, arguments: args } }),
  mcpAddServer: (name: string, endpointUrl: string) =>
    reqJson<Record<string, any>>('/api/mcp/servers', 'POST', { name, endpointUrl }),
  mcpDiscover: (id: string) => reqJson<Record<string, any>>(`/api/mcp/servers/${id}/discover`, 'POST', {}),
  mcpDeleteServer: (id: string) => reqJson<Record<string, any>>(`/api/mcp/servers/${id}`, 'DELETE'),
  a2aCard: () => reqJson<Record<string, any>>('/.well-known/agent.json'),

  // Sandbox & Ollama & Voice ID & Tailscale & Extras
  sandboxAudit: (code: string) => reqJson<Record<string, any>>('/api/sandbox/audit', 'POST', { code }),
  ollamaStatus: () => reqJson<Record<string, any>>('/api/ollama/status'),
  voiceStatus: () => reqJson<Record<string, any>>('/api/voice-id/status'),
  tailscaleStatus: () => reqJson<Record<string, any>>('/api/tailscale/status'),
  tailscaleServe: (opts?: { port?: number; app_port?: number; api_port?: number; funnel?: boolean }) =>
    reqJson<Record<string, any>>('/api/tailscale/serve', 'POST', {
      port: opts?.port ?? 8010,
      app_port: opts?.app_port,
      api_port: opts?.api_port,
      funnel: Boolean(opts?.funnel),
    }),
  tailscaleStop: () => reqJson<Record<string, any>>('/api/tailscale/stop', 'POST', {}),
  extraStatus: () => reqJson<Record<string, any>>('/api/connectors/extra/status'),
  extraConfig: (patch: { obsidianVaultPath?: string; dropboxAccessToken?: string; spotifyAccessToken?: string }) =>
    reqJson<Record<string, any>>('/api/connectors/extra/config', 'POST', patch),
  obsidianIndex: () => reqJson<Record<string, any>>('/api/connectors/extra/obsidian/index', 'POST', {}),
  spotifyControl: (action: 'play' | 'pause' | 'next' | 'previous') =>
    reqJson<Record<string, any>>('/api/connectors/extra/spotify/control', 'POST', { action }),

  // 1-Click Third-Party OAuth 2.0 Hub
  oauthProviders: () => reqJson<{ ok: boolean; providers: any[] }>('/api/oauth/providers'),
  oauthStartUrl: (provider: string) =>
    reqJson<{ ok: boolean; url?: string; configured?: boolean; error?: string; callbackUrl?: string; dashboardUrl?: string }>(
      `/api/oauth/${encodeURIComponent(provider)}/url`
    ),
  oauthLogout: (provider: string) =>
    reqJson<{ ok: boolean; error?: string }>(`/api/oauth/${encodeURIComponent(provider)}/logout`, 'POST', {}),
  oauthSpotifyNowPlaying: () =>
    reqJson<{ ok: boolean; needsAuth?: boolean; data?: any; error?: string }>('/api/oauth/spotify/now-playing'),
  oauthSpotifyControl: (action: 'play' | 'pause' | 'next' | 'previous') =>
    reqJson<{ ok: boolean; needsAuth?: boolean; error?: string }>('/api/oauth/spotify/control', 'POST', { action }),
  oauthDropboxList: (path = '') =>
    reqJson<{ ok: boolean; needsAuth?: boolean; entries?: any[]; error?: string }>('/api/oauth/dropbox/list', 'POST', { path }),
};
