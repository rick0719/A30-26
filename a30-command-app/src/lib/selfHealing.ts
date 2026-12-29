export interface ExecutionErrorDetection {
  hasError: boolean;
  exitCode: number | null;
  stderr: string;
  summary: string;
  detectedLanguage?: string;
}

export interface SelfHealingWebFinding {
  title: string;
  url: string;
  snippet: string;
  source?: string;
}

export interface KnowledgeMatch {
  id: string;
  category: 'python' | 'pillow' | 'cli' | 'termux' | 'bash' | 'node' | 'go' | 'permissions';
  title: string;
  cause: string;
  resolution: string;
  suggestedDeps?: string[];
  deterministicPatch?: {
    patchedCode: string;
    diffSummary: string;
  } | null;
}

export interface SelfHealingProposal {
  id: string;
  skillId: string;
  skillName: string;
  skillTitle: string;
  language: string;
  exitCode: number | null;
  stderrExcerpt: string;
  errorSummary: string;
  source: 'local_knowledge' | 'web_research' | 'hybrid_ai';
  matchedPatterns: Array<{
    id: string;
    title: string;
    cause: string;
    resolution: string;
    suggestedDeps?: string[];
  }>;
  webFindings: SelfHealingWebFinding[];
  diagnosis: string;
  originalCode: string;
  proposedCode: string;
  diffSummary: string;
  dependenciesToInstall: string[];
  confidence: 'high' | 'medium' | 'low';
  status: 'pending_review' | 'applied' | 'dismissed';
  createdAt: number;
}

export interface SelfHealingSkillInput {
  id: string;
  name: string;
  title: string;
  language: string;
  code: string;
  dependencies?: string[];
  description?: string;
}

export interface SelfHealingContextSnapshot {
  projectGoal?: string;
  filePath?: string;
  command?: string;
  linkedFiles?: Array<{ path: string; content: string }>;
  skillsSummary?: string;
  terminalHistory?: Array<{ cmd: string; mode: string; output: string }>;
  runtimes?: Record<string, unknown>;
}

export interface SelfHealingAnalyzeOptions {
  skill: SelfHealingSkillInput;
  rawOutput: string;
  context?: SelfHealingContextSnapshot;
  searchWeb?: (query: string) => Promise<SelfHealingWebFinding[]>;
  synthesizePatchWithAi?: (ctx: {
    skill: SelfHealingSkillInput;
    detection: ExecutionErrorDetection;
    matchedPatterns: KnowledgeMatch[];
    deterministicCode: string | null;
    webFindings: SelfHealingWebFinding[];
    context?: SelfHealingContextSnapshot;
  }) => Promise<{
    proposedCode?: string;
    diagnosis?: string;
    diffSummary?: string;
    dependenciesToInstall?: string[];
  } | null>;
}

export interface SelfHealingAnalysisResult {
  detected: boolean;
  detection: ExecutionErrorDetection;
  proposal: SelfHealingProposal | null;
}

export interface ScriptInterceptionOptions {
  command?: string;
  filePath?: string;
  language?: string;
  sourceCode?: string;
  rawOutput: string;
  autoApply?: boolean;
  context?: SelfHealingContextSnapshot;
  readHostFile?: (path: string) => Promise<string | null>;
  writeHostFile?: (path: string, content: string) => Promise<boolean>;
  installPackages?: (packages: string[], language: string) => Promise<string>;
  reRunCommand?: (command: string) => Promise<string>;
  searchWeb?: (query: string) => Promise<SelfHealingWebFinding[]>;
  synthesizePatchWithAi?: SelfHealingAnalyzeOptions['synthesizePatchWithAi'];
}

export interface ScriptInterceptionResult {
  detected: boolean;
  detection: ExecutionErrorDetection;
  healedAutomatically: boolean;
  appliedActions: string[];
  installedDeps: string[];
  targetFilePath?: string;
  patchedCode?: string;
  finalOutput: string;
  proposal: SelfHealingProposal | null;
}

export interface HostLogSandboxCheck {
  name: string;
  command: string;
  passed: boolean;
  output: string;
}

export interface HostLogSandboxHealProposal {
  id: string;
  targetFilePath: string;
  backupPath: string;
  sandboxDir: string;
  diagnosisSummary: string;
  rootCause: string;
  unifiedDiff: string;
  originalCode: string;
  proposedCode: string;
  checks: HostLogSandboxCheck[];
  sandboxPassed: boolean;
  attemptsUsed: number;
  webFindings: SelfHealingWebFinding[];
  status: 'ready_for_review' | 'validation_failed' | 'applied';
  createdAt: number;
}

export interface StaticValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  fixHint: string;
}

export interface StaticValidationResult {
  ok: boolean;
  normalizedCode: string;
  issues: StaticValidationIssue[];
  summary: string;
}

export interface SandboxCheckOutput {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  combinedOutput: string;
  command: string;
  logsTail?: string;
}

export interface AttemptJournalEntry {
  attempt: number;
  phase: 'fast_local' | 'web_research';
  stage: 'static_lint' | 'sandbox_syntax' | 'sandbox_exec' | 'healed';
  passed: boolean;
  exitCode: number | null;
  stdoutExcerpt: string;
  stderrExcerpt: string;
  logsSummary: string;
  webQueriesUsed: string[];
  webSources: string[];
  codeHash: string;
  changeSummary: string;
  durationMs: number;
}

export interface StagedProgressEvent {
  stage:
    | 'static'
    | 'sandbox_syntax'
    | 'sandbox_exec'
    | 'heal_fast'
    | 'web_research'
    | 'heal_web'
    | 'verified'
    | 'blocked';
  attempt: number;
  maxAttempts: number;
  phase: 'fast_local' | 'web_research';
  message: string;
  detail?: string;
}

export interface StagedHealPipelineOptions {
  skillName: string;
  skillTitle: string;
  language: string;
  initialCode: string;
  dependencies?: string[];
  description?: string;
  testArgs?: string;
  hostProfileSummary?: string;
  hostLogsTail?: string;
  maxAttempts?: number;
  maxFastAttempts?: number;
  runSandboxSyntax: (code: string, language: string) => Promise<SandboxCheckOutput>;
  runSandboxExec?: (
    code: string,
    language: string,
    args?: string
  ) => Promise<SandboxCheckOutput>;
  searchWebByFocus?: (
    query: string,
    focus: 'all' | 'stackoverflow' | 'github' | 'reddit' | 'forums' | 'docs'
  ) => Promise<SelfHealingWebFinding[]>;
  installPackages?: (packages: string[], language: string) => Promise<string>;
  synthesizePatchWithAi?: (ctx: {
    skillName: string;
    skillTitle: string;
    language: string;
    currentCode: string;
    attemptNumber: number;
    maxAttempts: number;
    phase: 'fast_local' | 'web_research';
    stderr: string;
    stdout: string;
    exitCode: number | null;
    staticIssues: StaticValidationIssue[];
    matchedPatterns: KnowledgeMatch[];
    deterministicCode: string | null;
    webFindings: SelfHealingWebFinding[];
    previousAttempts: AttemptJournalEntry[];
    forbiddenCodeHashes: string[];
    hostProfileSummary?: string;
    hostLogsTail?: string;
    forceAlternativeApproach: boolean;
  }) => Promise<{
    proposedCode?: string;
    diagnosis?: string;
    diffSummary?: string;
    dependenciesToInstall?: string[];
  } | null>;
  onProgress?: (ev: StagedProgressEvent) => void;
}

export interface StagedHealPipelineResult {
  approvedForSave: boolean;
  finalCode: string;
  originalCode: string;
  attemptsUsed: number;
  maxAttempts: number;
  phaseReached: 'fast_local' | 'web_research';
  verifiedScope: 'host_sandbox' | 'local_static';
  checksSummary: string[];
  installedDeps: string[];
  webFindings: SelfHealingWebFinding[];
  attempts: AttemptJournalEntry[];
  finalDiagnosis: string;
  finalOutput: string;
}

interface KnowledgePatternDef {
  id: string;
  category: KnowledgeMatch['category'];
  title: string;
  regex: RegExp;
  cause: string;
  resolution: string;
  extractDeps?: (stderr: string) => string[];
  tryDeterministicPatch?: (
    code: string,
    stderr: string,
    language: string
  ) => { patchedCode: string; diffSummary: string } | null;
}

