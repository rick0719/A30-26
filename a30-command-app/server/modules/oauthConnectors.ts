/**
 * A30 Third-Party OAuth 2.0 Popup Hub
 * Implementa fluxos OAuth 2.0 seguros para Spotify, Dropbox, Discord, Slack,
 * Notion, Linear e Strava seguindo todas as regras de iframe do AI Studio:
 * - Redirect URI derivada sempre de APP_URL
 * - State single-use vinculado a cookie HttpOnly; Secure; SameSite=None (sem Partitioned)
 * - PKCE S256 quando suportado (Spotify/Dropbox)
 * - HTTP Basic auth no token endpoint quando exigido (Spotify/Notion)
 * - Validacao estrita de Origin em mutacoes autenticadas por cookie
 * - Retorno HTML minimo via postMessage sem expor tokens ao frontend
 */
import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { eventBus } from './eventBus.ts';

export type OAuthProviderId =
  | 'spotify'
  | 'dropbox'
  | 'discord'
  | 'slack'
  | 'notion'
  | 'linear'
  | 'strava';

interface ProviderSpec {
  id: OAuthProviderId;
  label: string;
  description: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  scopeSeparator?: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  useBasicAuth?: boolean;
  usePkce?: boolean;
  extraAuthorizeParams?: Record<string, string>;
  dashboardUrl: string;
}

export const OAUTH_PROVIDERS: ProviderSpec[] = [
  {
    id: 'spotify',
    label: 'Spotify',
    description: 'Tocando agora, play/pause, proxima e anterior',
    authorizeUrl: 'https://accounts.spotify.com/authorize',
    tokenUrl: 'https://accounts.spotify.com/api/token',
    scope: 'user-read-playback-state user-modify-playback-state user-read-currently-playing',
    clientIdEnv: 'SPOTIFY_CLIENT_ID',
    clientSecretEnv: 'SPOTIFY_CLIENT_SECRET',
    useBasicAuth: true,
    usePkce: true,
    dashboardUrl: 'https://developer.spotify.com/dashboard',
  },
  {
    id: 'dropbox',
    label: 'Dropbox',
    description: 'Listar e acessar arquivos na nuvem',
    authorizeUrl: 'https://www.dropbox.com/oauth2/authorize',
    tokenUrl: 'https://api.dropboxapi.com/oauth2/token',
    scope: 'files.metadata.read files.content.read',
    clientIdEnv: 'DROPBOX_CLIENT_ID',
    clientSecretEnv: 'DROPBOX_CLIENT_SECRET',
    usePkce: true,
    extraAuthorizeParams: { token_access_type: 'offline' },
    dashboardUrl: 'https://www.dropbox.com/developers/apps',
  },
  {
    id: 'discord',
    label: 'Discord',
    description: 'Identidade, servidores e integracoes',
    authorizeUrl: 'https://discord.com/api/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    scope: 'identify guilds',
    clientIdEnv: 'DISCORD_CLIENT_ID',
    clientSecretEnv: 'DISCORD_CLIENT_SECRET',
    dashboardUrl: 'https://discord.com/developers/applications',
  },
  {
    id: 'slack',
    label: 'Slack',
    description: 'Canais, mensagens e envio em workspace',
    authorizeUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    scope: 'channels:read chat:write users:read',
    scopeSeparator: ',',
    clientIdEnv: 'SLACK_CLIENT_ID',
    clientSecretEnv: 'SLACK_CLIENT_SECRET',
    dashboardUrl: 'https://api.slack.com/apps',
  },
  {
    id: 'notion',
    label: 'Notion',
    description: 'Paginas, bases de dados e notas',
    authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: 'https://api.notion.com/v1/oauth/token',
    scope: '',
    clientIdEnv: 'NOTION_CLIENT_ID',
    clientSecretEnv: 'NOTION_CLIENT_SECRET',
    useBasicAuth: true,
    extraAuthorizeParams: { owner: 'user' },
    dashboardUrl: 'https://www.notion.so/my-integrations',
  },
  {
    id: 'linear',
    label: 'Linear',
    description: 'Issues, projetos e tarefas tecnicas',
    authorizeUrl: 'https://linear.app/oauth/authorize',
    tokenUrl: 'https://api.linear.app/oauth/token',
    scope: 'read write',
    scopeSeparator: ',',
    clientIdEnv: 'LINEAR_CLIENT_ID',
    clientSecretEnv: 'LINEAR_CLIENT_SECRET',
    dashboardUrl: 'https://linear.app/settings/api',
  },
  {
    id: 'strava',
    label: 'Strava',
    description: 'Atividades fisicas e metricas',
    authorizeUrl: 'https://www.strava.com/oauth/authorize',
    tokenUrl: 'https://www.strava.com/oauth/token',
    scope: 'read,activity:read_all',
    clientIdEnv: 'STRAVA_CLIENT_ID',
    clientSecretEnv: 'STRAVA_CLIENT_SECRET',
    dashboardUrl: 'https://www.strava.com/settings/api',
  },
];

