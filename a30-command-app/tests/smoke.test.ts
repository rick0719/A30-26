import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeFullServerContext,
  deleteCriticalErrorLesson,
  deleteMemoryFact,
  recordCriticalErrorAuto,
  searchUnifiedMemory,
  setCriticalErrorResolved,
  upsertCriticalErrorLesson,
  upsertMemoryFact,
} from '../serverMemory.ts';
import {
  captureAndRecordFileBackup,
  getFileBackupById,
  listFileBackups,
  restoreFileBackupToHost,
} from '../serverBackups.ts';
import {
  computeNextRunAt,
  deleteScheduledTask,
  listScheduledTasks,
  toggleScheduledTask,
  upsertScheduledTask,
} from '../serverScheduler.ts';
import { classifyAttachmentKind, inferMimeFromFileName } from '../serverMedia.ts';
import { execFileSync } from 'node:child_process';
import {
  HOST_LAUNCHER_PY,
  HOST_SERVER_SCRIPT_V24,
  HOST_SERVER_VERSION,
  HOST_STACK_SCRIPT_SH,
  HOST_STARTUP_SCRIPT_SH,
  HOST_WINDOWS_BAT,
  HOST_WINDOWS_PS1,
} from '../src/lib/hostScriptTemplate.ts';
import {
  A30_BROWSER_DAEMON_PY,
  A30_BROWSER_DAEMON_VERSION,
} from '../src/lib/browserDaemonTemplate.ts';
import {
  buildHostScriptsZipBuffer,
  buildOsKitZipBuffer,
  buildPosixInstallScript,
  buildWindowsPowerShellInstallScript,
} from '../serverBootstrap.ts';
import {
  OS_CLEANUP_LINUX_SH,
  OS_CLEANUP_MACOS_SH,
  OS_CLEANUP_TERMUX_SH,
  OS_CLEANUP_WINDOWS_PS1,
  OS_KIT_CATALOG,
  type OsKitId,
} from '../src/lib/osKitTemplates.ts';
import {
  buildClientPosixOneLiner,
  buildClientPowerShellOneLiner,
} from '../src/lib/hostBootstrapClient.ts';
import {
  a30SelfHealingEngine,
  adaptShellCommandForOs,
  computeCodeHash,
  deduplicateChatMessages,
  runStagedValidateTestAndHeal,
  validateCodeStatically,
  validateHostPathSafe,
} from '../src/lib/selfHealing.ts';
import {
  consumeOAuthState,
  createOAuthState,
  renderOAuthCallbackHtml,
  validateGithubBranch,
  validateGithubIdentifier,
  validateGithubRepoPath,
} from '../serverGithub.ts';

const BACKUPS_DISK_PATH = path.resolve(process.cwd(), '.local_file_backups.json');

test('serverMemory: upsert fact, search FTS5, and cleanup', () => {
  const uniqueToken = `SmokeFactToken_${Date.now()}`;
  const fact = upsertMemoryFact({
    category: 'system',
    subject: uniqueToken,
    content: `Preferência de teste automatizado ${uniqueToken} em Termux`,
    importance: 2,
    sourceTab: 'dashboard',
  });
  assert.ok(fact.id);
  const found = searchUnifiedMemory(uniqueToken, { limit: 5 });
  assert.ok(found.facts.some((f) => f.id === fact.id));
  assert.equal(deleteMemoryFact(fact.id), true);
});

test('serverMemory: deduplicate critical error lessons, toggle resolved, and auto-detect Signal 9', () => {
  const uniqueSig = `SmokeErrKey_${Date.now()}`;
  const first = upsertCriticalErrorLesson({
    sourceTab: 'code',
    toolName: 'executar_comando',
    errorSummary: `Falha simulada ${uniqueSig} timeout rede`,
    rootCause: 'Causa inicial',
    preventionRule: 'Verificar timeout antes de executar',
    severity: 'high',
  });
  const second = upsertCriticalErrorLesson({
    sourceTab: 'code',
    toolName: 'executar_comando',
    errorSummary: `Falha simulada ${uniqueSig} timeout rede`,
    rootCause: 'Causa inicial expandida para validação',
    preventionRule: 'Verificar timeout antes de executar e usar fallback',
    severity: 'critical',
  });

  assert.equal(second.id, first.id);
  assert.equal(second.occurrences, 2);
  assert.equal(second.severity, 'critical');

  const resolved = setCriticalErrorResolved(first.id, true);
  assert.equal(resolved?.resolved, true);
  assert.equal(deleteCriticalErrorLesson(first.id), true);

  const autoErr = recordCriticalErrorAuto({
    sourceTab: 'server',
    toolName: `smoke_sig9_${Date.now()}`,
    rawError: 'Process completed (signal 9) killed by phantom process killer',
  });
  assert.ok(autoErr);
  assert.equal(autoErr.severity, 'critical');
  assert.match(autoErr.preventionRule, /signal\s*9|diagnosticar_signal9/i);
  assert.equal(deleteCriticalErrorLesson(autoErr.id), true);
});

