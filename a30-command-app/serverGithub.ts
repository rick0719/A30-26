import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;

export const GITHUB_STATE_COOKIE_NAME = 'oauth_state_nonce';
export const GITHUB_SESSION_COOKIE_NAME = 'oauth_session';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_API_BASE = 'https://api.github.com';

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
}

export interface GithubSessionEntry {
  accessToken: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
  userLogin: string;
  userName: string;
  avatarUrl: string;
  htmlUrl: string;
  expiresAt: number;
}

export interface GithubRepoSummary {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  description: string;
  defaultBranch: string;
  htmlUrl: string;
  updatedAt: string;
  language: string;
  stargazersCount: number;
}

export interface GithubEntryItem {
  name: string;
  path: string;
  type: 'file' | 'dir' | 'submodule' | 'symlink';
  size: number;
  sha: string;
  htmlUrl: string;
}

const globalStore = globalThis as typeof globalThis & {
  __oauthPendingStates?: Map<string, PendingStateEntry>;
  __oauthSessions?: Map<string, GithubSessionEntry>;
};

const pendingStates = (globalStore.__oauthPendingStates ??= new Map<string, PendingStateEntry>());
const oauthSessions = (globalStore.__oauthSessions ??= new Map<string, GithubSessionEntry>());

function parseCookiesRaw(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

export function getAppUrl(): string {
  const port = process.env['PORT'] || '3000';
  const raw = (process.env['APP_URL'] || `http://localhost:${port}`).trim();
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  try {
    const parsedOrigin = new URL(originHeader).origin;
    if (parsedOrigin === getExpectedOrigin()) return true;
    if (!process.env['APP_URL']) {
      const port = process.env['PORT'] || '3000';
      return (
        parsedOrigin === `http://localhost:${port}` ||
        parsedOrigin === `http://127.0.0.1:${port}`
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): boolean {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return false;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

export function saveGithubSession(sessionId: string, entry: Omit<GithubSessionEntry, 'expiresAt'>): void {
  const now = Date.now();
  for (const [key, item] of oauthSessions.entries()) {
    if (item.expiresAt <= now) oauthSessions.delete(key);
  }
  while (oauthSessions.size >= MAX_SESSIONS) {
    const oldestKey = oauthSessions.keys().next().value;
    if (!oldestKey) break;
    oauthSessions.delete(oldestKey);
  }
  oauthSessions.set(sessionId, {
    ...entry,
    expiresAt: now + SESSION_TTL_MS,
  });
}

export function getGithubSession(sessionId: string | undefined): GithubSessionEntry | null {
  if (!sessionId) return null;
  const entry = oauthSessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    oauthSessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteGithubSession(sessionId: string | undefined): void {
  if (sessionId) oauthSessions.delete(sessionId);
}

export function getGithubSessionIdFromRequest(req: Request): string | undefined {
  const cookies = parseCookiesRaw(req.headers.cookie);
  const sid = cookies[GITHUB_SESSION_COOKIE_NAME];
  return sid ? sid.trim() : undefined;
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'GitHub conectado com sucesso. Esta janela será fechada automaticamente.'
    : 'Falha ao conectar ao GitHub. Você pode fechar esta janela e tentar novamente.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>GitHub OAuth Callback</title></head>
  <body style="background:#05080C;color:#E2E8F0;font-family:system-ui,sans-serif;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

export function validateGithubIdentifier(value: unknown, label: string): string {
  const clean = String(value || '').trim();
  if (!clean || !/^[A-Za-z0-9_.-]{1,100}$/.test(clean) || clean === '.' || clean === '..') {
    throw new Error(`${label} inválido.`);
  }
  return clean;
}

export function validateGithubRepoPath(value: unknown, allowEmpty = false): string {
  const raw = String(value ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  if (!raw) {
    if (allowEmpty) return '';
    throw new Error('Caminho no repositório é obrigatório.');
  }
  if (raw.includes('\0') || raw.includes('?') || raw.includes('#')) {
    throw new Error('Caminho contém caracteres não permitidos.');
  }
  const parts = raw.split('/').filter((p) => p.length > 0);
  if (parts.length === 0) {
    if (allowEmpty) return '';
    throw new Error('Caminho no repositório é obrigatório.');
  }
  for (const part of parts) {
    if (part === '.' || part === '..') {
      throw new Error('Caminho não pode conter segmentos "." ou "..".');
    }
  }
  return parts.join('/');
}

export function validateGithubBranch(value: unknown): string | undefined {
  const clean = String(value ?? '').trim();
  if (!clean) return undefined;
  if (
    clean.length > 200 ||
    clean.includes('..') ||
    clean.includes('\0') ||
    clean.includes('?') ||
    clean.includes('#') ||
    /\s/.test(clean)
  ) {
    throw new Error('Nome de branch inválido.');
  }
  return clean;
}

function encodeGithubPathSegments(repoPath: string): string {
  if (!repoPath) return '';
  return repoPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function ensureValidGithubToken(sessionId: string | undefined): Promise<{
  token: string;
  session: GithubSessionEntry;
}> {
  const session = getGithubSession(sessionId);
  if (!session || !session.accessToken) {
    throw new Error('GitHub não está conectado nesta sessão. Conecte via pop-up na aba Conectores ou no Painel.');
  }

  if (
    session.refreshToken &&
    session.tokenExpiresAt &&
    Date.now() > session.tokenExpiresAt - 120_000
  ) {
    const clientId = (process.env['GITHUB_CLIENT_ID'] || '').trim();
    const clientSecret = (process.env['GITHUB_CLIENT_SECRET'] || '').trim();
    if (clientId && clientSecret) {
      try {
        const resp = await fetch(GITHUB_TOKEN_URL, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: 'refresh_token',
            refresh_token: session.refreshToken,
          }),
        });
        const data = (await resp.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
        };
        if (resp.ok && data.access_token) {
          session.accessToken = data.access_token;
          if (data.refresh_token) session.refreshToken = data.refresh_token;
          if (typeof data.expires_in === 'number') {
            session.tokenExpiresAt = Date.now() + data.expires_in * 1000;
          }
        }
      } catch {
        // fallback to existing token if refresh call failed transiently
      }
    }
  }

  return { token: session.accessToken, session };
}

async function githubApiFetch<T = unknown>(
  token: string,
  apiPath: string,
  init?: RequestInit
): Promise<T> {
  const url = `${GITHUB_API_BASE}${apiPath}`;
  const resp = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'A30-Command-App',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });

  if (resp.status === 204) {
    return {} as T;
  }

  const text = await resp.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text.slice(0, 300) };
    }
  }

  if (!resp.ok) {
    const errObj = (data && typeof data === 'object' ? data : {}) as {
      message?: string;
      errors?: Array<{ message?: string }>;
    };
    const detail = errObj.errors?.map((e) => e.message).filter(Boolean).join('; ');
    const msg = detail ? `${errObj.message || 'Erro GitHub'} (${detail})` : errObj.message || `HTTP ${resp.status}`;
    const err = new Error(`GitHub API: ${msg}`) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }

  return data as T;
}

export async function listGithubRepos(
  sessionId: string | undefined,
  options?: { query?: string; limit?: number }
): Promise<GithubRepoSummary[]> {
  const { token } = await ensureValidGithubToken(sessionId);
  const perPage = Math.max(10, Math.min(100, options?.limit || 100));
  const raw = await githubApiFetch<Array<Record<string, unknown>>>(
    token,
    `/user/repos?sort=updated&direction=desc&per_page=${perPage}&affiliation=owner,collaborator,organization_member`
  );
  const q = String(options?.query || '').trim().toLowerCase();
  const repos = (Array.isArray(raw) ? raw : []).map((r) => {
    const ownerObj = (r.owner && typeof r.owner === 'object' ? r.owner : {}) as Record<string, unknown>;
    return {
      id: Number(r.id || 0),
      name: String(r.name || ''),
      fullName: String(r.full_name || ''),
      owner: String(ownerObj.login || ''),
      private: Boolean(r.private),
      description: String(r.description || ''),
      defaultBranch: String(r.default_branch || 'main'),
      htmlUrl: String(r.html_url || ''),
      updatedAt: String(r.updated_at || ''),
      language: String(r.language || ''),
      stargazersCount: Number(r.stargazers_count || 0),
    };
  });
  if (!q) return repos;
  return repos.filter(
    (r) =>
      r.fullName.toLowerCase().includes(q) ||
      r.description.toLowerCase().includes(q) ||
      r.language.toLowerCase().includes(q)
  );
}

export async function createGithubRepo(
  sessionId: string | undefined,
  input: {
    name: string;
    description?: string;
    privateRepo?: boolean;
    autoInit?: boolean;
  }
): Promise<GithubRepoSummary> {
  const { token } = await ensureValidGithubToken(sessionId);
  const cleanName = validateGithubIdentifier(input.name, 'Nome do repositório');
  const created = await githubApiFetch<Record<string, unknown>>(token, '/user/repos', {
    method: 'POST',
    body: JSON.stringify({
      name: cleanName,
      description: String(input.description || '').slice(0, 350),
      private: Boolean(input.privateRepo),
      auto_init: input.autoInit !== false,
    }),
  });
  const ownerObj = (created.owner && typeof created.owner === 'object'
    ? created.owner
    : {}) as Record<string, unknown>;
  return {
    id: Number(created.id || 0),
    name: String(created.name || cleanName),
    fullName: String(created.full_name || ''),
    owner: String(ownerObj.login || ''),
    private: Boolean(created.private),
    description: String(created.description || ''),
    defaultBranch: String(created.default_branch || 'main'),
    htmlUrl: String(created.html_url || ''),
    updatedAt: String(created.updated_at || ''),
    language: String(created.language || ''),
    stargazersCount: Number(created.stargazers_count || 0),
  };
}

export async function listGithubTree(
  sessionId: string | undefined,
  input: {
    owner: string;
    repo: string;
    path?: string;
    branch?: string;
    recursive?: boolean;
  }
): Promise<{ branch: string; path: string; entries: GithubEntryItem[]; truncated: boolean }> {
  const { token } = await ensureValidGithubToken(sessionId);
  const owner = validateGithubIdentifier(input.owner, 'Owner');
  const repo = validateGithubIdentifier(input.repo, 'Repositório');
  const cleanPath = validateGithubRepoPath(input.path || '', true);
  let branch = validateGithubBranch(input.branch);
  if (!branch) {
    const repoMeta = await githubApiFetch<Record<string, unknown>>(token, `/repos/${owner}/${repo}`);
    branch = String(repoMeta.default_branch || 'main');
  }

  if (input.recursive) {
    try {
      const refData = await githubApiFetch<Record<string, unknown>>(
        token,
        `/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`
      );
      const rawTree = Array.isArray(refData.tree)
        ? (refData.tree as Array<Record<string, unknown>>)
        : [];
      const prefix = cleanPath ? `${cleanPath}/` : '';
      const entries: GithubEntryItem[] = rawTree
        .filter((item) => {
          const p = String(item.path || '');
          return !prefix || p.startsWith(prefix);
        })
        .map((item) => {
          const p = String(item.path || '');
          const name = p.split('/').pop() || p;
          return {
            name,
            path: p,
            type: item.type === 'tree' ? 'dir' : 'file',
            size: Number(item.size || 0),
            sha: String(item.sha || ''),
            htmlUrl: `https://github.com/${owner}/${repo}/${item.type === 'tree' ? 'tree' : 'blob'}/${encodeURIComponent(branch)}/${encodeGithubPathSegments(p)}`,
          };
        });
      return {
        branch,
        path: cleanPath,
        entries,
        truncated: Boolean(refData.truncated),
      };
    } catch (err) {
      const status = (err as Error & { status?: number }).status;
      if (status === 409 || status === 404) {
        return { branch, path: cleanPath, entries: [], truncated: false };
      }
      throw err;
    }
  }

  const encodedPath = encodeGithubPathSegments(cleanPath);
  const query = `?ref=${encodeURIComponent(branch)}`;
  const endpoint = encodedPath
    ? `/repos/${owner}/${repo}/contents/${encodedPath}${query}`
    : `/repos/${owner}/${repo}/contents${query}`;

  try {
    const raw = await githubApiFetch<unknown>(token, endpoint);
    const list = Array.isArray(raw) ? raw : [raw];
    const entries: GithubEntryItem[] = list
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((item): GithubEntryItem => ({
        name: String(item.name || ''),
        path: String(item.path || ''),
        type:
          item.type === 'dir'
            ? 'dir'
            : item.type === 'symlink'
              ? 'symlink'
              : item.type === 'submodule'
                ? 'submodule'
                : 'file',
        size: Number(item.size || 0),
        sha: String(item.sha || ''),
        htmlUrl: String(item.html_url || ''),
      }))
      .sort((a, b) => {
        if (a.type === 'dir' && b.type !== 'dir') return -1;
        if (a.type !== 'dir' && b.type === 'dir') return 1;
        return a.name.localeCompare(b.name);
      });
    return { branch, path: cleanPath, entries, truncated: false };
  } catch (err) {
    const status = (err as Error & { status?: number }).status;
    if (status === 404 && !cleanPath) {
      return { branch, path: '', entries: [], truncated: false };
    }
    throw err;
  }
}

export async function readGithubFile(
  sessionId: string | undefined,
  input: { owner: string; repo: string; path: string; branch?: string }
): Promise<{
  name: string;
  path: string;
  branch: string;
  sha: string;
  size: number;
  content: string;
  isBinary: boolean;
  htmlUrl: string;
}> {
  const { token } = await ensureValidGithubToken(sessionId);
  const owner = validateGithubIdentifier(input.owner, 'Owner');
  const repo = validateGithubIdentifier(input.repo, 'Repositório');
  const cleanPath = validateGithubRepoPath(input.path, false);
  let branch = validateGithubBranch(input.branch);
  if (!branch) {
    const repoMeta = await githubApiFetch<Record<string, unknown>>(token, `/repos/${owner}/${repo}`);
    branch = String(repoMeta.default_branch || 'main');
  }

  const data = await githubApiFetch<Record<string, unknown>>(
    token,
    `/repos/${owner}/${repo}/contents/${encodeGithubPathSegments(cleanPath)}?ref=${encodeURIComponent(branch)}`
  );

  if (Array.isArray(data) || data.type === 'dir') {
    throw new Error(`"${cleanPath}" é um diretório. Use a listagem de diretório.`);
  }

  const rawB64 = String(data.content || '').replace(/\s+/g, '');
  const buf = rawB64 ? Buffer.from(rawB64, 'base64') : Buffer.alloc(0);
  const isBinary = buf.includes(0);
  const content = isBinary
    ? `[Arquivo binário (${buf.length} bytes)]`
    : buf.toString('utf8');

  return {
    name: String(data.name || cleanPath.split('/').pop() || cleanPath),
    path: String(data.path || cleanPath),
    branch,
    sha: String(data.sha || ''),
    size: Number(data.size || buf.length),
    content,
    isBinary,
    htmlUrl: String(data.html_url || ''),
  };
}

export async function writeGithubFile(
  sessionId: string | undefined,
  input: {
    owner: string;
    repo: string;
    path: string;
    content: string;
    message?: string;
    branch?: string;
    sha?: string;
  }
): Promise<{ path: string; branch: string; sha: string; commitSha: string; htmlUrl: string }> {
  const { token } = await ensureValidGithubToken(sessionId);
  const owner = validateGithubIdentifier(input.owner, 'Owner');
  const repo = validateGithubIdentifier(input.repo, 'Repositório');
  const cleanPath = validateGithubRepoPath(input.path, false);
  let branch = validateGithubBranch(input.branch);
  if (!branch) {
    const repoMeta = await githubApiFetch<Record<string, unknown>>(token, `/repos/${owner}/${repo}`);
    branch = String(repoMeta.default_branch || 'main');
  }

  let sha = typeof input.sha === 'string' && input.sha.trim() ? input.sha.trim() : undefined;
  if (!sha) {
    try {
      const existing = await githubApiFetch<Record<string, unknown>>(
        token,
        `/repos/${owner}/${repo}/contents/${encodeGithubPathSegments(cleanPath)}?ref=${encodeURIComponent(branch)}`
      );
      if (!Array.isArray(existing) && typeof existing.sha === 'string') {
        sha = existing.sha;
      }
    } catch (err) {
      const status = (err as Error & { status?: number }).status;
      if (status !== 404) throw err;
    }
  }

  const commitMessage =
    String(input.message || '').trim() ||
    `${sha ? 'Update' : 'Create'} ${cleanPath} via A30 Command`;
  const encodedContent = Buffer.from(String(input.content ?? ''), 'utf8').toString('base64');

  const res = await githubApiFetch<Record<string, unknown>>(
    token,
    `/repos/${owner}/${repo}/contents/${encodeGithubPathSegments(cleanPath)}`,
    {
      method: 'PUT',
      body: JSON.stringify({
        message: commitMessage,
        content: encodedContent,
        branch,
        ...(sha ? { sha } : {}),
      }),
    }
  );

  const contentObj = (res.content && typeof res.content === 'object' ? res.content : {}) as Record<string, unknown>;
  const commitObj = (res.commit && typeof res.commit === 'object' ? res.commit : {}) as Record<string, unknown>;

  return {
    path: String(contentObj.path || cleanPath),
    branch,
    sha: String(contentObj.sha || ''),
    commitSha: String(commitObj.sha || ''),
    htmlUrl: String(contentObj.html_url || ''),
  };
}

export async function createGithubDirectory(
  sessionId: string | undefined,
  input: {
    owner: string;
    repo: string;
    dirPath: string;
    branch?: string;
    message?: string;
    fileName?: string;
    initialContent?: string;
  }
): Promise<{ dirPath: string; filePath: string; branch: string; commitSha: string }> {
  const cleanDir = validateGithubRepoPath(input.dirPath, false);
  const fileNameRaw = String(input.fileName || '.gitkeep').trim().replace(/^\/+/, '');
  const cleanFileName = validateGithubRepoPath(fileNameRaw || '.gitkeep', false);
  if (cleanFileName.includes('/')) {
    throw new Error('Nome do arquivo inicial deve ser apenas o nome do arquivo dentro da pasta.');
  }
  const fullPath = `${cleanDir}/${cleanFileName}`;
  const content =
    typeof input.initialContent === 'string' ? input.initialContent : '';
  const msg = String(input.message || '').trim() || `Create directory ${cleanDir} via A30 Command`;
  const written = await writeGithubFile(sessionId, {
    owner: input.owner,
    repo: input.repo,
    path: fullPath,
    content,
    branch: input.branch,
    message: msg,
  });
  return {
    dirPath: cleanDir,
    filePath: written.path,
    branch: written.branch,
    commitSha: written.commitSha,
  };
}

async function getBranchHeadAndTree(
  token: string,
  owner: string,
  repo: string,
  branch: string
): Promise<{ commitSha: string; treeSha: string }> {
  const refObj = await githubApiFetch<Record<string, unknown>>(
    token,
    `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`
  );
  const obj = (refObj.object && typeof refObj.object === 'object' ? refObj.object : {}) as Record<string, unknown>;
  const commitSha = String(obj.sha || '');
  if (!commitSha) throw new Error(`Branch "${branch}" não encontrado.`);
  const commitObj = await githubApiFetch<Record<string, unknown>>(
    token,
    `/repos/${owner}/${repo}/git/commits/${commitSha}`
  );
  const treeObj = (commitObj.tree && typeof commitObj.tree === 'object' ? commitObj.tree : {}) as Record<string, unknown>;
  const treeSha = String(treeObj.sha || '');
  if (!treeSha) throw new Error('Árvore Git não encontrada para o commit atual.');
  return { commitSha, treeSha };
}

export async function moveOrRenameGithubPath(
  sessionId: string | undefined,
  input: {
    owner: string;
    repo: string;
    fromPath: string;
    toPath: string;
    branch?: string;
    message?: string;
  }
): Promise<{ fromPath: string; toPath: string; branch: string; movedCount: number; commitSha: string }> {
  const { token } = await ensureValidGithubToken(sessionId);
  const owner = validateGithubIdentifier(input.owner, 'Owner');
  const repo = validateGithubIdentifier(input.repo, 'Repositório');
  const fromPath = validateGithubRepoPath(input.fromPath, false);
  const toPath = validateGithubRepoPath(input.toPath, false);
  if (fromPath === toPath) {
    throw new Error('Origem e destino são iguais.');
  }

  let branch = validateGithubBranch(input.branch);
  if (!branch) {
    const repoMeta = await githubApiFetch<Record<string, unknown>>(token, `/repos/${owner}/${repo}`);
    branch = String(repoMeta.default_branch || 'main');
  }

  const { commitSha: parentCommitSha, treeSha: baseTreeSha } = await getBranchHeadAndTree(
    token,
    owner,
    repo,
    branch
  );
  const fullTreeResp = await githubApiFetch<Record<string, unknown>>(
    token,
    `/repos/${owner}/${repo}/git/trees/${baseTreeSha}?recursive=1`
  );
  const rawTree = Array.isArray(fullTreeResp.tree)
    ? (fullTreeResp.tree as Array<Record<string, unknown>>)
    : [];

  const matchingFiles = rawTree.filter((item) => {
    if (item.type !== 'blob') return false;
    const p = String(item.path || '');
    return p === fromPath || p.startsWith(`${fromPath}/`);
  });

  if (matchingFiles.length === 0) {
    throw new Error(`Nenhum arquivo ou diretório encontrado em "${fromPath}".`);
  }

  const treeUpdates: Array<Record<string, unknown>> = [];
  for (const item of matchingFiles) {
    const oldP = String(item.path || '');
    const suffix = oldP === fromPath ? '' : oldP.slice(fromPath.length);
    const newP = `${toPath}${suffix}`;
    treeUpdates.push({
      path: newP,
      mode: String(item.mode || '100644'),
      type: 'blob',
      sha: String(item.sha || ''),
    });
    treeUpdates.push({
      path: oldP,
      mode: String(item.mode || '100644'),
      type: 'blob',
      sha: null,
    });
  }

  const newTree = await githubApiFetch<Record<string, unknown>>(
    token,
    `/repos/${owner}/${repo}/git/trees`,
    {
      method: 'POST',
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeUpdates,
      }),
    }
  );

  const commitMessage =
    String(input.message || '').trim() || `Rename/Move ${fromPath} -> ${toPath} via A30 Command`;
  const createdCommit = await githubApiFetch<Record<string, unknown>>(
    token,
    `/repos/${owner}/${repo}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: commitMessage,
        tree: String(newTree.sha || ''),
        parents: [parentCommitSha],
      }),
    }
  );

  const newCommitSha = String(createdCommit.sha || '');
  await githubApiFetch(token, `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: newCommitSha, force: false }),
  });

  return {
    fromPath,
    toPath,
    branch,
    movedCount: matchingFiles.length,
    commitSha: newCommitSha,
  };
}

