import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  A30_BROWSER_DAEMON_PY,
  A30_BROWSER_DAEMON_VERSION,
} from './src/lib/browserDaemonTemplate.ts';
import {
  HOST_LAUNCHER_PY,
  HOST_SERVER_SCRIPT_V24,
  HOST_SERVER_VERSION,
  HOST_STACK_SCRIPT_SH,
  HOST_STARTUP_SCRIPT_SH,
  HOST_WINDOWS_BAT,
  HOST_WINDOWS_PS1,
} from './src/lib/hostScriptTemplate.ts';
import {
  OS_CLEANUP_LINUX_SH,
  OS_CLEANUP_MACOS_SH,
  OS_CLEANUP_TERMUX_SH,
  OS_CLEANUP_WINDOWS_BAT,
  OS_CLEANUP_WINDOWS_PS1,
  OS_KIT_CATALOG,
  type OsKitId,
} from './src/lib/osKitTemplates.ts';

export interface HostBootstrapEntry {
  filename: string;
  content: string;
  executable?: boolean;
  windowsCrlf?: boolean;
  utf8Bom?: boolean;
}

interface RawZipEntry {
  filename: string;
  rawBuf: Buffer;
  executable?: boolean;
  storeOnly?: boolean;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function normalizeEntryContent(content: string, windowsCrlf?: boolean, utf8Bom?: boolean): Buffer {
  const lf = content.replace(/\r\n/g, '\n');
  const finalStr = windowsCrlf ? lf.replace(/\n/g, '\r\n') : lf;
  const body = Buffer.from(finalStr, 'utf8');
  return utf8Bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
}

const ALREADY_COMPRESSED_EXT = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.mp4',
  '.mp3',
  '.ogg',
  '.woff',
  '.woff2',
  '.zip',
  '.gz',
  '.br',
]);

function createZipBufferFromRawEntries(entries: RawZipEntry[], deflateLevel = 6): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.filename, 'utf8');
    const rawBuf = entry.rawBuf;
    const useStore = Boolean(entry.storeOnly) || rawBuf.length === 0;
    const compressedBuf = useStore
      ? rawBuf
      : zlib.deflateRawSync(rawBuf, { level: deflateLevel });
    const method = useStore ? 0 : 8;
    const fileCrc = crc32(rawBuf);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0x5421, 12);
    lfh.writeUInt32LE(fileCrc, 14);
    lfh.writeUInt32LE(compressedBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localChunks.push(lfh, nameBuf, compressedBuf);

    const cdh = Buffer.alloc(46);
    const unixMode = entry.executable ? 0o100755 : 0o100644;
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE((3 << 8) | 20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x5421, 14);
    cdh.writeUInt32LE(fileCrc, 16);
    cdh.writeUInt32LE(compressedBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE((unixMode << 16) >>> 0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralChunks.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressedBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDirBuf, eocd]);
}

