import { getGmailAccessToken } from './gmailAuth';

export interface SymbiosisAlert {
  id: string;
  severity: 'info' | 'warn' | 'critical';
  source: string;
  title: string;
  detail: string;
  suggestedPrompt: string;
  timestamp: number;
  acknowledged: boolean;
}

export function emitSymbiosisPulse(input: {
  type: 'tab' | 'action' | 'error' | 'api_error' | 'info' | 'connector';
  tab?: string;
  message: string;
}): void {
  try {
    void fetch('/api/symbiosis/pulse', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }).catch(() => {
      // silent best-effort telemetry
    });
  } catch {
    // ignore
  }
}

export async function fetchSymbiosisAlerts(): Promise<SymbiosisAlert[]> {
  try {
    const token = getGmailAccessToken();
    const resp = await fetch('/api/symbiosis/alerts', {
      credentials: 'include',
      headers: token ? { 'X-Gmail-Access-Token': token } : undefined,
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data?.alerts) ? (data.alerts as SymbiosisAlert[]) : [];
  } catch {
    return [];
  }
}

export async function ackSymbiosisAlert(id: string): Promise<void> {
  try {
    await fetch(`/api/symbiosis/alerts/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
      credentials: 'include',
    });
  } catch {
    // ignore
  }
}

export async function ackAllSymbiosisAlerts(): Promise<void> {
  try {
    await fetch('/api/symbiosis/alerts/ack-all', {
      method: 'POST',
      credentials: 'include',
    });
  } catch {
    // ignore
  }
}
