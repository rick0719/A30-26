/**
 * A30 Upgrades Express Router
 * Expoe de forma modular todas as melhorias trazidas do OpenUltron para o A30:
 * Pilot/AXTree/OCR/AppTracker, LoopGuard, SessionCompression, TimeContext,
 * ApplyPatch, HybridSearch, Traces, SkillOverlay, SkillBenchmark, Workflows DAG,
 * CostTracker, DeepResearch, MorningDigest, Self-Dev, MCP (client+server), A2A,
 * Sandbox, Ollama, VoiceID/STT, Tailscale e conectores extras (Obsidian/Dropbox/Spotify).
 */
import type { Express, Request, Response } from 'express';
import { buildAgentCard, handleA2ARpc } from './a2aEngine.ts';
import { applyUnifiedDiff } from './applyPatch.ts';
import { registerCoarenaRoutes } from './coarenaProvider.ts';
import { costTracker } from './costTracker.ts';
import { runDeepResearch } from './deepResearch.ts';
import { eventBus } from './eventBus.ts';
import { extraConnectors } from './extraConnectors.ts';
import { hybridIndex } from './hybridSearch.ts';
import { loopGuard } from './loopGuard.ts';
import { mcpEngine } from './mcpEngine.ts';
import { generateMorningDigest } from './morningDigest.ts';
import { getOAuthAccessTokenForRequest, registerThirdPartyOAuthRoutes } from './oauthConnectors.ts';
import { probeOllama } from './ollamaRouter.ts';
import { auditCodeForSandbox, detectSandboxRuntimes } from './sandboxRunner.ts';
import { selfDevPipeline } from './selfDev.ts';
import { compressSessionHistory } from './sessionCompression.ts';
import { runSkillBenchmark } from './skillBenchmark.ts';
import { skillOverlayStore } from './skillOverlay.ts';
import {
  ackAllSymbiosisAlerts,
  ackSymbiosisAlert,
  buildSymbiosisSnapshot,
  getSymbiosisAlerts,
  recordClientPulse,
} from './symbiosisState.ts';
import { buildTimeContext } from './timeContext.ts';
import { tracesStore } from './tracesStore.ts';
import { validateAndSortDAG, workflowEngine, type WorkflowNode } from './workflowEngine.ts';
import { registerYouTubeStudioRoutes } from './youtubeStudio.ts';

export interface UpgradesRouterDeps {
  resolveHostTarget: (req: Request) => { hostUrl: string; hostToken: string };
  resolveNvidiaKey?: (req: Request) => string;
  callHostEndpoint: (
    hostUrl: string,
    hostToken: string,
    endpoint: string,
    method: 'GET' | 'POST',
    body?: unknown,
    timeoutMs?: number
  ) => Promise<{ ok: boolean; status: number; data: Record<string, unknown>; latencyMs: number }>;
}

