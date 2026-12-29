export type HostErrorCategory =
  | 'permission'
  | 'missing_dependency'
  | 'timeout'
  | 'http_500_runtime'
  | 'http_500_unknown'
  | 'connection'
  | 'syntax_or_startup'
  | 'signal9_oom_phantom'
  | 'ok';

export type HostErrorSeverity = 'critical' | 'warning' | 'info';

export interface ParsedHostLogLine {
  lineNumber: number;
  timestamp?: string;
  level: 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL' | 'TRACEBACK' | 'UNKNOWN';
  message: string;
  raw: string;
}

export interface HostHttp500Classification {
  category: HostErrorCategory;
  label: string;
  detail: string;
  action: string;
}

export interface HostLogDiagnosisFinding {
  id: string;
  category: HostErrorCategory;
  severity: HostErrorSeverity;
  title: string;
  summary: string;
  evidence: string[];
  suggestedFix: string;
  occurrences: number;
}

export interface HostLogDiagnosisReport {
  healthy: boolean;
  detectedVersion?: string;
  totalLines: number;
  errorCount: number;
  warningCount: number;
  primaryCategory: HostErrorCategory;
  http500Classification?: HostHttp500Classification;
  findings: HostLogDiagnosisFinding[];
  recentEntries: ParsedHostLogLine[];
  summaryText: string;
}

const LOG_LINE_RE =
  /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?)\s*-\s*\[?(INFO|WARNING|WARN|ERROR|CRITICAL|DEBUG)\]?\s*-\s*(.*)$/i;
const UVICORN_LOG_RE = /^(INFO|WARNING|ERROR|CRITICAL):\s+(.*)$/i;
const VERSION_RE = /A30\s+v(\d+\.\d+(?:\.\d+)?)/i;

export function parseHostLogLines(rawLog: string): ParsedHostLogLine[] {
  const lines = String(rawLog || '').split(/\r?\n/);
  const parsed: ParsedHostLogLine[] = [];
  let inTraceback = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw || !raw.trim()) continue;
    const trimmed = raw.trimEnd();

    const mStd = LOG_LINE_RE.exec(trimmed);
    if (mStd) {
      inTraceback = false;
      const lvlRaw = mStd[2].toUpperCase();
      const level: ParsedHostLogLine['level'] =
        lvlRaw === 'WARN'
          ? 'WARNING'
          : lvlRaw === 'INFO' || lvlRaw === 'WARNING' || lvlRaw === 'ERROR' || lvlRaw === 'CRITICAL'
            ? (lvlRaw as ParsedHostLogLine['level'])
            : 'UNKNOWN';
      parsed.push({
        lineNumber: i + 1,
        timestamp: mStd[1],
        level,
        message: mStd[3].trim(),
        raw: trimmed,
      });
      continue;
    }

    const mUvi = UVICORN_LOG_RE.exec(trimmed);
    if (mUvi) {
      inTraceback = false;
      const lvl = mUvi[1].toUpperCase() as ParsedHostLogLine['level'];
      parsed.push({
        lineNumber: i + 1,
        level: lvl,
        message: mUvi[2].trim(),
        raw: trimmed,
      });
      continue;
    }

    if (/^Traceback \(most recent call last\):/i.test(trimmed)) {
      inTraceback = true;
      parsed.push({
        lineNumber: i + 1,
        level: 'TRACEBACK',
        message: trimmed,
        raw: trimmed,
      });
      continue;
    }

    if (inTraceback || /^\s+(File "|raise |during handling)/i.test(raw)) {
      const isFinalException =
        /^[A-Za-z_][A-Za-z0-9_]*(?:Error|Exception):/.test(trimmed);
      if (isFinalException) {
        inTraceback = false;
      }
      parsed.push({
        lineNumber: i + 1,
        level: isFinalException ? 'ERROR' : 'TRACEBACK',
        message: trimmed.trim(),
        raw: trimmed,
      });
      continue;
    }

    const level: ParsedHostLogLine['level'] =
      /\b(ERROR|CRITICAL|FATAL|Exception|Traceback)\b/i.test(trimmed)
        ? 'ERROR'
        : /\b(WARNING|WARN|AVISO)\b/i.test(trimmed)
          ? 'WARNING'
          : 'UNKNOWN';

    parsed.push({
      lineNumber: i + 1,
      level,
      message: trimmed.trim(),
      raw: trimmed,
    });
  }

  return parsed;
}

