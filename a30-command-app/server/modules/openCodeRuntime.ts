import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OpenCode } from '@opencode/client';
import { getGambiarraModels } from './gambiarraRuntime.ts';
import { buildGambiarraSessionPermissions } from '../../serverSecurity/policyGate.ts';
import { extractOpenCodeAssistantResponse } from './openCodeResponse.ts';
import {
  buildSoftwareEngineeringContext,
  finalizeEngineeringState,
  inventoryWorkspace,
  loadEngineeringState,
  saveEngineeringState,
} from './softwareEngineeringOrchestrator.ts';

const PORT = Number(process.env.A30_OPENCODE_PORT || 4097);
const HOST = '127.0.0.1';
const WORKSPACE_ROOT = path.join(os.homedir(), 'Documents', 'A30-OpenCode-Workspaces');
const CLI_PATH = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'
);

let processRef: ChildProcess | null = null;
let client: ReturnType<typeof OpenCode.make> | null = null;
let password = '';
let startup: Promise<void> | null = null;
const sessions = new Map<string, string>();
const UI_ACCESS_TOKEN = crypto.randomBytes(32).toString('hex');
const GAMBIARRA_BRIDGE_API_KEY = process.env.A30_OPENCODE_BRIDGE_KEY || crypto.randomBytes(32).toString('hex');

function buildOpenCodeSessionPermissions(agent: 'build' | 'plan') {
  const permissions = buildGambiarraSessionPermissions();
  if (agent !== 'plan') return permissions;
  const readOnlyActions = new Set(['edit', 'write', 'patch', 'apply_patch', 'bash', 'shell', 'delete', 'move', 'rename']);
  return [
    ...permissions.filter((permission) => !readOnlyActions.has(permission.action)),
    ...Array.from(readOnlyActions, (action) => ({ action, resource: '*', effect: 'deny' as const })),
  ];
}


const workspaceRoots = new Map<string, string>();

function makeWorkspaceRoot(a30SessionId: string, projectName = 'Projeto'): string {
  const id = String(a30SessionId || '').trim().slice(0, 128);
  if (!id) throw new Error('Sessão A30 inválida para o workspace OpenCode.');
  const existingRoot = workspaceRoots.get(id);
  if (existingRoot) return existingRoot;
  void projectName;
  const suffix = crypto.createHash('sha256').update(id).digest('hex').slice(0, 10);
  const root = WORKSPACE_ROOT;
  workspaceRoots.set(id, root);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function getOpenCodeWorkspaceRoot(a30SessionId: string, projectName = 'Projeto'): string {
  return makeWorkspaceRoot(a30SessionId, projectName);
}

function resolveWorkspacePath(a30SessionId: string, projectName: string, requestedPath?: string) {
  const root = makeWorkspaceRoot(a30SessionId, projectName);
  const realRoot = fs.realpathSync(root);
  const raw = String(requestedPath || root);
  const target = path.resolve(path.isAbsolute(raw) ? raw : path.join(root, raw));
  const relative = path.relative(root, target);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('Caminho fora do workspace OpenCode bloqueado.');
  }
  let probe = target;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) throw new Error('Não foi possível validar o caminho solicitado.');
    probe = parent;
  }
  const realProbe = fs.realpathSync(probe);
  const realRelative = path.relative(realRoot, realProbe);
  if (realRelative === '..' || realRelative.startsWith('..' + path.sep) || path.isAbsolute(realRelative)) {
    throw new Error('Atalho simbólico para fora do workspace bloqueado.');
  }
  if (fs.existsSync(target)) {
    const realTarget = fs.realpathSync(target);
    const targetRelative = path.relative(realRoot, realTarget);
    if (targetRelative === '..' || targetRelative.startsWith('..' + path.sep) || path.isAbsolute(targetRelative)) {
      throw new Error('Arquivo fora do workspace OpenCode bloqueado.');
    }
  }
  return { root, target };
}

