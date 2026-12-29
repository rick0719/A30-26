import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FileBackupSnapshot } from './src/types/a30.ts';

const BACKUPS_FILE = path.resolve(process.cwd(), '.local_file_backups.json');
const MAX_BACKUP_SNAPSHOTS = 90;
const MAX_BACKUP_CONTENT_CHARS = 220_000;

export type HostCallFn = (
  hostUrl: string,
  hostToken: string,
  endpoint: string,
  method: 'GET' | 'POST',
  body?: unknown,
  timeoutMs?: number
) => Promise<{ ok: boolean; status: number; data: Record<string, unknown> }>;

let backupStore: FileBackupSnapshot[] = [];

function loadBackupsFromDisk(): void {
  try {
    if (!fs.existsSync(BACKUPS_FILE)) return;
    const raw = fs.readFileSync(BACKUPS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      backupStore = parsed
        .filter((item): item is FileBackupSnapshot => Boolean(item && typeof item === 'object' && 'id' in item))
        .slice(0, MAX_BACKUP_SNAPSHOTS);
    }
  } catch {
    backupStore = [];
  }
}

function saveBackupsToDisk(): void {
  try {
    fs.writeFileSync(BACKUPS_FILE, JSON.stringify(backupStore, null, 2), 'utf8');
  } catch {
    // ignore local disk persistence failure
  }
}

loadBackupsFromDisk();

export async function captureAndRecordFileBackup(params: {
  hostUrl: string;
  hostToken: string;
  callHostEndpoint: HostCallFn;
  filePath: string;
  newContent: string;
  sourceTool: string;
  knownPreviousContent?: string;
}): Promise<FileBackupSnapshot | null> {
  const cleanPath = String(params.filePath || '').trim();
  if (!cleanPath) return null;

  let prevContent = typeof params.knownPreviousContent === 'string' ? params.knownPreviousContent : '';

  if (typeof params.knownPreviousContent !== 'string' && params.hostUrl) {
    try {
      const readRes = await params.callHostEndpoint(
        params.hostUrl,
        params.hostToken,
        '/ler_arquivo',
        'POST',
        { caminho: cleanPath },
        10000
      );
      if (readRes.ok && typeof readRes.data.conteudo === 'string') {
        prevContent = readRes.data.conteudo;
      }
    } catch {
      prevContent = '';
    }
  }

  // Only skip if file did not exist before AND is trivial, or content is identical
  if (prevContent === params.newContent) {
    return null;
  }
  if (!prevContent && params.newContent.length === 0) {
    return null;
  }

  const snap: FileBackupSnapshot = {
    id: `bak-${crypto.randomBytes(6).toString('hex')}`,
    filePath: cleanPath,
    sourceTool: params.sourceTool,
    previousContent: prevContent.slice(0, MAX_BACKUP_CONTENT_CHARS),
    newContent: params.newContent.slice(0, MAX_BACKUP_CONTENT_CHARS),
    bytesBefore: Buffer.byteLength(prevContent, 'utf8'),
    bytesAfter: Buffer.byteLength(params.newContent, 'utf8'),
    createdAt: Date.now(),
  };

  backupStore = [snap, ...backupStore].slice(0, MAX_BACKUP_SNAPSHOTS);
  saveBackupsToDisk();

  // Best-effort lightweight .bak mirror on Termux host if file already existed
  if (params.hostUrl && prevContent.length > 0 && prevContent.length <= MAX_BACKUP_CONTENT_CHARS) {
    const bakPath = `${cleanPath}.a30.bak`;
    void params
      .callHostEndpoint(
        params.hostUrl,
        params.hostToken,
        '/escrever_arquivo',
        'POST',
        { caminho: bakPath, conteudo: prevContent },
        8000
      )
      .catch(() => {});
  }

  return snap;
}

export function listFileBackups(filePathFilter?: string, limit = 40): FileBackupSnapshot[] {
  const q = String(filePathFilter || '').trim().toLowerCase();
  const filtered = q
    ? backupStore.filter((b) => b.filePath.toLowerCase().includes(q))
    : backupStore;
  return filtered.slice(0, Math.max(1, Math.min(limit, MAX_BACKUP_SNAPSHOTS)));
}

export function getFileBackupById(id: string): FileBackupSnapshot | null {
  return backupStore.find((b) => b.id === id) || null;
}

export async function restoreFileBackupToHost(params: {
  id?: string;
  filePath?: string;
  hostUrl: string;
  hostToken: string;
  callHostEndpoint: HostCallFn;
}): Promise<{ ok: boolean; snapshot?: FileBackupSnapshot; output: string }> {
  if (!params.hostUrl) {
    return { ok: false, output: 'Celular hospedeiro A30 offline/não configurado para restaurar arquivo.' };
  }

  let target: FileBackupSnapshot | undefined;
  if (params.id) {
    target = backupStore.find((b) => b.id === params.id);
  } else if (params.filePath) {
    const norm = params.filePath.trim().toLowerCase();
    target = backupStore.find((b) => b.filePath.toLowerCase() === norm);
  }

  if (!target) {
    return { ok: false, output: 'Snapshot de backup não encontrado.' };
  }

  const writeRes = await params.callHostEndpoint(
    params.hostUrl,
    params.hostToken,
    '/escrever_arquivo',
    'POST',
    { caminho: target.filePath, conteudo: target.previousContent },
    15000
  );

  if (!writeRes.ok) {
    return {
      ok: false,
      snapshot: target,
      output: String(writeRes.data.saida || writeRes.data.error || 'Falha ao restaurar arquivo no hospedeiro.'),
    };
  }

  return {
    ok: true,
    snapshot: target,
    output: `Arquivo ${target.filePath} revertido para a versão anterior (${target.bytesBefore} bytes, backup ${target.id}).`,
  };
}