interface PatternSpec {
  id: string;
  category: HostErrorCategory;
  severity: HostErrorSeverity;
  title: string;
  summary: string;
  suggestedFix: string;
  regex: RegExp;
}

const SPECIFIC_PATTERNS: PatternSpec[] = [
  {
    id: 'perm-denied',
    category: 'permission',
    severity: 'critical',
    title: 'Erro de Permissão / Root (su)',
    summary:
      'O servidor encontrou bloqueio de permissão de sistema, arquivo somente leitura ou ausência de root (su).',
    suggestedFix:
      'Para pastas do Termux, use caminhos em ~/agente_a30 (sem precisar de root). Para ações Android/chroot, conceda acesso ao Termux no Magisk/KernelSU ou rode termux-setup-storage.',
    regex:
      /PermissionError|EACCES|Operation not permitted|Permission denied|sem_root|Binario 'su'.*nao disponivel|su: not found|Read-only file system/i,
  },
  {
    id: 'dep-missing-shell',
    category: 'missing_dependency',
    severity: 'critical',
    title: 'Shell /bin/sh Ausente no Termux',
    summary:
      'Uma versão antiga do servidor tentou executar /bin/sh (inexistente no Android/Termux) em vez de $PREFIX/bin/bash ou /system/bin/sh.',
    suggestedFix:
      'Atualize o hospedeiro para a versão mais recente na aba Hospedeiro ("Enviar para o Hospedeiro") e reinicie com bash ~/start_a30.sh.',
    regex: /No such file or directory:\s*['"]?\/bin\/sh['"]?|erro_spawn/i,
  },
  {
    id: 'dep-missing-python-or-bin',
    category: 'missing_dependency',
    severity: 'critical',
    title: 'Dependência ou Binário Ausente',
    summary:
      'Falta um módulo Python (pip), pacote Node ou binário do Termux (chromium, chromedriver, tor, sqlite3, etc.).',
    suggestedFix:
      'Instale as dependências no Termux: pkg install python x11-repo cloudflared && pkg install chromium && pip install fastapi uvicorn websockets pydantic requests beautifulsoup4 selenium pillow.',
    regex:
      /ModuleNotFoundError|ImportError|No module named|command not found|not recognized as|Chromium\/ChromeDriver ausentes|FileNotFoundError|ENOENT|NPM_INSTALL_FAILED/i,
  },
  {
    id: 'timeout-exec-or-ws',
    category: 'timeout',
    severity: 'warning',
    title: 'Timeout de Execução ou Queda de Keep-Alive',
    summary:
      'Um comando, chamada de rede ou ping WebSocket expirou por latência alta, Android Doze (tela apagada) ou bloqueio da fila.',
    suggestedFix:
      'Use o start_a30.sh atualizado (que ativa termux-wake-lock e keepalive de 65s), execute comandos longos em modo assíncrono (/executar_async) e desative a otimização de bateria para o Termux.',
    regex:
      /TimeoutError|asyncio\.TimeoutError|\[TIMEOUT|timed out|keepalive ping timeout|1011\b|Gateway Timeout|504\b|AbortError/i,
  },
  {
    id: 'conn-drop-or-port',
    category: 'connection',
    severity: 'warning',
    title: 'Instabilidade de Rede, Túnel ou Porta Ocupada',
    summary:
      'O WebSocket, banco SQLite ou porta TCP 8000 sofreu desconexão ou disputa entre duas instâncias do servidor.',
    suggestedFix:
      'Encerre processos antigos antes de subir (bash ~/start_a30.sh atualizado faz isso automaticamente) e verifique se o cloudflared tunnel permanece ativo sem suspensão do Android.',
    regex:
      /Address already in use|EADDRINUSE|ECONNRESET|ConnectionClosed|WebSocketDisconnect|socket hang up|database is locked|502\s+Bad Gateway|503\s+Service Unavailable/i,
  },
  {
    id: 'http-500-runtime',
    category: 'http_500_runtime',
    severity: 'critical',
    title: 'Falha Interna HTTP 500 (Runtime / Middleware)',
    summary:
      'Exceção interna no servidor Python (como RuntimeError: No response returned ou CancelledError não capturado).',
    suggestedFix:
      'Atualize ~/servidor_a30_v27.py e ~/start_a30.sh para a versão mais recente (v27.3+) e reinicie com bash ~/start_a30.sh.',
    regex:
      /RuntimeError\)?:\s*No response returned|Excecao nao tratada em|CancelledError|Internal Server Error|HTTP 500|Traceback \(most recent call last\)/i,
  },
  {
    id: 'syntax-startup',
    category: 'syntax_or_startup',
    severity: 'critical',
    title: 'Erro de Sintaxe ou Inicialização',
    summary:
      'O script Python falhou ao compilar ou iniciar no Uvicorn.',
    suggestedFix:
      'Reenvie os arquivos pela aba Hospedeiro ou valide no Termux com: python3 -m py_compile ~/servidor_a30_v27.py.',
    regex: /SyntaxError|IndentationError|py_compile.*FALHOU|Servidor nao encontrado/i,
  },
  {
    id: 'signal9-oom-phantom',
    category: 'signal9_oom_phantom',
    severity: 'critical',
    title: 'Encerramento Forçado (Signal 9 / OOM / Phantom Process Killer)',
    summary:
      'O kernel Android matou o Termux ou subprocessos por limite de 32 processos fantasma (Android 12+), Doze ou pressão de RAM (LMKD).',
    suggestedFix:
      'Ative a blindagem Root anti-Signal 9 (Phantom Killer off + whitelist de bateria + oom_score_adj=-850 + termux-wake-lock) e use ~/subir_tudo_a30.sh blindado.',
    regex:
      /\[Process completed \(signal 9\)|signal 9\b|SIGKILL|phantom\s*process|lmkd|lowmemorykiller|Out of memory|Killed process/i,
  },
];

export function classifyHostHttp500(
  errorOrLogText: string,
  endpoint?: string
): HostHttp500Classification {
  const sample = String(errorOrLogText || '').trim();
  const routeLabel = endpoint ? ` em ${endpoint}` : '';

  if (
    /signal 9|SIGKILL|phantom\s*process|lmkd|lowmemorykiller|Out of memory|Killed process/i.test(
      sample
    )
  ) {
    return {
      category: 'signal9_oom_phantom',
      label: 'Signal 9 · OOM / Phantom Process Killer',
      detail: `O Android encerrou abruptamente o processo${routeLabel} por falta de RAM (LMKD) ou limite de subprocessos fantasma do Termux.`,
      action:
        'Execute a Blindagem Anti-Signal 9 (aba Hospedeiro ou ferramenta blindar_contra_signal9) e reinicie com bash ~/subir_tudo_a30.sh.',
    };
  }

  if (
    /PermissionError|EACCES|Operation not permitted|Permission denied|sem_root|su: not found/i.test(
      sample
    )
  ) {
    return {
      category: 'permission',
      label: 'HTTP 500 · Erro de Permissão',
      detail: `O servidor Python${routeLabel} foi bloqueado por falta de permissão de arquivo ou ausência de root (su).`,
      action:
        'Execute o comando em modo normal dentro de ~/ ou conceda acesso root ao Termux.',
    };
  }

  if (
    /No such file or directory:\s*['"]?\/bin\/sh['"]?|ModuleNotFoundError|ImportError|No module named|command not found|FileNotFoundError|ENOENT/i.test(
      sample
    )
  ) {
    return {
      category: 'missing_dependency',
      label: 'HTTP 500 · Dependência ou Binário Ausente',
      detail: `Falta um pacote Python, binário do Termux ou shell compatível ao processar${routeLabel}.`,
      action:
        'Atualize o script do hospedeiro na aba Hospedeiro e verifique pacotes pip/pkg no Termux.',
    };
  }

  if (
    /TimeoutError|asyncio\.TimeoutError|\[TIMEOUT|timed out|keepalive ping timeout|504\b|AbortError/i.test(
      sample
    )
  ) {
    return {
      category: 'timeout',
      label: 'HTTP 500 · Timeout do Servidor / Túnel',
      detail: `A operação${routeLabel} excedeu o tempo limite ou o túnel fechou antes da resposta.`,
      action:
        'Use execução assíncrona para comandos longos e mantenha termux-wake-lock ativo.',
    };
  }

  if (
    /RuntimeError\)?:\s*No response returned|CancelledError|Excecao nao tratada|Traceback|[A-Za-z]+Error\)?:/i.test(
      sample
    )
  ) {
    return {
      category: 'http_500_runtime',
      label: 'HTTP 500 · Exceção Interna de Runtime',
      detail: `Exceção não tratada no Python/FastAPI${routeLabel}: ${sample.slice(0, 220)}`,
      action:
        'Atualize ~/servidor_a30_v27.py e ~/start_a30.sh pela aba Hospedeiro para v27.3+ e reinicie com bash ~/start_a30.sh.',
    };
  }

  return {
    category: 'http_500_unknown',
    label: 'HTTP 500 · Erro Interno Genérico',
    detail: `O servidor Python retornou erro 500${routeLabel} sem detalhes em JSON.`,
    action:
      'Atualize o hospedeiro na aba Hospedeiro e execute o analisador de ~/servidor_a30.log.',
  };
}

export function detectSpecificHostIssues(rawLog: string): HostLogDiagnosisFinding[] {
  const lines = String(rawLog || '').split(/\r?\n/);
  const buckets = new Map<string, { spec: PatternSpec; evidence: string[]; count: number }>();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    for (const spec of SPECIFIC_PATTERNS) {
      if (spec.regex.test(line)) {
        const existing = buckets.get(spec.id);
        if (existing) {
          existing.count += 1;
          if (existing.evidence.length < 4 && !existing.evidence.includes(line.slice(0, 220))) {
            existing.evidence.push(line.slice(0, 220));
          }
        } else {
          buckets.set(spec.id, {
            spec,
            evidence: [line.slice(0, 220)],
            count: 1,
          });
        }
      }
    }
  }

  const severityRank: Record<HostErrorSeverity, number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };

  return Array.from(buckets.values())
    .sort((a, b) => {
      const sevDiff = severityRank[a.spec.severity] - severityRank[b.spec.severity];
      if (sevDiff !== 0) return sevDiff;
      return b.count - a.count;
    })
    .map(({ spec, evidence, count }) => ({
      id: spec.id,
      category: spec.category,
      severity: spec.severity,
      title: spec.title,
      summary: spec.summary,
      evidence,
      suggestedFix: spec.suggestedFix,
      occurrences: count,
    }));
}

