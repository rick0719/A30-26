import { A30_BROWSER_DAEMON_PY } from './browserDaemonTemplate';
import {
  HOST_LAUNCHER_PY,
  HOST_SERVER_SCRIPT_V24,
  HOST_SERVER_VERSION,
  HOST_STACK_SCRIPT_SH,
  HOST_STARTUP_SCRIPT_SH,
  HOST_WINDOWS_BAT,
  HOST_WINDOWS_PS1,
} from './hostScriptTemplate';

interface ClientBundleEntry {
  c: string;
  x?: boolean;
}

function normalizeScriptText(content: string, windowsCrlf?: boolean): string {
  const lf = content.replace(/\r\n/g, '\n');
  return windowsCrlf ? lf.replace(/\n/g, '\r\n') : lf;
}

function buildBundlePayloadMap(): Record<string, ClientBundleEntry> {
  const readme = [
    `A30 Command v${HOST_SERVER_VERSION} — Scripts Híbridos Multi-SO`,
    'Windows: python %USERPROFILE%\\iniciar_a30.py  ou  subir_tudo_a30.bat',
    'Linux/macOS: python3 ~/iniciar_a30.py  ou  bash ~/subir_tudo_a30.sh',
    'Termux/Android: bash ~/subir_tudo_a30.sh  ou  python3 ~/iniciar_a30.py',
  ].join('\n');

  return {
    'servidor_a30_v27.py': { c: normalizeScriptText(HOST_SERVER_SCRIPT_V24) },
    'start_a30.sh': { c: normalizeScriptText(HOST_STARTUP_SCRIPT_SH), x: true },
    'subir_tudo_a30.sh': { c: normalizeScriptText(HOST_STACK_SCRIPT_SH), x: true },
    'iniciar_a30.py': { c: normalizeScriptText(HOST_LAUNCHER_PY), x: true },
    'subir_tudo_a30.bat': { c: normalizeScriptText(HOST_WINDOWS_BAT, true) },
    'subir_tudo_a30.ps1': { c: normalizeScriptText(HOST_WINDOWS_PS1) },
    '.a30_browser_daemon.py': { c: normalizeScriptText(A30_BROWSER_DAEMON_PY) },
    'LEIA_ME.txt': { c: normalizeScriptText(readme) },
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function gzipStringToBase64(text: string): Promise<string> {
  const rawBytes = new TextEncoder().encode(text);
  if (typeof CompressionStream === 'undefined') {
    throw new Error('Navegador sem CompressionStream; use o download do arquivo a30-scripts.zip.');
  }
  const stream = new Blob([rawBytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const compressedBuf = await new Response(stream).arrayBuffer();
  return uint8ToBase64(new Uint8Array(compressedBuf));
}

export async function buildClientPosixOneLiner(): Promise<string> {
  const b64 = await gzipStringToBase64(JSON.stringify(buildBundlePayloadMap()));
  return `python3 -c 'import base64,gzip,json,os;h=os.path.expanduser("~");d=json.loads(gzip.decompress(base64.b64decode("${b64}")).decode());[open(os.path.join(h,k),"wb").write(v["c"].encode()) for k,v in d.items()];[os.chmod(os.path.join(h,k),0o755) for k,v in d.items() if v.get("x")];print("A30 scripts instalados em:",h,"-> rode: bash ~/subir_tudo_a30.sh")'`;
}

export async function buildClientPowerShellOneLiner(): Promise<string> {
  const b64 = await gzipStringToBase64(JSON.stringify(buildBundlePayloadMap()));
  return `& { $b='${b64}'; $ms=New-Object IO.MemoryStream(,[Convert]::FromBase64String($b)); $gz=New-Object IO.Compression.GZipStream($ms,[IO.Compression.CompressionMode]::Decompress); $sr=New-Object IO.StreamReader($gz,[Text.Encoding]::UTF8); $d=ConvertFrom-Json($sr.ReadToEnd()); $sr.Close(); $gz.Close(); $ms.Close(); $enc=New-Object Text.UTF8Encoding($false); foreach($p in $d.PSObject.Properties){ [IO.File]::WriteAllText((Join-Path $HOME $p.Name),$p.Value.c,$enc) }; Write-Host "A30 scripts instalados em $HOME -> rode: python $HOME\\iniciar_a30.py" -ForegroundColor Green }`;
}