test('serverMemory: analyzeFullServerContext returns structured verdict and highlights', async () => {
  const report = await analyzeFullServerContext({
    hostUrl: '',
    hostToken: '',
    hostUrlMasked: '',
    activeAuthSessions: 0,
    hostWsConnected: false,
    hostEngine: 'offline',
    skills: [],
    aiLogs: [],
    cacheStats: {
      entries: 0,
      hitRatePct: 0,
      estimatedTokensSaved: 0,
    },
    geminiConfigured: false,
    nvidiaConfigured: false,
    connectorsSnapshot: {
      whatsappState: 'disconnected',
      whatsappRulesActive: 0,
      telegramState: 'disconnected',
      gmailConnected: false,
      pendingApprovals: 0,
      customConnectors: 0,
    },
  });

  assert.ok(['nominal', 'attention', 'critical'].includes(report.healthVerdict));
  assert.ok(report.officialClock.length > 5);
  assert.ok(Array.isArray(report.diagnosticHighlights));
  assert.ok(report.serverRuntime.heapLimitMb > 0);
  assert.ok(report.serverRuntime.heapLimitMb >= report.serverRuntime.heapUsedMb);
  assert.ok(
    report.serverRuntime.heapUsedOfLimitPct >= 0 &&
      report.serverRuntime.heapUsedOfLimitPct <= 100
  );
  assert.ok(
    report.diagnosticHighlights.some((h) => h.includes('Heap V8 real')),
    'Highlights should report real V8 heap limit metric'
  );
});

test('serverBackups: capture snapshot, lookup by ID, and handle offline restore safely', async () => {
  const hadFile = fs.existsSync(BACKUPS_DISK_PATH);
  const originalDisk = hadFile ? fs.readFileSync(BACKUPS_DISK_PATH, 'utf8') : null;

  try {
    const markerPath = `~/smoke_test_${Date.now()}.py`;
    const snap = await captureAndRecordFileBackup({
      hostUrl: '',
      hostToken: '',
      callHostEndpoint: async () => ({ ok: true, status: 200, data: {} }),
      filePath: markerPath,
      knownPreviousContent: 'print("antes")\n',
      newContent: 'print("depois")\n',
      sourceTool: 'smoke_test',
    });

    assert.ok(snap);
    assert.equal(snap.filePath, markerPath);
    assert.equal(snap.previousContent, 'print("antes")\n');

    const listed = listFileBackups(markerPath, 10);
    assert.ok(listed.some((b) => b.id === snap.id));
    assert.equal(getFileBackupById(snap.id)?.id, snap.id);

    const offlineRestore = await restoreFileBackupToHost({
      id: snap.id,
      hostUrl: '',
      hostToken: '',
      callHostEndpoint: async () => ({ ok: true, status: 200, data: {} }),
    });
    assert.equal(offlineRestore.ok, false);
    assert.match(offlineRestore.output, /offline/i);
  } finally {
    if (hadFile && originalDisk !== null) {
      fs.writeFileSync(BACKUPS_DISK_PATH, originalDisk, 'utf8');
    } else if (!hadFile && fs.existsSync(BACKUPS_DISK_PATH)) {
      fs.unlinkSync(BACKUPS_DISK_PATH);
    }
  }
});

test('serverScheduler: computeNextRunAt, upsert, toggle, and delete scheduled task', () => {
  const now = Date.now();
  const nextInterval = computeNextRunAt('interval_minutes', { intervalMinutes: 10, fromMs: now });
  assert.equal(nextInterval, now + 10 * 60_000);

  const nextDaily = computeNextRunAt('daily_time', { dailyTime: '23:59', fromMs: now });
  assert.ok(nextDaily > now);

  const task = upsertScheduledTask({
    name: `Smoke Watchdog ${now}`,
    trigger: 'watchdog',
    intervalMinutes: 5,
    action: 'watchdog_check',
    payload: '',
  });
  assert.ok(task.id.startsWith('sched-'));
  assert.equal(task.enabled, true);
  assert.ok(listScheduledTasks().some((t) => t.id === task.id));

  const paused = toggleScheduledTask(task.id, false);
  assert.equal(paused?.enabled, false);
  assert.equal(paused?.nextRunAt, undefined);

  assert.equal(deleteScheduledTask(task.id), true);
  assert.equal(listScheduledTasks().some((t) => t.id === task.id), false);
});

