/**
 * A30 Internal Pub/Sub Event Bus
 * Desacopla modulos (Host, Pilot, Traces, Scheduler, Workflows, Connectors, Self-Dev).
 */

export type A30EventTopic =
  | 'trace.recorded'
  | 'loop.warning'
  | 'loop.blocked'
  | 'pilot.started'
  | 'pilot.stopped'
  | 'pilot.killswitch'
  | 'patch.applied'
  | 'patch.reverted'
  | 'workflow.started'
  | 'workflow.step'
  | 'workflow.awaiting_approval'
  | 'workflow.approved'
  | 'workflow.rejected'
  | 'workflow.completed'
  | 'mcp.called'
  | 'a2a.called'
  | 'digest.generated'
  | 'research.completed'
  | 'cost.recorded'
  | 'budget.updated'
  | 'skill.overlay.updated'
  | 'connector.extra.action'
  | 'system.custom';

export interface A30BusEvent<T = unknown> {
  id: string;
  topic: A30EventTopic;
  source: string;
  payload: T;
  timestamp: number;
}

type Handler<T = unknown> = (event: A30BusEvent<T>) => void;

class A30EventBus {
  private listeners = new Map<string, Set<Handler>>();
  private history: A30BusEvent[] = [];
  private maxHistory = 200;

  on<T = unknown>(topic: A30EventTopic | '*', handler: Handler<T>): () => void {
    const key = String(topic);
    if (!this.listeners.has(key)) {
      this.listeners.set(key, new Set());
    }
    this.listeners.get(key)!.add(handler as Handler);
    return () => {
      this.listeners.get(key)?.delete(handler as Handler);
    };
  }

  emit<T = unknown>(topic: A30EventTopic, source: string, payload: T): A30BusEvent<T> {
    const evt: A30BusEvent<T> = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      topic,
      source,
      payload,
      timestamp: Date.now(),
    };
    this.history.unshift(evt);
    if (this.history.length > this.maxHistory) {
      this.history.length = this.maxHistory;
    }
    const exact = this.listeners.get(topic);
    if (exact) {
      for (const fn of exact) {
        try {
          fn(evt);
        } catch {
          // isolate subscriber errors
        }
      }
    }
    const wild = this.listeners.get('*');
    if (wild) {
      for (const fn of wild) {
        try {
          fn(evt);
        } catch {
          // isolate subscriber errors
        }
      }
    }
    return evt;
  }

  getRecent(limit = 50, topic?: A30EventTopic): A30BusEvent[] {
    const filtered = topic ? this.history.filter((e) => e.topic === topic) : this.history;
    return filtered.slice(0, Math.max(1, Math.min(200, limit)));
  }

  clear(): void {
    this.history = [];
  }
}

export const eventBus = new A30EventBus();
