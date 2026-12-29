import { useCallback, useEffect, useRef, useState } from 'react';
import { getWsUrl } from './api';
import type {
  A30InteractionLogEntry,
  A30ProjectMemory,
  A30Skill,
  BrowserFrame,
  DashboardMemoryState,
  FileBackupSnapshot,
  HostTelemetry,
  NvidiaCacheStats,
  RealtimeBridgeStatus,
  ScheduledTaskRecord,
  SchedulerAlertEvent,
  Signal9AlertEvent,
  UnifiedMemorySnapshot,
  WhatsAppRealtimeEvent,
} from '../types/a30';

export interface RealtimeJobUpdate {
  eventType?: 'job_new' | 'job_log' | 'job_update' | 'job_done';
  job_id: string;
  comando?: string;
  tipo?: 'normal' | 'root';
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  chunk?: string;
  saida?: string;
  exit_code?: number;
  duracao?: number;
  created_at?: number;
  finished_at?: number;
}

interface UseA30RealtimeOptions {
  enabled: boolean;
  sessionToken: string;
  onTelemetry: (tel: HostTelemetry) => void;
  onBrowserFrame: (frame: BrowserFrame) => void;
  onBrowserError?: (error: string) => void;
  onProjectMemory: (memory: A30ProjectMemory) => void;
  onSkillsUpdated: (skills?: A30Skill[]) => void;
  onJobUpdate?: (job: RealtimeJobUpdate) => void;
  onAiLogsUpdated?: (logs: A30InteractionLogEntry[]) => void;
  onAiCacheUpdated?: (stats: NvidiaCacheStats) => void;
  onDashboardMemory?: (memory: DashboardMemoryState) => void;
  onUnifiedMemory?: (snapshot: UnifiedMemorySnapshot) => void;
  onSignal9Alert?: (alert: Signal9AlertEvent) => void;
  onWhatsAppRealtime?: (event: WhatsAppRealtimeEvent) => void;
  onSchedulerUpdated?: (tasks: ScheduledTaskRecord[], alert?: SchedulerAlertEvent) => void;
  onFileBackupsUpdated?: (backups: FileBackupSnapshot[]) => void;
  onNeedSessionRefresh?: () => Promise<void> | void;
}

