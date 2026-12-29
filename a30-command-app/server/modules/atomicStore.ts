/**
 * Atomic JSON file persistence helper.
 * Writes to a sibling temporary file and atomically renames into place so
 * restarts or crashes never leave truncated/corrupted JSON state files.
 */
import fs from 'node:fs';
import path from 'node:path';

export function readJsonFileSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJsonFileAtomic(filePath: string, data: unknown, mode?: number): void {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${resolved}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', ...(mode ? { mode } : {}) });
  fs.renameSync(tmpPath, resolved);
}