export function getHostBootstrapEntries(): HostBootstrapEntry[] {
  const readme = [
    `A30 Command — Pacote Híbrido Multi-SO (Servidor v${HOST_SERVER_VERSION} / Browser Daemon v${A30_BROWSER_DAEMON_VERSION})`,
    '========================================================================================',
    '',
    'Arquivos incluídos (extraia na pasta HOME / ~ do seu computador ou celular):',
    '  - servidor_a30_v27.py    : Servidor FastAPI + WebSocket + Execução Multi-SO',
    '  - iniciar_a30.py         : Orquestrador Universal (Windows, Linux, macOS e Termux)',
    '  - subir_tudo_a30.sh      : Supervisor blindado para Termux / Linux / macOS',
    '  - start_a30.sh           : Supervisor do servidor + daemon (POSIX)',
    '  - subir_tudo_a30.bat     : Inicializador rápido Windows (CMD)',
    '  - subir_tudo_a30.ps1     : Inicializador rápido Windows (PowerShell)',
    '  - .a30_browser_daemon.py : Daemon Selenium/Chrome multi-SO',
    '',
    'Como iniciar em cada sistema:',
    '  1) Windows (PC/Notebook):',
    '     Dê duplo clique em subir_tudo_a30.bat  (ou execute: python %USERPROFILE%\\iniciar_a30.py)',
    '  2) Linux / macOS:',
    '     chmod +x ~/start_a30.sh ~/subir_tudo_a30.sh ~/iniciar_a30.py && python3 ~/iniciar_a30.py',
    '  3) Android / Termux:',
    '     chmod +x ~/start_a30.sh ~/subir_tudo_a30.sh ~/iniciar_a30.py && bash ~/subir_tudo_a30.sh',
    '',
    'Telegram & 2 Túneis (API :8000 + App :4173):',
    '  Na primeira execução o iniciar_a30.py / subir_tudo_a30 pede seu Bot Token e Chat ID',
    '  e salva automaticamente em ~/.a30_env (chmod 600).',
    '',
  ].join('\n');

  return [
    { filename: 'servidor_a30_v27.py', content: HOST_SERVER_SCRIPT_V24, executable: false },
    { filename: 'start_a30.sh', content: HOST_STARTUP_SCRIPT_SH, executable: true },
    { filename: 'subir_tudo_a30.sh', content: HOST_STACK_SCRIPT_SH, executable: true },
    { filename: 'iniciar_a30.py', content: HOST_LAUNCHER_PY, executable: true },
    { filename: 'subir_tudo_a30.bat', content: HOST_WINDOWS_BAT, executable: false, windowsCrlf: true },
    { filename: 'subir_tudo_a30.ps1', content: HOST_WINDOWS_PS1, executable: false, windowsCrlf: true, utf8Bom: true },
    { filename: '.a30_browser_daemon.py', content: A30_BROWSER_DAEMON_PY, executable: false },
    { filename: 'LEIA_ME.txt', content: readme, executable: false },
  ];
}

export function getOsKitHostEntries(osId: OsKitId): HostBootstrapEntry[] {
  const meta = OS_KIT_CATALOG.find((item) => item.id === osId);
  const readme = [
    `A30 Command — Kit Completo ${meta?.label || osId} (Servidor v${HOST_SERVER_VERSION} + a30-command-app)`,
    '========================================================================================',
    '',
    `Sistema alvo: ${meta?.label || osId}`,
    '',
    '1) Extrair no diretorio pessoal (HOME / ~):',
    `   ${meta?.extractCmd || ''}`,
    '',
    '2) Limpar instalacao anterior (preservando ~/.a30_env), instalar dependencias e iniciar:',
    `   ${meta?.runCmd || ''}`,
    '',
    '   * Dica: passe --reset-total (POSIX) ou -ResetTotal (Windows) para limpar tambem ~/agente_a30.',
    '   * Este ZIP ja inclui a pasta completa ~/a30-command-app atualizada e compilada!',
    '',
  ].join('\n');

  if (osId === 'windows') {
    return [
      { filename: 'servidor_a30_v27.py', content: HOST_SERVER_SCRIPT_V24, executable: false },
      { filename: 'iniciar_a30.py', content: HOST_LAUNCHER_PY, executable: true },
      { filename: 'subir_tudo_a30.bat', content: HOST_WINDOWS_BAT, executable: false, windowsCrlf: true },
      { filename: 'subir_tudo_a30.ps1', content: HOST_WINDOWS_PS1, executable: false, windowsCrlf: true, utf8Bom: true },
      { filename: '.a30_browser_daemon.py', content: A30_BROWSER_DAEMON_PY, executable: false },
      { filename: 'limpar_e_instalar_windows.ps1', content: OS_CLEANUP_WINDOWS_PS1, executable: false, windowsCrlf: true, utf8Bom: true },
      { filename: 'limpar_e_instalar_windows.bat', content: OS_CLEANUP_WINDOWS_BAT, executable: false, windowsCrlf: true },
      { filename: 'LEIA_ME.txt', content: readme, executable: false, windowsCrlf: true },
    ];
  }

  const cleanupEntry: HostBootstrapEntry =
    osId === 'termux'
      ? { filename: 'limpar_e_instalar_termux.sh', content: OS_CLEANUP_TERMUX_SH, executable: true }
      : osId === 'linux'
        ? { filename: 'limpar_e_instalar_linux.sh', content: OS_CLEANUP_LINUX_SH, executable: true }
        : { filename: 'limpar_e_instalar_macos.sh', content: OS_CLEANUP_MACOS_SH, executable: true };

  return [
    { filename: 'servidor_a30_v27.py', content: HOST_SERVER_SCRIPT_V24, executable: false },
    { filename: 'start_a30.sh', content: HOST_STARTUP_SCRIPT_SH, executable: true },
    { filename: 'subir_tudo_a30.sh', content: HOST_STACK_SCRIPT_SH, executable: true },
    { filename: 'iniciar_a30.py', content: HOST_LAUNCHER_PY, executable: true },
    { filename: '.a30_browser_daemon.py', content: A30_BROWSER_DAEMON_PY, executable: false },
    cleanupEntry,
    { filename: 'LEIA_ME.txt', content: readme, executable: false },
  ];
}