export async function deleteGithubPath(
  sessionId: string | undefined,
  input: {
    owner: string;
    repo: string;
    path: string;
    branch?: string;
    message?: string;
  }
): Promise<{ path: string; branch: string; deletedCount: number; commitSha: string }> {
  const { token } = await ensureValidGithubToken(sessionId);
  const owner = validateGithubIdentifier(input.owner, 'Owner');
  const repo = validateGithubIdentifier(input.repo, 'Repositório');
  const cleanPath = validateGithubRepoPath(input.path, false);

  let branch = validateGithubBranch(input.branch);
  if (!branch) {
    const repoMeta = await githubApiFetch<Record<string, unknown>>(token, `/repos/${owner}/${repo}`);
    branch = String(repoMeta.default_branch || 'main');
  }

  const { commitSha: parentCommitSha, treeSha: baseTreeSha } = await getBranchHeadAndTree(
    token,
    owner,
    repo,
    branch
  );
  const fullTreeResp = await githubApiFetch<Record<string, unknown>>(
    token,
    `/repos/${owner}/${repo}/git/trees/${baseTreeSha}?recursive=1`
  );
  const rawTree = Array.isArray(fullTreeResp.tree)
    ? (fullTreeResp.tree as Array<Record<string, unknown>>)
    : [];

  const matchingFiles = rawTree.filter((item) => {
    if (item.type !== 'blob') return false;
    const p = String(item.path || '');
    return p === cleanPath || p.startsWith(`${cleanPath}/`);
  });

  if (matchingFiles.length === 0) {
    throw new Error(`Nenhum arquivo ou diretório encontrado em "${cleanPath}".`);
  }

  if (matchingFiles.length === 1 && String(matchingFiles[0].path) === cleanPath) {
    const targetSha = String(matchingFiles[0].sha || '');
    const commitMsg = String(input.message || '').trim() || `Delete ${cleanPath} via A30 Command`;
    const delRes = await githubApiFetch<Record<string, unknown>>(
      token,
      `/repos/${owner}/${repo}/contents/${encodeGithubPathSegments(cleanPath)}`,
      {
        method: 'DELETE',
        body: JSON.stringify({
          message: commitMsg,
          sha: targetSha,
          branch,
        }),
      }
    );
    const commitObj = (delRes.commit && typeof delRes.commit === 'object' ? delRes.commit : {}) as Record<string, unknown>;
    return {
      path: cleanPath,
      branch,
      deletedCount: 1,
      commitSha: String(commitObj.sha || ''),
    };
  }

  const treeUpdates = matchingFiles.map((item) => ({
    path: String(item.path || ''),
    mode: String(item.mode || '100644'),
    type: 'blob',
    sha: null,
  }));

  const newTree = await githubApiFetch<Record<string, unknown>>(
    token,
    `/repos/${owner}/${repo}/git/trees`,
    {
      method: 'POST',
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeUpdates,
      }),
    }
  );

  const commitMessage =
    String(input.message || '').trim() || `Delete directory ${cleanPath} via A30 Command`;
  const createdCommit = await githubApiFetch<Record<string, unknown>>(
    token,
    `/repos/${owner}/${repo}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: commitMessage,
        tree: String(newTree.sha || ''),
        parents: [parentCommitSha],
      }),
    }
  );

  const newCommitSha = String(createdCommit.sha || '');
  await githubApiFetch(token, `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: newCommitSha, force: false }),
  });

  return {
    path: cleanPath,
    branch,
    deletedCount: matchingFiles.length,
    commitSha: newCommitSha,
  };
}

