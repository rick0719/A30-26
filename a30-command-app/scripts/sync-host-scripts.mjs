#!/usr/bin/env node
/**
 * Syncs canonical launcher files from a30_host/ into src/lib/hostScriptTemplate.ts.
 * Usage:
 *   node scripts/sync-host-scripts.mjs          # sync in place
 *   node scripts/sync-host-scripts.mjs --check  # verify zero drift (for CI/tests)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE_FILE = path.join(ROOT, 'src', 'lib', 'hostScriptTemplate.ts');

const MAPPINGS = [
  { exportName: 'HOST_LAUNCHER_PY', sourceRel: 'a30_host/iniciar_a30.py' },
  { exportName: 'HOST_WINDOWS_BAT', sourceRel: 'a30_host/subir_tudo_a30.bat' },
  { exportName: 'HOST_WINDOWS_PS1', sourceRel: 'a30_host/subir_tudo_a30.ps1' },
];

function escapeTemplateLiteral(text) {
  return text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
}

function normalizeLf(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function replaceExportBlock(sourceTs, exportName, rawContent) {
  const marker = `export const ${exportName} = \``;
  const start = sourceTs.indexOf(marker);
  if (start === -1) {
    throw new Error(`Export ${exportName} not found in ${TEMPLATE_FILE}`);
  }
  const endMarker = '\n`;';
  const end = sourceTs.indexOf(endMarker, start + marker.length);
  if (end === -1) {
    throw new Error(`Closing template literal for ${exportName} not found in ${TEMPLATE_FILE}`);
  }
  const normalized = normalizeLf(rawContent).replace(/\n*$/, '\n');
  const replacement = `${marker}${escapeTemplateLiteral(normalized)}\`;`;
  return {
    next: sourceTs.slice(0, start) + replacement + sourceTs.slice(end + endMarker.length),
    changed: sourceTs.slice(start, end + endMarker.length) !== replacement,
  };
}

const checkOnly = process.argv.includes('--check');
let content = normalizeLf(fs.readFileSync(TEMPLATE_FILE, 'utf8'));
const drifted = [];

for (const { exportName, sourceRel } of MAPPINGS) {
  const diskPath = path.join(ROOT, sourceRel);
  const raw = fs.readFileSync(diskPath, 'utf8');
  const result = replaceExportBlock(content, exportName, raw);
  if (result.changed) {
    drifted.push(`${sourceRel} -> ${exportName}`);
    content = result.next;
  }
}

if (checkOnly) {
  if (drifted.length > 0) {
    console.error(`Host script drift detected: ${drifted.join(', ')}. Run: node scripts/sync-host-scripts.mjs`);
    process.exit(1);
  }
  console.log('Host scripts are strictly in sync with a30_host/.');
} else if (drifted.length > 0) {
  fs.writeFileSync(TEMPLATE_FILE, content, 'utf8');
  console.log(`Synced: ${drifted.join(', ')}`);
} else {
  console.log('Already in sync.');
}