export function registerUpgradesRoutes(app: Express, deps: UpgradesRouterDeps): void {
  registerThirdPartyOAuthRoutes(app);
  registerCoarenaRoutes(app);
  registerYouTubeStudioRoutes(app, { resolveNvidiaKey: deps.resolveNvidiaKey });

  const proxyHost = async (
    req: Request,
    res: Response,
    endpoint: string,
    method: 'GET' | 'POST',
    body?: unknown
  ) => {
    const { hostUrl, hostToken } = deps.resolveHostTarget(req);
    if (!hostUrl) {
      res.json({
        ok: false,
        hostConnected: false,
        error: 'Hospedeiro Python nao conectado. Configure a URL na aba Hospedeiro para acionar este recurso ao vivo.',
      });
      return;
    }
    try {
      const out = await deps.callHostEndpoint(hostUrl, hostToken, endpoint, method, body, 15000);
      res.json({ ok: out.ok, hostConnected: true, status: out.status, latencyMs: out.latencyMs, ...(out.data || {}) });
    } catch (err) {
      res.json({
        ok: false,
        hostConnected: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  // --- Overview & Events & Time Context ---
  app.get('/api/upgrades/overview', async (req, res) => {
    const ollama = await probeOllama();
    const sandbox = await detectSandboxRuntimes();
    const { hostUrl } = deps.resolveHostTarget(req);
    res.json({
      ok: true,
      hostConnected: Boolean(hostUrl),
      timeContext: buildTimeContext(),
      loopGuard: loopGuard.getStats(),
      traces: tracesStore.analyze(),
      cost: costTracker.summary(),
      hybridIndex: hybridIndex.stats(),
      workflowsCount: workflowEngine.list().length,
      overlaysCount: skillOverlayStore.list().length,
      mcpLocalTools: mcpEngine.listLocalTools().length,
      mcpExternalServers: mcpEngine.listExternalServers().length,
      extraConnectors: extraConnectors.getPublicStatus(),
      ollama,
      sandbox,
      recentEvents: eventBus.getRecent(15),
    });
  });

  app.get('/api/upgrades/events', (req, res) => {
    const limit = Number(req.query.limit || 40);
    res.json({ ok: true, events: eventBus.getRecent(limit) });
  });

  app.get('/api/upgrades/time-context', (req, res) => {
    const tz = typeof req.query.timezone === 'string' ? req.query.timezone : undefined;
    res.json({ ok: true, ...buildTimeContext({ timezone: tz }) });
  });

  // --- Pilot / AXTree / OCR / App Tracker / VoiceID / STT / Tailscale (Host Proxy) ---
  app.get('/api/pilot/status', (req, res) => void proxyHost(req, res, '/pilot/status', 'GET'));
  app.post('/api/pilot/start', (req, res) => void proxyHost(req, res, '/pilot/start', 'POST', req.body));
  app.post('/api/pilot/move', (req, res) => void proxyHost(req, res, '/pilot/move', 'POST', req.body));
  app.post('/api/pilot/esc', (req, res) => void proxyHost(req, res, '/pilot/esc', 'POST', {}));
  app.post('/api/pilot/stop', (req, res) => void proxyHost(req, res, '/pilot/stop', 'POST', {}));
  app.post('/api/pilot/axtree', (req, res) =>
    void proxyHost(req, res, '/browser/action', 'POST', { acao: 'axtree', ...(req.body || {}) })
  );
  app.post('/api/pilot/click-axref', (req, res) =>
    void proxyHost(req, res, '/browser/action', 'POST', { acao: 'click_axref', ...(req.body || {}) })
  );
  app.post('/api/ocr/screen', (req, res) => void proxyHost(req, res, '/ocr/screen', 'POST', req.body));
  app.get('/api/apps/usage', (req, res) => void proxyHost(req, res, '/apps/usage', 'GET'));
  app.post('/api/apps/usage/start', (req, res) => void proxyHost(req, res, '/apps/usage/start', 'POST', {}));
  app.post('/api/apps/usage/stop', (req, res) => void proxyHost(req, res, '/apps/usage/stop', 'POST', {}));
  app.get('/api/voice-id/status', (req, res) => void proxyHost(req, res, '/voice/status', 'GET'));
  app.post('/api/voice-id/enroll', (req, res) => void proxyHost(req, res, '/voice/enroll', 'POST', req.body));
  app.post('/api/voice-id/verify', (req, res) => void proxyHost(req, res, '/voice/verify', 'POST', req.body));
  app.post('/api/voice-id/clear', (req, res) => void proxyHost(req, res, '/voice/clear', 'POST', {}));
  app.post('/api/stt/local', (req, res) => void proxyHost(req, res, '/stt/local', 'POST', req.body));
  app.get('/api/tailscale/status', (req, res) => void proxyHost(req, res, '/tailscale/status', 'GET'));
  app.post('/api/tailscale/serve', (req, res) => void proxyHost(req, res, '/tailscale/serve', 'POST', req.body));
  app.post('/api/tailscale/stop', (req, res) => void proxyHost(req, res, '/tailscale/stop', 'POST', {}));

  // --- Loop Guard ---
  app.get('/api/loop-guard/stats', (_req, res) => {
    res.json({ ok: true, ...loopGuard.getStats() });
  });
  app.post('/api/loop-guard/config', (req, res) => {
    const cfg = loopGuard.updateConfig(req.body || {});
    res.json({ ok: true, config: cfg });
  });
  app.post('/api/loop-guard/check', (req, res) => {
    const { sessionId = 'default', toolName = 'tool', args = {} } = req.body || {};
    res.json({ ok: true, ...loopGuard.checkAndRecord(String(sessionId), String(toolName), args) });
  });
  app.post('/api/loop-guard/reset', (req, res) => {
    loopGuard.resetSession(req.body?.sessionId ? String(req.body.sessionId) : undefined);
    res.json({ ok: true, ...loopGuard.getStats() });
  });

  // --- Session Compression ---
  app.post('/api/session/compress', (req, res) => {
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const keepRecent = Number(req.body?.keepRecent || 6);
    res.json({ ok: true, ...compressSessionHistory(messages, { keepRecent }) });
  });

  // --- Apply Patch & Self-Dev ---
  app.post('/api/patch/apply', (req, res) => {
    const original = String(req.body?.original || '');
    const diff = String(req.body?.diff || '');
    const dryRun = Boolean(req.body?.dryRun);
    const result = applyUnifiedDiff(original, diff, { dryRun });
    res.json(result);
  });

  app.get('/api/self-dev/proposals', (_req, res) => {
    res.json({ ok: true, proposals: selfDevPipeline.list() });
  });
  app.post('/api/self-dev/propose', (req, res) => {
    const prop = selfDevPipeline.propose({
      title: String(req.body?.title || 'Ajuste controlado'),
      filePath: String(req.body?.filePath || 'arquivo.ts'),
      plan: Array.isArray(req.body?.plan) ? req.body.plan.map(String) : [],
      originalContent: String(req.body?.originalContent || ''),
      diffText: String(req.body?.diffText || ''),
    });
    res.json({ ok: true, proposal: prop });
  });
  app.post('/api/self-dev/apply/:id', (req, res) => {
    res.json(selfDevPipeline.apply(req.params.id));
  });
  app.post('/api/self-dev/revert/:id', (req, res) => {
    res.json(selfDevPipeline.revert(req.params.id));
  });

  // --- Hybrid Search ---
  app.get('/api/hybrid/stats', (_req, res) => {
    res.json({ ok: true, ...hybridIndex.stats() });
  });
  app.post('/api/hybrid/ingest', (req, res) => {
    const source = String(req.body?.source || 'manual');
    const text = String(req.body?.text || '');
    const sourceType = typeof req.body?.sourceType === 'string' ? req.body.sourceType : undefined;
    const entity = typeof req.body?.entity === 'string' ? req.body.entity : undefined;
    const chunksAdded = hybridIndex.ingest(source, text, undefined, {
      sourceType: sourceType as never,
      entity,
    });
    res.json({ ok: true, chunksAdded, stats: hybridIndex.stats() });
  });
  app.post('/api/hybrid/replace-source', (req, res) => {
    const source = String(req.body?.source || '').trim();
    if (!source) {
      res.status(400).json({ ok: false, error: 'Informe source.' });
      return;
    }
    const text = String(req.body?.text || '');
    const sourceType = typeof req.body?.sourceType === 'string' ? req.body.sourceType : undefined;
    const entity = typeof req.body?.entity === 'string' ? req.body.entity : undefined;
    const chunksAdded = hybridIndex.replaceSource(source, text, undefined, {
      sourceType: sourceType as never,
      entity,
    });
    res.json({ ok: true, chunksAdded, stats: hybridIndex.stats() });
  });
  app.post('/api/hybrid/search', (req, res) => {
    const query = String(req.body?.query || '');
    const limit = Number(req.body?.limit || 8);
    const source = req.body?.source ? String(req.body.source) : undefined;
    res.json({ ok: true, hits: hybridIndex.search(query, limit, source) });
  });
  app.post('/api/hybrid/search-sources', (req, res) => {
    const query = String(req.body?.query || '');
    const sourceTypes = Array.isArray(req.body?.sourceTypes) ? req.body.sourceTypes.map(String) : [];
    const limit = Number(req.body?.limit || 8);
    res.json({ ok: true, hits: hybridIndex.searchBySources(query, sourceTypes, limit) });
  });
  app.post('/api/hybrid/entity', (req, res) => {
    const entity = String(req.body?.entity || '').trim();
    if (!entity) {
      res.status(400).json({ ok: false, error: 'Informe entity.' });
      return;
    }
    const limit = Number(req.body?.limit || 10);
    res.json({ ok: true, ...hybridIndex.findEntityContext(entity, limit) });
  });

  // --- Traces ---
  app.get('/api/traces', (req, res) => {
    res.json({
      ok: true,
      summary: tracesStore.analyze(),
      items: tracesStore.query({
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        limit: Number(req.query.limit || 50),
      }),
    });
  });
  app.post('/api/traces', (req, res) => {
    const rec = tracesStore.record({
      sessionId: String(req.body?.sessionId || 'manual'),
      source: String(req.body?.source || 'ui'),
      toolName: String(req.body?.toolName || 'custom'),
      status: req.body?.status === 'error' || req.body?.status === 'blocked' ? req.body.status : 'ok',
      latencyMs: Number(req.body?.latencyMs || 1),
      tokensIn: Number(req.body?.tokensIn || 0),
      tokensOut: Number(req.body?.tokensOut || 0),
      summary: String(req.body?.summary || ''),
      error: req.body?.error ? String(req.body.error) : undefined,
    });
    res.json({ ok: true, item: rec });
  });
  app.post('/api/traces/clear', (_req, res) => {
    tracesStore.clear();
    res.json({ ok: true });
  });

  // --- Skill Overlays & Benchmarks ---
  app.get('/api/skill-overlays', (_req, res) => {
    res.json({ ok: true, overlays: skillOverlayStore.list() });
  });
  app.post('/api/skill-overlays', (req, res) => {
    const rec = skillOverlayStore.upsert({
      skillId: String(req.body?.skillId || '').trim(),
      systemPromptPatch: String(req.body?.systemPromptPatch || ''),
      notes: req.body?.notes ? String(req.body.notes) : undefined,
      enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : true,
    });
    res.json({ ok: true, overlay: rec });
  });
  app.delete('/api/skill-overlays/:skillId', (req, res) => {
    res.json({ ok: skillOverlayStore.remove(req.params.skillId) });
  });
  app.post('/api/skill-benchmark/run', (req, res) => {
    const report = runSkillBenchmark({
      skillId: String(req.body?.skillId || 'default'),
      baseInstruction: String(req.body?.baseInstruction || ''),
      tasks: Array.isArray(req.body?.tasks) ? req.body.tasks : [],
    });
    res.json({ ok: true, report });
  });

  // --- Workflows DAG ---
  app.get('/api/workflows', (_req, res) => {
    res.json({ ok: true, workflows: workflowEngine.list() });
  });
  app.post('/api/workflows/validate', (req, res) => {
    const nodes: WorkflowNode[] = Array.isArray(req.body?.nodes) ? req.body.nodes : [];
    res.json(validateAndSortDAG(nodes));
  });
  app.post('/api/workflows', (req, res) => {
    const out = workflowEngine.upsert({
      id: String(req.body?.id || `wf_${Date.now()}`),
      name: String(req.body?.name || 'Novo Workflow'),
      description: String(req.body?.description || ''),
      nodes: Array.isArray(req.body?.nodes) ? req.body.nodes : [],
    });
    res.json(out);
  });
  app.delete('/api/workflows/:id', (req, res) => {
    res.json({ ok: workflowEngine.remove(req.params.id) });
  });
  app.post('/api/workflows/:id/run', async (req, res) => {
    const result = await workflowEngine.run(req.params.id, req.body?.context || {});
    if (!result) {
      res.status(404).json({ ok: false, error: 'Workflow nao encontrado.' });
      return;
    }
    res.json({ ok: result.status === 'ok' || result.status === 'awaiting_approval', result });
  });
  app.get('/api/workflows/runs', (req, res) => {
    const limit = Number(req.query.limit || 20);
    res.json({ ok: true, runs: workflowEngine.listRuns(limit) });
  });
  app.get('/api/workflows/approvals/pending', (_req, res) => {
    res.json({ ok: true, pending: workflowEngine.getPendingApprovals() });
  });
  app.post('/api/workflows/runs/:runId/resume', async (req, res) => {
    const result = await workflowEngine.resumeDurable(req.params.runId);
    if (!result) {
      res.status(404).json({ ok: false, error: 'Execucao duravel nao encontrada.' });
      return;
    }
    res.json({ ok: result.status !== 'error', result });
  });
  app.post('/api/workflows/runs/:runId/decide', async (req, res) => {
    const decision = req.body?.decision === 'approve' ? 'approve' : req.body?.decision === 'reject' ? 'reject' : '';
    if (!decision) {
      res.status(400).json({ ok: false, error: 'Informe decision: "approve" ou "reject".' });
      return;
    }
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    const result = await workflowEngine.decideApproval(req.params.runId, decision, note);
    if (!result) {
      res.status(404).json({ ok: false, error: 'Aprovacao pendente nao encontrada.' });
      return;
    }
    res.json({ ok: result.status !== 'error', result });
  });

  // --- Cost Calculator & Savings ---
  app.get('/api/cost/summary', (_req, res) => {
    res.json({ ok: true, ...costTracker.summary() });
  });
  app.post('/api/cost/record', (req, res) => {
    const entry = costTracker.record(
      String(req.body?.model || 'gemini-2.5-flash'),
      Number(req.body?.tokensIn || 0),
      Number(req.body?.tokensOut || 0),
      Boolean(req.body?.cached)
    );
    res.json({ ok: true, entry, summary: costTracker.summary() });
  });
  app.post('/api/cost/project', (req, res) => {
    res.json({
      ok: true,
      ...costTracker.projectMonthly(
        Number(req.body?.callsPerDay || 50),
        Number(req.body?.avgTokensIn || 800),
        Number(req.body?.avgTokensOut || 400),
        String(req.body?.modelId || 'nvidia-nemotron')
      ),
    });
  });
  app.get('/api/cost/budget', (req, res) => {
    const missionId = typeof req.query.missionId === 'string' ? req.query.missionId : undefined;
    res.json({ ok: true, ...costTracker.getBudgetStatus(missionId) });
  });
  app.post('/api/cost/budget', (req, res) => {
    const config = costTracker.updateBudgetConfig(req.body || {});
    res.json({ ok: true, config, status: costTracker.getBudgetStatus() });
  });
  app.post('/api/cost/budget/reset-daily', (_req, res) => {
    costTracker.resetDailyUsage();
    res.json({ ok: true, status: costTracker.getBudgetStatus() });
  });

  // --- Deep Research & Morning Digest ---
  app.post('/api/research/run', async (req, res) => {
    const query = String(req.body?.query || '').trim();
    if (!query) {
      res.status(400).json({ ok: false, error: 'Informe uma pergunta para pesquisar.' });
      return;
    }
    const report = await runDeepResearch({
      query,
      maxHops: Number(req.body?.maxHops || 3),
      extraSources: Array.isArray(req.body?.extraSources) ? req.body.extraSources : undefined,
    });
    res.json({ ok: true, report });
  });

  app.post('/api/digest/generate', (req, res) => {
    const report = generateMorningDigest(req.body || {});
    res.json({ ok: true, report });
  });

  // --- MCP (Server + Client) ---
  app.get('/api/mcp/tools', (_req, res) => {
    res.json({ ok: true, tools: mcpEngine.listLocalTools(), externalServers: mcpEngine.listExternalServers() });
  });
  app.post('/api/mcp', async (req, res) => {
    res.json(await mcpEngine.handleServerRpc(req.body || {}));
  });
  app.post('/api/mcp/servers', (req, res) => {
    const srv = mcpEngine.upsertExternalServer({
      id: req.body?.id ? String(req.body.id) : undefined,
      name: String(req.body?.name || 'MCP Externo'),
      endpointUrl: String(req.body?.endpointUrl || ''),
      enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : true,
    });
    res.json({ ok: true, server: srv });
  });
  app.delete('/api/mcp/servers/:id', (req, res) => {
    res.json({ ok: mcpEngine.removeExternalServer(req.params.id) });
  });
  app.post('/api/mcp/servers/:id/discover', async (req, res) => {
    const srv = await mcpEngine.discoverExternalTools(req.params.id);
    if (!srv) {
      res.status(404).json({ ok: false, error: 'Servidor MCP nao encontrado.' });
      return;
    }
    res.json({ ok: true, server: srv });
  });
  app.post('/api/mcp/servers/:id/call', async (req, res) => {
    res.json(
      await mcpEngine.callExternalTool(
        req.params.id,
        String(req.body?.toolName || ''),
        (req.body?.arguments as Record<string, unknown>) || {}
      )
    );
  });

  // --- A2A (Google Agent-to-Agent Protocol) ---
  app.get('/.well-known/agent.json', (req, res) => {
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers.host || '127.0.0.1:3000';
    res.json(buildAgentCard(`${proto}://${host}`));
  });
  app.post('/api/a2a/rpc', async (req, res) => {
    res.json(await handleA2ARpc(req.body || {}));
  });

  // --- Sandbox & Ollama ---
  app.get('/api/sandbox/runtimes', async (_req, res) => {
    res.json({ ok: true, ...(await detectSandboxRuntimes()) });
  });
  app.post('/api/sandbox/audit', (req, res) => {
    res.json({ ok: true, ...auditCodeForSandbox(String(req.body?.code || '')) });
  });
  app.get('/api/ollama/status', async (req, res) => {
    const url = typeof req.query.url === 'string' ? req.query.url : undefined;
    res.json({ ok: true, ...(await probeOllama(url)) });
  });

  // --- Extra Connectors (Obsidian, Dropbox, Spotify) ---
  app.get('/api/connectors/extra/status', (_req, res) => {
    res.json({ ok: true, ...extraConnectors.getPublicStatus() });
  });
  app.post('/api/connectors/extra/config', (req, res) => {
    res.json({ ok: true, ...extraConnectors.updateConfig(req.body || {}) });
  });
  app.get('/api/connectors/extra/obsidian/notes', (_req, res) => {
    res.json(extraConnectors.listObsidianNotes());
  });
  app.post('/api/connectors/extra/obsidian/index', (_req, res) => {
    res.json(extraConnectors.indexObsidianVault());
  });
  app.post('/api/connectors/extra/dropbox/list', async (req, res) => {
    const oauthToken = getOAuthAccessTokenForRequest(req, 'dropbox');
    if (oauthToken) {
      const resp = await fetch('https://api.dropboxapi.com/2/files/list_folder', {
        method: 'POST',
        headers: { Authorization: `Bearer ${oauthToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: String(req.body?.path || ''), limit: 25 }),
      });
      const data = await resp.json().catch(() => ({}));
      res.status(resp.ok ? 200 : resp.status).json({
        ok: resp.ok,
        entries: data?.entries || [],
        error: data?.error_summary,
      });
      return;
    }
    res.json(await extraConnectors.listDropboxFiles(String(req.body?.path || '')));
  });
  app.get('/api/connectors/extra/spotify/now-playing', async (req, res) => {
    const oauthToken = getOAuthAccessTokenForRequest(req, 'spotify');
    if (oauthToken) {
      const resp = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
        headers: { Authorization: `Bearer ${oauthToken}` },
      });
      if (resp.status === 204) {
        res.json({ ok: true, data: { is_playing: false } });
        return;
      }
      if (!resp.ok) {
        res.status(resp.status).json({ ok: false, error: `Spotify HTTP ${resp.status}` });
        return;
      }
      res.json({ ok: true, data: await resp.json() });
      return;
    }
    res.json(await extraConnectors.getSpotifyNowPlaying());
  });
  app.post('/api/connectors/extra/spotify/control', async (req, res) => {
    const action = req.body?.action;
    if (!['play', 'pause', 'next', 'previous'].includes(action)) {
      res.status(400).json({ ok: false, error: 'Acao Spotify invalida.' });
      return;
    }
    const oauthToken = getOAuthAccessTokenForRequest(req, 'spotify');
    if (oauthToken) {
      const map: Record<string, { method: string; url: string }> = {
        play: { method: 'PUT', url: 'https://api.spotify.com/v1/me/player/play' },
        pause: { method: 'PUT', url: 'https://api.spotify.com/v1/me/player/pause' },
        next: { method: 'POST', url: 'https://api.spotify.com/v1/me/player/next' },
        previous: { method: 'POST', url: 'https://api.spotify.com/v1/me/player/previous' },
      };
      const cfg = map[action];
      const resp = await fetch(cfg.url, {
        method: cfg.method,
        headers: { Authorization: `Bearer ${oauthToken}` },
      });
      if (!resp.ok && resp.status !== 204) {
        res.status(resp.status).json({ ok: false, error: `Spotify HTTP ${resp.status}` });
        return;
      }
      res.json({ ok: true });
      return;
    }
    res.json(await extraConnectors.spotifyControl(action));
  });

  // --- Global Symbiosis Consciousness (all 12 Google Workspace services, 3P OAuth, Brain, UI Pulses) ---
  app.get('/api/symbiosis/snapshot', async (req, res) => {
    try {
      const gmailToken =
        typeof req.headers['x-gmail-access-token'] === 'string'
          ? req.headers['x-gmail-access-token'].trim()
          : '';
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const snapshot = await buildSymbiosisSnapshot({ req, gmailToken, forceRefresh });
      res.json({ ok: true, snapshot });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/symbiosis/pulse', (req, res) => {
    const body = (req.body || {}) as { type?: string; tab?: string; message?: string };
    if (!body || (typeof body.message !== 'string' && typeof body.tab !== 'string')) {
      res.status(400).json({ ok: false, error: 'Informe tab ou message.' });
      return;
    }
    const pulse = recordClientPulse({
      type: body.type as 'tab' | 'action' | 'error' | 'api_error' | 'info' | 'connector' | undefined,
      tab: typeof body.tab === 'string' ? body.tab : undefined,
      message: typeof body.message === 'string' ? body.message : `Aba ativa: ${body.tab || 'dashboard'}`,
    });
    res.json({ ok: true, pulse });
  });

  app.get('/api/symbiosis/alerts', (req, res) => {
    const all = req.query.all === '1' || req.query.all === 'true';
    res.json({ ok: true, alerts: getSymbiosisAlerts(!all) });
  });

  app.post('/api/symbiosis/alerts/:id/ack', (req, res) => {
    const ok = ackSymbiosisAlert(String(req.params.id || ''));
    res.json({ ok });
  });

  app.post('/api/symbiosis/alerts/ack-all', (_req, res) => {
    res.json({ ok: true, cleared: ackAllSymbiosisAlerts() });
  });
}
