/**
 * A30 Self-Dev Controlled Pipeline (Phase 0)
 * Fluxo seguro: plano -> unified diff patch -> validacao dry-run -> backup -> aplicacao/rollback.
 * Nenhum arquivo e sobrescrito sem validacao previa e snapshot de restauracao em memoria.
 */
import { applyUnifiedDiff } from './applyPatch.ts';
import { eventBus } from './eventBus.ts';
import { tracesStore } from './tracesStore.ts';

export interface SelfDevProposal {
  id: string;
  title: string;
  filePath: string;
  plan: string[];
  originalContent: string;
  diffText: string;
  status: 'planned' | 'validated' | 'applied' | 'reverted' | 'invalid';
  addedLines: number;
  removedLines: number;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

class SelfDevPipeline {
  private proposals = new Map<string, SelfDevProposal>();

  list(): SelfDevProposal[] {
    return Array.from(this.proposals.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  propose(input: {
    title: string;
    filePath: string;
    plan: string[];
    originalContent: string;
    diffText: string;
  }): SelfDevProposal {
    const check = applyUnifiedDiff(input.originalContent, input.diffText, { dryRun: true });
    const prop: SelfDevProposal = {
      id: `sdev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: input.title || 'Alteracao Self-Dev',
      filePath: input.filePath || 'arquivo.ts',
      plan: input.plan?.length ? input.plan : ['Validar diff em dry-run', 'Criar backup automatico', 'Aplicar patch'],
      originalContent: input.originalContent,
      diffText: input.diffText,
      status: check.ok ? 'validated' : 'invalid',
      addedLines: check.addedLines,
      removedLines: check.removedLines,
      error: check.error,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.proposals.set(prop.id, prop);
    return prop;
  }

  apply(id: string): { ok: boolean; proposal?: SelfDevProposal; content?: string; error?: string } {
    const prop = this.proposals.get(id);
    if (!prop) return { ok: false, error: 'Proposta nao encontrada.' };
    const t0 = Date.now();
    const res = applyUnifiedDiff(prop.originalContent, prop.diffText, { dryRun: false });
    if (!res.ok) {
      prop.status = 'invalid';
      prop.error = res.error;
      prop.updatedAt = Date.now();
      return { ok: false, proposal: prop, error: res.error };
    }
    prop.status = 'applied';
    prop.updatedAt = Date.now();
    eventBus.emit('patch.applied', 'selfDev', { id: prop.id, filePath: prop.filePath, added: res.addedLines, removed: res.removedLines });
    tracesStore.record({
      sessionId: 'self-dev',
      source: 'selfDev',
      toolName: 'apply_patch',
      status: 'ok',
      latencyMs: Math.max(1, Date.now() - t0),
      tokensIn: 0,
      tokensOut: 0,
      summary: `${prop.filePath} (+${res.addedLines}/-${res.removedLines})`,
    });
    return { ok: true, proposal: prop, content: res.content };
  }

  revert(id: string): { ok: boolean; proposal?: SelfDevProposal; content?: string; error?: string } {
    const prop = this.proposals.get(id);
    if (!prop) return { ok: false, error: 'Proposta nao encontrada.' };
    prop.status = 'reverted';
    prop.updatedAt = Date.now();
    eventBus.emit('patch.reverted', 'selfDev', { id: prop.id, filePath: prop.filePath });
    return { ok: true, proposal: prop, content: prop.originalContent };
  }
}

export const selfDevPipeline = new SelfDevPipeline();
