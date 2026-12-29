/**
 * A30 Agent Loop Guard
 * Detecta e interrompe loops degenerados de chamadas repetidas de ferramentas
 * (mesma tool + mesmos argumentos) antes de desperdiçar tokens ou travar o PC.
 */
import crypto from 'crypto';
import { eventBus } from './eventBus.ts';

export interface LoopGuardConfig {
  windowSize: number;
  warnThreshold: number;
  blockThreshold: number;
}

export interface LoopCheckResult {
  allowed: boolean;
  level: 'ok' | 'warning' | 'blocked';
  repeatCount: number;
  signature: string;
  message?: string;
}

interface CallRecord {
  signature: string;
  toolName: string;
  timestamp: number;
}

const DEFAULT_CONFIG: LoopGuardConfig = {
  windowSize: 20,
  warnThreshold: 3,
  blockThreshold: 5,
};

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(rec[k])}`).join(',')}}`;
}

export class LoopGuard {
  private sessions = new Map<string, CallRecord[]>();
  private config: LoopGuardConfig;
  private blockedCount = 0;
  private warnedCount = 0;

  constructor(config?: Partial<LoopGuardConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  getConfig(): LoopGuardConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<LoopGuardConfig>): LoopGuardConfig {
    if (patch.windowSize && patch.windowSize >= 4 && patch.windowSize <= 100) {
      this.config.windowSize = Math.floor(patch.windowSize);
    }
    if (patch.warnThreshold && patch.warnThreshold >= 2) {
      this.config.warnThreshold = Math.floor(patch.warnThreshold);
    }
    if (patch.blockThreshold && patch.blockThreshold > this.config.warnThreshold) {
      this.config.blockThreshold = Math.floor(patch.blockThreshold);
    }
    return this.getConfig();
  }

  checkAndRecord(sessionId: string, toolName: string, args: unknown): LoopCheckResult {
    const key = sessionId || 'default';
    const raw = `${toolName}::${stableStringify(args)}`;
    const signature = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 12);

    const list = this.sessions.get(key) || [];
    list.push({ signature, toolName, timestamp: Date.now() });
    if (list.length > this.config.windowSize) {
      list.splice(0, list.length - this.config.windowSize);
    }
    this.sessions.set(key, list);

    const repeatCount = list.filter((item) => item.signature === signature).length;

    if (repeatCount >= this.config.blockThreshold) {
      this.blockedCount += 1;
      const message = `Loop Guard bloqueou "${toolName}" apos ${repeatCount} chamadas identicas consecutivas.`;
      eventBus.emit('loop.blocked', 'loopGuard', { sessionId: key, toolName, repeatCount, signature });
      return { allowed: false, level: 'blocked', repeatCount, signature, message };
    }

    if (repeatCount >= this.config.warnThreshold) {
      this.warnedCount += 1;
      const message = `Aviso: "${toolName}" ja foi chamada ${repeatCount}x com os mesmos parametros.`;
      eventBus.emit('loop.warning', 'loopGuard', { sessionId: key, toolName, repeatCount, signature });
      return { allowed: true, level: 'warning', repeatCount, signature, message };
    }

    return { allowed: true, level: 'ok', repeatCount, signature };
  }

  resetSession(sessionId?: string): void {
    if (sessionId) {
      this.sessions.delete(sessionId);
    } else {
      this.sessions.clear();
    }
  }

  getStats() {
    return {
      config: this.getConfig(),
      activeSessions: this.sessions.size,
      warnedCount: this.warnedCount,
      blockedCount: this.blockedCount,
    };
  }
}

export const loopGuard = new LoopGuard();
