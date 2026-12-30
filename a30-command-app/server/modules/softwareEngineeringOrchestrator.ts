/**
 * A30 Project Context Adapter.
 *
 * This module does NOT orchestrate agents, plan implementation, invoke tools,
 * execute commands, or perform QA. Those responsibilities remain with the
 * native OpenCode Build agent and its configured tools/permissions.
 *
 * A30's responsibility is limited to authoritative project identity,
 * workspace inventory, continuity metadata, and path-boundary validation.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface EngineeringProjectState {
  version: 2;
  sessionId: string;
  activeProjectPath: string | null;
  activeProjectName: string | null;
  stack: string[];
  lastTask: string;
  updatedAt: string;
}
export interface WorkspaceProject {
  name: string;
  path: string;
  files: number;
  markers: string[];
}
export interface ProjectContextResult {
  state: EngineeringProjectState;
  activeProject: WorkspaceProject | null;
  needsClarification: boolean;
  context: string;
}

const IGNORED = new Set([
  '.git', '.a30', 'node_modules', 'dist', 'build', 'coverage', '.next',
  '.vite', '.cache', 'A30-Backups', 'backups', 'backup',
]);
const MARKERS = new Set([
  'package.json', 'index.html', 'vite.config.ts', 'vite.config.js',
  'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod',
  'pom.xml', 'build.gradle', 'composer.json', 'Program.cs',
  'next.config.js', 'next.config.ts', 'tsconfig.json', 'Gemfile',
  'pubspec.yaml', 'Dockerfile',
]);
const MAX_PROJECTS = 200;
const MAX_FILES_PER_PROJECT = 1500;
const MAX_DEPTH = 5;

function stateKey(id: string): string {
  return crypto.createHash('sha256').update(String(id || 'default')).digest('hex').slice(0, 24);
}
function stateFile(root: string, id: string): string {
  return path.join(root, '.a30', 'engineering-state', stateKey(id) + '.json');
}
function normalized(value: string): string {
  return String(value || '').toLocaleLowerCase('pt-BR')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}
function tokens(value: string): string[] {
  return normalized(value).split(/\s+/).filter((v) => v.length >= 2);
}
function isInsideRoot(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}
function safeProjectPath(root: string, candidate: unknown): string | null {
  if (typeof candidate !== 'string' || !candidate.trim()) return null;
  const absoluteRoot = path.resolve(root);
  const absolute = path.resolve(candidate);
  if (!isInsideRoot(absoluteRoot, absolute) || path.dirname(absolute) !== absoluteRoot) return null;
  try {
    if (!fs.statSync(absolute).isDirectory()) return null;
    const realRoot = fs.realpathSync(absoluteRoot);
    const realCandidate = fs.realpathSync(absolute);
    if (!isInsideRoot(realRoot, realCandidate) || path.dirname(realCandidate) !== realRoot) return null;
    return realCandidate;
  } catch {
    return null;
  }
}

function walkProject(dir: string, depth: number, files: string[], markers: Set<string>): void {
  if (depth > MAX_DEPTH || files.length >= MAX_FILES_PER_PROJECT) return;
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (files.length >= MAX_FILES_PER_PROJECT) break;
    if (entry.isSymbolicLink() || IGNORED.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkProject(full, depth + 1, files, markers);
    } else if (entry.isFile()) {
      files.push(full);
      if (MARKERS.has(entry.name) || entry.name.endsWith('.sln')) markers.add(entry.name);
    }
  }
}

export function inventoryWorkspace(root: string): WorkspaceProject[] {
  if (!fs.existsSync(root)) return [];
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  const projects: WorkspaceProject[] = [];
  for (const entry of entries) {
    if (projects.length >= MAX_PROJECTS) break;
    if (!entry.isDirectory() || entry.isSymbolicLink() || IGNORED.has(entry.name) || entry.name.startsWith('.')) continue;
    const candidate = path.join(root, entry.name);
    const safePath = safeProjectPath(root, candidate);
    if (!safePath) continue;
    const files: string[] = [];
    const markers = new Set<string>();
    walkProject(safePath, 1, files, markers);
    if (files.length > 0) {
      projects.push({
        name: entry.name,
        path: safePath,
        files: files.length,
        markers: [...markers].sort().slice(0, 20),
      });
    }
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/**
 * Match only when all meaningful project-name tokens occur in the request.
 * A tie is ambiguous and intentionally returns null instead of guessing.
 */
export function selectExistingProject(prompt: string, projects: WorkspaceProject[]): WorkspaceProject | null {
  const query = new Set(tokens(prompt));
  const matches = projects
    .map((project) => {
      const nameTokens = tokens(project.name);
      if (nameTokens.length === 0 || !nameTokens.every((token) => query.has(token))) return null;
      return { project, score: nameTokens.length * 100 + (normalized(prompt).includes(normalized(project.name)) ? 25 : 0) };
    })
    .filter((item): item is { project: WorkspaceProject; score: number } => item !== null)
    .sort((a, b) => b.score - a.score);
  if (matches.length === 0) return null;
  if (matches.length > 1 && matches[0].score === matches[1].score) return null;
  return matches[0].project;
}

function explicitlyRequestsNewProject(prompt: string): boolean {
  return /\b(novo projeto|nova aplicacao|novo aplicativo|novo app|novo sistema|novo site|crie outro|criar outro|outro projeto|outra aplicacao|comece outro|crie uma nova|crie um novo|criar uma nova|criar um novo)\b/i
    .test(normalized(prompt));
}

