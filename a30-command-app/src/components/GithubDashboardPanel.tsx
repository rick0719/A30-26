import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Edit3,
  ExternalLink,
  FileCode2,
  Folder,
  FolderPlus,
  GitBranch,
  GitCommit,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  GithubBranchItem,
  GithubCommitItem,
  GithubFileContent,
  GithubOAuthStatus,
  GithubRepoItem,
  GithubTreeEntry,
} from '../types/a30';

interface GithubDashboardPanelProps {
  status: GithubOAuthStatus | null;
  connecting: boolean;
  loadingAuth: boolean;
  authError: string | null;
  fallbackAuthUrl: string | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onAskAiWithPrompt: (prompt: string) => void;
  onClose?: () => void;
}

export const GithubDashboardPanel: React.FC<GithubDashboardPanelProps> = ({
  status,
  connecting,
  loadingAuth,
  authError,
  fallbackAuthUrl,
  onConnect,
  onDisconnect,
  onAskAiWithPrompt,
  onClose,
}) => {
  const [repos, setRepos] = useState<GithubRepoItem[]>([]);
  const [repoSearch, setRepoSearch] = useState('');
  const [loadingRepos, setLoadingRepos] = useState(false);

  const [selectedRepo, setSelectedRepo] = useState<GithubRepoItem | null>(null);
  const [branches, setBranches] = useState<GithubBranchItem[]>([]);
  const [activeBranch, setActiveBranch] = useState('');
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<GithubTreeEntry[]>([]);
  const [commits, setCommits] = useState<GithubCommitItem[]>([]);
  const [loadingTree, setLoadingTree] = useState(false);

  const [activeFile, setActiveFile] = useState<GithubFileContent | null>(null);
  const [editorPath, setEditorPath] = useState('');
  const [editorContent, setEditorContent] = useState('');
  const [commitMsg, setCommitMsg] = useState('');
  const [savingFile, setSavingFile] = useState(false);

  const [showNewRepoForm, setShowNewRepoForm] = useState(false);
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoDesc, setNewRepoDesc] = useState('');
  const [newRepoPrivate, setNewRepoPrivate] = useState(false);

  const [showNewDirForm, setShowNewDirForm] = useState(false);
  const [newDirName, setNewDirName] = useState('');
  const [newDirInitialFile, setNewDirInitialFile] = useState('.gitkeep');

  const [showNewBranchForm, setShowNewBranchForm] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');

  const [renamingEntry, setRenamingEntry] = useState<GithubTreeEntry | null>(null);
  const [renameTargetPath, setRenameTargetPath] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadRepos = useCallback(async () => {
    if (!status?.connected) return;
    setLoadingRepos(true);
    try {
      const res = await api.listGithubRepos();
      setRepos(res.repos);
      if (res.repos.length > 0 && !selectedRepo) {
        setSelectedRepo(res.repos[0]);
        setActiveBranch(res.repos[0].defaultBranch);
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao listar repositórios.',
      });
    } finally {
      setLoadingRepos(false);
    }
  }, [status?.connected, selectedRepo]);

  useEffect(() => {
    if (status?.connected) {
      void loadRepos();
    } else {
      setRepos([]);
      setSelectedRepo(null);
      setEntries([]);
      setActiveFile(null);
    }
  }, [status?.connected, loadRepos]);

  const loadRepoView = useCallback(
    async (repo: GithubRepoItem, branchName: string, targetPath: string) => {
      setLoadingTree(true);
      try {
        const [treeRes, brRes, cmRes] = await Promise.all([
          api.listGithubTree({
            owner: repo.owner,
            repo: repo.name,
            path: targetPath,
            branch: branchName || repo.defaultBranch,
          }),
          api.listGithubBranches(repo.owner, repo.name).catch(() => ({ branches: [] as GithubBranchItem[] })),
          api
            .listGithubCommits(repo.owner, repo.name, branchName || repo.defaultBranch)
            .catch(() => ({ commits: [] as GithubCommitItem[] })),
        ]);
        setActiveBranch(treeRes.branch);
        setCurrentPath(treeRes.path);
        setEntries(treeRes.entries);
        setBranches(brRes.branches);
        setCommits(cmRes.commits.slice(0, 6));
      } catch (err) {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Erro ao carregar arquivos do repositório.',
        });
      } finally {
        setLoadingTree(false);
      }
    },
    []
  );

  useEffect(() => {
    if (selectedRepo && status?.connected) {
      void loadRepoView(selectedRepo, activeBranch || selectedRepo.defaultBranch, currentPath);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRepo?.fullName, status?.connected]);

  const filteredRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.language.toLowerCase().includes(q)
    );
  }, [repos, repoSearch]);

  const handleSelectRepo = (repo: GithubRepoItem) => {
    setSelectedRepo(repo);
    setActiveBranch(repo.defaultBranch);
    setCurrentPath('');
    setActiveFile(null);
    setEditorPath('');
    setEditorContent('');
    setConfirmDeletePath(null);
    setRenamingEntry(null);
    void loadRepoView(repo, repo.defaultBranch, '');
  };

  const handleOpenEntry = async (entry: GithubTreeEntry) => {
    if (!selectedRepo) return;
    if (entry.type === 'dir') {
      setActiveFile(null);
      await loadRepoView(selectedRepo, activeBranch, entry.path);
      return;
    }
    setLoadingTree(true);
    try {
      const res = await api.readGithubFile({
        owner: selectedRepo.owner,
        repo: selectedRepo.name,
        path: entry.path,
        branch: activeBranch,
      });
      setActiveFile(res.file);
      setEditorPath(res.file.path);
      setEditorContent(res.file.content);
      setCommitMsg(`Update ${res.file.path}`);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao abrir arquivo.',
      });
    } finally {
      setLoadingTree(false);
    }
  };

  const handleGoUp = () => {
    if (!selectedRepo || !currentPath) return;
    const parts = currentPath.split('/').filter(Boolean);
    parts.pop();
    const nextPath = parts.join('/');
    void loadRepoView(selectedRepo, activeBranch, nextPath);
  };

  const handleCreateRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRepoName.trim()) return;
    setLoadingRepos(true);
    setFeedback(null);
    try {
      const res = await api.createGithubRepo({
        name: newRepoName.trim(),
        description: newRepoDesc.trim(),
        private: newRepoPrivate,
        autoInit: true,
      });
      setRepos((prev) => [res.repo, ...prev]);
      setNewRepoName('');
      setNewRepoDesc('');
      setShowNewRepoForm(false);
      handleSelectRepo(res.repo);
      setFeedback({ type: 'ok', text: `Repositório "${res.repo.fullName}" criado com sucesso.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao criar repositório.',
      });
    } finally {
      setLoadingRepos(false);
    }
  };

  const handleCreateDirectory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepo || !newDirName.trim()) return;
    const targetDir = currentPath ? `${currentPath}/${newDirName.trim().replace(/^\/+/, '')}` : newDirName.trim();
    setSavingFile(true);
    setFeedback(null);
    try {
      const res = await api.createGithubDirectory({
        owner: selectedRepo.owner,
        repo: selectedRepo.name,
        dirPath: targetDir,
        branch: activeBranch,
        fileName: newDirInitialFile.trim() || '.gitkeep',
      });
      setNewDirName('');
      setShowNewDirForm(false);
      await loadRepoView(selectedRepo, activeBranch, currentPath);
      setFeedback({
        type: 'ok',
        text: `Diretório "${res.dirPath}" criado no commit ${res.commitSha.slice(0, 7)}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao criar diretório.',
      });
    } finally {
      setSavingFile(false);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepo || !newBranchName.trim()) return;
    setLoadingTree(true);
    try {
      const res = await api.createGithubBranch({
        owner: selectedRepo.owner,
        repo: selectedRepo.name,
        newBranch: newBranchName.trim(),
        fromBranch: activeBranch,
      });
      setNewBranchName('');
      setShowNewBranchForm(false);
      await loadRepoView(selectedRepo, res.branch.name, currentPath);
      setFeedback({ type: 'ok', text: `Branch "${res.branch.name}" criado e ativado.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao criar branch.',
      });
    } finally {
      setLoadingTree(false);
    }
  };

  const handleSaveFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepo || !editorPath.trim()) return;
    setSavingFile(true);
    setFeedback(null);
    try {
      const res = await api.writeGithubFile({
        owner: selectedRepo.owner,
        repo: selectedRepo.name,
        path: editorPath.trim(),
        content: editorContent,
        branch: activeBranch,
        sha: activeFile && activeFile.path === editorPath.trim() ? activeFile.sha : undefined,
        message: commitMsg.trim() || `Update ${editorPath.trim()}`,
      });
      setActiveFile({
        name: res.path.split('/').pop() || res.path,
        path: res.path,
        branch: res.branch,
        sha: res.sha,
        size: editorContent.length,
        content: editorContent,
        isBinary: false,
        htmlUrl: res.htmlUrl,
      });
      await loadRepoView(selectedRepo, activeBranch, currentPath);
      setFeedback({
        type: 'ok',
        text: `Commit ${res.commitSha.slice(0, 7)} salvo em "${res.path}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar arquivo.',
      });
    } finally {
      setSavingFile(false);
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepo || !renamingEntry || !renameTargetPath.trim()) return;
    setSavingFile(true);
    setFeedback(null);
    try {
      const res = await api.renameGithubPath({
        owner: selectedRepo.owner,
        repo: selectedRepo.name,
        fromPath: renamingEntry.path,
        toPath: renameTargetPath.trim(),
        branch: activeBranch,
      });
      setRenamingEntry(null);
      setRenameTargetPath('');
      await loadRepoView(selectedRepo, activeBranch, currentPath);
      setFeedback({
        type: 'ok',
        text: `Movido/renomeado (${res.movedCount} arquivo(s)) para "${res.toPath}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao renomear/mover caminho.',
      });
    } finally {
      setSavingFile(false);
    }
  };

  const handleDeletePath = async (targetPath: string) => {
    if (!selectedRepo) return;
    setSavingFile(true);
    setFeedback(null);
    try {
      const res = await api.deleteGithubPath({
        owner: selectedRepo.owner,
        repo: selectedRepo.name,
        path: targetPath,
        branch: activeBranch,
      });
      setConfirmDeletePath(null);
      if (activeFile?.path === targetPath || activeFile?.path.startsWith(`${targetPath}/`)) {
        setActiveFile(null);
        setEditorPath('');
        setEditorContent('');
      }
      await loadRepoView(selectedRepo, activeBranch, currentPath);
      setFeedback({
        type: 'ok',
        text: `Excluído "${res.path}" (${res.deletedCount} arquivo(s)).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao excluir no GitHub.',
      });
    } finally {
      setSavingFile(false);
    }
  };

  return (
    <div className="mt-4 rounded-xl border border-emerald-500/25 bg-[#05080C]/95 p-4 space-y-3 shadow-[0_0_24px_rgba(16,185,129,0.06)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-emerald-500/15">
        <div className="flex items-center gap-2.5 min-w-0">
          <GitBranch className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] font-mono font-semibold text-emerald-300 flex flex-wrap items-center gap-2">
              <span>GITHUB_WORKSPACE // ACESSO TOTAL AO GIT</span>
              {status?.connected && status.user && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] text-emerald-200">
                  @{status.user.login}
                </span>
              )}
            </div>
            <p className="text-[11px] font-mono text-slate-400 truncate">
              {status?.connected
                ? `Visualize repositórios, crie/modifique/mova diretórios e edite arquivos direto pelo Painel ou IA`
                : 'Conecte sua conta GitHub pelo pop-up para ter acesso total no Painel Inicial'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {status?.connected && (
            <>
              <button
                type="button"
                onClick={() => void loadRepos()}
                disabled={loadingRepos}
                className="px-2.5 py-1.5 rounded-lg border border-emerald-500/25 bg-[#080D12] hover:border-emerald-400 text-[11px] font-mono text-emerald-200 flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingRepos ? 'animate-spin' : ''}`} />
                <span>Atualizar</span>
              </button>
              <button
                type="button"
                onClick={onDisconnect}
                disabled={loadingAuth}
                className="px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-mono text-rose-200"
              >
                Sair
              </button>
            </>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg border border-emerald-500/20 bg-[#080D12] text-slate-400 hover:text-white"
              title="Recolher Explorer GitHub"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs font-mono flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          <span className="truncate">{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-slate-400 hover:text-white shrink-0">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Not Connected Gate */}
      {!status?.connected ? (
        <div className="rounded-xl border border-emerald-500/20 bg-[#080D12] p-4 space-y-3">
          {status && !status.configured && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1">
              <p className="font-semibold">Secrets do GitHub pendentes em Settings &gt; Secrets:</p>
              <p>
                Configure <span className="font-mono">GITHUB_CLIENT_ID</span> e{' '}
                <span className="font-mono">GITHUB_CLIENT_SECRET</span> com callback{' '}
                <span className="font-mono break-all">
                  {typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : status.redirectUri}
                </span>
                .
              </p>
            </div>
          )}
          {authError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200 space-y-1.5">
              <p>{authError}</p>
              {fallbackAuthUrl && (
                <a
                  href={fallbackAuthUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white text-slate-900 font-semibold"
                >
                  Abrir Autorização GitHub
                </a>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={onConnect}
            disabled={connecting}
            className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-white text-slate-900 hover:bg-slate-100 text-xs font-semibold transition-colors disabled:opacity-60"
          >
            <GitBranch className="w-4 h-4 shrink-0" />
            <span>{connecting ? 'Aguardando autorização...' : 'Conectar com GitHub (Pop-up)'}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* Left Column: Repositories */}
          <div className="lg:col-span-4 rounded-xl border border-emerald-500/20 bg-[#080D12] p-3 space-y-2.5 flex flex-col max-h-[520px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono font-semibold text-emerald-300">
                REPOSITÓRIOS ({repos.length})
              </span>
              <button
                type="button"
                onClick={() => setShowNewRepoForm((v) => !v)}
                className="px-2 py-1 rounded border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] font-mono text-emerald-200 flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                <span>Novo Repo</span>
              </button>
            </div>

            {showNewRepoForm && (
              <form onSubmit={handleCreateRepo} className="space-y-2 rounded-lg border border-emerald-500/25 bg-[#05080C] p-2.5">
                <input
                  type="text"
                  value={newRepoName}
                  onChange={(e) => setNewRepoName(e.target.value)}
                  placeholder="nome-do-repositorio"
                  required
                  className="w-full px-2.5 py-1.5 rounded bg-[#080D12] border border-emerald-500/20 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-400"
                />
                <input
                  type="text"
                  value={newRepoDesc}
                  onChange={(e) => setNewRepoDesc(e.target.value)}
                  placeholder="Descrição opcional"
                  className="w-full px-2.5 py-1.5 rounded bg-[#080D12] border border-emerald-500/20 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                />
                <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newRepoPrivate}
                    onChange={(e) => setNewRepoPrivate(e.target.checked)}
                    className="rounded border-emerald-500/30"
                  />
                  <span>Repositório privado</span>
                </label>
                <div className="flex gap-1.5">
                  <button
                    type="submit"
                    disabled={loadingRepos}
                    className="flex-1 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-mono text-white"
                  >
                    Criar Repo
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewRepoForm(false)}
                    className="px-2.5 py-1.5 rounded border border-emerald-500/20 text-xs text-slate-300"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={repoSearch}
                onChange={(e) => setRepoSearch(e.target.value)}
                placeholder="Filtrar repositórios..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[#05080C] border border-emerald-500/20 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {filteredRepos.map((repo) => {
                const isSel = selectedRepo?.id === repo.id;
                return (
                  <button
                    key={repo.id}
                    type="button"
                    onClick={() => handleSelectRepo(repo)}
                    className={`w-full text-left p-2.5 rounded-lg border transition-colors ${
                      isSel
                        ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-100'
                        : 'border-emerald-500/15 bg-[#05080C] hover:border-emerald-500/35 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-mono font-semibold truncate">{repo.fullName}</span>
                      {repo.private && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
                    </div>
                    {repo.description && (
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">{repo.description}</p>
                    )}
                    <div className="flex items-center gap-2 text-[10px] font-mono text-slate-500 mt-1">
                      <span>{repo.defaultBranch}</span>
                      {repo.language && <span>· {repo.language}</span>}
                    </div>
                  </button>
                );
              })}
              {filteredRepos.length === 0 && !loadingRepos && (
                <p className="text-xs text-slate-500 font-mono py-4 text-center">
                  Nenhum repositório encontrado.
                </p>
              )}
            </div>
          </div>

          {/* Right Column: Tree + File Editor */}
          <div className="lg:col-span-8 rounded-xl border border-emerald-500/20 bg-[#080D12] p-3 space-y-3 flex flex-col">
            {!selectedRepo ? (
              <div className="py-12 text-center text-xs font-mono text-slate-400">
                Selecione ou crie um repositório ao lado para visualizar e editar diretórios/arquivos.
              </div>
            ) : (
              <>
                {/* Repo Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-emerald-500/15">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-xs font-mono font-semibold text-slate-100 truncate">
                      {selectedRepo.fullName}
                    </span>
                    <select
                      value={activeBranch}
                      onChange={(e) => {
                        const br = e.target.value;
                        setActiveBranch(br);
                        void loadRepoView(selectedRepo, br, currentPath);
                      }}
                      className="px-2 py-1 rounded bg-[#05080C] border border-emerald-500/25 text-[11px] font-mono text-emerald-200 focus:outline-none"
                    >
                      {(branches.length > 0
                        ? branches.map((b) => b.name)
                        : [activeBranch || selectedRepo.defaultBranch]
                      ).map((bName) => (
                        <option key={bName} value={bName}>
                          {bName}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setShowNewBranchForm((v) => !v)}
                      className="px-2 py-1 rounded border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400 text-[10px] font-mono text-slate-300"
                    >
                      + Branch
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowNewDirForm((v) => !v)}
                      className="px-2.5 py-1 rounded border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] font-mono text-emerald-200 flex items-center gap-1"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>+ Pasta</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveFile(null);
                        setEditorPath(currentPath ? `${currentPath}/novo_arquivo.txt` : 'novo_arquivo.txt');
                        setEditorContent('');
                        setCommitMsg('Create file via A30 Command');
                      }}
                      className="px-2.5 py-1 rounded border border-sky-500/35 bg-sky-500/15 hover:bg-sky-500/25 text-[11px] font-mono text-sky-200 flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>+ Arquivo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onAskAiWithPrompt(
                          `No meu repositório GitHub ${selectedRepo.fullName} (branch ${activeBranch}, pasta "${currentPath || '/'}"), liste e analise os arquivos.`
                        )
                      }
                      className="px-2.5 py-1 rounded border border-emerald-500/25 bg-[#05080C] hover:border-emerald-400 text-[11px] font-mono text-emerald-300 flex items-center gap-1"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>IA no Repo</span>
                    </button>
                    <a
                      href={selectedRepo.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 rounded border border-emerald-500/20 bg-[#05080C] text-slate-400 hover:text-white"
                      title="Abrir no GitHub"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>

                {showNewBranchForm && (
                  <form onSubmit={handleCreateBranch} className="flex flex-wrap gap-2 rounded-lg border border-emerald-500/20 bg-[#05080C] p-2.5">
                    <input
                      type="text"
                      value={newBranchName}
                      onChange={(e) => setNewBranchName(e.target.value)}
                      placeholder={`Novo branch (a partir de ${activeBranch})`}
                      required
                      className="flex-1 min-w-[160px] px-2.5 py-1 rounded bg-[#080D12] border border-emerald-500/20 text-xs font-mono text-slate-100"
                    />
                    <button type="submit" className="px-3 py-1 rounded bg-emerald-600 text-xs font-mono text-white">
                      Criar Branch
                    </button>
                  </form>
                )}

                {showNewDirForm && (
                  <form onSubmit={handleCreateDirectory} className="flex flex-wrap gap-2 rounded-lg border border-emerald-500/25 bg-[#05080C] p-2.5">
                    <input
                      type="text"
                      value={newDirName}
                      onChange={(e) => setNewDirName(e.target.value)}
                      placeholder="Ex: nova-pasta ou docs/subpasta"
                      required
                      className="flex-1 min-w-[160px] px-2.5 py-1 rounded bg-[#080D12] border border-emerald-500/20 text-xs font-mono text-slate-100"
                    />
                    <input
                      type="text"
                      value={newDirInitialFile}
                      onChange={(e) => setNewDirInitialFile(e.target.value)}
                      placeholder=".gitkeep"
                      className="w-32 px-2.5 py-1 rounded bg-[#080D12] border border-emerald-500/20 text-xs font-mono text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={savingFile}
                      className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-mono text-white"
                    >
                      Criar Diretório
                    </button>
                  </form>
                )}

                {renamingEntry && (
                  <form onSubmit={handleConfirmRename} className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5">
                    <span className="text-[11px] font-mono text-amber-200">
                      Mover/Renomear <strong className="text-white">{renamingEntry.path}</strong> →
                    </span>
                    <input
                      type="text"
                      value={renameTargetPath}
                      onChange={(e) => setRenameTargetPath(e.target.value)}
                      required
                      className="flex-1 min-w-[180px] px-2.5 py-1 rounded bg-[#05080C] border border-amber-500/30 text-xs font-mono text-slate-100"
                    />
                    <button type="submit" disabled={savingFile} className="px-3 py-1 rounded bg-amber-600 text-xs font-mono text-white">
                      Aplicar
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingEntry(null)}
                      className="px-2 py-1 rounded border border-amber-500/25 text-xs text-slate-300"
                    >
                      Cancelar
                    </button>
                  </form>
                )}

                {/* Breadcrumb */}
                <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
                  {currentPath && (
                    <button
                      type="button"
                      onClick={handleGoUp}
                      className="px-2 py-1 rounded border border-emerald-500/20 bg-[#05080C] hover:border-emerald-400 text-emerald-300 flex items-center gap-1"
                    >
                      <ArrowLeft className="w-3 h-3" />
                      <span>..</span>
                    </button>
                  )}
                  <span className="truncate">
                    Caminho: <strong className="text-slate-200">/{currentPath}</strong>
                  </span>
                  {loadingTree && <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0" />}
                </div>

                {/* Directory / File List */}
                <div className="max-h-[210px] overflow-y-auto rounded-lg border border-emerald-500/15 bg-[#05080C] divide-y divide-emerald-500/10">
                  {entries.map((entry) => (
                    <div
                      key={entry.path}
                      className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-emerald-500/5"
                    >
                      <button
                        type="button"
                        onClick={() => void handleOpenEntry(entry)}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left"
                      >
                        {entry.type === 'dir' ? (
                          <Folder className="w-4 h-4 text-amber-300 shrink-0" />
                        ) : (
                          <FileCode2 className="w-4 h-4 text-sky-300 shrink-0" />
                        )}
                        <span className="text-xs font-mono text-slate-200 truncate">{entry.name}</span>
                        {entry.type === 'file' && (
                          <span className="text-[10px] font-mono text-slate-500 shrink-0">
                            {entry.size}B
                          </span>
                        )}
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingEntry(entry);
                            setRenameTargetPath(entry.path);
                          }}
                          className="p-1 rounded hover:bg-emerald-500/15 text-slate-400 hover:text-emerald-200"
                          title="Mover / Renomear"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeletePath === entry.path ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDeletePath(entry.path)}
                              disabled={savingFile}
                              className="px-2 py-0.5 rounded bg-rose-600 text-[10px] font-mono text-white flex items-center gap-1"
                            >
                              <Check className="w-3 h-3" />
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePath(null)}
                              className="px-1.5 py-0.5 rounded border border-slate-600 text-[10px] text-slate-300"
                            >
                              Não
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePath(entry.path)}
                            className="p-1 rounded hover:bg-rose-500/15 text-slate-400 hover:text-rose-300"
                            title="Excluir"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {entries.length === 0 && !loadingTree && (
                    <div className="px-3 py-5 text-center text-xs font-mono text-slate-500">
                      Diretório vazio neste branch. Use "+ Pasta" ou "+ Arquivo" acima.
                    </div>
                  )}
                </div>

                {/* Inline File Creator / Editor */}
                {editorPath && (
                  <form onSubmit={handleSaveFile} className="rounded-lg border border-emerald-500/25 bg-[#05080C] p-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editorPath}
                        onChange={(e) => setEditorPath(e.target.value)}
                        placeholder="caminho/do/arquivo.ts"
                        required
                        className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded bg-[#080D12] border border-emerald-500/20 text-xs font-mono text-emerald-200"
                      />
                      <input
                        type="text"
                        value={commitMsg}
                        onChange={(e) => setCommitMsg(e.target.value)}
                        placeholder="Mensagem do commit"
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded bg-[#080D12] border border-emerald-500/20 text-xs text-slate-200"
                      />
                      <button
                        type="submit"
                        disabled={savingFile || Boolean(activeFile?.isBinary)}
                        className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-mono font-semibold text-white flex items-center gap-1.5"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{savingFile ? 'Salvando...' : 'Salvar Commit'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditorPath('');
                          setActiveFile(null);
                        }}
                        className="p-1.5 rounded border border-emerald-500/20 text-slate-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <textarea
                      value={editorContent}
                      onChange={(e) => setEditorContent(e.target.value)}
                      rows={8}
                      readOnly={Boolean(activeFile?.isBinary)}
                      className="w-full px-3 py-2 rounded bg-[#030507] border border-emerald-500/15 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-400"
                    />
                  </form>
                )}

                {/* Recent Commits Strip */}
                {commits.length > 0 && (
                  <div className="rounded-lg border border-emerald-500/15 bg-[#05080C] px-3 py-2 space-y-1">
                    <div className="flex items-center gap-1.5 text-[10px] font-mono text-emerald-400/80">
                      <GitCommit className="w-3 h-3" />
                      <span>ÚLTIMOS COMMITS ({activeBranch})</span>
                    </div>
                    <div className="space-y-1">
                      {commits.slice(0, 3).map((c) => (
                        <div key={c.sha} className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
                          <span className="truncate">
                            <span className="text-emerald-300">{c.sha}</span> · {c.message}
                          </span>
                          <span className="text-[10px] text-slate-500 shrink-0">{c.author}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