test('serverMedia: inferMimeFromFileName and classifyAttachmentKind', () => {
  assert.equal(inferMimeFromFileName('foto.png'), 'image/png');
  assert.equal(inferMimeFromFileName('video.mp4'), 'video/mp4');
  assert.equal(inferMimeFromFileName('audio.ogg'), 'audio/ogg');
  assert.equal(inferMimeFromFileName('relatorio.pdf'), 'application/pdf');

  assert.equal(classifyAttachmentKind('foto.png', 'image/png'), 'image');
  assert.equal(classifyAttachmentKind('video.mp4', 'video/mp4'), 'video');
  assert.equal(classifyAttachmentKind('audio.ogg', 'audio/ogg'), 'audio');
  assert.equal(classifyAttachmentKind('script.py', 'text/plain'), 'text');
  assert.equal(classifyAttachmentKind('relatorio.pdf', 'application/pdf'), 'pdf');
});

test('host & browser templates: v29.0 hybrid Windows/Linux/macOS/Termux host, 2-tunnel default, and valid syntax', () => {
  assert.equal(HOST_SERVER_VERSION, '29.0');
  assert.equal(A30_BROWSER_DAEMON_VERSION, '2.7-hybrid');

  assert.match(HOST_SERVER_SCRIPT_V24, /\/processos\/modo_enxuto/);
  assert.match(HOST_SERVER_SCRIPT_V24, /def detectar_perfil_ambiente/);
  assert.match(HOST_SERVER_SCRIPT_V24, /def _ancestor_pids_sync/);
  assert.match(HOST_SERVER_SCRIPT_V24, /def _descobrir_shell/);
  assert.match(HOST_SERVER_SCRIPT_V24, /def _montar_argv_shell_windows/);
  assert.match(HOST_SERVER_SCRIPT_V24, /def _listar_discos_windows_ctypes/);
  assert.match(HOST_SERVER_SCRIPT_V24, /def _encontrar_nvidia_smi_windows/);
  assert.match(HOST_SERVER_SCRIPT_V24, /MSAcpi_ThermalZoneTemperature/);
  assert.match(HOST_SERVER_SCRIPT_V24, /LibreHardwareMonitor/);
  assert.match(HOST_SERVER_SCRIPT_V24, /"killSafety": kill_safety/);
  assert.match(HOST_SERVER_SCRIPT_V24, /"friendlyLabel": friendly_label/);
  assert.match(HOST_SERVER_SCRIPT_V24, /post_kill_processos_lote/);
  assert.match(HOST_SERVER_SCRIPT_V24, /com\.termux/);

  assert.match(HOST_STACK_SCRIPT_SH, /_supervisionar_app/);
  assert.match(HOST_STACK_SCRIPT_SH, /_garantir_node_funcional/);
  assert.match(HOST_STACK_SCRIPT_SH, /\.a30_app_port/);
  assert.match(HOST_STACK_SCRIPT_SH, /--com-app/);
  assert.match(HOST_STACK_SCRIPT_SH, /--1-tunel/);
  assert.match(HOST_STACK_SCRIPT_SH, /A30_TUNEIS="\$\{A30_TUNEIS:-2\}"/);
  assert.match(HOST_STACK_SCRIPT_SH, /--max-old-space-size=(256|384)/);
  assert.match(HOST_STACK_SCRIPT_SH, /_http_ok/);
  assert.doesNotMatch(HOST_STACK_SCRIPT_SH, /ERRO_PAINEL_LOCAL_PORTA_/);
  assert.doesNotMatch(HOST_STACK_SCRIPT_SH, /ERRO_API_LOCAL_PORTA_/);

  assert.match(HOST_LAUNCHER_PY, /A30_TELEGRAM_TOKEN/);
  assert.match(HOST_LAUNCHER_PY, /A30_CHAT_ID/);
  assert.match(HOST_LAUNCHER_PY, /_aguardar_http/);
  assert.match(HOST_LAUNCHER_PY, /_node_funciona/);
  assert.match(HOST_LAUNCHER_PY, /iniciar_a30|cloudflared/i);
  assert.doesNotMatch(HOST_LAUNCHER_PY, /ERRO_PAINEL_LOCAL_PORTA_/);
  assert.doesNotMatch(HOST_LAUNCHER_PY, /ERRO_API_LOCAL_PORTA_/);
  assert.match(HOST_WINDOWS_BAT, /%USERPROFILE%\\iniciar_a30\.py/);
  assert.match(HOST_WINDOWS_PS1, /iniciar_a30\.py/);

  assert.match(OS_CLEANUP_TERMUX_SH, /libicu/);
  assert.match(OS_CLEANUP_TERMUX_SH, /node -v/);

  assert.match(A30_BROWSER_DAEMON_PY, /--renderer-process-limit=1/);
  assert.match(A30_BROWSER_DAEMON_PY, /_preparar_ram_e_zumbis/);
  assert.match(A30_BROWSER_DAEMON_PY, /_garantir_tmpdir_browser/);
  assert.match(A30_BROWSER_DAEMON_PY, /GlobalMemoryStatusEx/);

  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSrc, /varredura_rede\.py/);
  assert.match(serverSrc, /\/api\/host\/telegram-config/);

  execFileSync('python3', ['-W', 'error::DeprecationWarning', '-W', 'error::SyntaxWarning', '-c', 'import sys; compile(sys.stdin.read(), "servidor_a30.py", "exec")'], {
    input: HOST_SERVER_SCRIPT_V24,
    encoding: 'utf8',
  });
  execFileSync('python3', ['-W', 'error::DeprecationWarning', '-W', 'error::SyntaxWarning', '-c', 'import sys; compile(sys.stdin.read(), "iniciar_a30.py", "exec")'], {
    input: HOST_LAUNCHER_PY,
    encoding: 'utf8',
  });
  execFileSync('python3', ['-W', 'error::DeprecationWarning', '-W', 'error::SyntaxWarning', '-c', 'import sys; compile(sys.stdin.read(), "browser_daemon.py", "exec")'], {
    input: A30_BROWSER_DAEMON_PY,
    encoding: 'utf8',
  });
  execFileSync('bash', ['-n'], {
    input: HOST_STARTUP_SCRIPT_SH,
    encoding: 'utf8',
  });
  execFileSync('bash', ['-n'], {
    input: HOST_STACK_SCRIPT_SH,
    encoding: 'utf8',
  });
});