export async function listGithubBranches(
  sessionId: string | undefined,
  input: { owner: string; repo: string }
): Promise<Array<{ name: string; sha: string; protected: boolean }>> {
  const { token } = await ensureValidGithubToken(sessionId);
  const owner = validateGithubIdentifier(input.owner, 'Owner');
  const repo = validateGithubIdentifier(input.repo, 'Repositório');
  const raw = await githubApiFetch<Array<Record<string, unknown>>>(
    token,
    `/repos/${owner}/${repo}/branches?per_page=100`
  );
  return (Array.isArray(raw) ? raw : []).map((b) => {
    const commitObj = (b.commit && typeof b.commit === 'object' ? b.commit : {}) as Record<string, unknown>;
    return {
      name: String(b.name || ''),
      sha: String(commitObj.sha || ''),
      protected: Boolean(b.protected),
    };
  });
}

export async function createGithubBranch(
  sessionId: string | undefined,
  input: { owner: string; repo: string; newBranch: string; fromBranch?: string }
): Promise<{ name: string; sha: string }> {
  const { token } = await ensureValidGithubToken(sessionId);
  const owner = validateGithubIdentifier(input.owner, 'Owner');
  const repo = validateGithubIdentifier(input.repo, 'Repositório');
  const newBranch = validateGithubBranch(input.newBranch);
  if (!newBranch) throw new Error('Nome do novo branch é obrigatório.');

  let fromBranch = validateGithubBranch(input.fromBranch);
  if (!fromBranch) {
    const repoMeta = await githubApiFetch<Record<string, unknown>>(token, `/repos/${owner}/${repo}`);
    fromBranch = String(repoMeta.default_branch || 'main');
  }

  const { commitSha } = await getBranchHeadAndTree(token, owner, repo, fromBranch);
  await githubApiFetch(token, `/repos/${owner}/${repo}/git/refs`, {
    method: 'POST',
    body: JSON.stringify({
      ref: `refs/heads/${newBranch}`,
      sha: commitSha,
    }),
  });
  return { name: newBranch, sha: commitSha };
}