export function loadEngineeringState(root: string, sessionId: string): EngineeringProjectState {
  const empty: EngineeringProjectState = {
    version: 2, sessionId, activeProjectPath: null, activeProjectName: null,
    stack: [], lastTask: '', updatedAt: '',
  };
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile(root, sessionId), 'utf8')) as Record<string, unknown>;
    if ((parsed.version !== 1 && parsed.version !== 2) || parsed.sessionId !== sessionId) return empty;
    const safePath = safeProjectPath(root, parsed.activeProjectPath);
    return {
      ...empty,
      activeProjectPath: safePath,
      activeProjectName: safePath ? path.basename(safePath) : null,
      stack: Array.isArray(parsed.stack)
        ? parsed.stack.filter((value): value is string => typeof value === 'string').slice(0, 20)
        : [],
      lastTask: typeof parsed.lastTask === 'string' ? parsed.lastTask.slice(0, 1000) : '',
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return empty;
  }
}

export function saveEngineeringState(root: string, state: EngineeringProjectState): void {
  const safePath = safeProjectPath(root, state.activeProjectPath);
  const normalizedState: EngineeringProjectState = {
    version: 2,
    sessionId: state.sessionId,
    activeProjectPath: safePath,
    activeProjectName: safePath ? path.basename(safePath) : null,
    stack: state.stack.filter((value) => typeof value === 'string').slice(0, 20),
    lastTask: String(state.lastTask || '').slice(0, 1000),
    updatedAt: new Date().toISOString(),
  };
  const file = stateFile(root, state.sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(normalizedState, null, 2), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch { /* best-effort temp cleanup */ }
  }
}

export function buildSoftwareEngineeringContext(input: {
  root: string;
  sessionId: string;
  prompt: string;
  state: EngineeringProjectState;
  projects: WorkspaceProject[];
}): ProjectContextResult {
  const state: EngineeringProjectState = { ...input.state, version: 2, sessionId: input.sessionId };
  const validActivePath = safeProjectPath(input.root, state.activeProjectPath);
  state.activeProjectPath = validActivePath;
  state.activeProjectName = validActivePath ? path.basename(validActivePath) : null;

  const explicitNew = explicitlyRequestsNewProject(input.prompt);
  if (explicitNew) {
    state.activeProjectPath = null;
    state.activeProjectName = null;
  } else {
    const requestedProject = selectExistingProject(input.prompt, input.projects);
    if (requestedProject && requestedProject.path !== state.activeProjectPath) {
      state.activeProjectPath = requestedProject.path;
      state.activeProjectName = requestedProject.name;
    }
  }

  const activeProject = input.projects.find((project) => project.path === state.activeProjectPath) || null;
  const hasActive = Boolean(activeProject);
  const queryTokens = new Set(tokens(input.prompt));
  const mentionedProjects = input.projects.filter((project) => {
    const parts = tokens(project.name);
    return parts.length > 0 && parts.every((part) => queryTokens.has(part));
  });
  const needsClarification = !explicitNew && !hasActive && mentionedProjects.length > 1
    && selectExistingProject(input.prompt, input.projects) === null;

  const inventory = input.projects.length
    ? input.projects.map((project) => '- ' + project.name + ' | ' + project.path + ' | ' + project.files + ' arquivos | ' + (project.markers.join(', ') || 'marcadores não identificados')).join('\n')
    : '- Nenhum projeto existente identificado.';

  const lines = [
    '[A30 PROJECT CONTEXT — adapter only]',
    'OpenCode native Build agent owns planning, agent orchestration, tool selection/execution, code changes, and verification. A30 does not replace or duplicate those capabilities.',
    'Authoritative shared workspace root: ' + path.resolve(input.root),
    activeProject
      ? 'AUTHORITATIVE ACTIVE PROJECT: ' + activeProject.name + '\nABSOLUTE PROJECT PATH: ' + activeProject.path + '\nFor this request, treat this exact existing project as the target. Do not create a sibling copy.'
      : needsClarification
        ? 'PROJECT TARGET IS AMBIGUOUS. Ask the user which existing project to modify before creating or editing project files.'
        : explicitNew
          ? 'The user explicitly requested a new/different project. Create one new project directory under the workspace root; do not modify existing projects.'
          : 'No active project has been selected. Inspect the inventory and use an unambiguous existing match; if none exists, create one project directory under the workspace root.',
    'WORKSPACE PROJECT INVENTORY:',
    inventory,
    'Previous user task (continuity metadata only): ' + (state.lastTask || 'none'),
    'A30 boundary: all project file operations must remain inside the authoritative workspace root. Project selection above is routing metadata; use OpenCode native tools, permissions, agents, and workflow for the actual engineering work.',
  ];
  return { state, activeProject, needsClarification, context: lines.join('\n') };
}

export function finalizeEngineeringState(input: {
  state: EngineeringProjectState;
  prompt: string;
  projectsBefore: WorkspaceProject[];
  projectsAfter: WorkspaceProject[];
}): EngineeringProjectState {
  const state: EngineeringProjectState = { ...input.state, version: 2, lastTask: input.prompt.slice(0, 1000) };
  const safeCurrent = state.activeProjectPath
    ? input.projectsAfter.find((project) => project.path === state.activeProjectPath)
    : null;
  if (safeCurrent) {
    state.activeProjectPath = safeCurrent.path;
    state.activeProjectName = safeCurrent.name;
    return state;
  }
  const before = new Set(input.projectsBefore.map((project) => project.path));
  const created = input.projectsAfter.filter((project) => !before.has(project.path));
  if (created.length === 1) {
    state.activeProjectPath = created[0].path;
    state.activeProjectName = created[0].name;
  } else if (created.length > 1) {
    state.activeProjectPath = null;
    state.activeProjectName = null;
  }
  return state;
}