test('serverBootstrap & hostBootstrapClient: scripts ZIP integrity, bash installer syntax, and offline 1-liners', async () => {
  const zipBuf = buildHostScriptsZipBuffer();
  assert.ok(zipBuf.length > 20_000, 'Compressed scripts ZIP should be populated');

  const verifiedNamesRaw = execFileSync(
    'python3',
    [
      '-c',
      'import base64, io, json, sys, zipfile; z=zipfile.ZipFile(io.BytesIO(base64.b64decode(sys.stdin.read()))); bad=z.testzip(); assert bad is None, f"Corrupt entry: {bad}"; print(json.dumps(z.namelist()))',
    ],
    {
      input: zipBuf.toString('base64'),
      encoding: 'utf8',
    }
  );
  const names = JSON.parse(verifiedNamesRaw.trim()) as string[];
  for (const expected of [
    'servidor_a30_v27.py',
    'start_a30.sh',
    'subir_tudo_a30.sh',
    'iniciar_a30.py',
    'subir_tudo_a30.bat',
    'subir_tudo_a30.ps1',
    '.a30_browser_daemon.py',
    'LEIA_ME.txt',
  ]) {
    assert.ok(names.includes(expected), `Missing ${expected} in scripts ZIP`);
  }

  const posixInstall = buildPosixInstallScript();
  execFileSync('bash', ['-n'], { input: posixInstall, encoding: 'utf8' });
  assert.match(posixInstall, /__A30_BUNDLE_EOF__/);

  const psInstall = buildWindowsPowerShellInstallScript();
  assert.match(psInstall, /GZipStream/);

  const posixOneLiner = await buildClientPosixOneLiner();
  assert.ok(posixOneLiner.startsWith("python3 -c 'import base64,gzip,json,os;"));
  const psOneLiner = await buildClientPowerShellOneLiner();
  assert.match(psOneLiner, /FromBase64String/);

  execFileSync('bash', ['-n'], { input: OS_CLEANUP_TERMUX_SH, encoding: 'utf8' });
  execFileSync('bash', ['-n'], { input: OS_CLEANUP_LINUX_SH, encoding: 'utf8' });
  execFileSync('bash', ['-n'], { input: OS_CLEANUP_MACOS_SH, encoding: 'utf8' });
  assert.match(OS_CLEANUP_WINDOWS_PS1, /Resolve-RealPythonExe/);
  assert.match(OS_CLEANUP_WINDOWS_PS1, /Repair-WindowsPyStdlib/);
  assert.match(OS_CLEANUP_WINDOWS_PS1, /Removendo venv quebrado\/obsoleto/);
  assert.match(HOST_LAUNCHER_PY, /def _py_exec_funciona/);
  assert.match(OS_CLEANUP_WINDOWS_PS1, /Push-Location \$env:TEMP/);
  assert.match(OS_CLEANUP_WINDOWS_PS1, /Modulos Python pendentes/);
  assert.equal(/[^\x00-\x7F]/.test(OS_CLEANUP_WINDOWS_PS1), false, 'OS_CLEANUP_WINDOWS_PS1 must stay pure 7-bit ASCII for PowerShell 5.1');
  assert.equal(/[^\x00-\x7F]/.test(HOST_WINDOWS_PS1), false, 'HOST_WINDOWS_PS1 must stay pure 7-bit ASCII for PowerShell 5.1');
  assert.equal(
    validateHostPathSafe('~/AppData/Local/Programs/Python/Python313/Lib/subprocess.py', 'C:\\Users\\snop0'),
    null
  );

  for (const [psName, psSrc] of [
    ['OS_CLEANUP_WINDOWS_PS1', OS_CLEANUP_WINDOWS_PS1],
    ['HOST_WINDOWS_PS1', HOST_WINDOWS_PS1],
  ] as const) {
    const psLines = psSrc.split('\n');
    let braceDepth = 0;
    let parenDepth = 0;
    for (let i = 0; i < psLines.length; i++) {
      const ln = psLines[i];
      if (ln.trim().startsWith('#')) continue;
      let inSq = false;
      let inDq = false;
      for (let j = 0; j < ln.length; j++) {
        const c = ln[j];
        if (inDq && c === '`' && j + 1 < ln.length) {
          j++;
          continue;
        }
        if (!inSq && c === '"') {
          inDq = !inDq;
          continue;
        }
        if (!inDq && c === "'") {
          inSq = !inSq;
          continue;
        }
        if (!inSq && !inDq) {
          if (c === '{') braceDepth++;
          else if (c === '}') braceDepth--;
          else if (c === '(') parenDepth++;
          else if (c === ')') parenDepth--;
        }
      }
      assert.equal(inSq || inDq, false, `${psName} unclosed quote on line ${i + 1}: ${ln}`);
      assert.ok(braceDepth >= 0 && parenDepth >= 0, `${psName} unmatched closing delimiter on line ${i + 1}`);
    }
    assert.equal(braceDepth, 0, `${psName} unbalanced { }`);
    assert.equal(parenDepth, 0, `${psName} unbalanced ( )`);
  }

  for (const kit of OS_KIT_CATALOG) {
    const osBuf = buildOsKitZipBuffer(kit.id as OsKitId, {
      includeApp: true,
      skipDistBuild: true,
    });
    assert.ok(osBuf.length > 50_000, `${kit.zipFilename} should include scripts and app`);
    const osEntriesRaw = execFileSync(
      'python3',
      [
        '-c',
        'import io, json, sys, zipfile; raw=sys.stdin.buffer.read(); z=zipfile.ZipFile(io.BytesIO(raw)); bad=z.testzip(); assert bad is None, f"Corrupt entry: {bad}"; assert b"7950879239" not in raw, "Unexpected token"; ps_names=[n for n in z.namelist() if n.endswith(".ps1")]; assert all(z.read(n).startswith(b"\\xef\\xbb\\xbf") for n in ps_names), "PS1 must carry UTF-8 BOM"; print(json.dumps(z.namelist()))',
      ],
      {
        input: osBuf,
        encoding: 'utf8',
      }
    );
    const osNames = JSON.parse(osEntriesRaw.trim()) as string[];
    assert.ok(osNames.includes('servidor_a30_v27.py'));
    assert.ok(osNames.includes('iniciar_a30.py'));
    assert.ok(osNames.includes('a30-command-app/package.json'));
    assert.ok(osNames.includes('a30-command-app/server.ts'));
    assert.ok(osNames.includes('a30-command-app/dist/index.html'));

    if (kit.id === 'windows') {
      assert.ok(osNames.includes('limpar_e_instalar_windows.ps1'));
      assert.ok(osNames.includes('limpar_e_instalar_windows.bat'));
      assert.ok(!osNames.includes('subir_tudo_a30.sh'));
    } else {
      assert.ok(osNames.includes(`limpar_e_instalar_${kit.id}.sh`));
      assert.ok(!osNames.includes('subir_tudo_a30.bat'));
    }
  }
});