export function listOpenCodeWorkspaceFiles(input: { a30SessionId: string; projectName?: string; directory?: string; depth?: number }) {
  const root = makeWorkspaceRoot(input.a30SessionId, input.projectName || 'Projeto');
  const resolved = resolveWorkspacePath(input.a30SessionId, input.projectName || 'Projeto', input.directory || root);
  const maxDepth = Math.max(1, Math.min(12, Number(input.depth) || 10));
  const itens: Array<{ tipo: 'dir' | 'file'; caminho: string; relativo: string }> = [];
  const ignored = new Set(['node_modules', '.git']);
  const walk = (dir: string, level: number) => {
    if (level > maxDepth || itens.length >= 5000) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (itens.length >= 5000 || entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && ignored.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        itens.push({ tipo: 'dir', caminho: full, relativo: rel });
        if (level < maxDepth) walk(full, level + 1);
      } else if (entry.isFile()) itens.push({ tipo: 'file', caminho: full, relativo: rel });
    }
  };
  walk(resolved.target, 1);
  return { itens, root };
}

export function readOpenCodeWorkspaceFile(input: { a30SessionId: string; projectName?: string; filePath: string }) {
  const { target } = resolveWorkspacePath(input.a30SessionId, input.projectName || 'Projeto', input.filePath);
  const stat = fs.statSync(target);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('Arquivo inválido ou maior que 2 MB.');
  const buffer = fs.readFileSync(target);
  if (buffer.includes(0)) throw new Error('Arquivo binário não pode ser aberto no editor de texto.');
  return { conteudo: buffer.toString('utf8'), caminho: target };
}

export function writeOpenCodeWorkspaceFile(input: { a30SessionId: string; projectName?: string; filePath: string; content: string }) {
  if (typeof input.content !== 'string' || Buffer.byteLength(input.content, 'utf8') > 2 * 1024 * 1024) {
    throw new Error('Conteúdo inválido ou maior que 2 MB.');
  }
  const { root, target } = resolveWorkspacePath(input.a30SessionId, input.projectName || 'Projeto', input.filePath);
  if (target === root) throw new Error('Informe um caminho de arquivo dentro do workspace.');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = target + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
  fs.writeFileSync(temp, input.content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temp, target);
  return { caminho: target, bytes: Buffer.byteLength(input.content, 'utf8') };
}

export function createOpenCodeWorkspaceDirectory(input: { a30SessionId: string; projectName?: string; directory: string }) {
  const { root, target } = resolveWorkspacePath(input.a30SessionId, input.projectName || 'Projeto', input.directory);
  if (target !== root) fs.mkdirSync(target, { recursive: true });
  const realTarget = fs.realpathSync(target);
  const rel = path.relative(fs.realpathSync(root), realTarget);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('Pasta fora do workspace OpenCode bloqueada.');
  return { caminho: target };
}

export function getOpenCodeUiAccessToken(): string {
  return UI_ACCESS_TOKEN;
}

export function getOpenCodeProxyAuthorization(): string {
  return authHeaders().Authorization;
}

export function isOpenCodeGambiarraAuthorized(header: string | undefined): boolean {
  const supplied = String(header || '').replace(/^Bearer\s+/i, '');
  if (!supplied || supplied.length !== GAMBIARRA_BRIDGE_API_KEY.length) return false;
  return crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(GAMBIARRA_BRIDGE_API_KEY));
}

