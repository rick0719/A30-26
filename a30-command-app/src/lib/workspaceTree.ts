export type FileChangeMarker = 'new' | 'modified' | 'existing';

export interface WorkspaceTreeItem {
  caminho: string;
  relativo: string;
  tipo: 'file' | 'dir';
}

export interface WorkspaceTreeNode {
  id: string;
  name: string;
  path: string;
  relativePath: string;
  kind: 'dir' | 'file';
  depth: number;
  children: WorkspaceTreeNode[];
  fileCount: number;
  marker?: FileChangeMarker;
}

export function normalizeTreePath(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '');
}

export function getRelativeTreePath(item: WorkspaceTreeItem, rootPath: string): string {
  const rel = normalizeTreePath(item.relativo);
  if (rel && !rel.startsWith('/') && !/^[a-zA-Z]:/.test(rel)) {
    return rel.replace(/^\.\//, '');
  }
  const full = normalizeTreePath(item.caminho);
  const root = normalizeTreePath(rootPath);
  if (root && full.toLowerCase().startsWith(root.toLowerCase() + '/')) {
    return full.slice(root.length + 1);
  }
  return rel || full;
}

function mergeMarker(
  current: FileChangeMarker | undefined,
  incoming: FileChangeMarker | undefined
): FileChangeMarker | undefined {
  if (!incoming) return current;
  if (!current) return incoming;
  // Precedence: orange ('modified') > green ('new') > gray ('existing')
  if (current === 'modified' || incoming === 'modified') return 'modified';
  if (current === 'new' || incoming === 'new') return 'new';
  return 'existing';
}

export function buildWorkspaceTree(
  items: WorkspaceTreeItem[],
  rootPath: string,
  markers: Record<string, FileChangeMarker> = {}
): WorkspaceTreeNode[] {
  const normRoot = normalizeTreePath(rootPath);
  const normalizedMarkers = new Map<string, FileChangeMarker>();
  for (const [k, v] of Object.entries(markers)) {
    const nk = normalizeTreePath(k).toLowerCase();
    if (nk) normalizedMarkers.set(nk, v);
  }

  const rootChildren: WorkspaceTreeNode[] = [];
  const dirMap = new Map<string, WorkspaceTreeNode>();
  const fileSet = new Set<string>();

  const ensureDir = (segments: string[], fullPathHint?: string): WorkspaceTreeNode => {
    let parentList = rootChildren;
    let currentRel = '';
    let node: WorkspaceTreeNode | undefined;

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      currentRel = currentRel ? `${currentRel}/${seg}` : seg;
      const key = currentRel.toLowerCase();
      let existing = dirMap.get(key);
      if (!existing) {
        const joinedPath =
          i === segments.length - 1 && fullPathHin
            ? fullPathHin
            : normRoo
              ? `${normRoot}/${currentRel}`
              : currentRel;
        const marker =
          normalizedMarkers.get(normalizeTreePath(joinedPath).toLowerCase()) ||
          normalizedMarkers.get(key);
        existing = {
          id: `dir:${key}`,
          name: seg,
          path: joinedPath,
          relativePath: currentRel,
          kind: 'dir',
          depth: i,
          children: [],
          fileCount: 0,
          marker,
        };
        dirMap.set(key, existing);
        parentList.push(existing);
      } else if (i === segments.length - 1 && fullPathHint) {
        existing.path = fullPathHint;
      }
      node = existing;
      parentList = existing.children;
    }

    return node!;
  };

  for (const item of items) {
    const rel = getRelativeTreePath(item, rootPath);
    if (!rel || rel === '.') continue;
    const segments = rel.split('/').filter(Boolean);
    if (segments.length === 0) continue;

    if (item.tipo === 'dir') {
      const dirNode = ensureDir(segments, item.caminho);
      const itemMarker =
        normalizedMarkers.get(normalizeTreePath(item.caminho).toLowerCase()) ||
        normalizedMarkers.get(rel.toLowerCase());
      dirNode.marker = mergeMarker(dirNode.marker, itemMarker);
    } else {
      const fileKey = rel.toLowerCase();
      if (fileSet.has(fileKey)) continue;
      fileSet.add(fileKey);

      const fileName = segments[segments.length - 1];
      const parentSegments = segments.slice(0, -1);
      const targetList =
        parentSegments.length > 0 ? ensureDir(parentSegments).children : rootChildren;
      const marker =
        normalizedMarkers.get(normalizeTreePath(item.caminho).toLowerCase()) ||
        normalizedMarkers.get(fileKey);

      targetList.push({
        id: `file:${fileKey}`,
        name: fileName,
        path: item.caminho,
        relativePath: rel,
        kind: 'file',
        depth: parentSegments.length,
        children: [],
        fileCount: 1,
        marker,
      });
    }
  }

  const finalize = (nodes: WorkspaceTreeNode[]): { files: number; marker?: FileChangeMarker } => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
    });
    let totalFiles = 0;
    let bubbleMarker: FileChangeMarker | undefined;

    for (const node of nodes) {
      if (node.kind === 'dir') {
        const sub = finalize(node.children);
        node.fileCount = sub.files;
        node.marker = mergeMarker(node.marker, sub.marker);
        totalFiles += sub.files;
        bubbleMarker = mergeMarker(bubbleMarker, node.marker);
      } else {
        totalFiles += 1;
        bubbleMarker = mergeMarker(bubbleMarker, node.marker);
      }
    }

    return { files: totalFiles, marker: bubbleMarker };
  };

  finalize(rootChildren);
  return rootChildren;
}