test('selfHealing: static pre-flight validator and deterministic knowledge patterns', () => {
  const bashBad = 'curl -fsSL http://127.0.0.1:80/api\r\n';
  const staticBash = validateCodeStatically(bashBad, 'bash');
  assert.ok(staticBash.issues.some((i) => i.code === 'CRLF_NORMALIZED'));
  assert.ok(staticBash.issues.some((i) => i.code === 'SUSPICIOUS_PORT_80'));
  assert.ok(!staticBash.normalizedCode.includes('\r'));

  const pyBad = 'open("~/dados.txt", "r")';
  const staticPy = validateCodeStatically(pyBad, 'python');
  assert.ok(staticPy.issues.some((i) => i.code === 'PY_UNEXPANDED_TILDE'));

  const curlErr = 'curl: (7) Failed to connect to 127.0.0.1 port 80 after 0 ms: Couldn\'t connect [EXIT 7]';
  const curlDetect = a30SelfHealingEngine.detectExecutionError(curlErr, 'bash');
  assert.equal(curlDetect.hasError, true);
  assert.equal(curlDetect.exitCode, 7);
  const matches = a30SelfHealingEngine.searchLocalKnowledge(
    curlDetect.stderr,
    'curl -s http://127.0.0.1:80/health',
    'bash'
  );
  assert.ok(matches.some((m) => m.id === 'curl_local_wrong_port'));
  const patch = matches.find((m) => m.id === 'curl_local_wrong_port')?.deterministicPatch;
  assert.ok(patch && patch.patchedCode.includes(':8000'));

  const chromeMatches = a30SelfHealingEngine.searchLocalKnowledge(
    'selenium.common.exceptions.SessionNotCreatedException: Chrome instance exited',
    'webdriver.Chrome()',
    'python'
  );
  assert.ok(chromeMatches.some((m) => m.id === 'chrome_exited_lowram'));
});

