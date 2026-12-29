/**
 * A30 Sandbox Policy & Runner
 * Avalia scripts Python/JS antes da execucao em sandbox (deteccao de comandos
 * perigosos, runtime Docker/WASM disponivel e execucao segura de calculos).
 */
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface SandboxAuditResult {
  safe: boolean;
  runtime: 'policy-check' | 'docker' | 'wasmtime';
  warnings: string[];
  blockedPatterns: string[];
}

const BLOCKED_CODE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'rm -rf destrutivo', regex: /\brm\s+-rf\s+\/(\s|$)/i },
  { label: 'formatacao de disco', regex: /\b(mkfs|format\s+[a-z]:)/i },
  { label: 'fork bomb', regex: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;/ },
  { label: 'execucao dinamica de rede (curl|sh)', regex: /(curl|wget)[^|\n]+\|\s*(sh|bash|powershell)/i },
];

const WARN_CODE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'subprocess/os.system', regex: /\b(subprocess\.|os\.system|child_process)\b/ },
  { label: 'leitura de variaveis de ambiente', regex: /\b(process\.env|os\.environ)\b/ },
  { label: 'acesso de rede', regex: /\b(fetch\(|urllib|requests\.|axios)\b/ },
];

export function auditCodeForSandbox(code: string): SandboxAuditResult {
  const blockedPatterns: string[] = [];
  const warnings: string[] = [];

  for (const p of BLOCKED_CODE_PATTERNS) {
    if (p.regex.test(code)) blockedPatterns.push(p.label);
  }
  for (const p of WARN_CODE_PATTERNS) {
    if (p.regex.test(code)) warnings.push(p.label);
  }

  return {
    safe: blockedPatterns.length === 0,
    runtime: 'policy-check',
    warnings,
    blockedPatterns,
  };
}

async function checkBinary(cmd: string, args: string[]): Promise<boolean> {
  try {
    await execFileAsync(cmd, args, { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export async function detectSandboxRuntimes() {
  const [docker, wasmtime] = await Promise.all([
    checkBinary('docker', ['--version']),
    checkBinary('wasmtime', ['--version']),
  ]);
  return {
    dockerAvailable: docker,
    wasmtimeAvailable: wasmtime,
    recommendedMode: wasmtime ? 'wasmtime' : docker ? 'docker' : 'policy-only',
  };
}