function ensureFreshDistBuild(rootDir: string): void {
  const distIndexPath = path.join(rootDir, 'dist', 'index.html');
  let distMtime = 0;
  try {
    if (fs.existsSync(distIndexPath)) {
      distMtime = fs.statSync(distIndexPath).mtimeMs;
    }
  } catch {
    distMtime = 0;
  }

  let newestSrc = 0;
  const checkStat = (p: string) => {
    try {
      const st = fs.statSync(p);
      if (st.mtimeMs > newestSrc) newestSrc = st.mtimeMs;
    } catch {
      // ignore missing file
    }
  };

  checkStat(path.join(rootDir, 'index.html'));
  checkStat(path.join(rootDir, 'package.json'));
  const walkSrc = (dir: string) => {
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkSrc(full);
        else if (entry.isFile()) checkStat(full);
      }
    } catch {
      // ignore missing src dir
    }
  };
  walkSrc(path.join(rootDir, 'src'));

  if (!distMtime || newestSrc > distMtime) {
    execFileSync('npx', ['vite', 'build'], {
      cwd: rootDir,
      timeout: 120000,
      stdio: 'pipe',
    });
  }
}

const APP_ZIP_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.cache',
  '.next',
  '__pycache__',
  '.aistudio',
  'dist_tmp',
]);