async function ensureGambiarraProviderConfig(
  configPath = path.join(WORKSPACE_ROOT, 'opencode.json'),
  baseURL = 'http://127.0.0.1:3000/api/opencode-gambiarra/v1',
): Promise<void> {
  let config: Record<string, any> = {};
  try {
    if (fs.existsSync(configPath)) {
      const rawConfig = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(rawConfig);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) config = parsed;
    }
  } catch {
    throw new Error('O arquivo opencode.json do workspace existe, mas não contém JSON válido.');
  }
  const providers = config.providers && typeof config.providers === 'object' && !Array.isArray(config.providers)
    ? config.providers
    : {};
  // Migrate a legacy V1 singular key while keeping the V2 plural schema.
  const legacyProviders = config.provider && typeof config.provider === 'object' && !Array.isArray(config.provider)
    ? config.provider
    : {};
  for (const [id, definition] of Object.entries(legacyProviders)) {
    if (!(id in providers)) providers[id] = definition;
  }
  delete config.provider;
  const catalog = await getGambiarraModels();
  const models: Record<string, any> = {};
  for (const model of catalog.filter((item) => item.enabled && item.status === 'active')) {
    const modelRef = model.providerID + '/' + model.id;
    const modelKey = 'm_' + Buffer.from(modelRef).toString('base64url');
    const limit = model.limit || {};
    models[modelKey] = {
      name: model.name,
      modelID: modelRef,
      // A30 translates tool calls through its text protocol, so expose tools even when the upstream model lacks native function-calling.
      capabilities: { tools: true, input: ['text'], output: ['text'] },
      limit: {
        context: Number(limit.context) > 0 ? Number(limit.context) : 128000,
        output: Number(limit.output) > 0 ? Number(limit.output) : 8192,
      },
    };
  }
  models['a30-auto'] = { name: 'Auto - Fila inteligente A30', modelID: 'a30-auto', capabilities: { tools: true, input: ['text'], output: ['text'] }, limit: { context: 128000, output: 8192 } };
  if (Object.keys(models).length === 1) throw new Error('O GambiarraFree n?o retornou modelos habilitados para o OpenCode.');
  providers['a30-gambiarra'] = {
    name: 'GambiarraFree (A30)',
    package: '@opencode/ai/providers/openai-compatible',
    env: ['A30_OPENCODE_BRIDGE_KEY'],
    settings: { baseURL, apiKey: '{env:A30_OPENCODE_BRIDGE_KEY}' },
    models,
  };
  config.$schema = config.$schema || 'https://opencode.ai/config.json';
  config.providers = providers;
  fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
  const serialized = JSON.stringify(config, null, 2);
  if (fs.existsSync(configPath)) {
    const previous = fs.readFileSync(configPath, 'utf8');
    if (previous !== serialized) {
      const sessionKey = path.basename(path.dirname(configPath));
      const backupDir = path.join(os.homedir(), 'Documents', 'A30-Backups', 'OpenCode', sessionKey);
      fs.mkdirSync(backupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupPath = path.join(backupDir, 'opencode-' + stamp + '.json.bak');
      fs.copyFileSync(configPath, backupPath, fs.constants.COPYFILE_EXCL);
    }
  }
  const tempPath = configPath + '.tmp';
  fs.writeFileSync(tempPath, serialized, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tempPath, configPath);
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}` };
}

async function waitForServer(timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = '';
  while (Date.now() < deadline) {
    if (processRef?.exitCode !== null && processRef?.exitCode !== undefined) {
      throw new Error(`OpenCode encerrou durante a inicialização (código ${processRef.exitCode}).`);
    }
    try {
      const response = await fetch(`http://${HOST}:${PORT}/global/health`, {
        headers: authHeaders(),
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`OpenCode não iniciou em ${HOST}:${PORT}. ${lastError}`);
}

export async function ensureOpenCode(): Promise<void> {
  if (client) {
    try {
      await client.server.info();
      return;
    } catch {
      client = null;
    }
  }
  if (startup) return startup;
  startup = (async () => {
    if (!fs.existsSync(CLI_PATH)) {
      throw new Error(`CLI OpenCode não encontrado: ${CLI_PATH}. Reinstale @opencode/cli globalmente.`);
    }
    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
    // Callers configure the session-scoped A30 provider URL before starting OpenCode.
    // Rewriting opencode.json here would replace that URL with a global one and can
    // trigger a live config reload while the authenticated server is starting.
    password = crypto.randomBytes(32).toString('hex');
    processRef = spawn(CLI_PATH, [
      'serve', '--hostname', HOST, '--port', String(PORT),
    ], {
      cwd: WORKSPACE_ROOT,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, OPENCODE_PASSWORD: password, OPENCODE_AUTO_UPDATE: 'false', A30_OPENCODE_BRIDGE_KEY: GAMBIARRA_BRIDGE_API_KEY, OPENCODE_CONFIG: path.join(WORKSPACE_ROOT, 'opencode.json') },
    });
    processRef.on('exit', () => {
      client = null;
      processRef = null;
    });
    process.once('exit', () => {
      if (processRef && !processRef.killed) processRef.kill();
    });
    await waitForServer();
    client = OpenCode.make({
      baseUrl: `http://${HOST}:${PORT}`,
      headers: authHeaders(),
    });
    await client.server.info();
  })();
  try {
    await startup;
  } catch (error) {
    if (processRef && !processRef.killed) processRef.kill();
    processRef = null;
    client = null;
    throw error;
  } finally {
    startup = null;
  }
}

