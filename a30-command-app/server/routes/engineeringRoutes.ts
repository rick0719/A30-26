/**
 * Read-only engineering intelligence routes (Superpowers, Karpathy discipline, ECC audit).
 * All endpoints require an authenticated session and never execute shell commands.
 */
import type { Express, Response } from 'express';
import { getA30ECCStatus, runA30AgentSecurityAudit } from '../modules/eccEngineering.ts';
import {
  getEngineeringMethodologyStatus,
  getKarpathyPrinciples,
} from '../modules/superpowersMethodology.ts';
import type { SessionScopedRequest } from './codeGraphRoutes.ts';

export function registerEngineeringRoutes(app: Express): void {
  const requireSession = (req: SessionScopedRequest, res: Response): boolean => {
    if (req.sessionConfig?.id) return true;
    res.status(401).json({ error: 'Sessão não autenticada.' });
    return false;
  };

  app.get('/api/engineering/status', (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    res.json({
      ok: true,
      methodology: getEngineeringMethodologyStatus(),
      discipline: getKarpathyPrinciples(),
      ecc: getA30ECCStatus(),
    });
  });

  app.get('/api/engineering/karpathy', (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    res.json(getKarpathyPrinciples());
  });

  app.get('/api/engineering/audit', (req: SessionScopedRequest, res: Response) => {
    if (!requireSession(req, res)) return;
    res.json(runA30AgentSecurityAudit());
  });
}