function collectAppRawEntries(rootDir: string): RawZipEntry[] {
  const entries: RawZipEntry[] = [];

  const walk = (dir: string) => {
    let dirItems: fs.Dirent[];
    try {
      dirItems = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    dirItems.sort((a, b) => a.name.localeCompare(b.name));

    for (const item of dirItems) {
      const name = item.name;
      const fullPath = path.join(dir, name);
      if (item.isDirectory()) {
        if (
          APP_ZIP_SKIP_DIRS.has(name) ||
          name.startsWith('.a30-') ||
          name.startsWith('.local_')
        ) {
          continue;
        }
        walk(fullPath);
        continue;
      }
      if (!item.isFile()) continue;

      if (
        name.startsWith('.env') ||
        name.startsWith('.a30-') ||
        name.startsWith('.local_') ||
        name.endsWith('.log') ||
        name === 'a30-command-app.zip' ||
        name === 'a30-scripts.zip' ||
        /^a30-(termux|windows|linux|macos)\.zip$/i.test(name)
      ) {
        continue;
      }

      const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
      if (
        rel === 'public/a30-command-app.zip' ||
        rel === 'dist/a30-command-app.zip' ||
        rel.startsWith('public/assets/aistudio/') ||
        rel.startsWith('dist/assets/aistudio/')
      ) {
        continue;
      }

      let rawBuf: Buffer;
      let isExec = false;
      try {
        rawBuf = fs.readFileSync(fullPath);
        const st = fs.statSync(fullPath);
        isExec = (st.mode & 0o111) !== 0 || name.endsWith('.sh');
      } catch {
        continue;
      }
      const ext = path.extname(name).toLowerCase();
      entries.push({
        filename: `a30-command-app/${rel}`,
        rawBuf,
        executable: isExec,
        storeOnly: ALREADY_COMPRESSED_EXT.has(ext),
      });
    }
  };

  walk(rootDir);
  return entries;
}

const HOST_UPGRADE_PY_FILES = [
  'servidor_a30_v27.py',
  '.a30_browser_daemon.py',
  'iniciar_a30.py',
  'host_upgrades_router.py',
  'browser_axtree.py',
  'pilot_cursor.py',
  'pilot_pill.py',
  'pilot_killswitch.py',
  'screen_text.py',
  'app_tracker.py',
  'voice_id.py',
  'stt_local.py',
  'phone_link_tailscale.py',
  'mcp_bridge.py',
];

function mergeHostUpgradeEntries(baseEntries: RawZipEntry[], rootDir = process.cwd()): RawZipEntry[] {
  const hostDir = path.join(rootDir, 'a30_host');
  if (!fs.existsSync(hostDir)) return baseEntries;
  const byName = new Map<string, RawZipEntry>();
  for (const e of baseEntries) byName.set(e.filename, e);
  for (const fname of HOST_UPGRADE_PY_FILES) {
    const full = path.join(hostDir, fname);
    if (!fs.existsSync(full)) continue;
    try {
      byName.set(fname, {
        filename: fname,
        rawBuf: fs.readFileSync(full),
        executable: fname.endsWith('.py'),
      });
    } catch {
      // ignore unreadable file
    }
  }
  return Array.from(byName.values());
}

export function buildHostScriptsZipBuffer(rootDir = process.cwd()): Buffer {
  const rawEntries: RawZipEntry[] = getHostBootstrapEntries().map((entry) => ({
    filename: entry.filename,
    rawBuf: normalizeEntryContent(entry.content, entry.windowsCrlf, entry.utf8Bom),
    executable: entry.executable,
  }));
  return createZipBufferFromRawEntries(mergeHostUpgradeEntries(rawEntries, rootDir), 9);
}

export function buildOsKitZipBuffer(
  osId: OsKitId,
  options?: { includeApp?: boolean; rootDir?: string; skipDistBuild?: boolean }
): Buffer {
  const rootDir = options?.rootDir || process.cwd();
  const includeApp = options?.includeApp !== false;

  const baseEntries: RawZipEntry[] = getOsKitHostEntries(osId).map((entry) => ({
    filename: entry.filename,
    rawBuf: normalizeEntryContent(entry.content, entry.windowsCrlf, entry.utf8Bom),
    executable: entry.executable,
  }));
  const rawEntries = mergeHostUpgradeEntries(baseEntries, rootDir);

  if (includeApp) {
    if (!options?.skipDistBuild) {
      try {
        ensureFreshDistBuild(rootDir);
      } catch {
        // Fallback: bundle source + server.ts even if local vite build could not run
      }
    }
    rawEntries.push(...collectAppRawEntries(rootDir));
  }

  return createZipBufferFromRawEntries(rawEntries, 6);
}

const ZIP_CACHE_DIR = path.join(os.tmpdir(), 'a30-zip-cache');
const BOOTSTRAP_CACHE_BUSTER = Date.now();

export function getOrBuildCachedZipFile(
  filename: string,
  buildFn: () => Buffer
): string {
  fs.mkdirSync(ZIP_CACHE_DIR, { recursive: true });
  const targetPath = path.join(ZIP_CACHE_DIR, `${BOOTSTRAP_CACHE_BUSTER}-${filename}`);
  if (!fs.existsSync(targetPath)) {
    const tmpPath = `${targetPath}.tmp-${process.pid}`;
    const buf = buildFn();
    fs.writeFileSync(tmpPath, buf);
    fs.renameSync(tmpPath, targetPath);
  }
  return targetPath;
}

export function buildAppOnlyZipBuffer(rootDir = process.cwd()): Buffer {
  try {
    ensureFreshDistBuild(rootDir);
  } catch {
    // Fallback if dist already built
  }
  const appOnlyEntries = collectAppRawEntries(rootDir);
  return createZipBufferFromRawEntries(appOnlyEntries, 6);
}

function buildCompressedPayloadB64(): string {
  const entries = getHostBootstrapEntries();
  const payloadObj: Record<string, { content: string; executable?: boolean }> = {};
  for (const e of entries) {
    payloadObj[e.filename] = {
      content: normalizeEntryContent(e.content, e.windowsCrlf).toString('utf8'),
      ...(e.executable ? { executable: true } : {}),
    };
  }
  const jsonBuf = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  return zlib.gzipSync(jsonBuf, { level: 9 }).toString('base64');
}

export function buildPosixInstallScript(): string {
  const b64 = buildCompressedPayloadB64();
  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    `echo "A30 Command - Instalador Universal de Scripts (v${HOST_SERVER_VERSION})"`,
    'PY_BIN="$(command -v python3 || command -v python || true)"',
    'if [ -z "$PY_BIN" ]; then',
    '  echo "ERRO: python3 não encontrado. Instale Python 3 antes de executar (ex: pkg install python ou apt install python3)." >&2',
    '  exit 1',
    'fi',
    'A30_PAYLOAD_B64=$(cat <<\'__A30_BUNDLE_EOF__\'',
    b64,
    '__A30_BUNDLE_EOF__',
    ')',
    'export A30_PAYLOAD_B64',
    '"$PY_BIN" - <<\'__A30_PY_EOF__\'',
    'import base64, gzip, json, os',
    'home = os.path.expanduser("~")',
    'raw = base64.b64decode(os.environ["A30_PAYLOAD_B64"].strip())',
    'bundle = json.loads(gzip.decompress(raw).decode("utf-8"))',
    'for fname, meta in bundle.items():',
    '    dest = os.path.join(home, fname)',
    '    with open(dest, "wb") as f:',
    '        f.write(meta["content"].encode("utf-8"))',
    '    if meta.get("executable"):',
    '        os.chmod(dest, 0o755)',
    '    print(f"  [OK] {dest}")',
    '__A30_PY_EOF__',
    'echo ""',
    'echo "Todos os scripts A30 foram salvos em $HOME!"',
    'echo "Para iniciar no Termux/Linux/macOS (2 tuneis + Telegram):"',
    'echo "  bash ~/subir_tudo_a30.sh   (ou: python3 ~/iniciar_a30.py)"',
    '',
  ].join('\n');
}