const PYTHON_IMPORT_TO_PKG: Record<string, string> = {
  PIL: 'pillow',
  cv2: 'opencv-python',
  bs4: 'beautifulsoup4',
  yaml: 'pyyaml',
  dotenv: 'python-dotenv',
  sklearn: 'scikit-learn',
  Crypto: 'pycryptodome',
  dns: 'dnspython',
  nmap: 'python-nmap',
  telethon: 'telethon',
  requests: 'requests',
  selenium: 'selenium',
  playwright: 'playwright',
  numpy: 'numpy',
  pandas: 'pandas',
  matplotlib: 'matplotlib',
  qrcode: 'qrcode',
  psutil: 'psutil',
  httpx: 'httpx',
  aiohttp: 'aiohttp',
  fastapi: 'fastapi',
  uvicorn: 'uvicorn',
  rich: 'rich',
};

const LOCAL_KNOWLEDGE_PATTERNS: KnowledgePatternDef[] = [
  {
    id: 'pillow_textsize_removed',
    category: 'pillow',
    title: 'Pillow >= 10 removeu ImageDraw.textsize / ImageFont.getsize',
    regex: /has no attribute ['"]textsize['"]|has no attribute ['"]getsize['"]|ImageDraw.*textsize/i,
    cause:
      'Versões modernas do Pillow (>= 10.0.0) no Termux removeram os métodos legados draw.textsize() e font.getsize().',
    resolution:
      'Substituir por draw.textbbox((0, 0), texto, font=fonte) calculando (bbox[2]-bbox[0], bbox[3]-bbox[1]) ou usar draw.textlength().',
    extractDeps: () => ['pillow'],
    tryDeterministicPatch: (code, _stderr, language) => {
      if (language !== 'python' || !/\.textsize\s*\(/.test(code)) return null;
      const helper = [
        'def _a30_text_size(draw, text, font=None):',
        '    bbox = draw.textbbox((0, 0), str(text), font=font)',
        '    return (bbox[2] - bbox[0], bbox[3] - bbox[1])',
        '',
      ].join('\n');

      let updated = code.replace(
        /(\b[A-Za-z_][A-Za-z0-9_]*)\.textsize\s*\(/g,
        '_a30_text_size($1, '
      );
      if (!updated.includes('def _a30_text_size(')) {
        const importEndMatch = updated.match(/(?:^(?:from|import)\s+[^\n]+\n)+/m);
        if (importEndMatch && importEndMatch.index !== undefined) {
          const insertPos = importEndMatch.index + importEndMatch[0].length;
          updated = `${updated.slice(0, insertPos)}\n${helper}${updated.slice(insertPos)}`;
        } else {
          updated = `${helper}\n${updated}`;
        }
      }
      if (updated === code) return null;
      return {
        patchedCode: updated,
        diffSummary:
          'Substituiu draw.textsize() pelo helper _a30_text_size() baseado em draw.textbbox() (Pillow >= 10).',
      };
    },
  },
  {
    id: 'argparse_missing_required',
    category: 'cli',
    title: 'Argumentos CLI obrigatórios no argparse sem valor padrão',
    regex: /the following arguments are required:|error:\s*argument\s+[^\s]+\s+is required|unrecognized arguments:/i,
    cause:
      'O script exige flags obrigatórias no argparse sem valores default ou recebeu argumentos incompatíveis na chamada.',
    resolution:
      'Adicionar defaults inteligentes no argparse (ex: --prompt com texto padrão e --output_path apontando para $HOME/agente_a30/) e expandir caminhos com os.path.expanduser.',
    tryDeterministicPatch: (code, _stderr, language) => {
      if (language !== 'python' || !code.includes('add_argument')) return null;
      let updated = code;
      let changed = false;

      if (/required\s*=\s*True/.test(updated)) {
        updated = updated.replace(
          /(add_argument\([^\n)]*--(?:output_path|output|out|format|prompt|title|width|height)[^\n)]*?),\s*required\s*=\s*True/g,
          (_full, head: string) => {
            changed = true;
            if (/--output(?:_path)?/.test(head)) {
              return `${head}, default=os.path.expanduser("~/agente_a30/skill_output.png")`;
            }
            if (/--format/.test(head)) {
              return `${head}, default="png"`;
            }
            if (/--prompt/.test(head)) {
              return `${head}, default="Imagem gerada pelo A30"`;
            }
            return `${head}, default=""`;
          }
        );
      }

      if (changed && !/\bimport\s+os\b/.test(updated)) {
        updated = `import os\n${updated}`;
      }

      if (!changed || updated === code) return null;
      return {
        patchedCode: updated,
        diffSummary:
          'Adicionou valores padrão seguros no argparse para evitar falha [EXIT 2] quando flags opcionais forem omitidas.',
      };
    },
  },
  {
    id: 'python_missing_module',
    category: 'python',
    title: 'Módulo Python ausente no ambiente Termux',
    regex: /ModuleNotFoundError:\s*No module named\s+['"]([^'"]+)['"]|ImportError:\s*No module named\s+([^\s'"]+)/i,
    cause: 'A biblioteca Python importada pelo script ainda não está instalada no ambiente atual.',
    resolution: 'Instalar o pacote via pip install (ou pkg install python-...) e declarar na lista de dependências.',
    extractDeps: (stderr) => {
      const m = stderr.match(/No module named\s+['"]?([A-Za-z0-9_.-]+)['"]?/i);
      if (!m) return [];
      const rootMod = m[1].split('.')[0];
      return [PYTHON_IMPORT_TO_PKG[rootMod] || rootMod.toLowerCase()];
    },
  },
  {
    id: 'node_missing_module',
    category: 'node',
    title: 'Pacote Node.js / TypeScript ausente',
    regex: /Cannot find module ['"]([^'"]+)['"]|ERR_MODULE_NOT_FOUND.*['"]([^'"]+)['"]/i,
    cause: 'O script Node/TS importou um pacote que não está instalado em node_modules.',
    resolution: 'Instalar o pacote ausente com npm install ou ajustar o caminho relativo do import.',
    extractDeps: (stderr) => {
      const m = stderr.match(/Cannot find (?:module|package)\s+['"]([^'"]+)['"]/i);
      if (!m) return [];
      const mod = m[1].trim();
      if (mod.startsWith('.') || mod.startsWith('/')) return [];
      const pkg = mod.startsWith('@') ? mod.split('/').slice(0, 2).join('/') : mod.split('/')[0];
      return pkg ? [pkg] : [];
    },
  },
  {
    id: 'termux_command_not_found',
    category: 'termux',
    title: 'Ferramenta ou binário CLI não encontrado no PATH',
    regex: /([a-zA-Z0-9._-]+):\s*(?:command\s+)?not found|No such file or directory.*bin/i,
    cause: 'O executável chamado pelo script não está instalado no Termux ou não está no $PATH.',
    resolution: 'Instalar a ferramenta com `pkg install -y <pacote>` e validar sua existência com `command -v`.',
    extractDeps: (stderr) => {
      const m = stderr.match(/([a-zA-Z0-9._-]+):\s*(?:command\s+)?not found/i);
      if (!m) return [];
      const bin = m[1].trim();
      if (!bin || bin === 'bash' || bin === 'sh') return [];
      return [bin];
    },
  },
  {
    id: 'python_tilde_path_not_expanded',
    category: 'python',
    title: 'Caminho com "~/" não expandido ou diretório pai inexistente',
    regex: /(?:FileNotFoundError|PermissionError|OSError):.*(?:['"]~\/|No such file or directory)/i,
    cause: 'Em Python, open() / save() não expande "~" automaticamente nem cria pastas intermediárias ausentes.',
    resolution: 'Usar os.path.expanduser(caminho) e os.makedirs(os.path.dirname(caminho), exist_ok=True) antes de gravar arquivos.',
    tryDeterministicPatch: (code, stderr, language) => {
      if (language !== 'python' || !/['"]~\//.test(code) || !/No such file|FileNotFoundError/i.test(stderr)) {
        return null;
      }
      let updated = code.replace(/(['"])(~\/[^'"]+)\1/g, 'os.path.expanduser($1$2$1)');
      if (updated !== code && !/\bimport\s+os\b/.test(updated)) {
        updated = `import os\n${updated}`;
      }
      if (updated === code) return null;
      return {
        patchedCode: updated,
        diffSummary: 'Expandiu caminhos com "~/" usando os.path.expanduser() automaticamente.',
      };
    },
  },
  {
    id: 'permission_denied',
    category: 'permissions',
    title: 'Erro de permissão de execução ou gravação no Android/Termux',
    regex: /Permission denied|EACCES|Operation not permitted/i,
    cause: 'O script tentou gravar fora de $HOME sem root ou não possui permissão +x.',
    resolution: 'Garantir saída em $HOME/agente_a30/ ou ativar root quando acessar diretórios do sistema.',
  },
  {
    id: 'python_syntax_indentation',
    category: 'python',
    title: 'Erro de sintaxe ou indentação Python',
    regex: /\b(SyntaxError|IndentationError|TabError)\b:/i,
    cause: 'Código Python com erro de sintaxe, parênteses não fechados ou mistura de tabs e espaços.',
    resolution: 'Corrigir o bloco indicado no traceback e validar com `python3 -m py_compile`.',
  },
  {
    id: 'python_runtime_name_attr',
    category: 'python',
    title: 'Erro de referência / atributo / tipo em Python',
    regex: /\b(NameError|AttributeError|TypeError|KeyError|ValueError)\b:/i,
    cause: 'Variável não definida, método incompatível ou tipo incorreto em tempo de execução.',
    resolution: 'Corrigir imports, assinaturas de função e validações de dados antes do uso.',
  },
  {
    id: 'node_esm_require_error',
    category: 'node',
    title: 'Conflito CommonJS require() em escopo ESM Node.js',
    regex: /require is not defined in ES module scope|ERR_REQUIRE_ESM/i,
    cause: 'O arquivo foi executado como módulo ES mas usa `require(...)`.',
    resolution: 'Substituir `require(...)` por `import ... from "..."` ou usar `createRequire(import.meta.url)`.',
  },
  {
    id: 'bash_syntax_error',
    category: 'bash',
    title: 'Erro de sintaxe ou aspas em script Bash',
    regex: /syntax error near unexpected token|unexpected EOF while looking for matching/i,
    cause: 'Aspas abertas ou token de controle inválido no script Bash.',
    resolution: 'Revisar blocos `if/fi`, `for/done` e aspas, e validar com `bash -n`.',
  },
  {
    id: 'go_compile_error',
    category: 'go',
    title: 'Erro de compilação ou pacote ausente em Go',
    regex: /(?:cannot find package|undefined:|syntax error: unexpected|go:.*not found)/i,
    cause: 'Código Go com erro de sintaxe, símbolo não declarado ou módulo não inicializado.',
    resolution: 'Corrigir imports/declarações ou executar `go mod tidy` antes de `go run`.',
  },
  {
    id: 'chrome_exited_lowram',
    category: 'termux',
    title: 'Chromium / Chrome encerrou abruptamente (pouca RAM ou sem flags Low-RAM)',
    regex: /Chrome instance exited|DevToolsActivePort file doesn'?t exist|session not created.*chrome|chromedriver|browserType\.launch/i,
    cause:
      'Abrir um Chrome/Chromium separado no Android/Termux com pouca RAM estoura /dev/shm ou dispara OOM/Signal 9 sem flags Low-RAM ou quando já existe daemon persistente.',
    resolution:
      'Preferir a API do navegador persistente do A30 (http://127.0.0.1:8000/browser/navegar e /browser/extrair_estudo) OU adicionar --headless=new --no-sandbox --disable-dev-shm-usage --disable-gpu --renderer-process-limit=1 --single-process e fechar qualquer processo antigo antes.',
    tryDeterministicPatch: (code, _stderr, language) => {
      if (language !== 'python' || !/ChromeOptions|Options\(/i.test(code)) return null;
      if (code.includes('--disable-dev-shm-usage') && code.includes('--no-sandbox')) return null;
      let updated = code.replace(
        /(options\s*=\s*(?:webdriver\.)?ChromeOptions\(\)|options\s*=\s*Options\(\))/,
        [
          '$1',
          'options.add_argument("--no-sandbox")',
          'options.add_argument("--disable-dev-shm-usage")',
          'options.add_argument("--disable-gpu")',
          'options.add_argument("--headless=new")',
          'options.add_argument("--renderer-process-limit=1")',
        ].join('\n')
      );
      if (updated === code) return null;
      return {
        patchedCode: updated,
        diffSummary:
          'Injetou flags Low-RAM (--no-sandbox, --disable-dev-shm-usage, --headless=new, --renderer-process-limit=1) no ChromeOptions.',
      };
    },
  },
  {
    id: 'curl_local_wrong_port',
    category: 'cli',
    title: 'Falha de conexão HTTP / URL no curl (porta :80 ou URL sem esquema)',
    regex: /curl:\s*\((?:3|6|7|28)\)|Failed to connect to (?:127\.0\.0\.1|localhost) port 80\b|URL rejected|Connection refused/i,
    cause:
      'O comando curl recebeu URL malformada (EXIT 3) ou tentou conectar na porta 80 de 127.0.0.1/localhost (EXIT 7), sendo que no A30 o servidor Python roda na porta 8000 e o painel Node na porta 3000.',
    resolution:
      'Garantir esquema http:// válido e usar 127.0.0.1:8000 (hospedeiro) ou 127.0.0.1:3000 (painel web) com fallback limpo.',
    tryDeterministicPatch: (code) => {
      if (!/127\.0\.0\.1:80\b|localhost:80\b/i.test(code)) return null;
      const updated = code
        .replace(/127\.0\.0\.1:80(?![0-9])/g, '127.0.0.1:8000')
        .replace(/localhost:80(?![0-9])/g, '127.0.0.1:8000');
      if (updated === code) return null;
      return {
        patchedCode: updated,
        diffSummary: 'Corrigiu porta local padrão :80 para :8000 (servidor hospedeiro A30).',
      };
    },
  },
];

export function sanitizePackageList(pkgs: string[]): string[] {
  const clean: string[] = [];
  const seen = new Set<string>();
  for (const raw of pkgs) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    // Allow scoped npm (@scope/pkg) or standard pkg names (letters, digits, ., _, -)
    if (!/^(@[a-zA-Z0-9._-]+\/)?[a-zA-Z0-9._-]+$/.test(trimmed)) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      clean.push(trimmed);
    }
  }
  return clean;
}

export function normalizeTermuxHomePath(rawPath: string): string {
  const p = String(rawPath || '').trim().replace(/^["']|["']$/g, '');
  if (!p) return '';
  if (p.startsWith('/data/data/com.termux/files/home/')) {
    return `~/${p.slice('/data/data/com.termux/files/home/'.length)}`;
  }
  if (p.startsWith('$HOME/')) {
    return `~/${p.slice('$HOME/'.length)}`;
  }
  return p;
}

export function inferLanguageFromPathOrOutput(
  filePath?: string,
  rawOutput?: string,
  command?: string
): string {
  const pathStr = String(filePath || '').toLowerCase();
  if (pathStr.endsWith('.py')) return 'python';
  if (pathStr.endsWith('.sh')) return 'bash';
  if (pathStr.endsWith('.ts') || pathStr.endsWith('.tsx')) return 'typescript';
  if (pathStr.endsWith('.js') || pathStr.endsWith('.mjs') || pathStr.endsWith('.cjs')) return 'javascript';
  if (pathStr.endsWith('.go')) return 'go';
  if (pathStr.endsWith('.sql')) return 'sql';

  const cmdStr = String(command || '').toLowerCase();
  if (/\bpython3?\b/.test(cmdStr)) return 'python';
  if (/\b(?:bash|sh)\b/.test(cmdStr)) return 'bash';
  if (/\btsx\b/.test(cmdStr)) return 'typescript';
  if (/\bnode\b/.test(cmdStr)) return 'javascript';
  if (/\bgo\s+run\b/.test(cmdStr)) return 'go';

  const outStr = String(rawOutput || '');
  if (/Traceback \(most recent call last\):|\b(?:SyntaxError|IndentationError|ModuleNotFoundError)\b/i.test(outStr)) {
    return 'python';
  }
  if (/ERR_REQUIRE_ESM|Cannot find module|ReferenceError:/i.test(outStr)) {
    return 'javascript';
  }
  return 'python';
}

/**
 * Extracts the failing script file path from either a shell command or stderr/traceback output
 * (including paths executed directly on the Android host in /data/data/com.termux/files/home/... or ~/...).
 */
export function extractFailingFileFromOutput(command?: string, rawOutput?: string): string | null {
  const out = String(rawOutput || '');
  // 1. Python traceback: File "/path/to/script.py", line X
  const pyMatches = [...out.matchAll(/File\s+["']([^"']+\.py)["']\s*,\s*line\s+\d+/gi)];
  for (const m of pyMatches) {
    const candidate = normalizeTermuxHomePath(m[1]);
    if (
      candidate &&
      !candidate.includes('/site-packages/') &&
      !candidate.includes('/dist-packages/') &&
      !candidate.includes('/usr/lib/python')
    ) {
      return candidate;
    }
  }

  // 2. Bash / sh error: /path/script.sh: line 12: ...
  const bashMatch = out.match(/([^\s:'"]+\.sh):\s*line\s+\d+:/i);
  if (bashMatch) {
    return normalizeTermuxHomePath(bashMatch[1]);
  }

  // 3. Node / TS / Go file:line pattern
  const codeMatch = out.match(/((?:~\/|\$HOME\/|\/[^\s:'"]+)\.(?:py|sh|ts|tsx|js|mjs|go)):\d+/i);
  if (codeMatch && !codeMatch[1].includes('node_modules')) {
    return normalizeTermuxHomePath(codeMatch[1]);
  }

  // 4. Command itself: python3 "$HOME/..." or bash ~/... or node ...
  const cmd = String(command || '');
  const cmdFileMatch = cmd.match(
    /(?:python3?|bash|sh|node|npx\s+tsx|go\s+run)\s+["']?((?:~\/|\$HOME\/|\/)[^\s"';&|]+\.(?:py|sh|ts|tsx|js|mjs|go))["']?/i
  );
  if (cmdFileMatch) {
    return normalizeTermuxHomePath(cmdFileMatch[1]);
  }

  return null;
}

export function summarizeLineDiff(originalCode: string, proposedCode: string): string {
  const origLines = originalCode.split(/\r?\n/);
  const nextLines = proposedCode.split(/\r?\n/);
  if (originalCode.trim() === proposedCode.trim()) {
    return 'Nenhuma alteração no código (apenas ajuste de dependências ou diagnóstico).';
  }
  const origSet = new Set(origLines.map((l) => l.trim()).filter(Boolean));
  const nextSet = new Set(nextLines.map((l) => l.trim()).filter(Boolean));
  let added = 0;
  let removed = 0;
  for (const line of nextSet) {
    if (!origSet.has(line)) added++;
  }
  for (const line of origSet) {
    if (!nextSet.has(line)) removed++;
  }
  return `+${added} / -${removed} linhas únicas ajustadas (${origLines.length} -> ${nextLines.length} linhas totais).`;
}

export class A30SelfHealingEngine {
  detectExecutionError(rawOutput: string, language?: string): ExecutionErrorDetection {
    const text = String(rawOutput || '');
    const exitMatches = [...text.matchAll(/\[EXIT\s+(-?\d+)\]/gi)];
    const lastExitMatch = exitMatches.length > 0 ? exitMatches[exitMatches.length - 1] : null;
    const exitCode = lastExitMatch ? Number(lastExitMatch[1]) : null;

    const stderrMarkerIdx = text.search(/\[STDERR\]/i);
    const tracebackIdx = text.search(/Traceback \(most recent call last\):/i);

    let stderr = '';
    if (stderrMarkerIdx >= 0) {
      stderr = text.slice(stderrMarkerIdx).replace(/^\[STDERR\]\s*/i, '');
    } else if (tracebackIdx >= 0) {
      stderr = text.slice(tracebackIdx);
    } else {
      stderr = text;
    }
    stderr = stderr.trim().slice(-4000);

    const hasExplicitNonZeroExit = exitCode !== null && Number.isFinite(exitCode) && exitCode !== 0;
    const hasRuntimeFailurePattern =
      /Traceback \(most recent call last\):|\b(?:AttributeError|ModuleNotFoundError|ImportError|SyntaxError|IndentationError|TabError|NameError|TypeError|ValueError|KeyError|FileNotFoundError|PermissionError|OSError|RuntimeError|ReferenceError|ERR_REQUIRE_ESM|ERR_MODULE_NOT_FOUND)\b:|Cannot find (?:module|package)|command not found|the following arguments are required:|Permission denied|syntax error near unexpected token|unexpected EOF while looking for matching|Chrome instance exited|DevToolsActivePort file doesn'?t exist|curl:\s*\((?:3|6|7|28)\)|Failed to connect to/i.test(
        text
      );

    const hasError = hasExplicitNonZeroExit || hasRuntimeFailurePattern;
    const lines = stderr
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^\[EXIT\s+-?\d+\]$/i.test(l));
    const meaningfulLine =
      [...lines]
        .reverse()
        .find((l) =>
          /(?:Error|Exception|required|not found|denied|failed|fatal|syntax|Cannot find|exited|curl:|Connection refused)/i.test(
            l
          )
        ) ||
      lines[lines.length - 1] ||
      'Erro de execução detectado.';

    return {
      hasError,
      exitCode,
      stderr,
      summary: meaningfulLine.slice(0, 260),
      detectedLanguage: language,
    };
  }

  searchLocalKnowledge(stderr: string, code: string, language: string): KnowledgeMatch[] {
    const matches: KnowledgeMatch[] = [];
    for (const pattern of LOCAL_KNOWLEDGE_PATTERNS) {
      if (pattern.regex.test(stderr)) {
        const deterministicPatch = pattern.tryDeterministicPatch
          ? pattern.tryDeterministicPatch(code, stderr, language)
          : null;
        matches.push({
          id: pattern.id,
          category: pattern.category,
          title: pattern.title,
          cause: pattern.cause,
          resolution: pattern.resolution,
          suggestedDeps: pattern.extractDeps ? pattern.extractDeps(stderr) : undefined,
          deterministicPatch,
        });
      }
    }
    return matches;
  }

  buildWebSearchQuery(skillName: string, language: string, detection: ExecutionErrorDetection): string {
    const cleanedSummary = detection.summary
      .replace(/\/data\/data\/com\.termux\/files\/home[^\s'"]*/g, '')
      .replace(/['"][^'"]*skills\/[^'"]*['"]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    return `${language || 'python'} termux ${cleanedSummary || skillName}`.trim();
  }

  async analyzeAndPropose(options: SelfHealingAnalyzeOptions): Promise<SelfHealingAnalysisResult> {
    const { skill, rawOutput, context, searchWeb, synthesizePatchWithAi } = options;
    const detection = this.detectExecutionError(rawOutput, skill.language);

    if (!detection.hasError) {
      return {
        detected: false,
        detection,
        proposal: null,
      };
    }

    const matchedPatterns = this.searchLocalKnowledge(
      detection.stderr || rawOutput,
      skill.code,
      skill.language
    );

    const depsSet = new Set<string>(skill.dependencies || []);
    let deterministicCode: string | null = null;
    let deterministicSummary = '';

    for (const match of matchedPatterns) {
      for (const dep of match.suggestedDeps || []) {
        if (dep) depsSet.add(dep);
      }
      if (match.deterministicPatch) {
        if (deterministicCode === null) {
          deterministicCode = match.deterministicPatch.patchedCode;
          deterministicSummary = match.deterministicPatch.diffSummary;
        } else {
          const currentCode: string = deterministicCode;
          const def = LOCAL_KNOWLEDGE_PATTERNS.find((p) => p.id === match.id);
          const chained: { patchedCode: string; diffSummary: string } | null | undefined =
            def?.tryDeterministicPatch?.(currentCode, detection.stderr, skill.language);
          if (chained) {
            deterministicCode = chained.patchedCode;
            deterministicSummary = `${deterministicSummary} ${chained.diffSummary}`.trim();
          }
        }
      }
    }

    let webFindings: SelfHealingWebFinding[] = [];
    if (searchWeb) {
      try {
        const webQuery = this.buildWebSearchQuery(skill.name, skill.language, detection);
        webFindings = (await searchWeb(webQuery)).slice(0, 8);
      } catch {
        webFindings = [];
      }
    }

    let proposedCode = deterministicCode ?? skill.code;
    let diagnosis =
      matchedPatterns.length > 0
        ? matchedPatterns.map((m) => `${m.title}: ${m.cause} Solução: ${m.resolution}`).join('\n')
        : `Erro detectado (${detection.summary}).`;
    let diffSummary = deterministicSummary;
    let usedAi = false;

    if (synthesizePatchWithAi) {
      try {
        const aiResult = await synthesizePatchWithAi({
          skill,
          detection,
          matchedPatterns,
          deterministicCode,
          webFindings,
          context,
        });
        if (aiResult) {
          if (typeof aiResult.proposedCode === 'string' && aiResult.proposedCode.trim()) {
            proposedCode = aiResult.proposedCode;
            usedAi = true;
          }
          if (typeof aiResult.diagnosis === 'string' && aiResult.diagnosis.trim()) {
            diagnosis = aiResult.diagnosis.trim();
          }
          if (typeof aiResult.diffSummary === 'string' && aiResult.diffSummary.trim()) {
            diffSummary = aiResult.diffSummary.trim();
          }
          for (const dep of aiResult.dependenciesToInstall || []) {
            if (dep.trim()) depsSet.add(dep.trim());
          }
        }
      } catch {
        // Keep deterministic / local diagnosis fallback when AI synthesis fails
      }
    }

    if (!diffSummary) {
      diffSummary = summarizeLineDiff(skill.code, proposedCode);
    }

    const source: SelfHealingProposal['source'] =
      usedAi && (webFindings.length > 0 || matchedPatterns.length > 0)
        ? 'hybrid_ai'
        : webFindings.length > 0 && matchedPatterns.length === 0
          ? 'web_research'
          : 'local_knowledge';

    const confidence: SelfHealingProposal['confidence'] =
      (matchedPatterns.length > 0 && proposedCode !== skill.code) || (usedAi && webFindings.length > 0)
        ? 'high'
        : usedAi || matchedPatterns.length > 0 || webFindings.length > 0
          ? 'medium'
          : 'low';

    const proposal: SelfHealingProposal = {
      id: `heal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      skillId: skill.id,
      skillName: skill.name,
      skillTitle: skill.title,
      language: skill.language,
      exitCode: detection.exitCode,
      stderrExcerpt: detection.stderr,
      errorSummary: detection.summary,
      source,
      matchedPatterns: matchedPatterns.map((m) => ({
        id: m.id,
        title: m.title,
        cause: m.cause,
        resolution: m.resolution,
        suggestedDeps: m.suggestedDeps,
      })),
      webFindings,
      diagnosis,
      originalCode: skill.code,
      proposedCode,
      diffSummary,
      dependenciesToInstall: sanitizePackageList([...depsSet]),
      confidence,
      status: 'pending_review',
      createdAt: Date.now(),
    };

    return {
      detected: true,
      detection,
      proposal,
    };
  }

  /**
   * Intercepts failures across scripts, terminal commands, and Android host files:
   * reads source file from host when needed, diagnoses with current context + AI,
   * installs missing packages, writes the patched code back to the host, and re-runs once.
   */
  async interceptAndHealScript(options: ScriptInterceptionOptions): Promise<ScriptInterceptionResult> {
    const inferredPath =
      options.filePath ||
      extractFailingFileFromOutput(options.command, options.rawOutput) ||
      options.context?.filePath;
    const inferredLanguage =
      options.language || inferLanguageFromPathOrOutput(inferredPath, options.rawOutput, options.command);

    const detection = this.detectExecutionError(options.rawOutput, inferredLanguage);
    if (!detection.hasError) {
      return {
        detected: false,
        detection,
        healedAutomatically: false,
        appliedActions: [],
        installedDeps: [],
        targetFilePath: inferredPath,
        finalOutput: options.rawOutput,
        proposal: null,
      };
    }

    let resolvedCode = typeof options.sourceCode === 'string' ? options.sourceCode : '';
    if (!resolvedCode && inferredPath && options.readHostFile) {
      try {
        const hostContent = await options.readHostFile(inferredPath);
        if (typeof hostContent === 'string' && hostContent.trim()) {
          resolvedCode = hostContent;
        }
      } catch {
        // ignore read error; continue with stderr diagnosis
      }
    }

    const scriptLabel = inferredPath ? inferredPath.split('/').pop() || inferredPath : 'host_script';
    const analysis = await this.analyzeAndPropose({
      skill: {
        id: inferredPath || 'host-script',
        name: scriptLabel,
        title: inferredPath || options.command || 'Script no Hospedeiro',
        language: inferredLanguage,
        code: resolvedCode,
        description: options.context?.projectGoal || options.command || '',
      },
      rawOutput: options.rawOutput,
      context: options.context,
      searchWeb: options.searchWeb,
      synthesizePatchWithAi: options.synthesizePatchWithAi,
    });

    const proposal = analysis.proposal;
    if (!proposal || !options.autoApply) {
      return {
        detected: true,
        detection,
        healedAutomatically: false,
        appliedActions: [],
        installedDeps: [],
        targetFilePath: inferredPath,
        finalOutput: options.rawOutput,
        proposal,
      };
    }

    const appliedActions: string[] = [];
    const installedDeps: string[] = [];
    let healedSomething = false;

    const depsToInstall = sanitizePackageList(proposal.dependenciesToInstall);
    if (depsToInstall.length > 0 && options.installPackages) {
      try {
        await options.installPackages(depsToInstall, inferredLanguage);
        installedDeps.push(...depsToInstall);
        appliedActions.push(`Dependências instaladas: ${depsToInstall.join(', ')}`);
        healedSomething = true;
      } catch {
        // continue even if package install fails
      }
    }

    let patchedCode: string | undefined;
    if (
      inferredPath &&
      options.writeHostFile &&
      proposal.proposedCode.trim() &&
      proposal.proposedCode.trim() !== resolvedCode.trim()
    ) {
      try {
        const wrote = await options.writeHostFile(inferredPath, proposal.proposedCode);
        if (wrote) {
          patchedCode = proposal.proposedCode;
          appliedActions.push(`Arquivo corrigido automaticamente no hospedeiro: ${inferredPath}`);
          healedSomething = true;
        }
      } catch {
        // ignore write failure
      }
    }

    let finalOutput = options.rawOutput;
    if (healedSomething && options.command && options.reRunCommand) {
      try {
        finalOutput = await options.reRunCommand(options.command);
        appliedActions.push('Script reexecutado automaticamente após auto-cura.');
        proposal.status = 'applied';
      } catch {
        // keep initial output if re-run fails
      }
    } else if (healedSomething) {
      proposal.status = 'applied';
    }

    return {
      detected: true,
      detection,
      healedAutomatically: healedSomething,
      appliedActions,
      installedDeps,
      targetFilePath: inferredPath,
      patchedCode,
      finalOutput,
      proposal,
    };
  }
}

export function validateHostPathSafe(rawPath: string, hostHomeDir?: string): string | null {
  let cleaned = String(rawPath || '').trim().replace(/\\/g, '/');
  if (!cleaned || /[\0\r\n`$;|&><]/.test(cleaned)) {
    // Allow $env:USERPROFILE or $HOME prefix only if strictly normalized below
    if (!/^(?:\$HOME|\$env:USERPROFILE|%USERPROFILE%)(?:\/|$)/i.test(cleaned)) {
      return null;
    }
  }
  if (/[\0\r\n`;|&><]/.test(cleaned)) return null;

  if (/^%USERPROFILE%(?:\/|$)/i.test(cleaned)) {
    cleaned = '~' + cleaned.slice('%USERPROFILE%'.length);
  } else if (/^\$env:USERPROFILE(?:\/|$)/i.test(cleaned)) {
    cleaned = '~' + cleaned.slice('$env:USERPROFILE'.length);
  } else if (/^\$HOME(?:\/|$)/.test(cleaned)) {
    cleaned = '~' + cleaned.slice('$HOME'.length);
  } else if (hostHomeDir) {
    const normHome = String(hostHomeDir).trim().replace(/\\/g, '/').replace(/\/+$/, '');
    if (normHome) {
      const isWinHome = /^[A-Za-z]:\//.test(normHome);
      const cmpPath = isWinHome ? cleaned.toLowerCase() : cleaned;
      const cmpHome = isWinHome ? normHome.toLowerCase() : normHome;
      if (cmpPath === cmpHome) {
        cleaned = '~';
      } else if (cmpPath.startsWith(`${cmpHome}/`)) {
        cleaned = `~/${cleaned.slice(normHome.length + 1)}`;
      }
    }
  }

  if (/[`$`]/.test(cleaned)) return null;
  if (/\/AppData\/Local\/Programs\/Python\//i.test(cleaned)) return null;
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.some((seg) => seg === '..')) return null;
  if (
    !cleaned.startsWith('~/') &&
    cleaned !== '~' &&
    !cleaned.startsWith('/data/data/com.termux/files/home/')
  ) {
    return null;
  }
  return cleaned;
}

function splitOutsideQuotes(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      buf += ch;
      if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        buf += input[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (input.startsWith(delimiter, i)) {
      parts.push(buf);
      buf = '';
      i += delimiter.length - 1;
      continue;
    }
    buf += ch;
  }
  parts.push(buf);
  return parts;
}

function replaceOutsideQuotes(input: string, pattern: RegExp, replacer: string): string {
  let out = '';
  let plainBuf = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        out += input[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (plainBuf) {
        out += plainBuf.replace(pattern, replacer);
        plainBuf = '';
      }
      quote = ch;
      out += ch;
      continue;
    }
    plainBuf += ch;
  }
  if (plainBuf) {
    out += plainBuf.replace(pattern, replacer);
  }
  return out;
}

export function adaptShellCommandForOs(
  command: string,
  osType?: string,
  shellFlavor?: string
): string {
  const raw = String(command || '').trim();
  if (!raw || osType !== 'windows' || shellFlavor === 'cmd') {
    return raw;
  }
  // Never alter explicit base64 PowerShell payloads or cmd /c invocations
  if (/-EncodedCommand\b/i.test(raw) || /^\s*cmd(?:\.exe)?\s+\/[ck]\b/i.test(raw)) {
    return raw;
  }

  let cmd = raw;
  // Normalize redirections & Windows env vars outside quotes
  cmd = replaceOutsideQuotes(cmd, /\b2>\s*\/dev\/null\b/gi, '2>$null');
  cmd = replaceOutsideQuotes(cmd, /\b2>\s*nul\b/gi, '2>$null');
  cmd = replaceOutsideQuotes(cmd, /(?<![0-9])>\s*\/dev\/null\b/gi, '>$null');
  cmd = replaceOutsideQuotes(cmd, /(?<![0-9])>\s*nul\b/gi, '>$null');
  cmd = replaceOutsideQuotes(cmd, /%USERPROFILE%/gi, '$env:USERPROFILE');
  cmd = replaceOutsideQuotes(cmd, /%TEMP%/gi, '$env:TEMP');
  cmd = replaceOutsideQuotes(cmd, /%TMP%/gi, '$env:TMP');
  cmd = replaceOutsideQuotes(cmd, /\|\s*head\s+-n\s*(\d+)\b/gi, '| Select-Object -First $1');
  cmd = replaceOutsideQuotes(cmd, /\|\s*head\s+-(\d+)\b/gi, '| Select-Object -First $1');
  cmd = replaceOutsideQuotes(cmd, /\|\s*tail\s+-n\s*(\d+)\b/gi, '| Select-Object -Last $1');
  cmd = replaceOutsideQuotes(cmd, /\|\s*tail\s+-(\d+)\b/gi, '| Select-Object -Last $1');
  cmd = replaceOutsideQuotes(cmd, /\btimeout\s+\/t\s+(\d+)(?:\s+\/nobreak)?\b/gi, 'Start-Sleep -Seconds $1');
  cmd = replaceOutsideQuotes(cmd, /\s*\|\|\s*true\b/gi, '; $true');

  // PowerShell 5.1 does not support POSIX `||` or `&&` operators: convert cleanly outside quotes
  const orParts = splitOutsideQuotes(cmd, '||');
  if (orParts.length > 1) {
    let acc = orParts[0].trim();
    for (let i = 1; i < orParts.length; i++) {
      const next = orParts[i].trim();
      if (!next || next === 'true') continue;
      acc = `${acc}; if (-not $?) { ${next} }`;
    }
    cmd = acc;
  }
  const andParts = splitOutsideQuotes(cmd, '&&');
  if (andParts.length > 1) {
    let acc = andParts[0].trim();
    for (let i = 1; i < andParts.length; i++) {
      const next = andParts[i].trim();
      if (!next) continue;
      acc = `${acc}; if ($?) { ${next} }`;
    }
    cmd = acc;
  }

  return cmd;
}

export function deduplicateChatMessages<
  T extends {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    timestamp?: number;
    toolSteps?: unknown[];
    attachments?: unknown[];
  },
>(messages: T[]): T[] {
  const byId = new Map<string, T>();
  for (const m of messages) {
    if (!m?.id) continue;
    const prev = byId.get(m.id);
    if (!prev) {
      byId.set(m.id, m);
      continue;
    }
    const prevScore =
      (prev.content || '').length + (prev.toolSteps?.length || 0) * 80 + (prev.attachments?.length || 0) * 60;
    const curScore =
      (m.content || '').length + (m.toolSteps?.length || 0) * 80 + (m.attachments?.length || 0) * 60;
    byId.set(m.id, curScore >= prevScore ? m : prev);
  }

  const ordered = Array.from(byId.values()).sort(
    (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
  );

  const deduped: T[] = [];
  for (const m of ordered) {
    const trimmed = String(m.content || '').trim();
    const mTs = Number(m.timestamp || 0);
    const mScore =
      trimmed.length + (m.toolSteps?.length || 0) * 80 + (m.attachments?.length || 0) * 60;

    // Look back up to 2 entries in case a user+assistant duplicate pair interleaved slightly by timestamp
    let dupIdx = -1;
    for (let k = deduped.length - 1; k >= Math.max(0, deduped.length - 3); k--) {
      const cand = deduped[k];
      if (cand.role !== m.role) continue;
      if (String(cand.content || '').trim() !== trimmed) continue;
      const cTs = Number(cand.timestamp || 0);
      if (mTs && cTs && Math.abs(mTs - cTs) > 180_000) continue;
      dupIdx = k;
      break;
    }

    if (dupIdx === -1) {
      deduped.push(m);
    } else {
      const cand = deduped[dupIdx];
      const candScore =
        String(cand.content || '').trim().length +
        (cand.toolSteps?.length || 0) * 80 +
        (cand.attachments?.length || 0) * 60;
      if (mScore > candScore) {
        deduped[dupIdx] = {
          ...m,
          ...(cand.attachments?.length && !m.attachments?.length ? { attachments: cand.attachments } : {}),
          ...(cand.toolSteps?.length && !m.toolSteps?.length ? { toolSteps: cand.toolSteps } : {}),
        };
      } else if (candScore === mScore && cand.id.startsWith('usr-') === false && m.id.startsWith('usr-')) {
        // Keep stable client ID when scores tie
      }
    }
  }
  return deduped;
}

export function applySurgicalSearchReplace(
  originalCode: string,
  patches: Array<{ search: string; replace: string }>
): { code: string; appliedCount: number } {
  let next = originalCode;
  let appliedCount = 0;
  for (const p of patches) {
    const search = String(p?.search || '');
    const replace = String(p?.replace ?? '');
    if (!search) continue;
    if (next.includes(search)) {
      next = next.replace(search, replace);
      appliedCount += 1;
    } else {
      const normalizedSearch = search.replace(/\r\n/g, '\n');
      const normalizedNext = next.replace(/\r\n/g, '\n');
      if (normalizedNext.includes(normalizedSearch)) {
        next = normalizedNext.replace(normalizedSearch, replace.replace(/\r\n/g, '\n'));
        appliedCount += 1;
      }
    }
  }
  return { code: next, appliedCount };
}

export function buildUnifiedDiff(
  originalCode: string,
  proposedCode: string,
  fileLabel = 'arquivo'
): string {
  const a = String(originalCode || '').split(/\r?\n/);
  const b = String(proposedCode || '').split(/\r?\n/);
  if (a.join('\n') === b.join('\n')) {
    return `--- ${fileLabel} (original)\n+++ ${fileLabel} (proposto)\n(Sem alterações de texto)`;
  }

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const ctxStart = Math.max(0, prefix - 3);
  const aEnd = Math.min(a.length, a.length - suffix + 3);
  const bEnd = Math.min(b.length, b.length - suffix + 3);

  const lines: string[] = [
    `--- ${fileLabel} (original)`,
    `+++ ${fileLabel} (sandbox validado)`,
    `@@ -${ctxStart + 1},${Math.max(0, aEnd - ctxStart)} +${ctxStart + 1},${Math.max(0, bEnd - ctxStart)} @@`,
  ];

  for (let i = ctxStart; i < prefix; i++) {
    lines.push(` ${a[i]}`);
  }
  for (let i = prefix; i < a.length - suffix; i++) {
    lines.push(`-${a[i]}`);
  }
  for (let i = prefix; i < b.length - suffix; i++) {
    lines.push(`+${b[i]}`);
  }
  const tailStart = Math.max(prefix, a.length - suffix);
  for (let i = tailStart; i < aEnd; i++) {
    lines.push(` ${a[i]}`);
  }

  return lines.slice(0, 220).join('\n');
}

export function computeCodeHash(code: string): string {
  const normalized = String(code || '').replace(/\r\n/g, '\n').trim();
  let h1 = 0x811c9dc5;
  let h2 = 0xdeadbeef;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function validateCodeStatically(
  rawCode: string,
  language: string,
  hostProfileSummary = ''
): StaticValidationResult {
  const normalizedCode = String(rawCode || '').replace(/\r\n/g, '\n');
  const issues: StaticValidationIssue[] = [];
  const lang = String(language || 'bash').toLowerCase();

  if (!normalizedCode.trim()) {
    issues.push({
      severity: 'error',
      code: 'EMPTY_CODE',
      message: 'O código está vazio.',
      fixHint: 'Escrever implementação funcional completa antes de salvar.',
    });
  }

  if (/\r\n/.test(String(rawCode || ''))) {
    issues.push({
      severity: 'warning',
      code: 'CRLF_NORMALIZED',
      message: 'Quebras de linha Windows (CRLF) detectadas e normalizadas para LF.',
      fixHint: 'Manter terminação LF (\\n) para evitar erros no Bash/Python do hospedeiro.',
    });
  }

  if (/127\.0\.0\.1:80(?![0-9])|localhost:80(?![0-9])/i.test(normalizedCode)) {
    issues.push({
      severity: 'warning',
      code: 'SUSPICIOUS_PORT_80',
      message: 'Uso de porta local :80 detectado (no A30 o servidor Python roda em :8000 e o painel em :3000).',
      fixHint: 'Trocar :80 para :8000 ou :3000 conforme o alvo.',
    });
  }

  if (lang === 'python') {
    if (/open\s*\(\s*['"]~\//.test(normalizedCode) && !/expanduser/.test(normalizedCode)) {
      issues.push({
        severity: 'warning',
        code: 'PY_UNEXPANDED_TILDE',
        message: 'Caminho "~/..." usado em open() sem os.path.expanduser().',
        fixHint: 'Usar os.path.expanduser("~/...") em caminhos Python.',
      });
    }
    if (/\.textsize\s*\(/.test(normalizedCode)) {
      issues.push({
        severity: 'warning',
        code: 'PILLOW_TEXTSIZE',
        message: 'Uso de .textsize() detectado (removido no Pillow >= 10).',
        fixHint: 'Usar draw.textbbox((0, 0), texto, font=fonte).',
      });
    }
    if (
      (/webdriver\.Chrome|ChromeOptions/.test(normalizedCode) || /chromium/i.test(normalizedCode)) &&
      !/--disable-dev-shm-usage/.test(normalizedCode)
    ) {
      issues.push({
        severity: 'warning',
        code: 'CHROME_MISSING_LOWRAM',
        message: 'Automação Chromium/Selenium sem flags Low-RAM (--disable-dev-shm-usage / --no-sandbox).',
        fixHint: 'Adicionar flags Low-RAM ou usar o daemon persistente em 127.0.0.1:8000/browser/.',
      });
    }
  }

  if (
    hostProfileSummary &&
    /(linux|windows|macos)/i.test(hostProfileSummary) &&
    !/android|termux/i.test(hostProfileSummary) &&
    /\/data\/data\/com\.termux/i.test(normalizedCode)
  ) {
    issues.push({
      severity: 'warning',
      code: 'TERMUX_PATH_ON_NON_ANDROID',
      message: 'Caminho fixo /data/data/com.termux em um ambiente que não é Android/Termux.',
      fixHint: 'Usar $HOME / os.path.expanduser("~") em vez de caminho fixo do Termux.',
    });
  }

  if (lang === 'json') {
    try {
      JSON.parse(normalizedCode);
    } catch (err) {
      issues.push({
        severity: 'error',
        code: 'INVALID_JSON',
        message: `JSON inválido: ${err instanceof Error ? err.message : String(err)}`,
        fixHint: 'Corrigir vírgulas, chaves e aspas do JSON.',
      });
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  const summary =
    issues.length === 0
      ? 'Pré-validação estática limpa (0 problemas).'
      : issues.map((i) => `[${i.severity.toUpperCase()}] ${i.message}`).join(' | ');

  return {
    ok: !hasErrors,
    normalizedCode,
    issues,
    summary,
  };
}

export async function runStagedValidateTestAndHeal(
  options: StagedHealPipelineOptions
): Promise<StagedHealPipelineResult> {
  const maxAttempts = Math.max(1, Math.min(8, options.maxAttempts ?? 6));
  const maxFastAttempts = Math.max(1, Math.min(maxAttempts, options.maxFastAttempts ?? 3));
  const originalCode = String(options.initialCode || '');
  let currentCode = originalCode.replace(/\r\n/g, '\n');

  const attempts: AttemptJournalEntry[] = [];
  const forbiddenCodeHashes = new Set<string>();
  const installedDeps = new Set<string>(options.dependencies || []);
  const allWebFindings: SelfHealingWebFinding[] = [];
  const seenWebUrls = new Set<string>();
  let phaseReached: 'fast_local' | 'web_research' = 'fast_local';
  let lastDiagnosis = '';
  let lastOutput = '';
  let checksSummary: string[] = [];

  const pushUniqueFindings = (findings: SelfHealingWebFinding[]) => {
    for (const f of findings) {
      const key = (f.url || f.title || '').trim();
      if (!key || seenWebUrls.has(key)) continue;
      seenWebUrls.add(key);
      allWebFindings.push(f);
    }
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const t0 = Date.now();
    const phase: 'fast_local' | 'web_research' =
      attempt <= maxFastAttempts ? 'fast_local' : 'web_research';
    if (phase === 'web_research') phaseReached = 'web_research';

    const codeHash = computeCodeHash(currentCode);
    forbiddenCodeHashes.add(codeHash);

    options.onProgress?.({
      stage: 'static',
      attempt,
      maxAttempts,
      phase,
      message: `Tentativa ${attempt}/${maxAttempts} (${phase === 'fast_local' ? 'Validação Rápida' : 'Validação Pós-Pesquisa Web'}): análise estática`,
    });

    const staticRes = validateCodeStatically(
      currentCode,
      options.language,
      options.hostProfileSummary
    );
    currentCode = staticRes.normalizedCode;

    let stageFailed: AttemptJournalEntry['stage'] = 'healed';
    let failureOutput = '';
    let failureStdout = '';
    let failureStderr = '';
    let failureExitCode: number | null = 0;

    if (!staticRes.ok) {
      stageFailed = 'static_lint';
      failureStderr = staticRes.summary;
      failureOutput = `[PRE-FLIGHT ERROR]\n${staticRes.summary}`;
      failureExitCode = 2;
    } else {
      options.onProgress?.({
        stage: 'sandbox_syntax',
        attempt,
        maxAttempts,
        phase,
        message: `Tentativa ${attempt}/${maxAttempts}: checando sintaxe real em Sandbox (${options.language})`,
      });
      const syntaxRes = await options.runSandboxSyntax(currentCode, options.language);
      if (!syntaxRes.ok) {
        stageFailed = 'sandbox_syntax';
        failureExitCode = syntaxRes.exitCode ?? 2;
        failureStdout = syntaxRes.stdout;
        failureStderr = syntaxRes.stderr || syntaxRes.combinedOutput;
        failureOutput = syntaxRes.combinedOutput;
      } else if (options.runSandboxExec) {
        options.onProgress?.({
          stage: 'sandbox_exec',
          attempt,
          maxAttempts,
          phase,
          message: `Tentativa ${attempt}/${maxAttempts}: executando teste real isolado em Sandbox`,
        });
        const execRes = await options.runSandboxExec(
          currentCode,
          options.language,
          options.testArgs
        );
        const det = a30SelfHealingEngine.detectExecutionError(
          execRes.combinedOutput,
          options.language
        );
        if (!execRes.ok || det.hasError) {
          stageFailed = 'sandbox_exec';
          failureExitCode = execRes.exitCode ?? det.exitCode ?? 1;
          failureStdout = execRes.stdout;
          failureStderr = execRes.stderr || det.stderr || execRes.combinedOutput;
          failureOutput = execRes.combinedOutput;
        } else {
          lastOutput = execRes.combinedOutput;
        }
      } else {
        lastOutput = syntaxRes.combinedOutput || 'Sintaxe validada sem erros.';
      }
    }

    if (stageFailed === 'healed') {
      const entry: AttemptJournalEntry = {
        attempt,
        phase,
        stage: 'healed',
        passed: true,
        exitCode: 0,
        stdoutExcerpt: lastOutput.slice(-1600),
        stderrExcerpt: '',
        logsSummary: staticRes.summary,
        webQueriesUsed: [],
        webSources: [],
        codeHash,
        changeSummary:
          attempt === 1
            ? 'Código aprovado na 1ª validação + teste em Sandbox.'
            : `Corrigido e aprovado na tentativa ${attempt}/${maxAttempts} (${phase === 'fast_local' ? 'fase rápida' : 'fase pesquisa web/fóruns'}).`,
        durationMs: Date.now() - t0,
      };
      attempts.push(entry);
      checksSummary = [
        `Pré-validação estática OK (${options.language})`,
        'Sintaxe real OK em Sandbox',
        options.runSandboxExec ? 'Execução isolada em Sandbox EXIT 0' : 'Checagem estrutural concluída',
      ];
      options.onProgress?.({
        stage: 'verified',
        attempt,
        maxAttempts,
        phase,
        message: `Aprovado na tentativa ${attempt}/${maxAttempts}! Promovendo salvamento seguro com backup.`,
      });
      return {
        approvedForSave: true,
        finalCode: currentCode,
        originalCode,
        attemptsUsed: attempt,
        maxAttempts,
        phaseReached,
        verifiedScope: options.runSandboxExec ? 'host_sandbox' : 'local_static',
        checksSummary,
        installedDeps: sanitizePackageList([...installedDeps]),
        webFindings: allWebFindings,
        attempts,
        finalDiagnosis:
          lastDiagnosis || entry.changeSummary,
        finalOutput: lastOutput,
      };
    }

    // Attempt failed: analyze logs & escalate healing
    lastOutput = failureOutput;
    const detection = a30SelfHealingEngine.detectExecutionError(failureOutput, options.language);
    const matchedPatterns = a30SelfHealingEngine.searchLocalKnowledge(
      failureStderr || failureOutput,
      currentCode,
      options.language
    );

    const attemptQueries: string[] = [];
    const attemptSources: string[] = [];
    let attemptFindings: SelfHealingWebFinding[] = [];

    // Collect missing packages if obvious
    for (const pat of matchedPatterns) {
      for (const dep of pat.suggestedDeps || []) {
        if (dep) installedDeps.add(dep);
      }
    }
    if (options.installPackages) {
      const newlySuggested = matchedPatterns.flatMap((p) => p.suggestedDeps || []);
      const safeNewDeps = sanitizePackageList(newlySuggested);
      if (safeNewDeps.length > 0) {
        try {
          await options.installPackages(safeNewDeps, options.language);
        } catch {
          // continue healing even if pkg install fails
        }
      }
    }

    // If this was the last allowed attempt, record journal and block promotion
    if (attempt >= maxAttempts) {
      attempts.push({
        attempt,
        phase,
        stage: stageFailed,
        passed: false,
        exitCode: failureExitCode,
        stdoutExcerpt: failureStdout.slice(-1200),
        stderrExcerpt: failureStderr.slice(-1600),
        logsSummary: detection.summary,
        webQueriesUsed: attemptQueries,
        webSources: attemptSources,
        codeHash,
        changeSummary: `Falhou na tentativa final (${attempt}/${maxAttempts}): ${detection.summary}`,
        durationMs: Date.now() - t0,
      });
      break;
    }

    // Phase 2 (attempts 4..6): deep web/forum/GitHub/StackOverflow research before generating next patch
    const nextAttemptIsWeb = attempt + 1 > maxFastAttempts;
    if (nextAttemptIsWeb && options.searchWebByFocus) {
      const focusOrder: Array<'stackoverflow' | 'github' | 'forums' | 'docs' | 'all'> =
        attempt + 1 === maxFastAttempts + 1
          ? ['stackoverflow', 'github']
          : attempt + 1 === maxFastAttempts + 2
            ? ['forums', 'docs']
            : ['all'];
      const envTag = options.hostProfileSummary
        ? options.hostProfileSummary.split('|')[0].trim().slice(0, 40)
        : 'termux linux';
      const baseErrQuery = a30SelfHealingEngine.buildWebSearchQuery(
        options.skillName,
        options.language,
        detection
      );
      const refinedQuery =
        attempt + 1 === maxAttempts
          ? `${options.language} alternative approach ${options.description || options.skillTitle} ${envTag}`.slice(0, 140)
          : `${baseErrQuery} ${envTag}`.slice(0, 140);

      options.onProgress?.({
        stage: 'web_research',
        attempt: attempt + 1,
        maxAttempts,
        phase: 'web_research',
        message: `Escalando (${attempt + 1}/${maxAttempts}): pesquisando solução em Web, StackOverflow, GitHub & Fóruns...`,
        detail: refinedQuery,
      });

      for (const focus of focusOrder) {
        try {
          attemptQueries.push(`[${focus}] ${refinedQuery}`);
          const found = await options.searchWebByFocus(refinedQuery, focus);
          if (found.length > 0) {
            attemptFindings.push(...found);
            for (const f of found) {
              if (f.source && !attemptSources.includes(f.source)) attemptSources.push(f.source);
            }
          }
        } catch {
          // ignore individual search failure
        }
      }
      attemptFindings = attemptFindings.slice(0, 10);
      pushUniqueFindings(attemptFindings);
    }

    // Try deterministic patch first ONLY if it produces a never-before-tried codeHash
    let deterministicCode: string | null = null;
    let deterministicSummary = '';
    for (const pat of matchedPatterns) {
      if (pat.deterministicPatch?.patchedCode) {
        const candHash = computeCodeHash(pat.deterministicPatch.patchedCode);
        if (!forbiddenCodeHashes.has(candHash)) {
          deterministicCode = pat.deterministicPatch.patchedCode;
          deterministicSummary = pat.deterministicPatch.diffSummary;
          break;
        }
      }
    }

    let nextCodeCandidate: string | null = deterministicCode;
    let attemptChangeSummary = deterministicSummary || `Falha em ${stageFailed}: ${detection.summary}`;

    options.onProgress?.({
      stage: nextAttemptIsWeb ? 'heal_web' : 'heal_fast',
      attempt,
      maxAttempts,
      phase,
      message: nextAttemptIsWeb
        ? `Gerando correção ${attempt + 1}/${maxAttempts} com base nos logs + pesquisa web...`
        : `Auto-Curando (${attempt}/${maxAttempts}): gerando correção com logs completos...`,
    });

    if (options.synthesizePatchWithAi) {
      try {
        const aiPatch = await options.synthesizePatchWithAi({
          skillName: options.skillName,
          skillTitle: options.skillTitle,
          language: options.language,
          currentCode,
          attemptNumber: attempt + 1,
          maxAttempts,
          phase: nextAttemptIsWeb ? 'web_research' : 'fast_local',
          stderr: failureStderr || failureOutput,
          stdout: failureStdout,
          exitCode: failureExitCode,
          staticIssues: staticRes.issues,
          matchedPatterns,
          deterministicCode,
          webFindings: attemptFindings.length > 0 ? attemptFindings : allWebFindings.slice(-6),
          previousAttempts: attempts,
          forbiddenCodeHashes: [...forbiddenCodeHashes],
          hostProfileSummary: options.hostProfileSummary,
          hostLogsTail: options.hostLogsTail,
          forceAlternativeApproach: attempt + 1 >= maxFastAttempts + 2,
        });
        if (aiPatch?.proposedCode && aiPatch.proposedCode.trim()) {
          const cand = aiPatch.proposedCode.replace(/\r\n/g, '\n');
          const candHash = computeCodeHash(cand);
          if (!forbiddenCodeHashes.has(candHash)) {
            nextCodeCandidate = cand;
            if (aiPatch.diagnosis) lastDiagnosis = aiPatch.diagnosis.trim();
            attemptChangeSummary =
              aiPatch.diffSummary?.trim() || summarizeLineDiff(currentCode, cand);
          } else {
            attemptChangeSummary = 'Patch sugerido era idêntico a uma tentativa que já falhou (bloqueado anti-loop).';
          }
          for (const dep of aiPatch.dependenciesToInstall || []) {
            if (dep.trim()) installedDeps.add(dep.trim());
          }
        }
      } catch (err) {
        attemptChangeSummary = `Erro ao sintetizar patch IA: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    attempts.push({
      attempt,
      phase,
      stage: stageFailed,
      passed: false,
      exitCode: failureExitCode,
      stdoutExcerpt: failureStdout.slice(-1200),
      stderrExcerpt: failureStderr.slice(-1600),
      logsSummary: detection.summary,
      webQueriesUsed: attemptQueries,
      webSources: attemptSources,
      codeHash,
      changeSummary: attemptChangeSummary,
      durationMs: Date.now() - t0,
    });

    if (nextCodeCandidate && !forbiddenCodeHashes.has(computeCodeHash(nextCodeCandidate))) {
      currentCode = nextCodeCandidate;
    } else if (!deterministicCode) {
      // Unable to produce any distinct candidate patch; no sense looping identically
      options.onProgress?.({
        stage: 'blocked',
        attempt,
        maxAttempts,
        phase,
        message: 'Nenhum patch inédito disponível após falha; bloqueando salvamento em produção.',
      });
      break;
    }
  }

  options.onProgress?.({
    stage: 'blocked',
    attempt: attempts.length,
    maxAttempts,
    phase: phaseReached,
    message: `Salvamento bloqueado após ${attempts.length}/${maxAttempts} tentativas no Sandbox — código oficial preservado.`,
  });

  return {
    approvedForSave: false,
    finalCode: currentCode,
    originalCode,
    attemptsUsed: attempts.length,
    maxAttempts,
    phaseReached,
    verifiedScope: options.runSandboxExec ? 'host_sandbox' : 'local_static',
    checksSummary: ['Falhou na validação/teste em Sandbox; versão anterior preservada.'],
    installedDeps: sanitizePackageList([...installedDeps]),
    webFindings: allWebFindings,
    attempts,
    finalDiagnosis:
      lastDiagnosis ||
      `Não passou na validação/teste após ${attempts.length} tentativa(s) (incluindo pesquisa web/fóruns).`,
    finalOutput: lastOutput,
  };
}

export const a30SelfHealingEngine = new A30SelfHealingEngine();
