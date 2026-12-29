import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  HOST_LAUNCHER_PY,
  HOST_WINDOWS_BAT,
  HOST_WINDOWS_PS1,
} from '../src/lib/hostScriptTemplate.ts';

const norm = (s: string) => s.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trimEnd();

test('hostScriptTemplate launcher exports stay strictly in sync with a30_host/ canonical files', () => {
  const root = process.cwd();
  const pairs: Array<[string, string]> = [
    ['a30_host/iniciar_a30.py', HOST_LAUNCHER_PY],
    ['a30_host/subir_tudo_a30.bat', HOST_WINDOWS_BAT],
    ['a30_host/subir_tudo_a30.ps1', HOST_WINDOWS_PS1],
  ];
  for (const [relPath, exported] of pairs) {
    const disk = fs.readFileSync(path.join(root, relPath), 'utf8');
    assert.equal(
      norm(exported),
      norm(disk),
      `Drift detected between ${relPath} and src/lib/hostScriptTemplate.ts. Run: node scripts/sync-host-scripts.mjs`
    );
  }
});

test('HOST_LAUNCHER_PY defaults to Cloudflare (cloudflared) public tunnel mode', () => {
  assert.match(HOST_LAUNCHER_PY, /os\.environ\.get\("A30_TUNNEL_MODE"\)\s*or\s*"cloudflare"/);
});