test('selfHealing: 2-phase 6-attempt pipeline escalates to web search on attempt 4 and blocks unfixable code', async () => {
  let webSearchCount = 0;
  const seenAiHashes: string[] = [];

  const healed = await runStagedValidateTestAndHeal({
    skillName: 'smoke_web_escalation',
    skillTitle: 'Smoke Escalation',
    language: 'bash',
    initialCode: '#!/usr/bin/env bash\necho "broken" && exit 1\n',
    maxAttempts: 6,
    maxFastAttempts: 3,
    runSandboxSyntax: async (code) => ({
      ok: true,
      exitCode: 0,
      stdout: '',
      stderr: '',
      combinedOutput: '',
      command: `bash -n (${code.length}B)`,
    }),
    runSandboxExec: async (code) => {
      if (code.includes('fixed_after_web')) {
        return {
          ok: true,
          exitCode: 0,
          stdout: 'OK_SANDBOX',
          stderr: '',
          combinedOutput: '[STDOUT]\nOK_SANDBOX\n[EXIT 0]',
          command: 'bash sandbox',
        };
      }
      return {
        ok: false,
        exitCode: 1,
        stdout: '',
        stderr: 'custom error XYZ',
        combinedOutput: '[STDERR]\ncustom error XYZ\n[EXIT 1]',
        command: 'bash sandbox',
      };
    },
    searchWebByFocus: async (query) => {
      webSearchCount += 1;
      return [
        {
          title: `Forum fix for ${query}`,
          url: 'https://stackoverflow.com/questions/123456',
          snippet: 'Use fixed_after_web flag in Termux',
          source: 'StackOverflow',
        },
      ];
    },
    synthesizePatchWithAi: async (ctx) => {
      seenAiHashes.push(computeCodeHash(ctx.currentCode));
      if (ctx.phase === 'web_research' && ctx.attemptNumber === 4) {
        assert.ok(ctx.webFindings.length > 0, 'Phase 2 must inject web findings');
        assert.ok(ctx.forbiddenCodeHashes.length >= 1, 'Must pass forbidden code hashes');
        return {
          proposedCode: '#!/usr/bin/env bash\necho "fixed_after_web"\n',
          diagnosis: 'Applied web forum fix',
        };
      }
      return {
        proposedCode: `#!/usr/bin/env bash\necho "attempt_${ctx.attemptNumber}" && exit 1\n`,
        diagnosis: `Fast attempt ${ctx.attemptNumber}`,
      };
    },
  });

  assert.equal(healed.approvedForSave, true);
  assert.equal(healed.phaseReached, 'web_research');
  assert.ok(webSearchCount >= 1);
  assert.ok(healed.finalCode.includes('fixed_after_web'));
  assert.ok(seenAiHashes.length >= 3);

  const blocked = await runStagedValidateTestAndHeal({
    skillName: 'smoke_always_fail',
    skillTitle: 'Smoke Fail',
    language: 'bash',
    initialCode: '#!/usr/bin/env bash\nexit 2\n',
    maxAttempts: 6,
    maxFastAttempts: 3,
    runSandboxSyntax: async () => ({
      ok: true,
      exitCode: 0,
      stdout: '',
      stderr: '',
      combinedOutput: '',
      command: 'bash -n',
    }),
    runSandboxExec: async () => ({
      ok: false,
      exitCode: 2,
      stdout: '',
      stderr: 'persistent failure',
      combinedOutput: '[STDERR]\npersistent failure\n[EXIT 2]',
      command: 'bash sandbox',
    }),
    searchWebByFocus: async () => [],
    synthesizePatchWithAi: async (ctx) => ({
      // Deliberately repeat identical code to test anti-repeat fallback/blocking
      proposedCode:
        ctx.attemptNumber === 1
          ? '#!/usr/bin/env bash\nexit 2\n'
          : `#!/usr/bin/env bash\necho "variant_${ctx.attemptNumber}"\nexit 2\n`,
      diagnosis: `Attempt ${ctx.attemptNumber}`,
    }),
  });

  assert.equal(blocked.approvedForSave, false);
  assert.equal(blocked.attemptsUsed, 6);
  assert.equal(blocked.phaseReached, 'web_research');
  assert.equal(blocked.attempts.length, 6);
});