export function useA30Realtime({
  enabled,
  sessionToken,
  onTelemetry,
  onBrowserFrame,
  onBrowserError,
  onProjectMemory,
  onSkillsUpdated,
  onJobUpdate,
  onAiLogsUpdated,
  onAiCacheUpdated,
  onDashboardMemory,
  onUnifiedMemory,
  onSignal9Alert,
  onWhatsAppRealtime,
  onSchedulerUpdated,
  onFileBackupsUpdated,
  onNeedSessionRefresh,
}: UseA30RealtimeOptions) {
  const [bridgeStatus, setBridgeStatus] = useState<RealtimeBridgeStatus>({
    clientWsConnected: false,
    hostWsConnected: false,
    hostEngine: 'offline',
    streamingBrowser: false,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const handshakeTimerRef = useRef<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const attemptsRef = useRef(0);
  const fastFailuresRef = useRef(0);

  const callbacksRef = useRef({
    onTelemetry,
    onBrowserFrame,
    onBrowserError,
    onProjectMemory,
    onSkillsUpdated,
    onJobUpdate,
    onAiLogsUpdated,
    onAiCacheUpdated,
    onDashboardMemory,
    onUnifiedMemory,
    onSignal9Alert,
    onWhatsAppRealtime,
    onSchedulerUpdated,
    onFileBackupsUpdated,
    onNeedSessionRefresh,
  });
  callbacksRef.current = {
    onTelemetry,
    onBrowserFrame,
    onBrowserError,
    onProjectMemory,
    onSkillsUpdated,
    onJobUpdate,
    onAiLogsUpdated,
    onAiCacheUpdated,
    onDashboardMemory,
    onUnifiedMemory,
    onSignal9Alert,
    onWhatsAppRealtime,
    onSchedulerUpdated,
    onFileBackupsUpdated,
    onNeedSessionRefresh,
  };

  useEffect(() => {
    if (!enabled || !sessionToken) {
      setBridgeStatus({
        clientWsConnected: false,
        hostWsConnected: false,
        hostEngine: 'offline',
        streamingBrowser: false,
      });
      return;
    }
    let disposed = false;
    attemptsRef.current = 0;
    fastFailuresRef.current = 0;

    const cleanupTimers = () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (pingTimerRef.current !== null) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (handshakeTimerRef.current !== null) {
        window.clearTimeout(handshakeTimerRef.current);
        handshakeTimerRef.current = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      const current = wsRef.current;
      if (
        current &&
        (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }
      const wsUrl = getWsUrl();
      if (!wsUrl) return;

      const startedAt = Date.now();
      let opened = false;

      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        handshakeTimerRef.current = window.setTimeout(() => {
          if (wsRef.current === ws && ws.readyState === WebSocket.CONNECTING) {
            try {
              ws.close();
            } catch {
              // ignore
            }
          }
        }, 10000);

        ws.onopen = () => {
          opened = true;
          attemptsRef.current = 0;
          fastFailuresRef.current = 0;
          lastActivityRef.current = Date.now();
          setBridgeStatus((prev) => ({ ...prev, clientWsConnected: true }));
          cleanupTimers();
          pingTimerRef.current = window.setInterval(() => {
            if (wsRef.current !== ws) return;
            if (ws.readyState === WebSocket.OPEN) {
              if (Date.now() - lastActivityRef.current > 36000) {
                try {
                  ws.close();
                } catch {
                  // ignore
                }
                return;
              }
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          }, 15000);
        };

        ws.onmessage = (ev) => {
          lastActivityRef.current = Date.now();
          try {
            const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
            const mtype = String(msg.type || '');
            if (mtype === 'pong') return;

            if (mtype === 'init' || mtype === 'sync') {
              if (msg.bridgeStatus && typeof msg.bridgeStatus === 'object') {
                setBridgeStatus({
                  ...(msg.bridgeStatus as RealtimeBridgeStatus),
                  clientWsConnected: true,
                });
              }
              if (msg.telemetry && typeof msg.telemetry === 'object') {
                callbacksRef.current.onTelemetry(msg.telemetry as HostTelemetry);
              }
              if (msg.browserFrame && typeof msg.browserFrame === 'object') {
                callbacksRef.current.onBrowserFrame(msg.browserFrame as BrowserFrame);
              }
              if (msg.projectMemory && typeof msg.projectMemory === 'object') {
                callbacksRef.current.onProjectMemory(msg.projectMemory as A30ProjectMemory);
              }
              if (Array.isArray(msg.skills)) {
                callbacksRef.current.onSkillsUpdated(msg.skills as A30Skill[]);
              }
              if (Array.isArray(msg.aiLogs)) {
                callbacksRef.current.onAiLogsUpdated?.(msg.aiLogs as A30InteractionLogEntry[]);
              }
              if (msg.cacheStats && typeof msg.cacheStats === 'object') {
                callbacksRef.current.onAiCacheUpdated?.(msg.cacheStats as NvidiaCacheStats);
              }
              if (msg.dashboardMemory && typeof msg.dashboardMemory === 'object') {
                callbacksRef.current.onDashboardMemory?.(msg.dashboardMemory as DashboardMemoryState);
              }
              if (msg.unifiedMemory && typeof msg.unifiedMemory === 'object') {
                callbacksRef.current.onUnifiedMemory?.(msg.unifiedMemory as UnifiedMemorySnapshot);
              }
              if (Array.isArray(msg.scheduledTasks)) {
                callbacksRef.current.onSchedulerUpdated?.(msg.scheduledTasks as ScheduledTaskRecord[]);
              }
              if (Array.isArray(msg.fileBackups)) {
                callbacksRef.current.onFileBackupsUpdated?.(msg.fileBackups as FileBackupSnapshot[]);
              }
            } else if (mtype === 'bridge_status' && msg.status && typeof msg.status === 'object') {
              setBridgeStatus({
                ...(msg.status as RealtimeBridgeStatus),
                clientWsConnected: true,
              });
            } else if (mtype === 'telemetry' && msg.telemetria && typeof msg.telemetria === 'object') {
              callbacksRef.current.onTelemetry(msg.telemetria as HostTelemetry);
            } else if (mtype === 'browser_frame' && msg.frame && typeof msg.frame === 'object') {
              callbacksRef.current.onBrowserFrame(msg.frame as BrowserFrame);
            } else if (mtype === 'browser_error') {
              callbacksRef.current.onBrowserError?.(String(msg.error || 'Erro no navegador'));
            } else if (mtype === 'project_memory' && msg.memory && typeof msg.memory === 'object') {
              callbacksRef.current.onProjectMemory(msg.memory as A30ProjectMemory);
            } else if (mtype === 'dashboard_memory' && msg.memory && typeof msg.memory === 'object') {
              callbacksRef.current.onDashboardMemory?.(msg.memory as DashboardMemoryState);
            } else if (mtype === 'unified_memory_updated' && msg.snapshot && typeof msg.snapshot === 'object') {
              callbacksRef.current.onUnifiedMemory?.(msg.snapshot as UnifiedMemorySnapshot);
            } else if (mtype === 'scheduler_updated' && Array.isArray(msg.tasks)) {
              callbacksRef.current.onSchedulerUpdated?.(
                msg.tasks as ScheduledTaskRecord[],
                msg.alert && typeof msg.alert === 'object'
                  ? (msg.alert as SchedulerAlertEvent)
                  : undefined
              );
            } else if (mtype === 'skill_updated') {
              callbacksRef.current.onSkillsUpdated(
                Array.isArray(msg.skills) ? (msg.skills as A30Skill[]) : undefined
              );
            } else if (mtype === 'ai_log_added' && Array.isArray(msg.logs)) {
              callbacksRef.current.onAiLogsUpdated?.(msg.logs as A30InteractionLogEntry[]);
            } else if (mtype === 'ai_cache_updated' && msg.stats && typeof msg.stats === 'object') {
              callbacksRef.current.onAiCacheUpdated?.(msg.stats as NvidiaCacheStats);
            } else if (mtype === 'signal9_alert') {
              callbacksRef.current.onSignal9Alert?.(msg as unknown as Signal9AlertEvent);
            } else if (mtype === 'whatsapp_realtime' && msg.event && typeof msg.event === 'object') {
              callbacksRef.current.onWhatsAppRealtime?.(msg.event as WhatsAppRealtimeEvent);
            } else if (
              (mtype === 'job_new' ||
                mtype === 'job_log' ||
                mtype === 'job_update' ||
                mtype === 'job_done') &&
              msg.job_id
            ) {
              callbacksRef.current.onJobUpdate?.({
                eventType: mtype as RealtimeJobUpdate['eventType'],
                job_id: String(msg.job_id),
                comando: typeof msg.comando === 'string' ? msg.comando : undefined,
                tipo: msg.tipo === 'root' ? 'root' : msg.tipo === 'normal' ? 'normal' : undefined,
                status: (typeof msg.status === 'string'
                  ? msg.status
                  : mtype === 'job_new'
                    ? 'PENDING'
                    : 'RUNNING') as RealtimeJobUpdate['status'],
                chunk: typeof msg.chunk === 'string' ? msg.chunk : undefined,
                saida: typeof msg.saida === 'string' ? msg.saida : undefined,
                exit_code: typeof msg.exit_code === 'number' ? msg.exit_code : undefined,
                duracao: typeof msg.duracao === 'number' ? msg.duracao : undefined,
                created_at: typeof msg.created_at === 'number' ? msg.created_at : undefined,
                finished_at: typeof msg.finished_at === 'number' ? msg.finished_at : undefined,
              });
            }
          } catch {
            // ignore malformed websocket packet
          }
        };

        ws.onclose = () => {
          cleanupTimers();
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          setBridgeStatus((prev) => ({
            ...prev,
            clientWsConnected: false,
          }));
          if (!disposed) {
            if (!opened && Date.now() - startedAt < 2500) {
              fastFailuresRef.current += 1;
              if (fastFailuresRef.current === 2) {
                void Promise.resolve(callbacksRef.current.onNeedSessionRefresh?.());
              }
            }
            const delay = Math.min(10000, 1200 * Math.pow(1.4, attemptsRef.current));
            attemptsRef.current += 1;
            reconnectTimerRef.current = window.setTimeout(connect, delay);
          }
        };

        ws.onerror = () => {
          // handled in onclose
        };
      } catch {
        // retry scheduled via backoff if needed
      }
    };

    const handleWakeOrOnline = () => {
      if (disposed) return;
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        attemptsRef.current = 0;
        cleanupTimers();
        connect();
      } else if (ws.readyState === WebSocket.OPEN) {
        if (Date.now() - lastActivityRef.current > 25000) {
          try {
            ws.send(JSON.stringify({ type: 'ping' }));
          } catch {
            try {
              ws.close();
            } catch {
              // ignore
            }
          }
        }
      }
    };

    document.addEventListener('visibilitychange', handleWakeOrOnline);
    window.addEventListener('online', handleWakeOrOnline);

    connect();

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleWakeOrOnline);
      window.removeEventListener('online', handleWakeOrOnline);
      cleanupTimers();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [enabled, sessionToken]);

  const sendWs = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const sendBrowserActionWs = useCallback(
    (payload: Record<string, unknown>): boolean => {
      return sendWs({ type: 'browser_action', payload });
    },
    [sendWs]
  );

  const setBrowserStreamWs = useCallback(
    (
      active: boolean,
      url?: string,
      profile?: { profileId?: string; profileMode?: 'isolated' | 'shared' }
    ): boolean => {
      return sendWs({
        type: 'browser_stream',
        active,
        ...(url ? { url } : {}),
        ...(profile?.profileId ? { profileId: profile.profileId } : {}),
        ...(profile?.profileMode ? { profileMode: profile.profileMode } : {}),
      });
    },
    [sendWs]
  );

  return {
    bridgeStatus,
    sendWs,
    sendBrowserActionWs,
    setBrowserStreamWs,
  };
}