export function analyzeHostServerLog(
  rawLog: string,
  lastHttpError?: string,
  endpoint?: string
): HostLogDiagnosisReport {
  const combined = [rawLog || '', lastHttpError || ''].filter(Boolean).join('\n');
  const entries = parseHostLogLines(rawLog);
  const findings = detectSpecificHostIssues(combined);

  let detectedVersion: string | undefined;
  for (let i = entries.length - 1; i >= 0; i--) {
    const m = VERSION_RE.exec(entries[i].message);
    if (m) {
      detectedVersion = m[1];
      break;
    }
  }

  let errorCount = 0;
  let warningCount = 0;
  for (const e of entries) {
    if (e.level === 'ERROR' || e.level === 'CRITICAL') errorCount += 1;
    else if (e.level === 'WARNING') warningCount += 1;
  }

  const hasHttp500Signal =
    Boolean(lastHttpError && /500|internal server error|no response returned|erro interno/i.test(lastHttpError)) ||
    findings.some((f) => f.category === 'http_500_runtime');

  const http500Classification = hasHttp500Signal
    ? classifyHostHttp500(combined, endpoint)
    : undefined;

  const primaryCategory: HostErrorCategory =
    findings[0]?.category || http500Classification?.category || 'ok';
  const healthy = findings.length === 0 && errorCount === 0 && !hasHttp500Signal;

  const report: HostLogDiagnosisReport = {
    healthy,
    detectedVersion,
    totalLines: entries.length,
    errorCount,
    warningCount,
    primaryCategory,
    http500Classification,
    findings,
    recentEntries: entries.slice(-40),
    summaryText: '',
  };

  report.summaryText = formatDiagnosisForUser(report);
  return report;
}

export function formatDiagnosisForUser(report: HostLogDiagnosisReport): string {
  if (report.healthy) {
    return `Log analisado (${report.totalLines} linhas${report.detectedVersion ? `, v${report.detectedVersion}` : ''}): nenhum erro crítico de permissão, dependência, timeout ou HTTP 500 encontrado.`;
  }

  const parts: string[] = [];
  if (report.http500Classification) {
    parts.push(
      `[${report.http500Classification.label}] ${report.http500Classification.detail} Ação: ${report.http500Classification.action}`
    );
  }
  for (const f of report.findings.slice(0, 3)) {
    parts.push(`• ${f.title} (${f.occurrences}x): ${f.summary} -> ${f.suggestedFix}`);
  }
  return parts.join('\n');
}