test('serverGithub: OAuth single-use state+nonce binding, path traversal guards, callback XSS escaping, and .env.example', () => {
  const { state, nonce } = createOAuthState();
  assert.ok(state.length >= 32);
  assert.ok(nonce.length >= 32);

  // Wrong nonce consumes state and fails
  const wrong = createOAuthState();
  assert.equal(consumeOAuthState(wrong.state, 'tampered_nonce'), false);
  // Replaying consumed state must fail even with real nonce
  assert.equal(consumeOAuthState(wrong.state, wrong.nonce), false);

  // Valid pair succeeds once, then replay fails
  assert.equal(consumeOAuthState(state, nonce), true);
  assert.equal(consumeOAuthState(state, nonce), false);

  // Identifier, branch & repo path validation
  assert.equal(validateGithubIdentifier('rick0719', 'Owner'), 'rick0719');
  assert.throws(() => validateGithubIdentifier('../etc', 'Owner'));
  assert.equal(validateGithubRepoPath('/src//components/App.tsx/'), 'src/components/App.tsx');
  assert.equal(validateGithubRepoPath('', true), '');
  assert.throws(() => validateGithubRepoPath('../secret/.env'));
  assert.throws(() => validateGithubRepoPath('src/../../passwd'));
  assert.throws(() => validateGithubRepoPath('src/file\0name.txt'));
  assert.equal(validateGithubBranch('feat/github-oauth'), 'feat/github-oauth');
  assert.throws(() => validateGithubBranch('bad..branch'));

  // Callback HTML output & script tag escaping
  const okHtml = renderOAuthCallbackHtml(true);
  assert.match(okHtml, /OAUTH_AUTH_SUCCESS/);
  assert.match(okHtml, /window\.opener\.postMessage/);
  const errHtml = renderOAuthCallbackHtml(false, '</script><img src=x>');
  assert.match(errHtml, /OAUTH_AUTH_ERROR/);
  assert.doesNotMatch(errHtml, /<\/script><img/);
  assert.match(errHtml, /\\u003c\/script>/);

  // Ensure .env.example declares GitHub OAuth keys without hardcoded secrets
  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  assert.match(envExample, /GITHUB_CLIENT_ID=""/);
  assert.match(envExample, /GITHUB_CLIENT_SECRET=""/);
});

