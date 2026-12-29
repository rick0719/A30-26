import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Copy,
  ExternalLink,
  FolderOpen,
  GraduationCap,
  HardDrive,
  LogOut,
  Mail,
  MessageSquare,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  SkipBack,
  SkipForward,
  Users,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  clearCachedGmailToken,
  getGmailAccessToken,
  initGmailAuth,
  logoutGmail,
  signInWithGoogleForGmail,
} from '../lib/gmailAuth';
import {
  createGoogleCalendarEvent,
  fetchAllWorkspaceLive,
  type WorkspaceLiveSnapshot,
} from '../lib/workspaceClient';
import { upgradesApi } from '../lib/upgradesApi';

interface OAuthProviderItem {
  id: string;
  label: string;
  description: string;
  configured: boolean;
  connected: boolean;
  connectedAt: number | null;
  clientIdEnv: string;
  clientSecretEnv: string;
  callbackUrl: string;
  dashboardUrl: string;
}

interface SpotifyNowPlaying {
  is_playing?: boolean;
  item?: {
    name?: string;
    artists?: Array<{ name?: string }>;
  };
}

interface DropboxEntry {
  '.tag'?: string;
  id?: string;
  name: string;
  path_display?: string;
}

function formatDriveMime(mimeType: string): string {
  if (mimeType.includes('document')) return 'Docs';
  if (mimeType.includes('spreadsheet')) return 'Sheets';
  if (mimeType.includes('presentation')) return 'Slides';
  if (mimeType.includes('form')) return 'Forms';
  if (mimeType.includes('folder')) return 'Pasta';
  return 'Arquivo';
}

function GoogleLogoSvg() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
      />
    </svg>
  );
}