function getClient(): NonNullable<typeof client> {
  if (!client) throw new Error('OpenCode ainda não foi inicializado.');
  return client;
}

export async function getOpenCodeStatus(a30SessionId = 'default', projectName = 'Projeto') {
  const workspaceRoot = makeWorkspaceRoot(a30SessionId, projectName);
  try {
    const projectProviderURL = 'http://127.0.0.1:3000/api/opencode-gambiarra/' + encodeURIComponent(a30SessionId) + '/v1';
    await ensureGambiarraProviderConfig(path.join(workspaceRoot, 'opencode.json'), projectProviderURL);
    await ensureOpenCode();
    const [server, providers, agents] = await Promise.all([
      getClient().server.info(),
      getClient().provider.list({ location: { directory: workspaceRoot } }),
      getClient().agent.list({ location: { directory: workspaceRoot } }),
    ]);
    const providerItems = Array.isArray((providers as any)?.data) ? (providers as any).data : Array.isArray(providers) ? providers : [];
    const agentItems = Array.isArray((agents as any)?.data) ? (agents as any).data : Array.isArray(agents) ? agents : [];
    const normalizedProviders = providerItems.map((provider: any) => ({
      id: provider.id,
      name: provider.name,
      models: Object.keys(provider.models || {}),
    }));
    // OpenCode's CLI model catalog reads the merged config even when the
    // provider-list endpoint omits custom providers in server mode.
    if (!normalizedProviders.some((provider: any) => provider.id === 'a30-gambiarra' && provider.models.length > 0)) {
      const catalog = await getGambiarraModels();
      const configuredModels = catalog
        .filter((model) => model.enabled && model.status === 'active')
        .map((model) => model.providerID + '/' + model.id);
      if (configuredModels.length > 0) {
        const existing = normalizedProviders.find((provider: any) => provider.id === 'a30-gambiarra');
        if (existing) {
          existing.name = 'GambiarraFree (A30)';
          existing.models = configuredModels;
        } else {
          normalizedProviders.push({ id: 'a30-gambiarra', name: 'GambiarraFree (A30)', models: configuredModels });
        }
      }
    }
    return {
      available: true,
      version: server.version || '2.7.0',
      workspaceRoot,
      providers: normalizedProviders,
      agents: agentItems.map((agent: any) => ({ name: agent.name, description: agent.description, mode: agent.mode })),
    };  } catch (error) {
    return {
      available: false,
      workspaceRoot,
      error: error instanceof Error ? error.message : 'OpenCode indisponível.',
    };
  }
}