export function collectAllDirPaths(nodes: WorkspaceTreeNode[]): string[] {
  const out: string[] = [];
  const walk = (list: WorkspaceTreeNode[]) => {
    for (const node of list) {
      if (node.kind === 'dir') {
        out.push(node.relativePath);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

export function getAncestorRelativeDirs(relativePath: string): string[] {
  const norm = normalizeTreePath(relativePath);
  const parts = norm.split('/').filter(Boolean);
  const out: string[] = [];
  let acc = '';
  for (let i = 0; i < parts.length - 1; i++) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i];
    out.push(acc);
  }
  return out;
}

export function filterWorkspaceTree(
  nodes: WorkspaceTreeNode[],
  query: string
): WorkspaceTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;

  const filterList = (list: WorkspaceTreeNode[]): WorkspaceTreeNode[] => {
    const out: WorkspaceTreeNode[] = [];
    for (const node of list) {
      const nameMatches =
        node.name.toLowerCase().includes(q) || node.relativePath.toLowerCase().includes(q);
      if (node.kind === 'dir') {
        const filteredChildren = filterList(node.children);
        if (nameMatches || filteredChildren.length > 0) {
          out.push({
            ...node,
            children: nameMatches ? node.children : filteredChildren,
          });
        }
      } else if (nameMatches) {
        out.push(node);
      }
    }
    return out;
  };

  return filterList(nodes);
}

/**
 * Extracts likely file/folder paths mentioned by OpenCode tool step args
 * so we can paint orange ("modified") markers on folders and files touched by the AI.
 */
export function extractPathsFromToolStep(args: Record<string, unknown>): string[] {
  const candidates: string[] = [];
  const keys = ['filePath', 'file_path', 'path', 'target', 'file', 'filename', 'directory', 'dir'];
  for (const key of keys) {
    const val = args[key];
    if (typeof val === 'string' && val.trim()) {
      candidates.push(val.trim());
    }
  }
  return candidates;
}

export const NOISE_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '__pycache__',
  '.venv',
  'venv',
  'dist',
  'build',
  'graphify-out',
  '.next',
  '.cache',
  '.pytest_cache',
  '.mypy_cache',
]);