test('Venom OS symbiosis: Windows paths, PowerShell command adaptation, deduplication, and unconditional python3 wrapper', () => {
  // 1. validateHostPathSafe normalizes Windows host home paths and rejects traversal/system dirs
  assert.equal(
    validateHostPathSafe('C:\\Users\\snop0\\agente_a30\\bot1.py', 'C:\\Users\\snop0'),
    '~/agente_a30/bot1.py'
  );
  assert.equal(
    validateHostPathSafe('c:/users/snop0', 'C:\\Users\\snop0'),
    '~'
  );
  assert.equal(
    validateHostPathSafe('%USERPROFILE%\\agente_a30\\main.py', 'C:\\Users\\snop0'),
    '~/agente_a30/main.py'
  );
  assert.equal(
    validateHostPathSafe('$env:USERPROFILE/agente_a30/app.py', 'C:\\Users\\snop0'),
    '~/agente_a30/app.py'
  );
  assert.equal(
    validateHostPathSafe('C:\\Windows\\System32\\cmd.exe', 'C:\\Users\\snop0'),
    null
  );
  assert.equal(
    validateHostPathSafe('C:\\Users\\snop0\\..\\Other\\secret.txt', 'C:\\Users\\snop0'),
    null
  );

  // 2. adaptShellCommandForOs translates Bash/CMD idioms for Windows PowerShell outside quotes
  assert.equal(
    adaptShellCommandForOs('ls 2>/dev/null || true', 'windows', 'powershell'),
    'ls 2>$null; $true'
  );
  assert.equal(
    adaptShellCommandForOs('dir %USERPROFILE% | head -n 20', 'windows', 'powershell'),
    'dir $env:USERPROFILE | Select-Object -First 20'
  );
  assert.equal(
    adaptShellCommandForOs('Get-Content log.txt | tail -n 10', 'windows', 'powershell'),
    'Get-Content log.txt | Select-Object -Last 10'
  );
  assert.equal(
    adaptShellCommandForOs('timeout /t 3 /nobreak && python app.py', 'windows', 'powershell'),
    'Start-Sleep -Seconds 3; if ($?) { python app.py }'
  );
  assert.equal(
    adaptShellCommandForOs('echo "keep && || 2>/dev/null inside quotes"', 'windows', 'powershell'),
    'echo "keep && || 2>/dev/null inside quotes"'
  );
  assert.equal(
    adaptShellCommandForOs('tail -n 20 ~/servidor_a30.log 2>/dev/null || true', 'linux', 'bash'),
    'tail -n 20 ~/servidor_a30.log 2>/dev/null || true'
  );

  // 3. deduplicateChatMessages collapses UUID vs usr-/ast- duplicate pairs while preserving richer toolSteps
  const now = Date.now();
  const deduped = deduplicateChatMessages([
    { id: 'client-uuid-1', role: 'user', content: 'Liste meus repos', timestamp: now },
    { id: 'usr-abc123', role: 'user', content: 'Liste meus repos', timestamp: now + 500 },
    {
      id: 'client-uuid-2',
      role: 'assistant',
      content: 'Aqui estão seus 2 repositórios.',
      timestamp: now + 2000,
    },
    {
      id: 'ast-def456',
      role: 'assistant',
      content: 'Aqui estão seus 2 repositórios.',
      timestamp: now + 2300,
      toolSteps: [{ id: 't1', name: 'github_listar_repositorios' }],
    },
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].id, 'client-uuid-1');
  assert.equal(deduped[1].id, 'ast-def456');
  assert.equal(deduped[1].toolSteps?.length, 1);

  // 4. Host template unconditionally wraps python3/python & reports symbiosis metadata
  assert.match(HOST_SERVER_SCRIPT_V24, /function global:python3 \{/);
  assert.match(HOST_SERVER_SCRIPT_V24, /function global:python \{/);
  assert.doesNotMatch(HOST_SERVER_SCRIPT_V24, /if \(-not \(Get-Command python3/);
  assert.match(HOST_SERVER_SCRIPT_V24, /"symbiosis": \{/);
  assert.match(HOST_SERVER_SCRIPT_V24, /"shellFlavor": shell_flavor/);

  // 5. Server log readers no longer send broken POSIX tail+|| pipelines to Windows PowerShell
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const serverMemSrc = fs.readFileSync(path.resolve(process.cwd(), 'serverMemory.ts'), 'utf8');
  assert.doesNotMatch(serverSrc, /tail -n \$\{nLines\} \$\{p\} 2>\/dev\/null \|\| true/);
  assert.doesNotMatch(serverMemSrc, /tail -n 60 ~\/servidor_a30\.log 2>\/dev\/null/);
});



