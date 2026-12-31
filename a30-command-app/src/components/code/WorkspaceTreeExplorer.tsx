import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Eye,
  EyeOff,
  FileCode2,
  FileJson,
  FilePlus2,
  FileText,
  Folder,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  buildWorkspaceTree,
  collectAllDirPaths,
  filterWorkspaceTree,
  getAncestorRelativeDirs,
  isNoiseWorkspaceEntry,
  normalizeTreePath,
  type FileChangeMarker,
  type WorkspaceTreeItem,
  type WorkspaceTreeNode,
} from '../../lib/workspaceTree';

export interface WorkspaceTreeExplorerProps {
  rootPath: string;
  browsePath: string;
  items: WorkspaceTreeItem[];
  activeFilePath: string;
  expandedDirs: Set<string>;
  markers: Record<string, FileChangeMarker>;
  loading: boolean;
  canInteract: boolean;
  showPinButton: boolean;
  showNewItemForm: 'file' | 'folder' | null;
  newItemPath: string;
  onToggleDir: (relativeDir: string, fullPath: string) => void;
  onSetExpandedDirs: (next: Set<string>) => void;
  onSelectRoot: () => void;
  onNavigateBreadcrumb: (targetPath: string) => void;
  onOpenFile: (fullPath: string) => void;
  onPinFile?: (fullPath: string) => void;
  onRefresh: () => void;
  onClearMarkers: () => void;
  onToggleNewItemForm: (kind: 'file' | 'folder') => void;
  onChangeNewItemPath: (value: string) => void;
  onSubmitNewItem: (e: React.FormEvent) => void;
  projects?: string[];
  activeProject?: string;
  onSelectProject?: (projectName: string) => void;
  showHidden?: boolean;
  onToggleShowHidden?: () => void;
  hiddenCount?: number;
}

function getFileIcon(name: string) {
  const low = name.toLowerCase();
  if (/\.(png|jpe?g|gif|svg|webp|ico)$/.test(low)) {
    return <ImageIcon className="w-3.5 h-3.5 text-fuchsia-300 shrink-0" />;
  }
  if (/\.json$/.test(low)) {
    return <FileJson className="w-3.5 h-3.5 text-amber-300 shrink-0" />;
  }
  if (/\.(md|txt|env|yml|yaml|toml)$/.test(low)) {
    return <FileText className="w-3.5 h-3.5 text-slate-300 shrink-0" />;
  }
  if (/\.(html?|css|scss)$/.test(low)) {
    return <FileCode2 className="w-3.5 h-3.5 text-orange-300 shrink-0" />;
  }
  if (/\.(tsx?|jsx?|mjs|cjs)$/.test(low)) {
    return <FileCode2 className="w-3.5 h-3.5 text-sky-300 shrink-0" />;
  }
  if (/\.py$/.test(low)) {
    return <FileCode2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />;
  }
  return <FileCode2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
}

