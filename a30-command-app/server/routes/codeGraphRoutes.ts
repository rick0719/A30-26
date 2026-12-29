/**
 * Code Knowledge Graph routes (extracted from server.ts).
 * All endpoints require an authenticated session and are strictly read-only.
 */
import type { Express, Request, Response } from 'express';
import {
  findCodeGraphCycles,
  findCodeGraphImpact,
  findSymbolReferences,
  getCodeGraphPreview,
  getCodeGraphStatus,
  getCodeIntelSummary,
  queryCodeGraph,
  searchCodeSymbols,
} from '../modules/codeKnowledgeGraph.ts';
import { optionalClampedInt, requireNonEmptyString } from '../modules/requestValidation.ts';

export interface SessionScopedRequest extends Request {
  sessionConfig?: {
    id: string;
    hostUrl?: string;
  };
}

export function registerCodeGraphRoutes(app: Express): void {
  const requireSession = (req: SessionScopedRequest, res: Response): boolean => {
    if (req.sessionConfig?.id) return true;
    res.status(401).json({ error: 'Sessão não autenticada.' });
    return false;
  };

  app.get('/api/code-graph/status', async (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    try {
      const status = await getCodeGraphStatus();
      res.json({
        ok: status.ok,
        ready: status.ready,
        graphExists: status.graphExists,
        reportExists: status.reportExists,
        cliAvailable: Boolean(status.cliAvailable),
        graphBytes: status.graphBytes,
        updatedAt: status.updatedAt,
        nodeCount: status.nodeCount,
        edgeCount: status.edgeCount,
        mode: status.mode,
        readOnlyQueries: true,
        remoteHostConfigured: Boolean(req.sessionConfig?.hostUrl),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao consultar o grafo.' });
    }
  });

  app.get('/api/code-graph/preview', async (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    try {
      const limit = optionalClampedInt(req.query.limit, 140, 30, 180);
      res.json(await getCodeGraphPreview(limit));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao carregar a visualização do grafo.' });
    }
  });

  app.post('/api/code-graph/query', async (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    try {
      const question = requireNonEmptyString(req.body?.question, 'Pergunta', 600);
      res.json(await queryCodeGraph(question));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha na consulta arquitetural.' });
    }
  });

  app.post('/api/code-graph/impact', async (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    try {
      const target = requireNonEmptyString(req.body?.target, 'Símbolo ou arquivo', 300);
      res.json(await findCodeGraphImpact(target));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha na análise de impacto.' });
    }
  });

  app.get('/api/code-graph/cycles', async (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    try {
      res.json(await findCodeGraphCycles());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha na análise de ciclos.' });
    }
  });

  app.get('/api/code-graph/intel', (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    try {
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      res.json(getCodeIntelSummary(refresh));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao indexar símbolos.' });
    }
  });

  app.post('/api/code-graph/symbols', (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    try {
      const query = requireNonEmptyString(req.body?.query, 'Busca de símbolo', 160);
      const limit = optionalClampedInt(req.body?.limit, 20, 1, 60);
      res.json(searchCodeSymbols(query, limit));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao buscar símbolos.' });
    }
  });

  app.post('/api/code-graph/references', (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    try {
      const symbol = requireNonEmptyString(req.body?.symbol, 'Símbolo', 120);
      const limit = optionalClampedInt(req.body?.limit, 25, 1, 60);
      res.json(findSymbolReferences(symbol, limit));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao buscar referências.' });
    }
  });
}