export function buildWindowsPowerShellInstallScript(): string {
  const b64 = buildCompressedPayloadB64();
  return [
    `$ErrorActionPreference = 'Stop'`,
    `Write-Host "A30 Command - Instalador Windows PowerShell (v${HOST_SERVER_VERSION})" -ForegroundColor Green`,
    `$b64 = @'`,
    b64,
    `'@`,
    `$bytes = [Convert]::FromBase64String($b64.Trim())`,
    `$ms = New-Object System.IO.MemoryStream(, $bytes)`,
    `$gz = New-Object System.IO.Compression.GZipStream($ms, [System.IO.Compression.CompressionMode]::Decompress)`,
    `$sr = New-Object System.IO.StreamReader($gz, [System.Text.Encoding]::UTF8)`,
    `$jsonText = $sr.ReadToEnd()`,
    `$sr.Close(); $gz.Close(); $ms.Close()`,
    `$bundle = ConvertFrom-Json -InputObject $jsonText`,
    `$homeDir = $HOME`,
    `$utf8NoBom = New-Object System.Text.UTF8Encoding($false)`,
    `foreach ($prop in $bundle.PSObject.Properties) {`,
    `  $dest = Join-Path $homeDir $prop.Name`,
    `  [System.IO.File]::WriteAllText($dest, $prop.Value.content, $utf8NoBom)`,
    `  Write-Host ("  [OK] " + $dest) -ForegroundColor Cyan`,
    `}`,
    `Write-Host ""`,
    `Write-Host "Todos os scripts A30 foram salvos em $homeDir!" -ForegroundColor Green`,
    `Write-Host "Para iniciar (2 tuneis + Telegram): python $homeDir\\iniciar_a30.py  ou  $homeDir\\subir_tudo_a30.bat" -ForegroundColor Yellow`,
    ``,
  ].join('\r\n');
}
