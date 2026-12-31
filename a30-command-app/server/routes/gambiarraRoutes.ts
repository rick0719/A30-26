/**
 * Focused Express route module for GambiarraFree, OpenCode (Visual UI, gateway, workspace), and loopback MCP bridge.
 * Preserves auth, loopback, realpath workspace isolation, and PolicyGate safeguards.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import {
  getGambiarraAgents,
  getGambiarraModels,
  getGambiarraRuntimeStatus,
  pollGambiarraSessionProgress,
  runGambiarraPrompt,
  sanitizeRemoteWorkspaceRoot,
  startGambiarraPromptAsync,
  type GambiarraRemoteHostContext,
} from '../modules/gambiarraRuntime.ts';
import {
  buildOpenCodeAgentPrompt,
  normalizeOpenCodeAgent,
} from '../modules/openCodePromptBuilder.ts';
import { getOrBuildWorkspaceGraphify } from '../modules/workspaceGraphify.ts';
import {
  createOpenCodeWorkspaceDirectory,
  getOpenCodeStatus,
  getOpenCodeUiAccessToken,
  getOpenCodeWorkspaceRoot,
  isOpenCodeGambiarraAuthorized,
  listOpenCodeWorkspaceFiles,
  readOpenCodeWorkspaceFile,
  runOpenCodePrompt,
  writeOpenCodeWorkspaceFile,
} from '../modules/openCodeRuntime.ts';
import { OPEN_CODE_UI_PORT } from '../modules/openCodeUiProxy.ts';
import {
  buildSoftwareEngineeringContext,
  inventoryWorkspace,
  loadEngineeringState,
  saveEngineeringState,
} from '../modules/softwareEngineeringOrchestrator.ts';
import { buildGambiarraSessionPermissions, classifyRequestedOperationText } from '../../serverSecurity/policyGate.ts';
import { generateGambiarraCompletion } from '../modules/gambiarraProvider.ts';
import { a30IntelligenceCore } from '../modules/intelligenceCore.ts';
import { executionCore } from '../modules/executionCore.ts';
import { mcpEngine } from '../modules/mcpEngine.ts';
import { isNoiseWorkspaceEntry } from '../../src/lib/workspaceTree.ts';

export interface GambiarraRoutesDeps<TReq extends Request = Request> {
  getSessionId: (req: TReq) => string | undefined;
  resolveHostContext: (req: TReq) => GambiarraRemoteHostContext | undefined;
  registerConnectorsSnapshotTool: () => void;
}

export function registerGambiarraAndOpenCodeRoutes<TReq extends Request = Request>(
  app: Express,
  deps: GambiarraRoutesDeps<TReq>
): void {
  deps.registerConnectorsSnapshotTool();

  // Canonical task status for every synchronous engine routed through A30 Intelligence Core.
  app.get('/api/intelligence/tasks/:taskId', (req, res) => {
    const ownerSessionId = deps.getSessionId(req as unknown as TReq);
    if (!ownerSessionId) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de consultar a tarefa.' });
      return;
    }
    const task = executionCore.getTask(String(req.params.taskId || ''));
    if (!task) {
      res.status(404).json({ ok: false, error: 'Tarefa não encontrada.' });
      return;
    }
    if (task.ownerSessionId !== ownerSessionId) {
      res.status(403).json({ ok: false, error: 'Tarefa pertence a outra sessão.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, task, conversation: executionCore.getConversation(task.conversationId) });
  });

  // Local loopback MCP bridge: exposes A30 read + write tools with PolicyGate checks.
  app.post('/api/mcp/gambiarra', async (req: Request, res: Response) => {
    const remoteAddress = String(req.socket.remoteAddress || '').toLowerCase();
    const isLoopback =
      remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
    if (!isLoopback) {
      res.status(403).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32003, message: 'O bridge MCP do A30 aceita somente conexões locais.' },
      });
      return;
    }
    const payload = req.body as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    if (!payload || typeof payload !== 'object' || payload.jsonrpc !== '2.0' || typeof payload.method !== 'string') {
      res.status(400).json({
        jsonrpc: '2.0',
        id: payload?.id ?? null,
        error: { code: -32600, message: 'Requisição JSON-RPC inválida.' },
      });
      return;
    }
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await mcpEngine.handleGambiarraBridgeRpc(payload));
    } catch (err) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: payload.id ?? null,
        error: { code: -32603, message: err instanceof Error ? err.message : 'Erro interno no bridge MCP A30.' },
      });
    }
  });

  // Private OpenAI-compatible gateway: exposes live GambiarraFree catalog to the official OpenCode UI.
  const authorizeOpenCodeGambiarra = (req: Request, res: Response): boolean => {
    if (isOpenCodeGambiarraAuthorized(req.headers.authorization)) return true;
    res.status(401).json({
      error: { message: 'Credencial interna do gateway A30 inválida.', type: 'authentication_error' },
    });
    return false;
  };

  const handleOpenCodeGambiarraModels = async (req: Request, res: Response) => {
    if (!authorizeOpenCodeGambiarra(req, res)) return;
    try {
      const models = await getGambiarraModels();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        object: 'list',
        data: [
          { id: 'a30-auto', object: 'model', created: 0, owned_by: 'a30-gambiarra' },
          ...models.filter((model) => model.enabled && model.status === 'active').map((model) => ({
            id: model.providerID + '/' + model.id,
            object: 'model',
            created: 0,
            owned_by: model.providerID,
          })),
        ]
      });
    } catch (error) {
      res.status(503).json({
        error: {
          message: error instanceof Error ? error.message : 'Catálogo Gambiarra indisponível.',
          type: 'server_error',
        },
      });
    }
  };

  const handleOpenCodeGambiarraCompletion = async (
    req: Request,
    res: Response,
    forcedSessionId?: string
  ) => {
    if (!authorizeOpenCodeGambiarra(req, res)) return;
    const body = (req.body || {}) as {
      model?: unknown;
      messages?: unknown;
      tools?: unknown;
      tool_choice?: unknown;
      user?: unknown;
      stream?: unknown;
    };
    try {
      const rawModel = String(body.model || '').replace(/^a30-gambiarra\//, '');
      const catalog = await getGambiarraModels();
      const isAutoModel = /^(?:a30-auto|auto)$/i.test(rawModel);
      const selected = isAutoModel ? undefined : catalog.find((model) => model.providerID + '/' + model.id === rawModel && model.enabled && model.status === 'active');
      if (!isAutoModel && !selected) {
        res.status(400).json({ error: { message: 'Modelo Gambiarra nao disponivel: ' + rawModel, type: 'invalid_request_error' } });
        return;
      }
      const messages = Array.isArray(body.messages)
        ? body.messages.filter((message) => message && typeof message === 'object') as Array<Record<string, any>>
        : [];
      const textContent = (value: unknown): string => {
        if (typeof value === 'string') return value;
        if (!Array.isArray(value)) return '';
        return value
          .filter((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text')
          .map((part) => String((part as Record<string, unknown>).text || ''))
          .join('\n');
      };
      const transcript = messages
        .map((message) => {
          const role = String(message.role || 'user').toUpperCase().slice(0, 24);
          const content = textContent(message.content);
          return content ? `[${role}]\n${content}` : '';
        })
        .filter(Boolean)
        .join('\n\n');
      if (!transcript.trim()) {
        res.status(400).json({
          error: { message: 'A solicitação não contém mensagens textuais.', type: 'invalid_request_error' },
        });
        return;
      }
      const latestUserMessage = [...messages].reverse().find(
        (message) => String(message.role || '').toLowerCase() === 'user'
      );
      const latestUserPrompt = textContent(latestUserMessage?.content) || transcript.slice(-3000);
      const sessionIdentity =
        forcedSessionId ||
        crypto
          .createHash('sha256')
          .update(typeof body.user === 'string' ? body.user : transcript.slice(0, 4000))
          .digest('hex')
          .slice(0, 48);
      const workspaceRoot = getOpenCodeWorkspaceRoot(sessionIdentity, 'OpenCode');
      const projectsBefore = inventoryWorkspace(workspaceRoot);
      const engineeringState = loadEngineeringState(workspaceRoot, sessionIdentity);
      const engineering = buildSoftwareEngineeringContext({
        root: workspaceRoot,
        sessionId: sessionIdentity,
        prompt: latestUserPrompt,
        state: engineeringState,
        projects: projectsBefore,
      });
      saveEngineeringState(workspaceRoot, engineering.state);
      const policy = classifyRequestedOperationText(latestUserPrompt);
      if (policy.blocked) {
        res.status(403).json({
          error: { message: `[PolicyGate] ${policy.reason}`, type: 'policy_error' },
        });
        return;
      }
      const tools = Array.isArray(body.tools)
        ? body.tools.filter((tool) => tool && typeof tool === 'object') as any[]
        : [];
      // OpenCode Build/Plan already owns the task contract and workspace boundary.
      // Pass only dynamic engineering state here to avoid a second competing instruction set.
      const providerContext = String(engineering.context || '').trim();
      const providerMessages = [
        ...(providerContext ? [{ role: 'system', content: providerContext }] : []),
        ...messages,
      ] as any[];
      const completion = await generateGambiarraCompletion({
        messages: providerMessages,
        requestedModel: isAutoModel ? undefined : rawModel,
        sessionId: sessionIdentity,
        scope: 'opencode-gateway',

        tools,
        withTools: tools.length > 0 && body.tool_choice !== 'none',
        workspaceRoot,
      });
      if (body.stream === true) {
        const choice = (completion.choices as Array<Record<string, any>> | undefined)?.[0];
        const message = choice?.message || {};
        const completionId = String(completion.id || `chatcmpl-${crypto.randomBytes(12).toString('hex')}`);
        const created = Number(completion.created || Math.floor(Date.now() / 1000));
        const model = String(completion.model || rawModel);
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        const sendChunk = (delta: Record<string, unknown>, finishReason: string | null = null) => {
          if (res.writableEnded) return;
          res.write(`data: ${JSON.stringify({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model,
            choices: [{ index: 0, delta, finish_reason: finishReason }],
          })}\n\n`);
        };
        sendChunk({ role: 'assistant' });
        if (typeof message.content === 'string' && message.content) {
          sendChunk({ content: message.content });
        }
        if (Array.isArray(message.tool_calls)) {
          message.tool_calls.forEach((call: Record<string, any>, index: number) => {
            sendChunk({
              tool_calls: [{
                index,
                id: call.id,
                type: call.type || 'function',
                function: {
                  name: call.function?.name || '',
                  arguments: call.function?.arguments || '{}',
                },
              }],
            });
          });
        }
        sendChunk({}, String(choice?.finish_reason || 'stop'));
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.json(completion);
    } catch (error) {
      res.status(502).json({
        error: {
          message: error instanceof Error ? error.message : 'Falha ao executar modelo pelo GambiarraFree.',
          type: 'server_error',
        },
      });
    }
  };

  app.get('/api/opencode-gambiarra/:sessionId/v1/models', handleOpenCodeGambiarraModels);
  app.post('/api/opencode-gambiarra/:sessionId/v1/chat/completions', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId || '').slice(0, 128);
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) {
      res.status(400).json({
        error: { message: 'Identificador de workspace inválido.', type: 'invalid_request_error' },
      });
      return;
    }
    void handleOpenCodeGambiarraCompletion(req, res, sessionId);
  });
  app.get('/api/opencode-gambiarra/v1/models', handleOpenCodeGambiarraModels);
  app.post('/api/opencode-gambiarra/v1/chat/completions', (req: Request, res: Response) => {
    void handleOpenCodeGambiarraCompletion(req, res);
  });

  // OpenCode engine routes (official local Visual UI + remote GambiarraFree Build fallback)
  app.get('/api/opencode/status', async (req, res) => {
    const authSessionId = deps.getSessionId(req as TReq);
    if (!authSessionId) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de acessar o OpenCode.' });
      return;
    }
    const workspaceSessionId = String(req.query.sessionId || authSessionId).slice(0, 128);
    const projectName = String(req.query.projectName || 'Projeto').slice(0, 90);
    const hostCtx = deps.resolveHostContext(req as TReq);
    const status = await getOpenCodeStatus(workspaceSessionId, projectName);
    if (status.available) {
      res.status(200).json({
        ok: true,
        status: { ...status, transport: 'local' },
        uiAccessToken: getOpenCodeUiAccessToken(),
        uiPort: OPEN_CODE_UI_PORT,
      });
      return;
    }
    if (hostCtx) {
      try {
        const [gbStatus, gbModels, gbAgents] = await Promise.all([
          getGambiarraRuntimeStatus(hostCtx),
          getGambiarraModels(hostCtx),
          getGambiarraAgents(hostCtx),
        ]);
        const activeModels = gbModels.filter((m) => m.enabled && m.status === 'active');
        const grouped = new Map<string, string[]>();
        for (const m of activeModels) {
          const list = grouped.get(m.providerID) || [];
          list.push(m.id);
          grouped.set(m.providerID, list);
        }
        const providers = Array.from(grouped.entries()).map(([id, models]) => ({
          id,
          name: `${id} (GambiarraFree)`,
          models,
        }));
        res.status(200).json({
          ok: true,
          status: {
            available: gbStatus.available,
            transport: 'remote-gambiarra',
            version: gbStatus.version || 'GambiarraFree',
            workspaceRoot: sanitizeRemoteWorkspaceRoot(status.workspaceRoot) || '~/Documents/A30-OpenCode-Workspaces',
            providers,
            agents: gbAgents.map((a) => ({ name: a.id, description: a.description, mode: a.mode })),
          },
          uiAccessToken: '',
          uiPort: OPEN_CODE_UI_PORT,
        });
        return;
      } catch (err) {
        res.status(503).json({
          ok: false,
          uiAccessToken: '',
          uiPort: OPEN_CODE_UI_PORT,
          status: {
            ...status,
            error: err instanceof Error ? err.message : 'Host remoto indisponível para OpenCode/Gambiarra.',
          },
        });
        return;
      }
    }
    res.status(503).json({
      ok: false,
      status,
      uiAccessToken: '',
      uiPort: OPEN_CODE_UI_PORT,
    });
  });

  // Shared realpath-jailed OpenCode workspace Explorer & Editor routes
  const getOpenCodeWorkspaceInput = (req: Request, authSessionId: string) => ({
    a30SessionId: String(req.body?.a30SessionId || authSessionId).slice(0, 128),
    projectName: String(req.body?.projectName || 'Projeto').slice(0, 90),
  });

  app.post('/api/opencode/workspace/list', (req, res) => {
    const authSessionId = deps.getSessionId(req as TReq);
    if (!authSessionId) return res.status(401).json({ error: 'Sessão A30 não autenticada.' });
    try {
      const input = getOpenCodeWorkspaceInput(req, authSessionId);
      return res.json(
        listOpenCodeWorkspaceFiles({
          ...input,
          directory: String(req.body?.directory || ''),
          depth: Number(req.body?.depth) || 4,
        })
      );
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : 'Falha ao listar workspace OpenCode.',
      });
    }
  });

  app.post('/api/opencode/workspace/read', (req, res) => {
    const authSessionId = deps.getSessionId(req as TReq);
    if (!authSessionId) return res.status(401).json({ error: 'Sessão A30 não autenticada.' });
    try {
      const input = getOpenCodeWorkspaceInput(req, authSessionId);
      if (!req.body?.filePath) return res.status(400).json({ error: 'Arquivo obrigatório.' });
      return res.json(readOpenCodeWorkspaceFile({ ...input, filePath: String(req.body.filePath) }));
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : 'Falha ao ler arquivo OpenCode.',
      });
    }
  });

  app.post('/api/opencode/workspace/write', (req, res) => {
    const authSessionId = deps.getSessionId(req as TReq);
    if (!authSessionId) return res.status(401).json({ error: 'Sessão A30 não autenticada.' });
    try {
      const input = getOpenCodeWorkspaceInput(req, authSessionId);
      if (!req.body?.filePath || typeof req.body?.content !== 'string') {
        return res.status(400).json({ error: 'Arquivo e conteúdo obrigatórios.' });
      }
      return res.json(
        writeOpenCodeWorkspaceFile({
          ...input,
          filePath: String(req.body.filePath),
          content: req.body.content,
        })
      );
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : 'Falha ao salvar arquivo OpenCode.',
      });
    }
  });

  app.post('/api/opencode/workspace/mkdir', (req, res) => {
    const authSessionId = deps.getSessionId(req as TReq);
    if (!authSessionId) return res.status(401).json({ error: 'Sessão A30 não autenticada.' });
    try {
      const input = getOpenCodeWorkspaceInput(req, authSessionId);
      if (!req.body?.directory) return res.status(400).json({ error: 'Pasta obrigatória.' });
      return res.json(
        createOpenCodeWorkspaceDirectory({ ...input, directory: String(req.body.directory) })
      );
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : 'Falha ao criar pasta OpenCode.',
      });
    }
  });

  app.post('/api/opencode/workspace/stats', (req, res) => {
    const authSessionId = deps.getSessionId(req as TReq);
    if (!authSessionId) return res.status(401).json({ error: 'Sessão A30 não autenticada.' });
    try {
      const input = getOpenCodeWorkspaceInput(req, authSessionId);
      const subPath = typeof req.body?.subPath === 'string' ? req.body.subPath.trim() : '';
      const listing = listOpenCodeWorkspaceFiles({
        ...input,
        ...(subPath ? { directory: subPath } : {}),
        depth: 10,
      });
      const langNames: Record<string, string> = {
        html: 'HTML', htm: 'HTML', css: 'CSS', js: 'JavaScript', mjs: 'JavaScript',
        jsx: 'React JSX', ts: 'TypeScript', tsx: 'React TSX', py: 'Python',
        json: 'JSON', md: 'Markdown', sql: 'SQL', sh: 'Shell', ps1: 'PowerShell',
      };
      let folders = 0;
      let files = 0;
      let lines = 0;
      let bytes = 0;
      const langCounts = new Map<string, number>();
      for (const item of listing.itens) {
        if (isNoiseWorkspaceEntry(item.relativo || item.caminho)) {
          continue;
        }
        if (item.tipo === 'dir') {
          folders++;
          continue;
        }
        files++;
        const ext = path.extname(item.caminho).replace(/^\./, '').toLowerCase();
        const lang = langNames[ext];
        if (lang) langCounts.set(lang, (langCounts.get(lang) || 0) + 1);
        try {
          const stat = fs.statSync(item.caminho);
          if (!stat.isFile()) continue;
          bytes += stat.size;
          if (stat.size <= 512 * 1024 && files <= 400) {
            const buf = fs.readFileSync(item.caminho);
            if (!buf.includes(0)) {
              const text = buf.toString('utf8');
              if (text.length > 0) lines += text.split(/\r\n|\r|\n/).length;
            }
          }
        } catch {
          // ignore transient file
        }
      }
      let topLanguage = '—';
      let best = 0;
      for (const [lang, cnt] of langCounts.entries()) {
        if (cnt > best) {
          best = cnt;
          topLanguage = lang;
        }
      }
      return res.json({ folders, files, lines, bytes, topLanguage, exact: true, root: listing.root });
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : 'Falha ao calcular métricas do workspace.',
      });
    }
  });

  app.post('/api/opencode/prompt', async (req, res) => {
    const authSessionId = deps.getSessionId(req as TReq);
    if (!authSessionId) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de executar o OpenCode.' });
      return;
    }
    const hostCtx = deps.resolveHostContext(req as TReq);
    const body = (req.body || {}) as {
      a30SessionId?: unknown;
      prompt?: unknown;
      agent?: unknown;
      async?: unknown;
      projectName?: unknown;
      language?: unknown;
      currentFile?: unknown;
      currentCode?: unknown;
      projectGoal?: unknown;
      model?: unknown;
      workspaceRoot?: unknown;
      workspaceTree?: unknown;
    };
    if (typeof body.prompt !== 'string' || !body.prompt.trim()) {
      res.status(400).json({ ok: false, error: 'Informe a tarefa de desenvolvimento.' });
      return;
    }
    const agentMode = normalizeOpenCodeAgent(body.agent);
    const wantsAsync = body.async === true;
    const workspaceTree = Array.isArray(body.workspaceTree)
      ? body.workspaceTree.filter((item): item is string => typeof item === 'string').slice(0, 120)
      : [];
    const workspaceSessionId =
      typeof body.a30SessionId === 'string' && body.a30SessionId.trim()
        ? body.a30SessionId.slice(0, 128)
        : authSessionId;
    const projectName = typeof body.projectName === 'string' ? body.projectName : undefined;
    const language = typeof body.language === 'string' ? body.language : undefined;
    const currentFile = typeof body.currentFile === 'string' ? body.currentFile : undefined;
    const currentCode = typeof body.currentCode === 'string' ? body.currentCode : undefined;
    const projectGoal = typeof body.projectGoal === 'string' ? body.projectGoal : undefined;
    const rawModel = typeof body.model === 'string' ? body.model.trim() : '';
    const cleanModel = rawModel.startsWith('gambiarra::')
      ? rawModel.slice('gambiarra::'.length)
      : rawModel || undefined;
    const workspaceRoot =
      typeof body.workspaceRoot === 'string' && body.workspaceRoot.trim()
        ? body.workspaceRoot.trim()
        : undefined;

    try {
      const localStatus = await getOpenCodeStatus(workspaceSessionId, projectName);
      if (localStatus.available) {
        const localRoot = localStatus.workspaceRoot || workspaceRoot;
        const graphify = await getOrBuildWorkspaceGraphify({ workspaceRoot: localRoot }).catch(() => null);
        const managed = await a30IntelligenceCore.execute({
          ownerSessionId: authSessionId,
          source: 'code-studio',
          prompt: body.prompt as string,
          metadata: { engine: 'opencode-local', agent: agentMode },
          run: () => runOpenCodePrompt({
            a30SessionId: workspaceSessionId,
            prompt: buildOpenCodeAgentPrompt({
              agent: agentMode,
              prompt: body.prompt as string,
              projectName,
              workspaceRoot: graphify?.root || localRoot,
              projectGoal,
              language,
              currentFile,
              currentCode,
              workspaceTree,
              graphifyReport: graphify?.reportMarkdown,
              graphifyMode: graphify?.mode,
            }),
            projectName,
            agent: agentMode,
            model: cleanModel,
            language,
            currentFile,
            currentCode,
            projectGoal,
          }),
          outputOf: (value) => value.text,
        });
        const result = managed.value;
        res.json({
          ok: true,
          async: false,
          execution: { taskId: managed.task.id, conversationId: managed.conversationId },
          result: { ...result, agent: agentMode, transport: 'local', graphify },
        });
        return;
      }

      if (!hostCtx) {
        res.status(503).json({
          ok: false,
          error:
            localStatus.error ||
            'Conecte seu PC Windows para executar o criador de código OpenCode (GambiarraFree).',
        });
        return;
      }

      const remoteWorkspace =
        sanitizeRemoteWorkspaceRoot(workspaceRoot) || '~/Documents/A30-OpenCode-Workspaces';
      // Build/read Graphify knowledge graph (cached 60s) on the actual Windows workspace
      const graphify = await getOrBuildWorkspaceGraphify({
        workspaceRoot: remoteWorkspace,
        hostContext: hostCtx,
      }).catch(() => null);
      const effectiveRoot = graphify?.root || remoteWorkspace;

      const fullPrompt = buildOpenCodeAgentPrompt({
        agent: agentMode,
        prompt: body.prompt as string,
        projectName,
        workspaceRoot: effectiveRoot,
        projectGoal,
        language,
        currentFile,
        currentCode,
        workspaceTree,
        graphifyReport: graphify?.reportMarkdown,
        graphifyMode: graphify?.mode,
      });

      // Async start path (prevents Cloudflare HTTP 524 on long coding turns!)
      if (wantsAsync) {
        const managed = await a30IntelligenceCore.startExternal({
          ownerSessionId: authSessionId,
          source: 'code-studio',
          prompt: body.prompt as string,
          metadata: { engine: 'gambiarra-opencode-remote', agent: agentMode, workspaceRoot: effectiveRoot },
          start: () => startGambiarraPromptAsync({
            a30SessionId: authSessionId,
            text: fullPrompt,
            model: cleanModel,
            title: `OpenCode ${agentMode === 'plan' ? 'Plan' : 'Build'} · ${(projectName || 'Projeto').slice(0, 50)}`,
            agent: agentMode,
            scope: 'code-workbench',
            workspaceRoot: effectiveRoot,
            hostContext: hostCtx,
          }),
          externalIdOf: value => value.sessionId,
        });
        const started = managed.value;
        res.json({
          ok: true,
          async: true,
          execution: { taskId: managed.task.id, conversationId: managed.conversationId },
          result: {
            sessionId: started.sessionId,
            workspaceRoot: started.workspaceRoot || effectiveRoot,
            model: started.model || cleanModel,
            agent: agentMode,
            transport: 'remote-gambiarra',
            startedAt: started.startedAt,
            baselineCount: started.baselineCount,
            graphify,
          },
        });
        return;
      }

      const managed = await a30IntelligenceCore.execute({
        ownerSessionId: authSessionId,
        source: 'code-studio',
        prompt: body.prompt as string,
        metadata: { engine: 'gambiarra-opencode-remote', agent: agentMode },
        run: () => runGambiarraPrompt({
          a30SessionId: authSessionId,
          text: fullPrompt,
          model: cleanModel,
          title: 'OpenCode ' + (agentMode === 'plan' ? 'Plan' : 'Build') + ' - ' + (projectName || 'Projeto').slice(0, 50),
          agent: agentMode,
          scope: 'code-workbench',
          workspaceRoot: effectiveRoot,
          hostContext: hostCtx,
        }),
        outputOf: (value) => value.text,
      });
      const gbResult = managed.value;
      res.json({
        ok: true,
        async: false,
        execution: { taskId: managed.task.id, conversationId: managed.conversationId },
        result: {
          sessionId: gbResult.sessionId,
          text: gbResult.text,
          workspaceRoot: gbResult.workspaceRoot || effectiveRoot,
          model: gbResult.model || cleanModel,
          agent: agentMode,
          transport: 'remote-gambiarra',
          toolSteps: gbResult.toolSteps,
          graphify,
        },
      });} catch (err) {
      const message = err instanceof Error ? err.message : 'Falha na execução do OpenCode.';
      res.status(message.startsWith('POLICY_BLOCKED:') ? 403 : message.startsWith('INTELLIGENCE_TASK_') ? 409 : 502).json({ ok: false, error: message });
    }
  });

  app.get('/api/opencode/session/:sessionId', async (req, res) => {
    const authSessionId = deps.getSessionId(req as unknown as TReq);
    if (!authSessionId) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de consultar o OpenCode.' });
      return;
    }
    const hostCtx = deps.resolveHostContext(req as unknown as TReq);
    if (!hostCtx) {
      res.status(503).json({ ok: false, error: 'PC Windows desconectado.' });
      return;
    }
    const sid = String(req.params.sessionId || '').trim();
    const sinceTimestamp = Number(req.query.since || 0);
    const hasBaselineParam = req.query.baseline !== undefined && req.query.baseline !== '';
    const baselineCount = hasBaselineParam ? Number(req.query.baseline) : undefined;
    const trackedTask = executionCore.findTaskByMetadata('externalSessionId', sid);
    if (trackedTask && (trackedTask.ownerSessionId !== authSessionId || trackedTask.source !== 'code-studio')) {
      res.status(403).json({ ok: false, error: 'Sessão de execução pertence a outra sessão A30.' });
      return;
    }
    try {
      const status = await pollGambiarraSessionProgress({
        sessionId: sid,
        sinceTimestamp: Number.isFinite(sinceTimestamp) ? sinceTimestamp : 0,
        baselineCount:
          typeof baselineCount === 'number' && Number.isFinite(baselineCount) && baselineCount >= 0
            ? baselineCount
            : undefined,
        hostContext: hostCtx,
      });
      if (trackedTask) {
        await a30IntelligenceCore.syncExternalProgress({
          taskId: trackedTask.id,
          done: status.done,
          output: status.text,
          error: status.sessionError,
          metadata: {
            lastPollAt: Date.now(),
            waitingForModel: status.waitingForModel === true,
            toolStepCount: status.toolSteps.length,
            finish: status.finish || '',
          },
        });
      }
      res.json({ ok: true, status });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Falha ao consultar progresso do OpenCode.',
      });
    }
  });

  app.post('/api/opencode/graphify', async (req, res) => {
    const authSessionId = deps.getSessionId(req as TReq);
    if (!authSessionId) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de indexar o Graphify.' });
      return;
    }
    const body = (req.body || {}) as { workspaceRoot?: unknown; force?: unknown };
    const ws =
      typeof body.workspaceRoot === 'string' && body.workspaceRoot.trim()
        ? body.workspaceRoot.trim()
        : '~/Documents/A30-OpenCode-Workspaces';
    const hostCtx = deps.resolveHostContext(req as TReq);
    try {
      const graphify = await getOrBuildWorkspaceGraphify({
        workspaceRoot: ws,
        hostContext: hostCtx,
        force: body.force === true,
      });
      res.json({ ok: true, graphify });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Falha ao gerar grafo Graphify do workspace.',
      });
    }
  });

  // GambiarraFree runtime routes (dual-mode: local Windows CLI or 1-RTT remote via connected Windows host)
  app.get('/api/gambiarra/status', async (req, res) => {
    if (!deps.getSessionId(req as TReq)) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de acessar o Gambiarra.' });
      return;
    }
    try {
      const status = await getGambiarraRuntimeStatus(deps.resolveHostContext(req as TReq));
      res.json({
        ok: true,
        status: {
          ...status,
          cliPath: undefined,
          permissionsCount: buildGambiarraSessionPermissions().length,
        },
      });
    } catch (err) {
      res.status(503).json({ ok: false, error: err instanceof Error ? err.message : 'Gambiarra indisponível.' });
    }
  });

  app.get('/api/gambiarra/agents', async (req, res) => {
    if (!deps.getSessionId(req as TReq)) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de acessar os agentes.' });
      return;
    }
    try {
      res.json({ ok: true, agents: await getGambiarraAgents(deps.resolveHostContext(req as TReq)) });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Não foi possível listar os agentes do Gambiarra.',
      });
    }
  });

  app.get('/api/gambiarra/models', async (req, res) => {
    if (!deps.getSessionId(req as TReq)) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de acessar os modelos.' });
      return;
    }
    try {
      res.json({ ok: true, models: await getGambiarraModels(deps.resolveHostContext(req as TReq)) });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Não foi possível listar os modelos do Gambiarra.',
      });
    }
  });

  app.post('/api/gambiarra/prompt', async (req, res) => {
    const sessionId = deps.getSessionId(req as TReq);
    if (!sessionId) {
      res.status(401).json({ ok: false, error: 'Configure uma sessão A30 antes de executar o Gambiarra.' });
      return;
    }
    const hostCtx = deps.resolveHostContext(req as TReq);
    const body = (req.body || {}) as {
      text?: unknown;
      model?: unknown;
      title?: unknown;
      agent?: unknown;
      scope?: unknown;
      workspaceRoot?: unknown;
    };
    if (typeof body.text !== 'string' || !body.text.trim()) {
      res.status(400).json({ ok: false, error: 'Informe o texto da solicitação.' });
      return;
    }
    try {
      const selectedAgent = typeof body.agent === 'string' && body.agent.trim() ? body.agent.trim() : 'build';
      const availableAgents = await getGambiarraAgents(hostCtx);
      if (availableAgents.length > 0 && !availableAgents.some((agent) => agent.id === selectedAgent)) {
        res.status(400).json({ ok: false, error: 'Agente Gambiarra inválido ou indisponível.' });
        return;
      }
      const managed = await a30IntelligenceCore.execute({
        ownerSessionId: sessionId,
        source: 'gambiarra',
        prompt: body.text,
        metadata: { engine: 'gambiarra-runtime', agent: selectedAgent },
        run: () => runGambiarraPrompt({
          a30SessionId: sessionId,
          text: body.text as string,
          model: typeof body.model === 'string' ? body.model : undefined,
          title: typeof body.title === 'string' ? body.title : undefined,
          agent: selectedAgent,
          scope: typeof body.scope === 'string' ? body.scope : 'code-workbench',
          workspaceRoot: typeof body.workspaceRoot === 'string' ? body.workspaceRoot : undefined,
          hostContext: hostCtx,
        }),
        outputOf: (value) => value.text,
      });
      res.json({
        ok: true,
        execution: { taskId: managed.task.id, conversationId: managed.conversationId },
        result: managed.value,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Falha na execução do Gambiarra.';
      res.status(message.startsWith('POLICY_BLOCKED:') ? 403 : message.startsWith('INTELLIGENCE_TASK_') ? 409 : 502).json({ ok: false, error: message });
    }
  });
}
