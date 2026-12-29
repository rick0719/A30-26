/**
 * A30 SkillOverlay (Sidecar Optimization Storage)
 * Salva melhorias/otimizacoes de prompt, temperatura e heuristicas de cada skill
 * em um arquivo sidecar separado sem sobrescrever a definicao original da skill.
 */
import fs from 'fs';
import path from 'path';
import { eventBus } from './eventBus.ts';

export interface SkillOverlayRecord {
  skillId: string;
  systemPromptPatch: string;
  notes: string;
  scoreBefore?: number;
  scoreAfter?: number;
  version: number;
  enabled: boolean;
  updatedAt: number;
}

const OVERLAY_FILE = path.resolve(process.cwd(), '.a30_skill_overlays.json');

class SkillOverlayStore {
  private map = new Map<string, SkillOverlayRecord>();

  constructor() {
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(OVERLAY_FILE)) {
        const raw = JSON.parse(fs.readFileSync(OVERLAY_FILE, 'utf-8'));
        if (raw && typeof raw === 'object') {
          for (const [k, v] of Object.entries(raw)) {
            this.map.set(k, v as SkillOverlayRecord);
          }
        }
      }
    } catch {
      this.map.clear();
    }
  }

  private save(): void {
    try {
      const obj: Record<string, SkillOverlayRecord> = {};
      for (const [k, v] of this.map.entries()) obj[k] = v;
      fs.writeFileSync(OVERLAY_FILE, JSON.stringify(obj, null, 2), 'utf-8');
    } catch {
      // ignore
    }
  }

  list(): SkillOverlayRecord[] {
    return Array.from(this.map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(skillId: string): SkillOverlayRecord | null {
    return this.map.get(skillId) || null;
  }

  upsert(input: {
    skillId: string;
    systemPromptPatch: string;
    notes?: string;
    scoreBefore?: number;
    scoreAfter?: number;
    enabled?: boolean;
  }): SkillOverlayRecord {
    const existing = this.map.get(input.skillId);
    const rec: SkillOverlayRecord = {
      skillId: input.skillId,
      systemPromptPatch: input.systemPromptPatch,
      notes: input.notes ?? existing?.notes ?? '',
      scoreBefore: input.scoreBefore ?? existing?.scoreBefore,
      scoreAfter: input.scoreAfter ?? existing?.scoreAfter,
      version: (existing?.version ?? 0) + 1,
      enabled: input.enabled ?? existing?.enabled ?? true,
      updatedAt: Date.now(),
    };
    this.map.set(rec.skillId, rec);
    this.save();
    eventBus.emit('skill.overlay.updated', 'skillOverlay', rec);
    return rec;
  }

  remove(skillId: string): boolean {
    const ok = this.map.delete(skillId);
    if (ok) this.save();
    return ok;
  }
}

export const skillOverlayStore = new SkillOverlayStore();