export const WorkspaceTreeExplorer: React.FC<WorkspaceTreeExplorerProps> = ({
  rootPath,
  browsePath,
  items,
  activeFilePath,
  expandedDirs,
  markers,
  loading,
  canInteract,
  showPinButton,
  showNewItemForm,
  newItemPath,
  onToggleDir,
  onSetExpandedDirs,
  onSelectRoot,
  onNavigateBreadcrumb,
  onOpenFile,
  onPinFile,
  onRefresh,
  onClearMarkers,
  onToggleNewItemForm,
  onChangeNewItemPath,
  onSubmitNewItem,
  projects = [],
  activeProject = '',
  onSelectProject,
  showHidden = false,
  onToggleShowHidden,
  hiddenCount = 0,
}) => {
  const [filterText, setFilterText] = useState('');

  const fullTree = useMemo(
    () => buildWorkspaceTree(items, rootPath, markers),
    [items, rootPath, markers]
  );

  const visibleTree = useMemo(
    () => filterWorkspaceTree(fullTree, filterText),
    [fullTree, filterText]
  );

  const allDirs = useMemo(() => collectAllDirPaths(fullTree), [fullTree]);
  const allExpanded = allDirs.length > 0 && allDirs.every((d) => expandedDirs.has(d));

  const markerCounts = useMemo(() => {
    let added = 0;
    let modified = 0;
    let existing = 0;
    for (const v of Object.values(markers)) {
      if (v === 'new') added += 1;
      else if (v === 'modified') modified += 1;
      else if (v === 'existing') existing += 1;
    }
    return { added, modified, existing };
  }, [markers]);

  const breadcrumbs = useMemo(() => {
    const normRoot = normalizeTreePath(rootPath);
    const normBrowse = normalizeTreePath(browsePath);
    if (!normRoot || !normBrowse || normBrowse.toLowerCase() === normRoot.toLowerCase()) {
      return [];
    }
    if (!normBrowse.toLowerCase().startsWith(normRoot.toLowerCase() + '/')) {
      return [];
    }
    const rel = normBrowse.slice(normRoot.length + 1);
    const parts = rel.split('/').filter(Boolean);
    const crumbs: Array<{ label: string; fullPath: string; relPath: string }> = [];
    let accRel = '';
    for (const part of parts) {
      accRel = accRel ? `${accRel}/${part}` : part;
      crumbs.push({
        label: part,
        relPath: accRel,
        fullPath: `${normRoot}/${accRel}`,
      });
    }
    return crumbs;
  }, [rootPath, browsePath]);

  const activeNorm = normalizeTreePath(activeFilePath).toLowerCase();
  const isSearching = filterText.trim().length > 0;

  const renderNode = (node: WorkspaceTreeNode): React.ReactNode => {
    const isExpanded = isSearching || expandedDirs.has(node.relativePath);
    const isSelected = normalizeTreePath(node.path).toLowerCase() === activeNorm;
    const indentPx = 8 + node.depth * 14;

    const isNoise = isNoiseWorkspaceEntry(node.relativePath);
    if (node.kind === 'dir') {
      return (
        <div key={node.id}>
          <button
            type="button"
            onClick={() => onToggleDir(node.relativePath, node.path)}
            style={{ paddingLeft: `${indentPx}px` }}
            className={`w-full pr-2.5 py-1.5 flex items-center gap-1.5 text-left hover:bg-white/[0.04] transition-colors group ${
              isNoise ? 'opacity-50' : ''
            }`}
            title={node.relativePath}
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            {isExpanded ? (
              <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : (
              <Folder className="w-3.5 h-3.5 text-amber-400/85 shrink-0" />
            )}
            <span className="truncate font-mono text-[11px] font-medium text-slate-200 flex-1">
              {node.name}
            </span>
            {node.marker === 'modified' && (
              <span
                className="w-2 h-2 rounded-full bg-amber-400 shrink-0 shadow-[0_0_6px_rgba(251,191,36,0.75)]"
                title="Pasta com arquivos modificados/atualizados neste comando"
              />
            )}
            {node.marker === 'new' && (
              <span
                className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 shadow-[0_0_6px_rgba(52,211,153,0.75)]"
                title="Pasta recém-criada neste comando"
              />
            )}
            {node.marker === 'existing' && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-slate-500/75 shrink-0"
                title="Pasta já existente (não alterada neste comando)"
              />
            )}
            <span className="text-[9px] font-mono text-slate-500 group-hover:text-slate-400 shrink-0 tabular-nums">
              {node.fileCount}
            </span>
          </button>

          {isExpanded && node.children.length > 0 && (
            <div className="relative">
              <div
                aria-hidden="true"
                className="absolute top-0 bottom-0 w-px bg-white/[0.07]"
                style={{ left: `${indentPx + 7}px` }}
              />
              {node.children.map((child) => renderNode(child))}
            </div>
          )}
        </div>
      );
    }

    return (
      <div
        key={node.id}
        className={`flex items-center gap-1 pr-2 transition-colors ${
          isSelected ? 'bg-sky-500/15' : 'hover:bg-white/[0.04]'
        } ${isNoise ? 'opacity-50' : ''}`}
      >
        <button
          type="button"
          onClick={() => onOpenFile(node.path)}
          style={{ paddingLeft: `${indentPx + 14}px` }}
          className="flex-1 min-w-0 py-1.5 flex items-center gap-1.5 text-left"
          title={node.relativePath}
        >
          {getFileIcon(node.name)}
          <span
            className={`truncate font-mono text-[11px] flex-1 ${
              isSelected ? 'text-sky-200 font-semibold' : 'text-slate-300'
            }`}
          >
            {node.name}
          </span>
          {node.marker === 'modified' && (
            <span
              className="w-2 h-2 rounded-full bg-amber-400 shrink-0 shadow-[0_0_6px_rgba(251,191,36,0.75)]"
              title="Arquivo modificado/atualizado neste comando"
            />
          )}
          {node.marker === 'new' && (
            <span
              className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 shadow-[0_0_6px_rgba(52,211,153,0.75)]"
              title="Arquivo novo criado neste comando"
            />
          )}
          {node.marker === 'existing' && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-slate-500/75 shrink-0"
              title="Arquivo já existente (não alterado neste comando)"
            />
          )}
        </button>

        {showPinButton && onPinFile && (
          <button
            type="button"
            title="Fixar arquivo no contexto do Engenheiro IA"
            onClick={() => onPinFile(node.path)}
            className="min-h-[26px] min-w-[26px] rounded border border-emerald-500/20 hover:border-emerald-500/40 text-slate-400 hover:text-emerald-300 flex items-center justify-center shrink-0"
          >
            <Plus className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  };

  return (
    <aside className="lg:col-span-3 min-w-0 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 flex flex-col max-h-[760px] divide-y divide-emerald-500/15 overflow-hidden">
      {/* Header & Actions */}
      <div className="p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5 min-w-0">
            <FolderOpen className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate">{activeProject || 'Explorer do Workspace'}</span>
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {onToggleShowHidden && (hiddenCount > 0 || showHidden) && (
              <button
                type="button"
                title={
                  showHidden
                    ? 'Ocultar backups, caches e artefatos (.backup, .bak, graphify-out)'
                    : `Mostrar ${hiddenCount} item(ns) oculto(s)/backup(s)`
                }
                onClick={onToggleShowHidden}
                className={`min-h-[30px] min-w-[30px] rounded border flex items-center justify-center transition-colors ${
                  showHidden
                    ? 'border-sky-500/40 bg-sky-500/15 text-sky-200'
                    : 'border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-slate-400 hover:text-slate-200'
                }`}
              >
                {showHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              </button>
            )}
            {allDirs.length > 0 && (
              <button
                type="button"
                title={allExpanded ? 'Recolher todas as pastas' : 'Expandir todas as pastas'}
                onClick={() => onSetExpandedDirs(allExpanded ? new Set() : new Set(allDirs))}
                className="min-h-[30px] min-w-[30px] rounded border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-slate-300 flex items-center justify-center"
              >
                {allExpanded ? (
                  <ChevronsDownUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronsUpDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            <button
              type="button"
              title="Novo arquivo"
              onClick={() => onToggleNewItemForm('file')}
              className="min-h-[30px] min-w-[30px] rounded border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-slate-300 flex items-center justify-center"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Nova pasta"
              onClick={() => onToggleNewItemForm('folder')}
              className="min-h-[30px] min-w-[30px] rounded border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 text-slate-300 flex items-center justify-center"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Atualizar árvore"
              onClick={onRefresh}
              disabled={!canInteract || loading}
              className="min-h-[30px] min-w-[30px] rounded border border-emerald-500/20 bg-[#05080C] hover:bg-emerald-500/10 disabled:opacity-40 text-slate-300 flex items-center justify-center"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Active Project Switcher */}
        {onSelectProject && projects.length > 0 && (
          <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-[#05080C] border border-sky-500/25">
            <FolderGit2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <label htmlFor="workspace-project-select" className="sr-only">
              Projeto ativo
            </label>
            <select
              id="workspace-project-select"
              value={activeProject || '__ALL__'}
              onChange={(e) => onSelectProject(e.target.value)}
              className="flex-1 min-w-0 bg-transparent font-mono text-[11px] font-medium text-sky-200 focus:outline-none cursor-pointer"
            >
              {projects.map((proj) => (
                <option key={proj} value={proj} className="bg-[#080D12] text-slate-100">
                  {proj}
                </option>
              ))}
              <option value="__ALL__" className="bg-[#080D12] text-slate-400">
                Todos os projetos (pasta raiz)
              </option>
            </select>
          </div>
        )}

        {/* Clickable Breadcrumb */}
        <div className="flex flex-wrap items-center gap-1 px-2 py-1.5 rounded-md bg-[#05080C] border border-emerald-500/15 font-mono text-[10px]">
          <button
            type="button"
            onClick={onSelectRoot}
            className={`hover:text-emerald-200 transition-colors ${
              breadcrumbs.length === 0 ? 'text-emerald-300 font-semibold' : 'text-slate-400'
            }`}
          >
            {activeProject || 'Raiz'}
          </button>
          {breadcrumbs.map((crumb, idx) => (
            <React.Fragment key={crumb.relPath}>
              <span className="text-slate-600">›</span>
              <button
                type="button"
                onClick={() => {
                  const next = new Set(expandedDirs);
                  getAncestorRelativeDirs(crumb.relPath).forEach((d) => next.add(d));
                  next.add(crumb.relPath);
                  onSetExpandedDirs(next);
                  onNavigateBreadcrumb(crumb.fullPath);
                }}
                className={`truncate max-w-[140px] hover:text-sky-200 transition-colors ${
                  idx === breadcrumbs.length - 1
                    ? 'text-sky-300 font-semibold'
                    : 'text-slate-400'
                }`}
              >
                {crumb.label}
              </button>
            </React.Fragment>
          ))}
        </div>

        {/* Quick Search Filter */}
        {items.length > 0 && (
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#05080C] border border-white/10 focus-within:border-sky-500/40">
            <Search className="w-3 h-3 text-slate-500 shrink-0" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filtrar pasta ou arquivo..."
              className="flex-1 min-w-0 bg-transparent text-[11px] font-mono text-slate-200 placeholder:text-slate-500 focus:outline-none"
            />
          </div>
        )}

        {/* Legend for Green / Orange / Gray Dots */}
        {(markerCounts.added > 0 || markerCounts.modified > 0 || markerCounts.existing > 0) && (
          <div className="flex items-center justify-between gap-2 px-1 text-[10px] font-mono">
            <div className="flex items-center gap-2.5 text-slate-400">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span>Novo</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                <span>Mexido</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-500/80" />
                <span>Existe</span>
              </span>
            </div>
            <button
              type="button"
              onClick={onClearMarkers}
              className="text-slate-500 hover:text-slate-200 inline-flex items-center gap-1 transition-colors"
              title="Limpar bolinhas de status"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Inline Create File/Folder Form */}
        {showNewItemForm && (
          <form onSubmit={onSubmitNewItem} className="flex items-center gap-1.5">
            <input
              type="text"
              value={newItemPath}
              onChange={(e) => onChangeNewItemPath(e.target.value)}
              placeholder={
                showNewItemForm === 'folder'
                  ? 'Ex: src/components'
                  : 'Ex: index.html ou src/app.py'
              }
              autoFocus
              className="flex-1 min-w-0 min-h-[32px] px-2 rounded bg-[#05080C] border border-emerald-500/40 font-mono text-[11px] text-slate-100 focus:outline-none focus:border-emerald-400"
            />
            <button
              type="submit"
              className="min-h-[32px] px-2.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
            >
              Criar
            </button>
          </form>
        )}
      </div>

      {/* Hierarchical Tree List */}
      <div className="flex-1 overflow-y-auto py-1.5 min-h-[240px]">
        {visibleTree.length === 0 ? (
          <div className="p-4 text-center text-xs text-slate-400">
            {isSearching
              ? `Nenhum item encontrado para "${filterText}".`
              : canInteract
                ? activeProject
                  ? `O projeto "${activeProject}" ainda está vazio.`
                  : 'Pasta do workspace ainda vazia. Peça ao OpenCode para criar os arquivos e pastas do projeto.'
                : 'Conecte o hospedeiro para navegar nos arquivos remotos.'}
          </div>
        ) : (
          visibleTree.map((node) => renderNode(node))
        )}
      </div>
    </aside>
  );
};
