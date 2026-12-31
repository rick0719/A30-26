import http from 'node:http';
import crypto from 'node:crypto';
import httpProxy from 'http-proxy';
import {
  getOpenCodeProxyAuthorization,
  getOpenCodeUiAccessToken,
} from './openCodeRuntime.ts';

export const OPEN_CODE_UI_PORT = Number(process.env.A30_OPENCODE_UI_PORT || 4098);
const OPEN_CODE_BACKEND_PORT = Number(process.env.A30_OPENCODE_PORT || 4097);
const OPEN_CODE_UI_HOST = String(process.env.A30_OPENCODE_UI_HOST || '127.0.0.1').trim() || '127.0.0.1';

let proxyServer: http.Server | null = null;

function timingSafeMatch(supplied: string, expected: string): boolean {
  if (!supplied || !expected) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readCookieToken(cookieHeader: string | undefined): string {
  return (cookieHeader || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('a30_opencode_ui='))
    ?.slice('a30_opencode_ui='.length) || '';
}

export function startOpenCodeUiProxy(): http.Server | null {
  if (proxyServer) return proxyServer;
  const proxy = httpProxy.createProxyServer({
    target: `http://127.0.0.1:${OPEN_CODE_BACKEND_PORT}`,
    ws: true,
    changeOrigin: true,
    proxyTimeout: 120_000,
  });

  proxy.on('error', (_error, _request, response) => {
    if (response && 'writeHead' in response && !response.headersSent) {
      response.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end('OpenCode backend indisponível. Verifique se o motor OpenCode está ativo na aba Gerar Código.');
    }
  });

  const server = http.createServer((request, response) => {
    const requestUrl = new URL(request.url || '/', 'http://localhost');
    const cookieToken = readCookieToken(request.headers.cookie);
    const queryToken = requestUrl.searchParams.get('token') || '';
    const suppliedToken = queryToken || cookieToken;
    const expectedToken = getOpenCodeUiAccessToken();

    if (!timingSafeMatch(suppliedToken, expectedToken)) {
      response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end('Acesso ao painel OpenCode não autorizado. Abra o painel pela aba Gerar Código do A30.');
      return;
    }

    if (queryToken) {
      response.setHeader(
        'Set-Cookie',
        `a30_opencode_ui=${expectedToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600`
      );
      requestUrl.searchParams.delete('token');
    }
    request.url = `${requestUrl.pathname}${requestUrl.search}`;
    proxy.web(request, response, {
      target: `http://127.0.0.1:${OPEN_CODE_BACKEND_PORT}`,
      headers: { Authorization: getOpenCodeProxyAuthorization() },
    });
  });

  server.on('upgrade', (request, socket, head) => {
    const cookieToken = readCookieToken(request.headers.cookie);
    if (!timingSafeMatch(cookieToken, getOpenCodeUiAccessToken())) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    proxy.ws(request, socket, head, {
      target: `ws://127.0.0.1:${OPEN_CODE_BACKEND_PORT}`,
      headers: { Authorization: getOpenCodeProxyAuthorization() },
    });
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.warn(`[OpenCode UI proxy] Porta ${OPEN_CODE_UI_PORT} já está em uso; mantendo servidor principal.`);
      return;
    }
    console.error('[OpenCode UI proxy]', error.message);
  });

  server.listen(OPEN_CODE_UI_PORT, OPEN_CODE_UI_HOST, () => {
    console.log(`OpenCode visual UI proxy listening on http://${OPEN_CODE_UI_HOST}:${OPEN_CODE_UI_PORT}`);
  });

  proxyServer = server;
  return server;
}
