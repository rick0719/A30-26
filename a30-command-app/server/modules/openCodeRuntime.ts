import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OpenCode } from '@opencode/client';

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
    password = crypto.randomBytes(32).toString('hex');
    processRef = spawn(CLI_PATH, [
      'serve', '--hostname', HOST, '--port', String(PORT),
    ], {
      cwd: WORKSPACE_ROOT,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, OPENCODE_PASSWORD: password, OPENCODE_AUTO_UPDATE: 'false' },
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

export async function getOpenCodeStatus() {
  try {
    await ensureOpenCode();
    const [server, providers, agents] = await Promise.all([
      getClient().server.info(),
      getClient().provider.list({ location: { directory: WORKSPACE_ROOT } }),
      getClient().agent.list({ location: { directory: WORKSPACE_ROOT } }),
    ]);
    return {
      available: true,
      version: server.version || '2.7.0',
      workspaceRoot: WORKSPACE_ROOT,
      providers: Array.isArray(providers.data)
        ? providers.data.map((provider: any) => ({
            id: provider.id,
            name: provider.name,
            models: Object.keys(provider.models || {}),
          }))
        : [],
      agents: Array.isArray(agents.data)
        ? agents.data.map((agent: any) => ({ name: agent.name, description: agent.description, mode: agent.mode }))
        : [],
    };
  } catch (error) {
    return {
      available: false,
      workspaceRoot: WORKSPACE_ROOT,
      error: error instanceof Error ? error.message : 'OpenCode indisponível.',
    };
  }
}

export async function runOpenCodePrompt(input: {
  a30SessionId: string;
  prompt: string;
  projectName?: string;
  language?: string;
  currentFile?: string;
  currentCode?: string;
  projectGoal?: string;
}): Promise<{ sessionId: string; text: string; workspaceRoot: string; model?: string }> {
  await ensureOpenCode();
  const api = getClient();
  const a30Id = String(input.a30SessionId || '').slice(0, 128);
  if (!a30Id) throw new Error('Sessão A30 inválida.');
  const promptText = String(input.prompt || '').trim();
  if (!promptText || promptText.length > 24_000) {
    throw new Error('A instrução deve conter entre 1 e 24.000 caracteres.');
  }

  let openSessionId = sessions.get(a30Id);
  if (!openSessionId) {
    const created = await api.session.create({
      title: `A30 Code Studio · ${String(input.projectName || 'Novo projeto').slice(0, 90)}`,
      agent: 'build',
      location: { directory: WORKSPACE_ROOT },
    });
    openSessionId = created.id;
    sessions.set(a30Id, openSessionId);
  }

  const context = [
    'CONTEXTO DO A30 CODE STUDIO:',
    `Workspace base: ${WORKSPACE_ROOT}`,
    'Você é o agente principal de engenharia de software. Crie e organize o workspace do projeto dentro do workspace base, escolhendo um nome de pasta adequado ao objetivo. Inspecione o ambiente e as ferramentas disponíveis antes de agir. Trabalhe somente dentro do workspace base; não altere a instalação do A30 nem a pasta GambiarraFree.',
    'Crie os diretórios e arquivos necessários, implemente de forma completa, execute verificações apropriadas e informe os caminhos absolutos criados e o resultado dos testes.',
    input.projectGoal ? `Objetivo do projeto: ${input.projectGoal}` : '',
    input.language && input.language !== 'auto' ? `Preferência de linguagem: ${input.language}` : '',
    input.currentFile ? `Arquivo atual de referência: ${input.currentFile}` : '',
    input.currentCode ? `Conteúdo atual para contexto (não sobrescreva sem necessidade):\n${input.currentCode.slice(0, 18_000)}` : '',
    '',
    'SOLICITAÇÃO DO USUÁRIO:',
    promptText,
  ].filter(Boolean).join('\n');

  await api.session.prompt({
    sessionID: openSessionId,
    text: context,
  });

  const messages = await api.message.list({ sessionID: openSessionId, limit: 30 } as any);
  const items = Array.isArray(messages) ? messages : (messages as any).data || [];
  const latest = [...items].reverse().find((item: any) => item?.info?.role === 'assistant' || item?.role === 'assistant');
  const parts = latest?.parts || latest?.content || [];
  const answer = Array.isArray(parts)
    ? parts.filter((part: any) => part?.type === 'text').map((part: any) => String(part.text || '')).join('\n').trim()
    : typeof latest?.text === 'string' ? latest.text : '';
  return {
    sessionId: openSessionId,
    text: answer || 'OpenCode concluiu a solicitação. Consulte o workspace para ver os arquivos criados.',
    workspaceRoot: WORKSPACE_ROOT,
    model: latest?.info?.model?.modelID || latest?.model,
  };
}
