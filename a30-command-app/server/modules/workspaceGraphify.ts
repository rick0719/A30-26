/**
 * Workspace Graphify knowledge-graph bridge for OpenCode.
 *
 * Uses the real Graphify CLI (`uv tool install graphifyy`) inside the target workspace
 * when installed on the Windows host (producing `graphify-out/graph.json` and
 * `graphify-out/GRAPH_REPORT.md`). When the CLI is not installed yet, falls back to a
 * deterministic structural AST/regex graph extractor so OpenCode always receives a real
 * map of projects, modules, symbols, and dependency edges instead of a blind folder list.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { sanitizeRemoteWorkspaceRoot, type GambiarraRemoteHostContext } from './gambiarraRuntime.ts';

export interface WorkspaceGraphifyResult {
  ready: boolean;
  mode: 'cli' | 'fallback';
  root: string;
  nodeCount: number;
  edgeCount: number;
  projectCount: number;
  projects: string[];
  reportMarkdown: string;
  updatedAt: number;
  error?: string;
}

const CACHE_TTL_MS = 60_000;
const graphCache = new Map<string, WorkspaceGraphifyResult>();

function resolveLocalGraphifyBin(): string | null {
  const envBin = process.env.GRAPHIFY_BIN?.trim();
  if (envBin && fs.existsSync(envBin)) return envBin;
  const exe = process.platform === 'win32' ? 'graphify.exe' : 'graphify';
  const def = path.join(os.homedir(), '.local', 'bin', exe);
  if (fs.existsSync(def)) return def;
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(dir.trim(), exe);
    if (dir.trim() && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function buildPythonGraphifyScript(): string {
  // Single self-contained Python script executed on Windows host via temp spec file
  return [
    'import base64, json, os, re, shutil, subprocess, sys, time',
    'spec_path = os.path.expanduser(sys.argv[1])',
    'with open(spec_path, "r", encoding="utf-8") as fh:',
    '  spec = json.load(fh)',
    'def resolve_ws(raw_ws):',
    '  r = str(raw_ws or "").strip()',
    '  low = r.lower()',
    '  is_posix = low.startswith(("/home/", "/app/", "/tmp/", "/root/", "/usr/", "/var/", "/opt/", "/etc/"))',
    '  if not r or (os.name == "nt" and is_posix):',
    '    return os.path.normpath(os.path.expanduser(r"~\\Documents\\A30-OpenCode-Workspaces"))',
    '  if r.startswith("~/") or r.startswith("~\\\\"):',
    '    return os.path.normpath(os.path.expanduser(r))',
    '  return os.path.normpath(r) if os.name == "nt" else r',
    'ws = resolve_ws(spec.get("workspaceDir"))',
    'os.makedirs(ws, exist_ok=True)',
    'out_dir = os.path.join(ws, "graphify-out")',
    'os.makedirs(out_dir, exist_ok=True)',
    'graph_file = os.path.join(out_dir, "graph.json")',
    'report_file = os.path.join(out_dir, "GRAPH_REPORT.md")',
    'force = bool(spec.get("force"))',
    'cli_mode = False',
    'exe_name = "graphify.exe" if os.name == "nt" else "graphify"',
    'cands = [os.environ.get("GRAPHIFY_BIN", "").strip(), shutil.which("graphify") or "", os.path.expanduser(os.path.join("~", ".local", "bin", exe_name))]',
    'cli = next((p for p in cands if p and os.path.isfile(p)), "")',
    'def is_fresh(p):',
    '  try: return (time.time() - os.path.getmtime(p)) < 90',
    '  except Exception: return False',
    'if cli and (force or not is_fresh(graph_file) or not is_fresh(report_file)):',
    '  try:',
    '    subprocess.run([cli, "extract", ".", "--code-only"], cwd=ws, capture_output=True, text=True, timeout=35, shell=False)',
    '    if os.path.isfile(graph_file) and os.path.isfile(report_file): cli_mode = True',
    '  except Exception:',
    '    cli_mode = False',
    'elif cli and os.path.isfile(graph_file) and os.path.isfile(report_file):',
    '  cli_mode = True',
    'if cli_mode:',
    '  try:',
    '    with open(graph_file, "r", encoding="utf-8", errors="replace") as gf: g = json.load(gf)',
    '    with open(report_file, "r", encoding="utf-8", errors="replace") as rf: rep = rf.read()[:4000]',
    '    nodes = g.get("nodes") if isinstance(g.get("nodes"), list) else []',
    '    edges = g.get("links") if isinstance(g.get("links"), list) else (g.get("edges") if isinstance(g.get("edges"), list) else [])',
    '    projects = sorted([d for d in os.listdir(ws) if os.path.isdir(os.path.join(ws, d)) and d not in ("graphify-out", ".git", "node_modules", "dist", "__pycache__")])',
    '    print(json.dumps({"ready": True, "mode": "cli", "root": ws, "nodeCount": len(nodes), "edgeCount": len(edges), "projectCount": len(projects), "projects": projects[:40], "reportMarkdown": rep, "updatedAt": int(time.time()*1000)}))',
    '    sys.exit(0)',
    '  except Exception:',
    '    pass',
    'SKIP = {"node_modules", ".git", "graphify-out", "dist", "build", "__pycache__", ".venv", "venv", ".next"}',
    'CODE_EXT = {".html", ".htm", ".css", ".scss", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".json", ".md"}',
    'nodes = []',
    'edges = []',
    'file_set = set()',
    'projects = sorted([d for d in os.listdir(ws) if os.path.isdir(os.path.join(ws, d)) and d not in SKIP])',
    'for dirpath, dirnames, filenames in os.walk(ws):',
    '  dirnames[:] = [d for d in sorted(dirnames) if d not in SKIP]',
    '  if len(nodes) > 400: break',
    '  for fn in sorted(filenames):',
    '    if len(nodes) > 400: break',
    '    ext = os.path.splitext(fn)[1].lower()',
    '    if ext not in CODE_EXT: continue',
    '    full = os.path.join(dirpath, fn)',
    '    rel = os.path.relpath(full, ws).replace("\\\\", "/")',
    '    file_set.add(rel)',
    '    top = rel.split("/")[0] if "/" in rel else "(raiz)"',
    '    syms = []',
    '    refs = []',
    '    try:',
    '      if os.path.getsize(full) <= 262144:',
    '        with open(full, "r", encoding="utf-8", errors="replace") as fh: txt = fh.read()',
    '        if ext in (".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx"):',
    '          syms = re.findall(r"(?:export\\s+)?(?:async\\s+)?(?:function|class)\\s+([A-Za-z_][A-Za-z0-9_]*)", txt)[:8]',
    '          refs = re.findall(r"(?:import\\s+.*?from\\s+|require\\()[\'\\"](\\.[^\'\\"]+)[\'\\"]", txt)[:10]',
    '        elif ext == ".py":',
    '          syms = re.findall(r"^(?:def|class)\\s+([A-Za-z_][A-Za-z0-9_]*)", txt, re.M)[:8]',
    '          refs = re.findall(r"^(?:from\\s+(\\.[A-Za-z0-9_.]*)\\s+import|import\\s+([A-Za-z0-9_]+))", txt, re.M)',
    '          refs = [a or b for a, b in refs][:10]',
    '        elif ext in (".html", ".htm"):',
    '          refs = re.findall(r"(?:src|href)=[\'\\"](?!https?:|data:|#|mailto:)([^\'\\"]+)[\'\\"]", txt)[:12]',
    '    except Exception:',
    '      pass',
    '    nodes.append({"id": rel, "label": fn, "project": top, "ext": ext, "symbols": syms, "refs": refs})',
    'for n in nodes:',
    '  base_dir = os.path.dirname(n["id"])',
    '  for ref in n.get("refs", []):',
    '    cand = os.path.normpath(os.path.join(base_dir, ref)).replace("\\\\", "/")',
    '    for suffix in ("", ".js", ".ts", ".tsx", ".jsx", ".py", ".css", ".html"):',
    '      t = cand + suffix',
    '      if t in file_set and t != n["id"]:',
    '        edges.append({"source": n["id"], "target": t, "relation": "imports_or_links"})',
    '        break',
    'graph_obj = {"generator": "a30-graphify-fallback", "root": ws, "updatedAt": int(time.time()*1000), "nodes": nodes, "links": edges}',
    'with open(graph_file, "w", encoding="utf-8") as gf: json.dump(graph_obj, gf, ensure_ascii=False, indent=2)',
    'by_proj = {}',
    'for n in nodes: by_proj.setdefault(n["project"], []).append(n)',
    'lines = [f"# GRAPH_REPORT · {ws}", f"- Projetos/subpastas: {len(projects)} | Nós (arquivos): {len(nodes)} | Relações: {len(edges)}", ""]',
    'if projects:',
    '  lines.append("## Subpastas/Projetos")',
    '  for p in projects[:40]: lines.append(f"- `{p}/` ({len(by_proj.get(p, []))} arquivos)")',
    '  lines.append("")',
    'lines.append("## Mapa de Arquivos e Símbolos")',
    'for proj in sorted(by_proj.keys())[:25]:',
    '  lines.append(f"### {proj}")',
    '  for n in by_proj[proj][:20]:',
    '    sym_s = (", ".join(n["symbols"][:5])) if n["symbols"] else ""',
    '    ref_s = (" -> " + ", ".join(n["refs"][:4])) if n["refs"] else ""',
    '    lines.append(f"- `{n[\'id\']}`" + (f" [{sym_s}]" if sym_s else "") + ref_s)',
    'report = "\\n".join(lines)[:4000]',
    'with open(report_file, "w", encoding="utf-8") as rf: rf.write(report)',
    'print(json.dumps({"ready": True, "mode": "fallback", "root": ws, "nodeCount": len(nodes), "edgeCount": len(edges), "projectCount": len(projects), "projects": projects[:40], "reportMarkdown": report, "updatedAt": int(time.time()*1000)}))',
  ].join('\n');
}

function runLocalFallbackGraphify(workspaceRoot: string): WorkspaceGraphifyResult {
  const root = path.resolve(workspaceRoot);
  fs.mkdirSync(root, { recursive: true });
  const outDir = path.join(root, 'graphify-out');
  fs.mkdirSync(outDir, { recursive: true });
  const skip = new Set(['node_modules', '.git', 'graphify-out', 'dist', 'build', '__pycache__']);
  const entries = fs.readdirSync(root, { withFileTypes: true });
  const projects = entries
    .filter((d) => d.isDirectory() && !skip.has(d.name))
    .map((d) => d.name)
    .sort();

  const nodes: Array<{ id: string; label: string; project: string }> = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 4 || nodes.length > 250) return;
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(item.name)) continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        walk(full, depth + 1);
      } else {
        const rel = path.relative(root, full).replace(/\\/g, '/');
        const project = rel.includes('/') ? rel.split('/')[0] : '(raiz)';
        nodes.push({ id: rel, label: item.name, project });
      }
    }
  };
  walk(root, 0);

  const report = [
    `# GRAPH_REPORT · ${root}`,
    `- Projetos/subpastas: ${projects.length} | Nós (arquivos): ${nodes.length} | Relações: 0`,
    ...(projects.length > 0 ? ['', '## Subpastas/Projetos', ...projects.map((p) => `- \`${p}/\``)] : []),
  ].join('\n');

  fs.writeFileSync(path.join(outDir, 'graph.json'), JSON.stringify({ root, nodes, links: [] }, null, 2));
  fs.writeFileSync(path.join(outDir, 'GRAPH_REPORT.md'), report);

  return {
    ready: true,
    mode: 'fallback',
    root,
    nodeCount: nodes.length,
    edgeCount: 0,
    projectCount: projects.length,
    projects,
    reportMarkdown: report,
    updatedAt: Date.now(),
  };
}

export async function getOrBuildWorkspaceGraphify(options: {
  workspaceRoot?: string;
  hostContext?: GambiarraRemoteHostContext;
  force?: boolean;
}): Promise<WorkspaceGraphifyResult> {
  const safeRoot = sanitizeRemoteWorkspaceRoot(options.workspaceRoot) || '~/Documents/A30-OpenCode-Workspaces';
  const cacheKey = `${options.hostContext ? options.hostContext.hostUrl : 'local'}::${safeRoot}`;
  const cached = graphCache.get(cacheKey);
  if (!options.force && cached && Date.now() - cached.updatedAt < CACHE_TTL_MS) {
    return cached;
  }

  // Remote Windows host execution (writes tiny temp spec, runs CLI `graphify` or fallback extractor)
  if (options.hostContext?.hostUrl) {
    const reqId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const specRel = `~/agente_a30/.tmp_graphify_${reqId}.json`;
    const pyScript = buildPythonGraphifyScript();
    const pyB64 = Buffer.from(pyScript, 'utf8').toString('base64');

    const writeRes = await options.hostContext.callHostEndpoint(
      options.hostContext.hostUrl,
      options.hostContext.hostToken || '',
      '/escrever_arquivo',
      'POST',
      {
        caminho: specRel,
        conteudo: JSON.stringify({ workspaceDir: safeRoot, force: Boolean(options.force) }),
      },
      15_000
    );
    if (!writeRes.ok) {
      throw new Error(`Falha ao enviar spec do Graphify (HTTP ${writeRes.status}).`);
    }

    const cmd = `python -c "import base64,os,sys; sp='${specRel}'; sys.argv=['g',sp]; exec(base64.b64decode('${pyB64}').decode('utf-8'))"`;
    try {
      const execRes = await options.hostContext.callHostEndpoint(
        options.hostContext.hostUrl,
        options.hostContext.hostToken || '',
        '/executar',
        'POST',
        { comando: cmd, modo: 'normal' },
        50_000
      );
      const rawOut = String(execRes.data.saida || '').trim();
      const lines = rawOut
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const jsonLine = [...lines].reverse().find((l) => l.startsWith('{') && l.endsWith('}'));
      if (!jsonLine) {
        throw new Error(rawOut.slice(0, 300) || 'Graphify não retornou JSON válido.');
      }
      const parsed = JSON.parse(jsonLine) as WorkspaceGraphifyResult;
      graphCache.set(cacheKey, parsed);
      return parsed;
    } finally {
      void options.hostContext
        .callHostEndpoint(
          options.hostContext.hostUrl,
          options.hostContext.hostToken || '',
          '/executar',
          'POST',
          {
            comando: `python -c "import os; p=os.path.expanduser('${specRel}'); os.path.exists(p) and os.remove(p)"`,
            modo: 'normal',
          },
          10_000
        )
        .catch(() => undefined);
    }
  }

  // Local execution
  const localRoot =
    safeRoot.startsWith('~/') || safeRoot.startsWith('~\\')
      ? path.join(os.homedir(), safeRoot.slice(2))
      : path.resolve(safeRoot);
  fs.mkdirSync(localRoot, { recursive: true });
  const cli = resolveLocalGraphifyBin();
  if (cli) {
    try {
      await new Promise<void>((resolve, reject) => {
        execFile(cli, ['extract', '.', '--code-only'], { cwd: localRoot, timeout: 25_000 }, (err) =>
          err ? reject(err) : resolve()
        );
      });
      const gf = path.join(localRoot, 'graphify-out', 'graph.json');
      const rf = path.join(localRoot, 'graphify-out', 'GRAPH_REPORT.md');
      if (fs.existsSync(gf) && fs.existsSync(rf)) {
        const g = JSON.parse(fs.readFileSync(gf, 'utf8')) as Record<string, unknown>;
        const nodes = Array.isArray(g.nodes) ? g.nodes : [];
        const edges = Array.isArray(g.links) ? g.links : Array.isArray(g.edges) ? g.edges : [];
        const projects = fs
          .readdirSync(localRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory() && !['graphify-out', '.git', 'node_modules', 'dist'].includes(d.name))
          .map((d) => d.name)
          .sort();
        const result: WorkspaceGraphifyResult = {
          ready: true,
          mode: 'cli',
          root: localRoot,
          nodeCount: nodes.length,
          edgeCount: edges.length,
          projectCount: projects.length,
          projects,
          reportMarkdown: fs.readFileSync(rf, 'utf8').slice(0, 4000),
          updatedAt: Date.now(),
        };
        graphCache.set(cacheKey, result);
        return result;
      }
    } catch {
      // Fallback below
    }
  }

  const fallback = runLocalFallbackGraphify(localRoot);
  graphCache.set(cacheKey, fallback);
  return fallback;
}
