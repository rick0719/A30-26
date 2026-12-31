/**
 * A30 Sandbox Policy & Runner
 * Avalia scripts Python/JS antes da execucao em sandbox (deteccao de comandos
 * perigosos, runtime Docker/WASM disponivel e execucao segura de calculos).
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { auditCodeForSandboxPolicy } from '../../serverSecurity/policyGate.ts';

const execFileAsync = promisify(execFile);

export interface SandboxAuditResult {
  safe: boolean;
  runtime: 'policy-check' | 'docker' | 'wasmtime';
  warnings: string[];
  blockedPatterns: string[];
}

export function auditCodeForSandbox(code:string):SandboxAuditResult {
  return auditCodeForSandboxPolicy(code);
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