export async function listGithubCommits(
  sessionId: string | undefined,
  input: { owner: string; repo: string; branch?: string; limit?: number }
): Promise<Array<{ sha: string; message: string; author: string; date: string; htmlUrl: string }>> {
  const { token } = await ensureValidGithubToken(sessionId);
  const owner = validateGithubIdentifier(input.owner, 'Owner');
  const repo = validateGithubIdentifier(input.repo, 'Repositório');
  const branch = validateGithubBranch(input.branch);
  const perPage = Math.max(1, Math.min(30, input.limit || 15));
  const shaParam = branch ? `&sha=${encodeURIComponent(branch)}` : '';
  const raw = await githubApiFetch<Array<Record<string, unknown>>>(
    token,
    `/repos/${owner}/${repo}/commits?per_page=${perPage}${shaParam}`
  );
  return (Array.isArray(raw) ? raw : []).map((c) => {
    const commitObj = (c.commit && typeof c.commit === 'object' ? c.commit : {}) as Record<string, unknown>;
    const authorObj = (commitObj.author && typeof commitObj.author === 'object' ? commitObj.author : {}) as Record<string, unknown>;
    return {
      sha: String(c.sha || '').slice(0, 7),
      message: String(commitObj.message || '').split('\n')[0],
      author: String(authorObj.name || ''),
      date: String(authorObj.date || ''),
      htmlUrl: String(c.html_url || ''),
    };
  });
}