export async function runOpenCodePrompt(input: {
  a30SessionId: string;
  prompt: string;
  projectName?: string;
  agent?: 'build' | 'plan';
  model?: string;
  language?: string;
  currentFile?: string;
  currentCode?: string;
  projectGoal?: string;
}): Promise<{ sessionId: string; text: string; workspaceRoot: string; model?: string }> {
  const a30Id = String(input.a30SessionId || '').slice(0, 128);
  if (!a30Id) throw new Error('Sessão A30 inválida.');
  const promptText = String(input.prompt || '').trim();
  if (!promptText || promptText.length > 24_000) {
    throw new Error('A instrução deve conter entre 1 e 24.000 caracteres.');
  }

  const workspaceRoot = makeWorkspaceRoot(a30Id, input.projectName || 'Projeto');
  const selectedAgent = input.agent === 'plan' ? 'plan' : 'build';
  const sessionPermissions = buildOpenCodeSessionPermissions(selectedAgent);
  const projectProviderURL = 'http://127.0.0.1:3000/api/opencode-gambiarra/' + encodeURIComponent(a30Id) + '/v1';
  await ensureGambiarraProviderConfig(path.join(workspaceRoot, 'opencode.json'), projectProviderURL);
  await ensureOpenCode();
  const api = getClient();
  let openSessionId = sessions.get(a30Id);
  if (!openSessionId) {
    const created = await api.session.create({
      title: `A30 Code Studio · ${String(input.projectName || 'Novo projeto').slice(0, 90)}`,
      agent: selectedAgent,
      location: { directory: workspaceRoot },
      permissions: sessionPermissions,
    });
    openSessionId = created.id;
    sessions.set(a30Id, openSessionId);
  }

  await api.session.switchAgent({ sessionID: openSessionId, agent: selectedAgent });
  await api.session.update({ sessionID: openSessionId, permissions: sessionPermissions });
  const requestedModel = String(input.model || '').replace(/^gambiarra::/, '').trim();
  if (/^(?:auto|a30-auto)$/i.test(requestedModel)) {
    await api.session.switchModel({ sessionID: openSessionId, model: { providerID: 'a30-gambiarra', id: 'a30-auto' } });
  } else if (requestedModel) {
    const catalog = await getGambiarraModels();
    const selectedModel = catalog.find((item) => item.providerID + '/' + item.id === requestedModel && item.enabled && item.status === 'active');
    if (!selectedModel) throw new Error('GAMBIARRA_MODEL_NOT_FOUND: modelo n?o ativo no cat?logo GambiarraFree: ' + requestedModel);
    const modelRef = selectedModel.providerID + '/' + selectedModel.id;
    const modelKey = 'm_' + Buffer.from(modelRef).toString('base64url');
    await api.session.switchModel({ sessionID: openSessionId, model: { providerID: 'a30-gambiarra', id: modelKey } });
  }

  const projectsBefore = inventoryWorkspace(workspaceRoot);
  const engineeringState = loadEngineeringState(workspaceRoot, a30Id);
  const engineering = buildSoftwareEngineeringContext({
    root: workspaceRoot,
    sessionId: a30Id,
    prompt: promptText,
    state: engineeringState,
    projects: projectsBefore,
  });
  saveEngineeringState(workspaceRoot, engineering.state);

  const context = [
    'CONTEXTO DO A30 CODE STUDIO:',
    'Workspace compartilhado com Explorer/editor: ' + workspaceRoot,
    'OpenCode Build é responsável pelo planejamento, agentes, seleção e execução de ferramentas, implementação e verificação. O A30 fornece somente a identidade autoritativa do projeto e os limites do workspace.',
    'Não altere a instalação do A30 nem a pasta GambiarraFree.',
    input.projectGoal ? 'Objetivo do projeto: ' + input.projectGoal : '',
    input.language && input.language !== 'auto' ? 'Preferência de linguagem: ' + input.language : '',
    input.currentFile ? 'Arquivo atual de referência: ' + input.currentFile : '',
    input.currentCode ? 'Conteúdo atual para contexto (não sobrescreva sem necessidade):\n' + input.currentCode.slice(0, 18_000) : '',
    engineering.context,
  ].filter(Boolean).join('\n');

  const baselineResponse = await api.message.list({ sessionID: openSessionId, limit: 30 } as any);
  const baselineItems = Array.isArray((baselineResponse as any)?.data)
    ? (baselineResponse as any).data
    : [];
  const baselineIds = new Set<string>(
    baselineItems.map((item: any) => String(item?.id || '').trim()).filter(Boolean)
  );

  // session.prompt only queues the user turn. Wait for the actual assistant
  // completion before reading messages or allowing the A30 task to complete.
  const submitted = await api.session.prompt({
    sessionID: openSessionId,
    text: context,
  });
  if (!submitted?.id || submitted.sessionID !== openSessionId) {
    throw new Error('OPENCODE_PROMPT_NOT_ACCEPTED: OpenCode não confirmou a entrada da solicitação.');
  }
  await api.experimental.session.wait(
    { sessionID: openSessionId },
    { signal: AbortSignal.timeout(15 * 60_000) },
  );

  const messages = await api.message.list({ sessionID: openSessionId, limit: 30 } as any);
  const assistant = extractOpenCodeAssistantResponse(messages, baselineIds);
  if (assistant.error || assistant.finish === 'error') {
    throw new Error('OPENCODE_EXECUTION_FAILED: ' + (assistant.error || 'o agente encerrou com erro.'));
  }
  if (!assistant.text) {
    throw new Error('OPENCODE_EMPTY_RESULT: OpenCode terminou sem produzir uma resposta verificável.');
  }

  const projectsAfter = inventoryWorkspace(workspaceRoot);
  const completedState = finalizeEngineeringState({
    state: engineering.state,
    prompt: promptText,
    projectsBefore,
    projectsAfter,
  });
  saveEngineeringState(workspaceRoot, completedState);

  return {
    sessionId: openSessionId,
    text: assistant.text,
    workspaceRoot,
    ...(assistant.model ? { model: assistant.model } : {}),
  };
}
