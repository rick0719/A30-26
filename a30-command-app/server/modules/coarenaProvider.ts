/**
 * A30 × ULTRON — Coarena Free Model API Provider
 * Endpoint OpenAI-compatível (COARENA_BASE_URL, padrão https://coarena.ai/api/v1)
 * e proxy seguro para avaliação de respostas via POST /api/coarena/feedback.
 * Suporta chave salva na sessão criptografada do servidor (via AsyncLocalStorage)
 * ou variável de ambiente COARENA_API_KEY — nunca exposta ao cliente.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Express, Request, Response } from 'express';

export const COARENA_MODELS = [
  'deepseek-v4-1-flash-1017',
  'gpt-6-luna',
  'gpt-6-1-terra',
  'gpt-6-2-sol',
] as const;

export type CoarenaModelId = (typeof COARENA_MODELS)[number];

const COARENA_MODEL_SET = new Set<string>(COARENA_MODELS);
const coarenaKeyStorage = new AsyncLocalStorage<string>();

export function runWithCoarenaApiKey<T>(apiKey: string, fn: () => T): T {
  return coarenaKeyStorage.run(String(apiKey || '').trim(), fn);
}

export function isCoarenaModel(model: string): boolean {
  return COARENA_MODEL_SET.has(String(model || '').trim());
}

export function getEnvCoarenaApiKey(): string {
  return (process.env.COARENA_API_KEY || '').trim();
}

export function getCoarenaApiKey(): string {
  const fromSession = (coarenaKeyStorage.getStore() || '').trim();
  return fromSession || getEnvCoarenaApiKey();
}

export function getCoarenaBaseUrl(): string {
  const raw = (process.env.COARENA_BASE_URL || 'https://coarena.ai/api/v1').trim();
  return raw.replace(/\/+$/, '');
}

export function getCoarenaChatUrl(): string {
  return `${getCoarenaBaseUrl()}/chat/completions`;
}

export function getCoarenaFeedbackUrl(): string {
  return `${getCoarenaBaseUrl()}/feedback`;
}

export function getCoarenaModelsUrl(): string {
  return `${getCoarenaBaseUrl()}/models`;
}

export function registerCoarenaRoutes(app: Express): void {
  app.get('/api/coarena/status', (_req: Request, res: Response) => {
    const key = getCoarenaApiKey();
    res.json({
      ok: true,
      configured: Boolean(key),
      baseUrl: getCoarenaBaseUrl(),
      models: [...COARENA_MODELS],
    });
  });

  app.post('/api/coarena/feedback', async (req: Request, res: Response) => {
    const apiKey = getCoarenaApiKey();
    if (!apiKey) {
      res.status(400).json({ ok: false, error: 'COARENA_API_KEY não configurada no servidor ou sessão.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    if (!body || typeof body !== 'object' || Object.keys(body).length === 0) {
      res.status(400).json({ ok: false, error: 'Informe os dados de avaliação da resposta.' });
      return;
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 15_000);
    try {
      const resp = await fetch(getCoarenaFeedbackUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      const rawText = await resp.text();
      let parsed: unknown = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = { raw: rawText.slice(0, 400) };
      }
      if (!resp.ok) {
        res.status(resp.status).json({
          ok: false,
          error: `Coarena feedback HTTP ${resp.status}`,
          details: parsed,
        });
        return;
      }
      res.json({ ok: true, result: parsed });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(timer);
    }
  });
}