export function registerGithubOAuthAndApiRoutes(app: Express): void {
  const BASE_COOKIE_OPTIONS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/',
  };

  const STATE_COOKIE_BASE = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/auth/callback',
  };

  const handleAuthUrl = (_req: Request, res: Response) => {
    const clientId = (process.env['GITHUB_CLIENT_ID'] || '').trim();
    if (!clientId) {
      res.status(500).json({
        error: 'GITHUB_CLIENT_ID não está configurado em Settings > Secrets.',
      });
      return;
    }

    const { state, nonce } = createOAuthState();
    res.cookie(GITHUB_STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: STATE_TTL_MS,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri('/auth/callback'),
      response_type: 'code',
      scope: 'repo read:user user:email',
      state,
    });
    res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
  };

  app.get('/api/auth/url', handleAuthUrl);
  app.get('/api/auth/github/url', handleAuthUrl);

  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const errorDesc =
      typeof req.query['error_description'] === 'string'
        ? req.query['error_description']
        : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const cookies = parseCookiesRaw(req.headers.cookie);
    const stateNonce = cookies[GITHUB_STATE_COOKIE_NAME];

    res.clearCookie(GITHUB_STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    if (error || !code || !consumeOAuthState(state, stateNonce)) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, errorDesc || error || 'Estado OAuth inválido ou expirado.'));
      return;
    }

    const clientId = (process.env['GITHUB_CLIENT_ID'] || '').trim();
    const clientSecret = (process.env['GITHUB_CLIENT_SECRET'] || '').trim();
    if (!clientId || !clientSecret) {
      res
        .status(500)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            'GITHUB_CLIENT_ID ou GITHUB_CLIENT_SECRET não configurado no servidor.'
          )
        );
      return;
    }

    try {
      const tokenResp = await fetch(GITHUB_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: getRedirectUri('/auth/callback'),
        }),
      });

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Falha na troca do token');
      }

      const ghUser = await githubApiFetch<Record<string, unknown>>(
        tokenData.access_token,
        '/user'
      );

      const sessionId = crypto.randomBytes(32).toString('hex');
      saveGithubSession(sessionId, {
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        tokenExpiresAt:
          typeof tokenData.expires_in === 'number'
            ? Date.now() + tokenData.expires_in * 1000
            : undefined,
        userLogin: String(ghUser.login || 'github-user'),
        userName: String(ghUser.name || ghUser.login || 'GitHub User'),
        avatarUrl: String(ghUser.avatar_url || ''),
        htmlUrl: String(ghUser.html_url || ''),
      });

      res.cookie(GITHUB_SESSION_COOKIE_NAME, sessionId, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: SESSION_TTL_MS,
      });
      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('GitHub OAuth callback error:', err);
      res
        .status(500)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            err instanceof Error ? err.message : 'Falha ao finalizar conexão com GitHub'
          )
        );
    }
  });

  const handleAuthStatus = (req: Request, res: Response) => {
    const sid = getGithubSessionIdFromRequest(req);
    const sess = getGithubSession(sid);
    const configured = Boolean(
      (process.env['GITHUB_CLIENT_ID'] || '').trim() &&
        (process.env['GITHUB_CLIENT_SECRET'] || '').trim()
    );
    res.json({
      connected: Boolean(sess),
      configured,
      redirectUri: getRedirectUri('/auth/callback'),
      user: sess
        ? {
            login: sess.userLogin,
            name: sess.userName,
            avatarUrl: sess.avatarUrl,
            htmlUrl: sess.htmlUrl,
          }
        : null,
    });
  };

  app.get('/api/auth/status', handleAuthStatus);
  app.get('/api/github/status', handleAuthStatus);

  const handleLogout = (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }
    const sid = getGithubSessionIdFromRequest(req);
    deleteGithubSession(sid);
    res.clearCookie(GITHUB_SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  };

  app.post('/api/auth/logout', handleLogout);
  app.post('/api/github/logout', handleLogout);

  const requireGithubMutationOrigin = (req: Request, res: Response): boolean => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Origem da requisição não autorizada.' });
      return false;
    }
    return true;
  };

  app.get('/api/github/repos', async (req: Request, res: Response) => {
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const q = typeof req.query['q'] === 'string' ? req.query['q'] : undefined;
      const repos = await listGithubRepos(sid, { query: q });
      res.json({ ok: true, repos });
    } catch (err) {
      const status = (err as Error & { status?: number }).status || 401;
      res.status(status >= 400 && status < 600 ? status : 400).json({
        error: err instanceof Error ? err.message : 'Erro ao listar repositórios.',
      });
    }
  });

  app.post('/api/github/repos', async (req: Request, res: Response) => {
    if (!requireGithubMutationOrigin(req, res)) return;
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const body = (req.body || {}) as {
        name?: string;
        description?: string;
        private?: boolean;
        autoInit?: boolean;
      };
      const repo = await createGithubRepo(sid, {
        name: String(body.name || ''),
        description: body.description,
        privateRepo: Boolean(body.private),
        autoInit: body.autoInit !== false,
      });
      res.json({ ok: true, repo });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao criar repositório.',
      });
    }
  });

  app.get('/api/github/tree', async (req: Request, res: Response) => {
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const result = await listGithubTree(sid, {
        owner: String(req.query['owner'] || ''),
        repo: String(req.query['repo'] || ''),
        path: typeof req.query['path'] === 'string' ? req.query['path'] : '',
        branch: typeof req.query['branch'] === 'string' ? req.query['branch'] : undefined,
        recursive: req.query['recursive'] === '1' || req.query['recursive'] === 'true',
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao listar arquivos do repositório.',
      });
    }
  });

  app.get('/api/github/file', async (req: Request, res: Response) => {
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const file = await readGithubFile(sid, {
        owner: String(req.query['owner'] || ''),
        repo: String(req.query['repo'] || ''),
        path: String(req.query['path'] || ''),
        branch: typeof req.query['branch'] === 'string' ? req.query['branch'] : undefined,
      });
      res.json({ ok: true, file });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao ler arquivo no GitHub.',
      });
    }
  });

  app.put('/api/github/file', async (req: Request, res: Response) => {
    if (!requireGithubMutationOrigin(req, res)) return;
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const body = (req.body || {}) as {
        owner?: string;
        repo?: string;
        path?: string;
        content?: string;
        message?: string;
        branch?: string;
        sha?: string;
      };
      const result = await writeGithubFile(sid, {
        owner: String(body.owner || ''),
        repo: String(body.repo || ''),
        path: String(body.path || ''),
        content: String(body.content ?? ''),
        message: body.message,
        branch: body.branch,
        sha: body.sha,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao salvar arquivo no GitHub.',
      });
    }
  });

  app.post('/api/github/directory', async (req: Request, res: Response) => {
    if (!requireGithubMutationOrigin(req, res)) return;
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const body = (req.body || {}) as {
        owner?: string;
        repo?: string;
        dirPath?: string;
        branch?: string;
        message?: string;
        fileName?: string;
        initialContent?: string;
      };
      const result = await createGithubDirectory(sid, {
        owner: String(body.owner || ''),
        repo: String(body.repo || ''),
        dirPath: String(body.dirPath || ''),
        branch: body.branch,
        message: body.message,
        fileName: body.fileName,
        initialContent: body.initialContent,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao criar diretório no GitHub.',
      });
    }
  });

  app.post('/api/github/rename', async (req: Request, res: Response) => {
    if (!requireGithubMutationOrigin(req, res)) return;
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const body = (req.body || {}) as {
        owner?: string;
        repo?: string;
        fromPath?: string;
        toPath?: string;
        branch?: string;
        message?: string;
      };
      const result = await moveOrRenameGithubPath(sid, {
        owner: String(body.owner || ''),
        repo: String(body.repo || ''),
        fromPath: String(body.fromPath || ''),
        toPath: String(body.toPath || ''),
        branch: body.branch,
        message: body.message,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao renomear/mover caminho no GitHub.',
      });
    }
  });

  app.delete('/api/github/path', async (req: Request, res: Response) => {
    if (!requireGithubMutationOrigin(req, res)) return;
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const body = (req.body || {}) as {
        owner?: string;
        repo?: string;
        path?: string;
        branch?: string;
        message?: string;
      };
      const result = await deleteGithubPath(sid, {
        owner: String(body.owner || ''),
        repo: String(body.repo || ''),
        path: String(body.path || ''),
        branch: body.branch,
        message: body.message,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao excluir caminho no GitHub.',
      });
    }
  });

  app.get('/api/github/branches', async (req: Request, res: Response) => {
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const branches = await listGithubBranches(sid, {
        owner: String(req.query['owner'] || ''),
        repo: String(req.query['repo'] || ''),
      });
      res.json({ ok: true, branches });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao listar branches.',
      });
    }
  });

  app.post('/api/github/branches', async (req: Request, res: Response) => {
    if (!requireGithubMutationOrigin(req, res)) return;
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const body = (req.body || {}) as {
        owner?: string;
        repo?: string;
        newBranch?: string;
        fromBranch?: string;
      };
      const branch = await createGithubBranch(sid, {
        owner: String(body.owner || ''),
        repo: String(body.repo || ''),
        newBranch: String(body.newBranch || ''),
        fromBranch: body.fromBranch,
      });
      res.json({ ok: true, branch });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao criar branch.',
      });
    }
  });

  app.get('/api/github/commits', async (req: Request, res: Response) => {
    try {
      const sid = getGithubSessionIdFromRequest(req);
      const commits = await listGithubCommits(sid, {
        owner: String(req.query['owner'] || ''),
        repo: String(req.query['repo'] || ''),
        branch: typeof req.query['branch'] === 'string' ? req.query['branch'] : undefined,
      });
      res.json({ ok: true, commits });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao listar commits.',
      });
    }
  });
}