const STATE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_STATES = 500;
const MAX_SESSIONS = 2000;
const STATE_COOKIE_NAME = 'a30_3p_state_nonce';
const SESSION_COOKIE_NAME = 'a30_3p_session';

interface PendingState {
  provider: OAuthProviderId;
  nonceHash: string;
  codeVerifier?: string;
  expiresAt: number;
}

interface ProviderTokenBundle {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  connectedAt: number;
}

const g = globalThis as typeof globalThis & {
  __a30OAuthStates?: Map<string, PendingState>;
  __a30OAuthSessions?: Map<string, Record<string, ProviderTokenBundle>>;
};

const pendingStates = (g.__a30OAuthStates ??= new Map());
const sessionStore = (g.__a30OAuthSessions ??= new Map());

function getAppUrl(): string {
  return (process.env['APP_URL'] || 'http://localhost:3000').replace(/\/+$/, '');
}

function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

function isAllowedOrigin(origin: string | undefined): boolean {
  return Boolean(origin && origin === getExpectedOrigin());
}

function getRedirectUri(provider: OAuthProviderId): string {
  return `${getAppUrl()}/auth/callback/${provider}`;
}

function sha256Hex(val: string): string {
  return crypto.createHash('sha256').update(val, 'utf8').digest('hex');
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie || '';
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function getOrCreateSessionId(req: Request, res: Response): string {
  const cookies = parseCookies(req);
  const existing = cookies[SESSION_COOKIE_NAME];
  if (existing && sessionStore.has(existing)) return existing;
  const sid = existing || crypto.randomBytes(32).toString('hex');
  if (!sessionStore.has(sid)) {
    while (sessionStore.size >= MAX_SESSIONS) {
      const oldest = sessionStore.keys().next().value;
      if (!oldest) break;
      sessionStore.delete(oldest);
    }
    sessionStore.set(sid, {});
  }
  res.cookie(SESSION_COOKIE_NAME, sid, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
  return sid;
}

export function getOAuthAccessTokenForRequest(req: Request, provider: OAuthProviderId): string | null {
  const cookies = parseCookies(req);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (!sid) return null;
  const bag = sessionStore.get(sid);
  const entry = bag?.[provider];
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    delete bag[provider];
    return null;
  }
  return entry.accessToken;
}

export function getConnectedOAuthProvidersForRequest(
  req: Request
): Array<{ id: OAuthProviderId; label: string; connectedAt: number }> {
  const cookies = parseCookies(req);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (!sid) return [];
  const bag = sessionStore.get(sid);
  if (!bag) return [];
  const now = Date.now();
  const out: Array<{ id: OAuthProviderId; label: string; connectedAt: number }> = [];
  for (const p of OAUTH_PROVIDERS) {
    const entry = bag[p.id];
    if (entry && entry.expiresAt > now) {
      out.push({ id: p.id, label: p.label, connectedAt: entry.connectedAt });
    }
  }
  return out;
}

function findProvider(id: string): ProviderSpec | undefined {
  return OAUTH_PROVIDERS.find((p) => p.id === id);
}

function renderPopupCallbackHtml(provider: string, success: boolean, error?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider }
    : { type: 'OAUTH_AUTH_ERROR', provider, error: error || 'Falha na autenticacao' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const text = success
    ? `${provider} conectado com sucesso. Esta janela sera fechada.`
    : `Erro ao conectar ${provider}. Voce pode fechar esta janela.`;
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>OAuth ${provider}</title></head>
  <body style="font-family:sans-serif;background:#090D16;color:#E2E8F0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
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
    <p>${text}</p>
  </body>
</html>`;
}

export function registerThirdPartyOAuthRoutes(app: Express): void {
  // 1. Catalogo e status de todos os conectores OAuth 3P
  app.get('/api/oauth/providers', (req, res) => {
    const cookies = parseCookies(req);
    const sid = cookies[SESSION_COOKIE_NAME];
    const bag = sid ? sessionStore.get(sid) || {} : {};
    const providers = OAUTH_PROVIDERS.map((p) => {
      const configured = Boolean(process.env[p.clientIdEnv] && process.env[p.clientSecretEnv]);
      const tok = bag[p.id];
      const connected = Boolean(tok && tok.expiresAt > Date.now());
      return {
        id: p.id,
        label: p.label,
        description: p.description,
        configured,
        connected,
        connectedAt: connected ? tok.connectedAt : null,
        clientIdEnv: p.clientIdEnv,
        clientSecretEnv: p.clientSecretEnv,
        callbackUrl: getRedirectUri(p.id),
        dashboardUrl: p.dashboardUrl,
      };
    });
    res.json({ ok: true, providers });
  });

  // 2. Inicia fluxo popup retornando diretamente a URL do provedor
  app.get('/api/oauth/:provider/url', (req, res) => {
    const spec = findProvider(req.params.provider);
    if (!spec) {
      res.status(404).json({ ok: false, error: 'Provedor OAuth nao suportado.' });
      return;
    }
    const clientId = process.env[spec.clientIdEnv];
    const clientSecret = process.env[spec.clientSecretEnv];
    if (!clientId || !clientSecret) {
      res.status(400).json({
        ok: false,
        configured: false,
        error: `Defina ${spec.clientIdEnv} e ${spec.clientSecretEnv} em Settings > Secrets para ativar o login em 1 clique do ${spec.label}.`,
        callbackUrl: getRedirectUri(spec.id),
        dashboardUrl: spec.dashboardUrl,
      });
      return;
    }

    const now = Date.now();
    for (const [k, v] of pendingStates.entries()) {
      if (v.expiresAt <= now) pendingStates.delete(k);
    }
    while (pendingStates.size >= MAX_STATES) {
      const oldest = pendingStates.keys().next().value;
      if (!oldest) break;
      pendingStates.delete(oldest);
    }

    const state = crypto.randomBytes(32).toString('hex');
    const nonce = crypto.randomBytes(32).toString('hex');
    let codeVerifier: string | undefined;
    let codeChallenge: string | undefined;

    if (spec.usePkce) {
      codeVerifier = base64Url(crypto.randomBytes(32));
      codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
    }

    pendingStates.set(state, {
      provider: spec.id,
      nonceHash: sha256Hex(nonce),
      codeVerifier,
      expiresAt: now + STATE_TTL_MS,
    });

    res.cookie(STATE_COOKIE_NAME, nonce, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: `/auth/callback/${spec.id}`,
      maxAge: STATE_TTL_MS,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri(spec.id),
      response_type: 'code',
      state,
      ...(spec.scope ? { scope: spec.scope } : {}),
      ...(spec.extraAuthorizeParams || {}),
      ...(codeChallenge ? { code_challenge: codeChallenge, code_challenge_method: 'S256' } : {}),
    });

    res.json({ ok: true, url: `${spec.authorizeUrl}?${params.toString()}` });
  });

  // 3. Callback (com e sem barra final)
  app.get(['/auth/callback/:provider', '/auth/callback/:provider/'], async (req, res) => {
    const spec = findProvider(req.params.provider);
    if (!spec) {
      res.status(404).type('html').send(renderPopupCallbackHtml(req.params.provider, false, 'Provedor invalido'));
      return;
    }

    const cookieOpts = {
      httpOnly: true,
      secure: true,
      sameSite: 'none' as const,
      path: `/auth/callback/${spec.id}`,
    };
    const cookies = parseCookies(req);
    const stateNonce = cookies[STATE_COOKIE_NAME];
    res.clearCookie(STATE_COOKIE_NAME, cookieOpts);

    const errParam = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;

    if (errParam || !code || !state || !stateNonce) {
      res.status(400).type('html').send(renderPopupCallbackHtml(spec.label, false, errParam || 'Estado OAuth invalido'));
      return;
    }

    const entry = pendingStates.get(state);
    pendingStates.delete(state);
    if (!entry || entry.provider !== spec.id || entry.expiresAt <= Date.now()) {
      res.status(400).type('html').send(renderPopupCallbackHtml(spec.label, false, 'Sessao OAuth expirada'));
      return;
    }

    const expected = Buffer.from(entry.nonceHash, 'utf8');
    const actual = Buffer.from(sha256Hex(stateNonce), 'utf8');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      res.status(400).type('html').send(renderPopupCallbackHtml(spec.label, false, 'Falha CSRF state'));
      return;
    }

    const clientId = process.env[spec.clientIdEnv] || '';
    const clientSecret = process.env[spec.clientSecretEnv] || '';

    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      let body: string;

      if (spec.id === 'notion') {
        headers['Content-Type'] = 'application/json';
        headers['Authorization'] = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
        body = JSON.stringify({
          grant_type: 'authorization_code',
          code,
          redirect_uri: getRedirectUri(spec.id),
        });
      } else {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        const form = new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: getRedirectUri(spec.id),
          ...(entry.codeVerifier ? { code_verifier: entry.codeVerifier } : {}),
        });
        if (spec.useBasicAuth) {
          headers['Authorization'] = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
        } else {
          form.set('client_id', clientId);
          form.set('client_secret', clientSecret);
        }
        body = form.toString();
      }

      const tokenResp = await fetch(spec.tokenUrl, { method: 'POST', headers, body });
      const data = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };

      if (!tokenResp.ok || !data.access_token) {
        throw new Error(data.error_description || data.error || `HTTP ${tokenResp.status}`);
      }

      const sid = getOrCreateSessionId(req, res);
      const bag = sessionStore.get(sid) || {};
      bag[spec.id] = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresAt: Date.now() + Math.max(3600, Number(data.expires_in || 7 * 86400)) * 1000,
        connectedAt: Date.now(),
      };
      sessionStore.set(sid, bag);
      eventBus.emit('connector.extra.action', spec.id, { connected: true });
      res.type('html').send(renderPopupCallbackHtml(spec.id, true));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha na troca de token';
      res.status(500).type('html').send(renderPopupCallbackHtml(spec.id, false, msg));
    }
  });

  // 4. Logout (validacao estrita de Origin para cookies SameSite=None)
  app.post('/api/oauth/:provider/logout', (req, res) => {
    if (!isAllowedOrigin(req.headers.origin)) {
      res.status(403).json({ ok: false, error: 'Origem nao permitida.' });
      return;
    }
    const spec = findProvider(req.params.provider);
    if (!spec) {
      res.status(404).json({ ok: false, error: 'Provedor invalido.' });
      return;
    }
    const cookies = parseCookies(req);
    const sid = cookies[SESSION_COOKIE_NAME];
    if (sid && sessionStore.has(sid)) {
      delete sessionStore.get(sid)![spec.id];
    }
    res.json({ ok: true });
  });

  // 5. Proxies reais usando o token OAuth da sessao (sem pedir token manual!)
  app.get('/api/oauth/spotify/now-playing', async (req, res) => {
    const token = getOAuthAccessTokenForRequest(req, 'spotify');
    if (!token) {
      res.status(401).json({ ok: false, needsAuth: true, error: 'Conecte sua conta Spotify em 1 clique.' });
      return;
    }
    const resp = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
      headers: { Authorization: `Bearer ${token}` },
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
  });

  app.post('/api/oauth/spotify/control', async (req, res) => {
    if (!isAllowedOrigin(req.headers.origin)) {
      res.status(403).json({ ok: false, error: 'Origem nao permitida.' });
      return;
    }
    const token = getOAuthAccessTokenForRequest(req, 'spotify');
    if (!token) {
      res.status(401).json({ ok: false, needsAuth: true, error: 'Conecte sua conta Spotify em 1 clique.' });
      return;
    }
    const action = String(req.body?.action || '');
    const map: Record<string, { method: string; url: string }> = {
      play: { method: 'PUT', url: 'https://api.spotify.com/v1/me/player/play' },
      pause: { method: 'PUT', url: 'https://api.spotify.com/v1/me/player/pause' },
      next: { method: 'POST', url: 'https://api.spotify.com/v1/me/player/next' },
      previous: { method: 'POST', url: 'https://api.spotify.com/v1/me/player/previous' },
    };
    const cfg = map[action];
    if (!cfg) {
      res.status(400).json({ ok: false, error: 'Acao Spotify invalida.' });
      return;
    }
    const resp = await fetch(cfg.url, { method: cfg.method, headers: { Authorization: `Bearer ${token}` } });
    if (!resp.ok && resp.status !== 204) {
      res.status(resp.status).json({ ok: false, error: `Spotify HTTP ${resp.status}` });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/oauth/dropbox/list', async (req, res) => {
    if (!isAllowedOrigin(req.headers.origin)) {
      res.status(403).json({ ok: false, error: 'Origem nao permitida.' });
      return;
    }
    const token = getOAuthAccessTokenForRequest(req, 'dropbox');
    if (!token) {
      res.status(401).json({ ok: false, needsAuth: true, error: 'Conecte sua conta Dropbox em 1 clique.' });
      return;
    }
    const resp = await fetch('https://api.dropboxapi.com/2/files/list_folder', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: String(req.body?.path || ''), limit: 25 }),
    });
    const data = await resp.json();
    res.status(resp.ok ? 200 : resp.status).json({ ok: resp.ok, entries: data?.entries || [], error: data?.error_summary });
  });
}