const NOISE_FILE_RE =
  /(?:\.(?:backup|bak|tmp|old|swp|swo|orig|pyc)$|\.a30\.bak$|^(?:\.ds_store|thumbs\.db|desktop\.ini)$)/i;

/**
 * Identifies backup artifacts, cache directories, and OS clutter that should be hidden
 * from the professional Explorer tree and excluded from project stats/counts.
 */
export function isNoiseWorkspaceEntry(rawPath: string): boolean {
  const norm = normalizeTreePath(rawPath);
  if (!norm) return false;
  const segments = norm.split('/').filter(Boolean);
  for (const seg of segments) {
    if (NOISE_DIR_NAMES.has(seg.toLowerCase())) return true;
  }
  const baseName = segments[segments.length - 1] || '';
  if (!baseName) return false;
  return NOISE_FILE_RE.test(baseName);
}

export function filterNoiseItems<T extends WorkspaceTreeItem>(
  items: T[],
  rootPath = ''
): T[] {
  return items.filter((item) => {
    const rel = getRelativeTreePath(item, rootPath);
    return !isNoiseWorkspaceEntry(rel || item.caminho);
  });
}

/**
 * Joins a workspace container path and a child folder name while preserving Windows backslashes
 * or POSIX/tilde forward slashes.
 */
export function joinWorkspacePath(base: string, child: string): string {
  const cleanBase = String(base || '').trim().replace(/[\\/]+$/, '');
  const cleanChild = String(child || '').trim().replace(/^[\\/]+|[\\/]+$/g, '');
  if (!cleanChild) return cleanBase;
  if (!cleanBase) return cleanChild;
  const isWindowsStyle = cleanBase.includes('\\') || /^[a-zA-Z]:/.test(cleanBase);
  const sep = isWindowsStyle ? '\\' : '/';
  const normalizedChild = isWindowsStyle
    ? cleanChild.replace(/\//g, '\\')
    : cleanChild.replace(/\\/g, '/');
  return `${cleanBase}${sep}${normalizedChild}`;
}

/**
 * Lists clean top-level project directory names directly inside the workspace container.
 */
export function listProjectFolders(
  items: WorkspaceTreeItem[],
  containerRoot: string
): string[] {
  const names = new Map<string, string>();
  for (const item of items) {
    const rel = getRelativeTreePath(item, containerRoot);
    if (!rel || rel === '.') continue;
    const segments = rel.split('/').filter(Boolean);
    if (segments.length === 0) continue;
    const top = segments[0];
    if (NOISE_DIR_NAMES.has(top.toLowerCase()) || NOISE_FILE_RE.test(top)) continue;
    if (item.tipo === 'dir' || segments.length > 1) {
      const key = top.toLowerCase();
      if (!names.has(key)) names.set(key, top);
    }
  }
  return Array.from(names.values()).sort((a, b) =>
    a.localeCompare(b, 'pt-BR', { sensitivity: 'base' })
  );
}

/**
 * Strictly scopes a workspace container listing to a single active project folder,
 * stripping sibling projects, stray container files, and rewriting relative paths
 * relative to the active project root.
 */
export function scopeItemsToProject<T extends WorkspaceTreeItem>(
  items: T[],
  containerRoot: string,
  projectName: string
): T[] {
  const cleanProject = normalizeTreePath(projectName).replace(/^\.\//, '');
  if (!cleanProject) return items;
  const prefix = `${cleanProject.toLowerCase()}/`;
  const scoped: T[] = [];
  for (const item of items) {
    const rel = getRelativeTreePath(item, containerRoot);
    if (!rel) continue;
    const lowerRel = rel.toLowerCase();
    if (!lowerRel.startsWith(prefix)) continue;
    const innerRel = rel.slice(cleanProject.length + 1);
    if (!innerRel) continue;
    scoped.push({
      ...item,
      relativo: innerRel,
    });
  }
  return scoped;
}\n