export function ConnectorsHubPanel() {
  // Google Workspace state
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(() => getGmailAccessToken());
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceLiveSnapshot | null>(null);

  // Calendar create event + explicit confirmation modal
  const [showEventForm, setShowEventForm] = useState(false);
  const [evSummary, setEvSummary] = useState('');
  const [evDate, setEvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evStart, setEvStart] = useState('14:00');
  const [evEnd, setEvEnd] = useState('15:00');
  const [evDescription, setEvDescription] = useState('');
  const [confirmEventModal, setConfirmEventModal] = useState(false);
  const [evBusy, setEvBusy] = useState(false);
  const [evMessage, setEvMessage] = useState<string | null>(null);

  // 3P OAuth providers state
  const [providers, setProviders] = useState<OAuthProviderItem[]>([]);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [oauthNotice, setOauthNotice] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [setupInfoId, setSetupInfoId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Live Spotify & Dropbox state
  const [spotifyNow, setSpotifyNow] = useState<SpotifyNowPlaying | null>(null);
  const [spotifyLoading, setSpotifyLoading] = useState(false);
  const [spotifyErr, setSpotifyErr] = useState<string | null>(null);
  const [dropboxEntries, setDropboxEntries] = useState<DropboxEntry[]>([]);
  const [dropboxLoaded, setDropboxLoaded] = useState(false);
  const [dropboxLoading, setDropboxLoading] = useState(false);
  const [dropboxErr, setDropboxErr] = useState<string | null>(null);

  // Obsidian local vault
  const [obsidianPath, setObsidianPath] = useState('');
  const [obsidianStatus, setObsidianStatus] = useState<string | null>(null);
  const [obsidianBusy, setObsidianBusy] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const clearPopupWatchers = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    popupRef.current = null;
    setConnectingId(null);
  }, []);

  const loadWorkspace = useCallback(async (token: string) => {
    setWorkspaceLoading(true);
    setGoogleError(null);
    try {
      const snap = await fetchAllWorkspaceLive(token);
      setWorkspace(snap);
      const hasAuthErr = Object.values(snap.errors).some(
        (m) => m.includes('401') || m.toLowerCase().includes('unauthenticated') || m.toLowerCase().includes('invalid credentials')
      );
      if (hasAuthErr) {
        clearCachedGmailToken();
        setGoogleToken(null);
        setGoogleError('Sessão do Google expirada. Clique em "Entrar com Google" para reconectar.');
      }
    } catch (e) {
      setGoogleError(e instanceof Error ? e.message : 'Falha ao consultar Google Workspace.');
    } finally {
      setWorkspaceLoading(false);
    }
  }, []);

  const loadProviders = useCallback(async () => {
    setProvidersLoading(true);
    try {
      const res = await upgradesApi.oauthProviders();
      if (res.ok && Array.isArray(res.providers)) {
        setProviders(res.providers);
      }
    } catch (e) {
      setOauthNotice({ kind: 'error', text: e instanceof Error ? e.message : 'Erro ao listar conectores OAuth.' });
    } finally {
      setProvidersLoading(false);
    }
  }, []);

  const loadSpotifyNow = useCallback(async () => {
    setSpotifyLoading(true);
    setSpotifyErr(null);
    try {
      const r = await upgradesApi.oauthSpotifyNowPlaying();
      if (!r.ok) {
        setSpotifyErr(r.error || 'Não foi possível ler o Spotify.');
        setSpotifyNow(null);
      } else {
        setSpotifyNow((r.data as SpotifyNowPlaying) || { is_playing: false });
      }
    } catch (e) {
      setSpotifyErr(e instanceof Error ? e.message : 'Erro ao consultar Spotify.');
    } finally {
      setSpotifyLoading(false);
    }
  }, []);

  const loadDropboxFiles = useCallback(async () => {
    setDropboxLoading(true);
    setDropboxErr(null);
    try {
      const r = await upgradesApi.oauthDropboxList('');
      if (!r.ok) {
        setDropboxErr(r.error || 'Não foi possível listar arquivos do Dropbox.');
        setDropboxEntries([]);
      } else {
        setDropboxEntries((r.entries as DropboxEntry[]) || []);
        setDropboxLoaded(true);
      }
    } catch (e) {
      setDropboxErr(e instanceof Error ? e.message : 'Erro ao consultar Dropbox.');
    } finally {
      setDropboxLoading(false);
    }
  }, []);

  // Init Firebase Google Workspace Auth
  useEffect(() => {
    const unsub = initGmailAuth(
      (user, token) => {
        setGoogleUser(user);
        setGoogleToken(token);
        setGoogleError(null);
        void loadWorkspace(token);
      },
      (user, diagnosticError) => {
        setGoogleUser(user);
        setGoogleToken(null);
        if (diagnosticError) setGoogleError(diagnosticError);
      }
    );
    return () => unsub();
  }, [loadWorkspace]);

  // Initial load of OAuth providers and Obsidian vault path
  useEffect(() => {
    void loadProviders();
    void upgradesApi.extraStatus().then((r) => {
      if (r?.obsidian?.vaultPath) setObsidianPath(String(r.obsidian.vaultPath));
    });
  }, [loadProviders]);

  // Listen for postMessage from OAuth popup (strict origin + source validation)
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      const data = event.data as { type?: string; provider?: string; error?: string } | null;
      if (!data || !data.type) return;

      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        clearPopupWatchers();
        setOauthNotice({ kind: 'ok', text: `${data.provider || 'Conector'} conectado com sucesso!` });
        void loadProviders();
      } else if (data.type === 'OAUTH_AUTH_ERROR') {
        clearPopupWatchers();
        setOauthNotice({ kind: 'error', text: data.error || `Falha ao conectar ${data.provider || 'provedor'}.` });
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      clearPopupWatchers();
    };
  }, [clearPopupWatchers, loadProviders]);

  // Auto-load Spotify & Dropbox when connected
  useEffect(() => {
    const sp = providers.find((p) => p.id === 'spotify');
    const db = providers.find((p) => p.id === 'dropbox');
    if (sp?.connected) void loadSpotifyNow();
    if (db?.connected && !dropboxLoaded) void loadDropboxFiles();
  }, [providers, loadSpotifyNow, loadDropboxFiles, dropboxLoaded]);

  const handleGoogleSignIn = async () => {
    setGoogleBusy(true);
    setGoogleError(null);
    try {
      const { user, accessToken } = await signInWithGoogleForGmail();
      setGoogleUser(user);
      setGoogleToken(accessToken);
      await loadWorkspace(accessToken);
    } catch (e) {
      setGoogleError(e instanceof Error ? e.message : 'Falha no login Google Workspace.');
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleGoogleSignOut = async () => {
    setGoogleBusy(true);
    try {
      await logoutGmail();
      setGoogleUser(null);
      setGoogleToken(null);
      setWorkspace(null);
      setGoogleError(null);
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleConfirmCreateEvent = async () => {
    if (!googleToken || !evSummary.trim()) return;
    setEvBusy(true);
    setEvMessage(null);
    try {
      const startIso = new Date(`${evDate}T${evStart}:00`).toISOString();
      const endIso = new Date(`${evDate}T${evEnd}:00`).toISOString();
      await createGoogleCalendarEvent(googleToken, {
        summary: evSummary.trim(),
        startIso,
        endIso,
        description: evDescription.trim() || undefined,
      });
      setEvMessage(`Evento "${evSummary.trim()}" criado no Google Calendar.`);
      setEvSummary('');
      setEvDescription('');
      setShowEventForm(false);
      setConfirmEventModal(false);
      await loadWorkspace(googleToken);
    } catch (e) {
      setEvMessage(e instanceof Error ? e.message : 'Erro ao criar evento.');
      setConfirmEventModal(false);
    } finally {
      setEvBusy(false);
    }
  };

  const handleConnectProvider = async (provider: OAuthProviderItem) => {
    setOauthNotice(null);
    if (!provider.configured) {
      setSetupInfoId(setupInfoId === provider.id ? null : provider.id);
      setOauthNotice({
        kind: 'info',
        text: `Para ativar o login em 1 clique do ${provider.label}, adicione ${provider.clientIdEnv} e ${provider.clientSecretEnv} em Settings > Secrets.`,
      });
      return;
    }

    setConnectingId(provider.id);
    try {
      const res = await upgradesApi.oauthStartUrl(provider.id);
      if (!res.ok || !res.url) {
        setConnectingId(null);
        setSetupInfoId(provider.id);
        setOauthNotice({ kind: 'error', text: res.error || `Não foi possível iniciar OAuth do ${provider.label}.` });
        return;
      }

      const popup = window.open(res.url, 'a30_oauth_popup', 'width=600,height=700,noopener=no');
      if (!popup) {
        setConnectingId(null);
        setOauthNotice({
          kind: 'error',
          text: 'Pop-up bloqueado pelo navegador. Permita pop-ups para este site e clique novamente.',
        });
        return;
      }

      popupRef.current = popup;
      if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = window.setInterval(() => {
        if (!popupRef.current || popupRef.current.closed) {
          clearPopupWatchers();
          void loadProviders();
        }
      }, 600);
    } catch (e) {
      clearPopupWatchers();
      setOauthNotice({ kind: 'error', text: e instanceof Error ? e.message : 'Erro ao abrir OAuth.' });
    }
  };

  const handleDisconnectProvider = async (provider: OAuthProviderItem) => {
    const res = await upgradesApi.oauthLogout(provider.id);
    if (!res.ok) {
      setOauthNotice({ kind: 'error', text: res.error || `Erro ao desconectar ${provider.label}.` });
      return;
    }
    if (provider.id === 'spotify') {
      setSpotifyNow(null);
      setSpotifyErr(null);
    }
    if (provider.id === 'dropbox') {
      setDropboxEntries([]);
      setDropboxLoaded(false);
    }
    setOauthNotice({ kind: 'ok', text: `${provider.label} desconectado.` });
    await loadProviders();
  };

  const handleSpotifyControl = async (action: 'play' | 'pause' | 'next' | 'previous') => {
    setSpotifyErr(null);
    const res = await upgradesApi.oauthSpotifyControl(action);
    if (!res.ok) {
      setSpotifyErr(res.error || 'Erro no controle do Spotify.');
      return;
    }
    window.setTimeout(() => void loadSpotifyNow(), 400);
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      setOauthNotice({ kind: 'info', text: `Copie manualmente: ${text}` });
    }
  };

  const handleSaveAndIndexObsidian = async () => {
    setObsidianBusy(true);
    setObsidianStatus(null);
    try {
      await upgradesApi.extraConfig({ obsidianVaultPath: obsidianPath.trim() });
      const idx = await upgradesApi.obsidianIndex();
      setObsidianStatus(
        idx.ok
          ? `Cofre indexado com sucesso (${idx.indexed ?? idx.count ?? 0} notas).`
          : String(idx.error || 'Configure um caminho local válido no host.')
      );
    } catch (e) {
      setObsidianStatus(e instanceof Error ? e.message : 'Erro ao indexar Obsidian.');
    } finally {
      setObsidianBusy(false);
    }
  };

  const spotifyProvider = providers.find((p) => p.id === 'spotify');
  const dropboxProvider = providers.find((p) => p.id === 'dropbox');

  return (
    <div className="space-y-4 lg:col-span-2">
      {/* 1. Google Workspace 1-Click OAuth Hub */}
      <div className="rounded-2xl border border-emerald-500/25 bg-[#0F172A]/85 p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Google Workspace em 1 clique</h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Conecta Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks, Contatos, Forms, Meet, Chat e Classroom com uma única autorização Google.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {googleToken && (
              <>
                <button
                  onClick={() => void loadWorkspace(googleToken)}
                  disabled={workspaceLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500/40 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${workspaceLoading ? 'animate-spin' : ''}`} />
                  Atualizar
                </button>
                <button
                  onClick={() => setShowEventForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Novo Evento
                </button>
                <button
                  onClick={() => void handleGoogleSignOut()}
                  disabled={googleBusy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sair
                </button>
              </>
            )}

            {!googleToken && (
              <button
                onClick={() => void handleGoogleSignIn()}
                disabled={googleBusy}
                className="inline-flex items-center gap-2.5 rounded-full border border-slate-300/80 bg-white px-4 py-2 text-xs font-semibold text-slate-800 shadow-sm transition hover:bg-slate-100 disabled:opacity-60"
              >
                <GoogleLogoSvg />
                {googleBusy ? 'Conectando...' : 'Entrar com Google'}
              </button>
            )}
          </div>
        </div>

        {googleUser && googleToken && (
          <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-200">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Conectado como <span className="font-medium text-white">{googleUser.email || googleUser.displayName}</span>
          </div>
        )}

        {googleError && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{googleError}</span>
          </div>
        )}

        {evMessage && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            {evMessage}
          </div>
        )}

        {/* Create Calendar Event Form */}
        {googleToken && showEventForm && (
          <div className="rounded-xl border border-slate-700 bg-slate-950/80 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">Novo evento no Google Calendar</span>
              <button onClick={() => setShowEventForm(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              value={evSummary}
              onChange={(e) => setEvSummary(e.target.value)}
              placeholder="Título do evento"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
            />
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="date"
                value={evDate}
                onChange={(e) => setEvDate(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="time"
                value={evStart}
                onChange={(e) => setEvStart(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="time"
                value={evEnd}
                onChange={(e) => setEvEnd(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <input
              value={evDescription}
              onChange={(e) => setEvDescription(e.target.value)}
              placeholder="Descrição (opcional)"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
            />
            <div className="flex justify-end">
              <button
                onClick={() => setConfirmEventModal(true)}
                disabled={!evSummary.trim()}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                Revisar e Confirmar
              </button>
            </div>
          </div>
        )}

        {/* Loading skeletons */}
        {googleToken && workspaceLoading && !workspace && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-800 bg-slate-900/70" />
            ))}
          </div>
        )}

        {/* Live Google Workspace Data */}
        {googleToken && workspace && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {/* Gmail */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-white">
                <span className="inline-flex items-center gap-1.5"><Mail className="h-3.5 w-3.5 text-emerald-400" /> Gmail</span>
                <span className="text-[11px] font-normal text-slate-400">{workspace.gmail.length} recentes</span>
              </div>
              {workspace.errors.gmail ? (
                <p className="text-[11px] text-amber-300">{workspace.errors.gmail}</p>
              ) : workspace.gmail.length === 0 ? (
                <p className="text-[11px] text-slate-500">Nenhuma mensagem encontrada.</p>
              ) : (
                <ul className="space-y-1 text-[11px] text-slate-300">
                  {workspace.gmail.slice(0, 4).map((m) => (
                    <li key={m.id} className="truncate font-mono text-slate-400">ID: {m.id}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* Calendar */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-white">
                <span className="inline-flex items-center gap-1.5"><Calendar className="h-3.5 w-3.5 text-sky-400" /> Calendar</span>
                <span className="text-[11px] font-normal text-slate-400">{workspace.calendar.length} próximos</span>
              </div>
              {workspace.errors.calendar ? (
                <p className="text-[11px] text-amber-300">{workspace.errors.calendar}</p>
              ) : workspace.calendar.length === 0 ? (
                <p className="text-[11px] text-slate-500">Agenda livre nos próximos dias.</p>
              ) : (
                <ul className="space-y-1 text-[11px] text-slate-300">
                  {workspace.calendar.slice(0, 4).map((ev) => (
                    <li key={ev.id} className="truncate">
                      <span className="text-white">{ev.summary}</span>
                      {ev.start && <span className="ml-1 text-slate-500">· {ev.start.slice(0, 10)}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Drive / Docs / Sheets / Slides */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-white">
                <span className="inline-flex items-center gap-1.5"><HardDrive className="h-3.5 w-3.5 text-amber-400" /> Drive & Docs</span>
                <span className="text-[11px] font-normal text-slate-400">{workspace.drive.length} arquivos</span>
              </div>
              {workspace.errors.drive ? (
                <p className="text-[11px] text-amber-300">{workspace.errors.drive}</p>
              ) : workspace.drive.length === 0 ? (
                <p className="text-[11px] text-slate-500">Nenhum arquivo retornado.</p>
              ) : (
                <ul className="space-y-1 text-[11px] text-slate-300">
                  {workspace.drive.slice(0, 4).map((f) => (
                    <li key={f.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{f.name}</span>
                      <span className="shrink-0 text-[10px] text-slate-500">{formatDriveMime(f.mimeType)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Tasks */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-white">
                <span className="inline-flex items-center gap-1.5"><CheckSquare className="h-3.5 w-3.5 text-emerald-300" /> Google Tasks</span>
                <span className="text-[11px] font-normal text-slate-400">{workspace.tasks.length} itens</span>
              </div>
              {workspace.errors.tasks ? (
                <p className="text-[11px] text-amber-300">{workspace.errors.tasks}</p>
              ) : workspace.tasks.length === 0 ? (
                <p className="text-[11px] text-slate-500">Nenhuma tarefa na lista padrão.</p>
              ) : (
                <ul className="space-y-1 text-[11px] text-slate-300">
                  {workspace.tasks.slice(0, 4).map((t) => (
                    <li key={t.id} className="truncate">{t.status === 'completed' ? '✓ ' : '• '}{t.title}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* Contacts */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-white">
                <span className="inline-flex items-center gap-1.5"><Users className="h-3.5 w-3.5 text-indigo-300" /> Contatos</span>
                <span className="text-[11px] font-normal text-slate-400">{workspace.contacts.length}</span>
              </div>
              {workspace.errors.contacts ? (
                <p className="text-[11px] text-amber-300">{workspace.errors.contacts}</p>
              ) : workspace.contacts.length === 0 ? (
                <p className="text-[11px] text-slate-500">Nenhum contato retornado.</p>
              ) : (
                <ul className="space-y-1 text-[11px] text-slate-300">
                  {workspace.contacts.slice(0, 4).map((c) => (
                    <li key={c.resourceName} className="truncate">{c.name}{c.email ? ` (${c.email})` : ''}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* Classroom & Chat */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-white">
                <span className="inline-flex items-center gap-1.5"><GraduationCap className="h-3.5 w-3.5 text-cyan-300" /> Classroom & Chat</span>
              </div>
              <div className="space-y-1 text-[11px] text-slate-400">
                <div>
                  Classroom:{' '}
                  {workspace.errors.classroom
                    ? workspace.errors.classroom
                    : `${workspace.classroom.length} turma(s)`}
                </div>
                <div className="flex items-start gap-1">
                  <MessageSquare className="mt-0.5 h-3 w-3 shrink-0 text-slate-500" />
                  <span>
                    Chat Spaces:{' '}
                    {workspace.errors.chat ? workspace.errors.chat : `${workspace.chatSpaces.length} espaço(s)`}
                  </span>
                </div>
                <div className="pt-1 text-[10px] text-slate-500">
                  Escopos Docs, Sheets, Slides, Forms e Meet já incluídos nesta sessão.
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 2. Third-Party 1-Click OAuth Connectors */}
      <div className="rounded-2xl border border-slate-800 bg-[#0F172A]/85 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Conectores em 1 clique (OAuth Popup)</h3>
            <p className="text-xs text-slate-400">
              Sem colar token manual: conecte Spotify, Dropbox, Discord, Slack, Notion, Linear e Strava direto por pop-up seguro.
            </p>
          </div>
          <button
            onClick={() => void loadProviders()}
            disabled={providersLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-emerald-500/40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${providersLoading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>

        {oauthNotice && (
          <div
            className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
              oauthNotice.kind === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : oauthNotice.kind === 'error'
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                  : 'border-sky-500/30 bg-sky-500/10 text-sky-200'
            }`}
          >
            <span>{oauthNotice.text}</span>
            <button onClick={() => setOauthNotice(null)} className="shrink-0 opacity-75 hover:opacity-100">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {providers.map((p) => {
            const isConnecting = connectingId === p.id;
            const showSetup = setupInfoId === p.id;
            return (
              <div
                key={p.id}
                className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{p.label}</span>
                    {p.connected ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" /> Conectado
                      </span>
                    ) : p.configured ? (
                      <span className="text-[10px] text-sky-300">Pronto</span>
                    ) : (
                      <span className="text-[10px] text-amber-300">Configurar chave</span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">{p.description}</p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {p.connected ? (
                    <button
                      onClick={() => void handleDisconnectProvider(p)}
                      className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20"
                    >
                      Desconectar
                    </button>
                  ) : (
                    <button
                      onClick={() => void handleConnectProvider(p)}
                      disabled={isConnecting}
                      className={`rounded-lg px-3 py-1.5 text-[11px] font-medium transition disabled:opacity-50 ${
                        p.configured
                          ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                          : 'border border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                      }`}
                    >
                      {isConnecting ? 'Aguardando...' : p.configured ? `Conectar ${p.label}` : 'Ver setup'}
                    </button>
                  )}

                  {!p.connected && p.configured && (
                    <button
                      onClick={() => setSetupInfoId(showSetup ? null : p.id)}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-300 hover:text-white"
                    >
                      URL callback
                    </button>
                  )}
                </div>

                {showSetup && (
                  <div className="rounded-lg border border-slate-800 bg-slate-900/90 p-2 space-y-1.5 text-[10px] text-slate-300">
                    <div>
                      Secrets: <code className="text-emerald-300">{p.clientIdEnv}</code> e{' '}
                      <code className="text-emerald-300">{p.clientSecretEnv}</code>
                    </div>
                    <div className="flex items-center gap-1">
                      <code className="truncate flex-1 rounded bg-slate-950 px-1.5 py-1 text-[10px] text-slate-200">
                        {p.callbackUrl}
                      </code>
                      <button
                        onClick={() => void handleCopyText(p.id, p.callbackUrl)}
                        className="rounded border border-slate-700 bg-slate-950 p-1 text-slate-300 hover:text-white"
                        title="Copiar callback URL"
                      >
                        {copiedKey === p.id ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                      </button>
                    </div>
                    <a
                      href={p.dashboardUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-sky-300 hover:underline"
                    >
                      Abrir painel developer <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Live Spotify Panel when connected */}
        {spotifyProvider?.connected && (
          <div className="rounded-xl border border-emerald-500/25 bg-slate-950/80 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                <Music2 className="h-4 w-4 text-emerald-400" />
                Spotify ao vivo
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void handleSpotifyControl('previous')}
                  className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-200 hover:border-emerald-500/40"
                  title="Anterior"
                >
                  <SkipBack className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => void handleSpotifyControl('play')}
                  className="rounded-lg bg-emerald-600 p-1.5 text-white hover:bg-emerald-500"
                  title="Play"
                >
                  <Play className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => void handleSpotifyControl('pause')}
                  className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-200 hover:border-emerald-500/40"
                  title="Pausar"
                >
                  <Pause className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => void handleSpotifyControl('next')}
                  className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-200 hover:border-emerald-500/40"
                  title="Próxima"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => void loadSpotifyNow()}
                  disabled={spotifyLoading}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300"
                >
                  {spotifyLoading ? '...' : 'Atualizar'}
                </button>
              </div>
            </div>
            {spotifyErr ? (
              <p className="text-[11px] text-amber-300">{spotifyErr}</p>
            ) : spotifyNow?.item?.name ? (
              <div className="text-xs text-slate-200">
                <span className="font-medium text-white">{spotifyNow.item.name}</span>
                {spotifyNow.item.artists?.[0]?.name && (
                  <span className="text-slate-400"> · {spotifyNow.item.artists.map((a) => a.name).join(', ')}</span>
                )}
                <span className="ml-2 text-[10px] text-emerald-300">
                  {spotifyNow.is_playing ? 'Tocando' : 'Pausado'}
                </span>
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">Nenhuma música tocando no momento.</p>
            )}
          </div>
        )}

        {/* Live Dropbox Panel when connected */}
        {dropboxProvider?.connected && (
          <div className="rounded-xl border border-sky-500/25 bg-slate-950/80 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                <FolderOpen className="h-4 w-4 text-sky-400" />
                Dropbox — raiz ({dropboxEntries.length} itens)
              </div>
              <button
                onClick={() => void loadDropboxFiles()}
                disabled={dropboxLoading}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300"
              >
                {dropboxLoading ? 'Lendo...' : 'Recarregar'}
              </button>
            </div>
            {dropboxErr ? (
              <p className="text-[11px] text-amber-300">{dropboxErr}</p>
            ) : dropboxEntries.length === 0 ? (
              <p className="text-[11px] text-slate-400">Pasta raiz vazia.</p>
            ) : (
              <div className="grid gap-1 sm:grid-cols-2">
                {dropboxEntries.slice(0, 10).map((item, idx) => (
                  <div key={item.id || `${item.name}-${idx}`} className="truncate rounded bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300">
                    {item['.tag'] === 'folder' ? '📁 ' : '📄 '}{item.name}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3. Obsidian Local Vault (no OAuth) */}
      <div className="rounded-xl border border-slate-800 bg-[#0F172A]/75 p-4 space-y-2.5">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
          <BookOpen className="h-4 w-4 text-emerald-400" />
          Obsidian (cofre local — sem OAuth)
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={obsidianPath}
            onChange={(e) => setObsidianPath(e.target.value)}
            placeholder="Caminho do cofre Obsidian (ex.: C:\Notas)"
            className="flex-1 min-w-[220px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
          />
          <button
            onClick={() => void handleSaveAndIndexObsidian()}
            disabled={obsidianBusy}
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {obsidianBusy ? 'Indexando...' : 'Indexar Obsidian'}
          </button>
        </div>
        {obsidianStatus && <p className="text-[11px] text-slate-300">{obsidianStatus}</p>}
      </div>

      {/* Explicit Confirmation Modal for Creating Calendar Event */}
      {confirmEventModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#0F172A] p-5 space-y-4 shadow-xl">
            <h4 className="text-sm font-semibold text-white">Confirmar criação no Google Calendar</h4>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-1 text-xs text-slate-300">
              <div><span className="text-slate-500">Título:</span> <span className="text-white font-medium">{evSummary}</span></div>
              <div><span className="text-slate-500">Data:</span> {evDate}</div>
              <div><span className="text-slate-500">Horário:</span> {evStart} às {evEnd}</div>
              {evDescription && <div><span className="text-slate-500">Descrição:</span> {evDescription}</div>}
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmEventModal(false)}
                disabled={evBusy}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
              >
                Cancelar
              </button>
              <button
                onClick={() => void handleConfirmCreateEvent()}
                disabled={evBusy}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {evBusy ? 'Criando...' : 'Confirmar e Criar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
