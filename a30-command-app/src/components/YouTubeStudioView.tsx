import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Check,
  Clapperboard,
  Copy,
  DollarSign,
  Download,
  ExternalLink,
  Eye,
  Film,
  Flame,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCircle2,
  Users,
  Video,
} from 'lucide-react';
import {
  clearYouTubeToken,
  connectYouTubeAccount,
  fetchYouTubeChannelOverview,
  getYouTubeAccessToken,
  getYouTubeAccountEmail,
  uploadVideoToYouTube,
  type YouTubeChannelSnapshot,
} from '../lib/youtubeClient';
import { emitSymbiosisPulse } from '../lib/symbiosisClient';

type StudioSection = 'channel' | 'trends' | 'persona' | 'production';
type ContentFormat = 'avatar_camera' | 'faceless_cinematic' | 'hibrido';
type TargetPlatform = 'youtube_shorts' | 'youtube_long' | 'tiktok' | 'reels' | 'kwai';
type VideoStatus = 'idea' | 'scripted' | 'ready_to_upload' | 'scheduled' | 'published';

interface PersonaBible {
  name: string;
  niche: string;
  audience: string;
  format: ContentFormat;
  toneOfVoice: string;
  catchphrases: string;
  visualStyle: string;
  defaultSetting: string;
  wardrobe: string;
  voiceStyle: string;
  anchorNotes: string;
  anchorImageDataUrl?: string;
  updatedAt: number;
}

interface StoryboardScene {
  sceneNumber: number;
  durationSec: number;
  framing: string;
  cameraMovement: string;
  narration: string;
  visualPromptEn: string;
  captionText: string;
  sfxMusic: string;
}

interface PlatformAdaptation {
  title: string;
  caption: string;
  hashtags: string[];
}

interface ProductionVideoItem {
  id: string;
  title: string;
  altTitles: string[];
  platform: TargetPlatform;
  aspectRatio: '9:16' | '16:9';
  durationTargetSec: number;
  status: VideoStatus;
  hook0to3s: string;
  fullScript: string;
  description: string;
  tags: string[];
  scenes: StoryboardScene[];
  adaptations: {
    tiktok?: PlatformAdaptation;
    reels?: PlatformAdaptation;
    kwai?: PlatformAdaptation;
  };
  sourceTrend?: string;
  youtubeVideoId?: string;
  renderedVideo?: {
    fileName: string;
    publicUrl: string;
    sizeBytes: number;
    durationSec: number;
    visualSourcesUsed: string[];
    audioEngineUsed: string;
    renderedAt: number;
  };
  createdAt: number;
  updatedAt: number;
}

interface TrendRadarResult {
  id: string;
  niche: string;
  format: 'shorts' | 'long';
  region: string;
  summary: string;
  trends: Array<{
    title: string;
    angle: string;
    hookIdea: string;
    whyItEngages: string;
    suggestedDurationSec: number;
  }>;
  sources: Array<{ url: string; title?: string }>;
  createdAt: number;
}

const STATUS_LABEL: Record<VideoStatus, string> = {
  idea: 'Ideia',
  scripted: 'Roteiro pronto',
  ready_to_upload: 'Pronto p/ subir',
  scheduled: 'Agendado',
  published: 'Publicado',
};

const PLATFORM_LABEL: Record<TargetPlatform, string> = {
  youtube_shorts: 'YouTube Shorts (9:16)',
  youtube_long: 'YouTube Longo (16:9)',
  tiktok: 'TikTok (9:16)',
  reels: 'Instagram Reels (9:16)',
  kwai: 'Kwai (9:16)',
};

interface YouTubeStudioViewProps {
  selectedModel?: string;
}

export const YouTubeStudioView: React.FC<YouTubeStudioViewProps> = ({ selectedModel }) => {
  const [section, setSection] = useState<StudioSection>('channel');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [persona, setPersona] = useState<PersonaBible | null>(null);
  const [savingPersona, setSavingPersona] = useState(false);

  const [queue, setQueue] = useState<ProductionVideoItem[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const [copyTab, setCopyTab] = useState<'youtube' | 'tiktok' | 'reels' | 'kwai'>('youtube');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [trendsHistory, setTrendsHistory] = useState<TrendRadarResult[]>([]);
  const [trendNiche, setTrendNiche] = useState('');
  const [trendFormat, setTrendFormat] = useState<'shorts' | 'long'>('shorts');
  const [trendRegion, setTrendRegion] = useState('Brasil');
  const [searchingTrends, setSearchingTrends] = useState(false);

  const [topicInput, setTopicInput] = useState('');
  const [hookInput, setHookInput] = useState('');
  const [targetPlatform, setTargetPlatform] = useState<TargetPlatform>('youtube_shorts');
  const [durationSec, setDurationSec] = useState(45);
  const [generatingScript, setGeneratingScript] = useState(false);

  // YouTube OAuth & Analytics
  const [ytToken, setYtToken] = useState<string | null>(() => getYouTubeAccessToken());
  const [ytEmail, setYtEmail] = useState<string | null>(() => getYouTubeAccountEmail());
  const [ytBusy, setYtBusy] = useState(false);
  const [channelSnap, setChannelSnap] = useState<YouTubeChannelSnapshot | null>(null);
  const [strategyText, setStrategyText] = useState('');
  const [loadingStrategy, setLoadingStrategy] = useState(false);

  // Direct MP4 Upload & Option 1 Rendering
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadPrivacy, setUploadPrivacy] = useState<'private' | 'unlisted' | 'public'>('private');
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [renderingId, setRenderingId] = useState<string | null>(null);
  const [voiceGender, setVoiceGender] = useState<'female' | 'male'>('female');
  const [hasPexelsKey, setHasPexelsKey] = useState(false);

  const showNotice = useCallback((kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    if (kind === 'err') {
      emitSymbiosisPulse({ type: 'error', tab: 'videocall', message: `YouTube Studio: ${text}` });
    }
  }, []);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch('/api/youtube-studio/state', { credentials: 'include' });
      const data = await resp.json();
      if (data?.ok && data.state) {
        setPersona(data.state.persona);
        setTrendNiche((prev) => prev || data.state.persona?.niche || 'Tecnologia e IA');
        const nextQueue = Array.isArray(data.state.queue) ? data.state.queue : [];
        setQueue(nextQueue);
        setSelectedVideoId((prev) => prev || nextQueue[0]?.id || null);
        setTrendsHistory(Array.isArray(data.state.trends) ? data.state.trends : []);
        if (data.state.channelSnapshot) {
          setChannelSnap(data.state.channelSnapshot);
        }
        if (data.capabilities) {
          setHasPexelsKey(Boolean(data.capabilities.hasPexelsKey));
        }
      }
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Falha ao carregar o Estúdio YouTube.');
    } finally {
      setLoading(false);
    }
  }, [showNotice]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    });
  };

  const syncChannelWithToken = useCallback(
    async (token: string) => {
      const snap = await fetchYouTubeChannelOverview(token);
      setChannelSnap(snap);
      await fetch('/api/youtube-studio/analytics-snapshot', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot: snap }),
      });
      emitSymbiosisPulse({
        type: 'connector',
        tab: 'videocall',
        message: `YouTube sincronizado: ${snap.title} (${snap.subscribers} inscritos, ${snap.totalViews} views).`,
      });
      return snap;
    },
    []
  );

  const handleConnectYouTube = async (forceConsent = false) => {
    setYtBusy(true);
    setNotice(null);
    try {
      const { accessToken, email } = await connectYouTubeAccount({ forceConsent });
      setYtToken(accessToken);
      setYtEmail(email);
      const snap = await syncChannelWithToken(accessToken);
      showNotice('ok', `Canal "${snap.title}" conectado e sincronizado em tempo real.`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Falha ao conectar conta YouTube.');
    } finally {
      setYtBusy(false);
    }
  };

  const handleSyncYouTube = async () => {
    if (!ytToken) {
      await handleConnectYouTube(false);
      return;
    }
    setYtBusy(true);
    setNotice(null);
    try {
      const snap = await syncChannelWithToken(ytToken);
      showNotice('ok', `Métricas atualizadas: ${snap.subscribers} inscritos · ${snap.totalViews} views.`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Token expirado ou erro na API do YouTube.');
      clearYouTubeToken();
      setYtToken(null);
    } finally {
      setYtBusy(false);
    }
  };

  const handleAnalyzeGrowth = async () => {
    setLoadingStrategy(true);
    setNotice(null);
    try {
      const resp = await fetch('/api/youtube-studio/strategy', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: selectedModel }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || 'Falha ao analisar desempenho do canal.');
      }
      setStrategyText(data.analysis || '');
      if (data.engineUsed) {
        showNotice('ok', `Análise gerada com ${data.engineUsed}.`);
      }
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro ao analisar canal.');
    } finally {
      setLoadingStrategy(false);
    }
  };

  const handleSearchTrends = async () => {
    setSearchingTrends(true);
    setNotice(null);
    try {
      const resp = await fetch('/api/youtube-studio/trends', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          niche: trendNiche,
          format: trendFormat,
          region: trendRegion,
          model: selectedModel,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || 'Falha ao pesquisar tendências.');
      }
      setTrendsHistory((prev) => [data.result, ...prev].slice(0, 20));
      showNotice(
        'ok',
        `Radar encontrou ${(data.result?.trends || []).length} tendências reais em alta (${data.result?.engineUsed || selectedModel || 'NVIDIA'}).`
      );
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro no Radar de Tendências.');
    } finally {
      setSearchingTrends(false);
    }
  };

  const handleSavePersona = async () => {
    if (!persona) return;
    setSavingPersona(true);
    setNotice(null);
    try {
      const resp = await fetch('/api/youtube-studio/persona', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(persona),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || 'Erro ao salvar persona.');
      }
      setPersona(data.persona);
      showNotice('ok', 'Bíblia da Persona salva — todos os próximos roteiros vão seguir essa identidade fixa.');
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Falha ao salvar persona.');
    } finally {
      setSavingPersona(false);
    }
  };

  const handleGenerateStoryboard = async () => {
    if (!topicInput.trim()) {
      showNotice('err', 'Informe o tema ou clique em uma tendência no Radar.');
      return;
    }
    setGeneratingScript(true);
    setNotice(null);
    try {
      const resp = await fetch('/api/youtube-studio/storyboard', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: topicInput.trim(),
          hookIdea: hookInput.trim(),
          platform: targetPlatform,
          durationSec,
          saveToQueue: true,
          model: selectedModel,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || 'Falha ao gerar storyboard.');
      }
      const created = data.item as ProductionVideoItem;
      setQueue((prev) => [created, ...prev]);
      setSelectedVideoId(created.id);
      setSection('production');
      showNotice(
        'ok',
        `Storyboard profissional criado com ${created.scenes.length} cenas (${data.engineUsed || selectedModel || 'NVIDIA'}) + adaptações TikTok/Reels/Kwai.`
      );
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro ao gerar roteiro.');
    } finally {
      setGeneratingScript(false);
    }
  };

  const handleUpdateVideoStatus = async (id: string, status: VideoStatus) => {
    const resp = await fetch(`/api/youtube-studio/queue/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    const data = await resp.json();
    if (data?.ok && data.item) {
      setQueue((prev) => prev.map((v) => (v.id === id ? data.item : v)));
    }
  };

  const handleDeleteVideo = async (id: string) => {
    const resp = await fetch(`/api/youtube-studio/queue/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (resp.ok) {
      setQueue((prev) => {
        const next = prev.filter((v) => v.id !== id);
        if (selectedVideoId === id) setSelectedVideoId(next[0]?.id || null);
        return next;
      });
    }
  };

  const handleUploadSelectedVideo = async (video: ProductionVideoItem) => {
    if (!uploadFile) {
      showNotice('err', 'Selecione o arquivo .mp4 pronto antes de enviar ao YouTube.');
      return;
    }
    if (!ytToken) {
      showNotice('err', 'Conecte sua conta YouTube na aba "Canal & Monetização" primeiro.');
      setSection('channel');
      return;
    }
    setUploadingVideo(true);
    setNotice(null);
    try {
      const uploaded = await uploadVideoToYouTube({
        token: ytToken,
        file: uploadFile,
        title: video.title,
        description: video.description || video.fullScript,
        tags: video.tags,
        privacyStatus: uploadPrivacy,
      });
      await fetch(`/api/youtube-studio/queue/${encodeURIComponent(video.id)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: uploadPrivacy === 'public' ? 'published' : 'scheduled',
          youtubeVideoId: uploaded.id,
        }),
      });
      setQueue((prev) =>
        prev.map((v) =>
          v.id === video.id
            ? { ...v, status: uploadPrivacy === 'public' ? 'published' : 'scheduled', youtubeVideoId: uploaded.id }
            : v
        )
      );
      setUploadFile(null);
      showNotice('ok', `Vídeo enviado para o YouTube (${uploadPrivacy}): ${uploaded.url}`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Falha no upload para o YouTube.');
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleRenderMp4 = async (video: ProductionVideoItem) => {
    setRenderingId(video.id);
    setNotice(null);
    try {
      const resp = await fetch(`/api/youtube-studio/queue/${encodeURIComponent(video.id)}/render`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voiceGender }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || 'Falha ao renderizar vídeo MP4.');
      }
      setQueue((prev) => prev.map((v) => (v.id === video.id ? data.item : v)));
      const r = data.rendered;
      showNotice(
        'ok',
        `MP4 pronto (${r.durationSec}s · ${(r.sizeBytes / 1024 / 1024).toFixed(1)} MB · visual: ${(r.visualSourcesUsed || []).join(', ')} · voz: ${r.audioEngineUsed}).`
      );
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Erro ao renderizar MP4.');
    } finally {
      setRenderingId(null);
    }
  };

  const handleUploadRenderedMp4 = async (video: ProductionVideoItem) => {
    if (!video.renderedVideo) return;
    if (!ytToken) {
      showNotice('err', 'Conecte sua conta YouTube na aba "Canal & Monetização" primeiro.');
      setSection('channel');
      return;
    }
    setUploadingVideo(true);
    setNotice(null);
    try {
      const resp = await fetch(video.renderedVideo.publicUrl, { credentials: 'include' });
      if (!resp.ok) throw new Error('Não foi possível ler o MP4 renderizado.');
      const blob = await resp.blob();
      const file = new File([blob], video.renderedVideo.fileName, { type: 'video/mp4' });
      const uploaded = await uploadVideoToYouTube({
        token: ytToken,
        file,
        title: video.title,
        description: video.description || video.fullScript,
        tags: video.tags,
        privacyStatus: uploadPrivacy,
      });
      await fetch(`/api/youtube-studio/queue/${encodeURIComponent(video.id)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: uploadPrivacy === 'public' ? 'published' : 'scheduled',
          youtubeVideoId: uploaded.id,
        }),
      });
      setQueue((prev) =>
        prev.map((v) =>
          v.id === video.id
            ? { ...v, status: uploadPrivacy === 'public' ? 'published' : 'scheduled', youtubeVideoId: uploaded.id }
            : v
        )
      );
      showNotice('ok', `MP4 gerado publicado no YouTube (${uploadPrivacy}): ${uploaded.url}`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Falha ao enviar MP4 ao YouTube.');
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleAnchorImageFile = (file: File | null) => {
    if (!file || !persona) return;
    if (file.size > 2_200_000) {
      showNotice('err', 'Use uma imagem-âncora menor que 2 MB (JPG/PNG/WebP).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPersona((prev) => (prev ? { ...prev, anchorImageDataUrl: reader.result as string } : prev));
      }
    };
    reader.readAsDataURL(file);
  };

  const selectedVideo = queue.find((v) => v.id === selectedVideoId) || null;
  const latestTrend = trendsHistory[0] || null;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-xs font-mono text-slate-400 gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
        Carregando Estúdio YouTube IA...
      </div>
    );
  }

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      {/* Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-mono uppercase tracking-[0.22em] text-rose-400/90 mb-0.5">
            STUDIO // YOUTUBE · TIKTOK · REELS · KWAI
          </div>
          <h1 className="text-xl sm:text-2xl font-display font-semibold tracking-tight text-slate-50 flex items-center gap-2.5">
            <Clapperboard className="w-6 h-6 text-rose-400 shrink-0" />
            <span>Estúdio YouTube &amp; Digital Influencer IA</span>
          </h1>
          <p className="text-xs font-mono text-slate-400 mt-0.5">
            Radar de tendências ao vivo, persona fixa, storyboard cinematográfico e métricas reais de monetização.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={ytBusy}
            onClick={() => void handleSyncYouTube()}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs font-mono flex items-center gap-2 transition-colors whitespace-nowrap disabled:opacity-60 ${
              ytToken
                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200 hover:border-emerald-300'
                : 'border-rose-500/45 bg-rose-500/15 text-rose-100 hover:bg-rose-500/25'
            }`}
          >
            {ytBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4 fill-current" />
            )}
            <span>
              {ytToken
                ? channelSnap
                  ? `YT · ${channelSnap.title}`
                  : 'SINCRONIZAR YT'
                : 'CONECTAR YOUTUBE'}
            </span>
          </button>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-800 pb-3">
        {(
          [
            { id: 'channel', label: 'Canal & Monetização', icon: BarChart3 },
            { id: 'trends', label: 'Radar de Tendências', icon: Flame },
            { id: 'persona', label: 'Bíblia da Persona', icon: UserCircle2 },
            { id: 'production', label: `Roteiro & Fila (${queue.length})`, icon: Film },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-lg border text-xs font-mono flex items-center gap-2 transition-colors ${
                active
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-800 bg-[#080D12] text-slate-400 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs font-mono flex items-center justify-between gap-2 ${
            notice.kind === 'ok'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          <span className="break-words">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11px] opacity-75 hover:opacity-100 shrink-0"
          >
            Fechar
          </button>
        </div>
      )}

      {/* ==================== 1. CANAL & MONETIZAÇÃO ==================== */}
      {section === 'channel' && (
        <div className="space-y-4">
          {!channelSnap ? (
            <div className="rounded-xl border border-slate-800 bg-[#080D12] p-6 text-center space-y-3">
              <Video className="w-10 h-10 text-rose-400 mx-auto" />
              <h2 className="text-base font-semibold text-slate-100">
                Conecte seu canal do YouTube com OAuth oficial
              </h2>
              <p className="text-xs text-slate-400 max-w-xl mx-auto leading-relaxed">
                Sem compartilhar senha: você continua sendo o dono total do canal e a IA passa a enxergar views, inscritos, retenção média, vídeos publicados e monetização/RPM (além de subir vídeos diretamente em modo privado para revisão).
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={ytBusy}
                  onClick={() => void handleConnectYouTube(false)}
                  className="min-h-[42px] px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-mono font-semibold flex items-center gap-2 transition-colors disabled:opacity-60"
                >
                  {ytBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
                  <span>Conectar YouTube Studio (1 Clique)</span>
                </button>
                <button
                  type="button"
                  disabled={ytBusy}
                  onClick={() => void handleConnectYouTube(true)}
                  className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-700 bg-[#0B1219] hover:border-slate-500 text-slate-300 text-xs font-mono transition-colors disabled:opacity-60"
                >
                  Trocar conta / Reautorizar
                </button>
              </div>
              <p className="text-[11px] font-mono text-slate-500">
                Dica: no Google Cloud (gen-lang-client-0893528408), ative <strong>YouTube Data API v3</strong> e <strong>YouTube Analytics API</strong> se aparecer aviso de API desativada.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-800 bg-[#080D12] p-4">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-slate-400">
                    <Users className="w-3.5 h-3.5 text-emerald-400" />
                    Inscritos
                  </div>
                  <div className="text-2xl font-display font-semibold text-slate-50 mt-1">
                    {channelSnap.subscribers.toLocaleString('pt-BR')}
                  </div>
                  {channelSnap.analytics28d && (
                    <div className="text-[11px] font-mono text-emerald-400 mt-0.5">
                      +{channelSnap.analytics28d.subscribersGained} nos últimos 28d
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-800 bg-[#080D12] p-4">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-slate-400">
                    <Eye className="w-3.5 h-3.5 text-sky-400" />
                    Visualizações (28d)
                  </div>
                  <div className="text-2xl font-display font-semibold text-slate-50 mt-1">
                    {(channelSnap.analytics28d?.views ?? channelSnap.totalViews).toLocaleString('pt-BR')}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                    Total canal: {channelSnap.totalViews.toLocaleString('pt-BR')}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-800 bg-[#080D12] p-4">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-slate-400">
                    <BarChart3 className="w-3.5 h-3.5 text-amber-400" />
                    Retenção Média
                  </div>
                  <div className="text-2xl font-display font-semibold text-slate-50 mt-1">
                    {channelSnap.analytics28d
                      ? `${channelSnap.analytics28d.averageViewPercentage.toFixed(1)}%`
                      : '—'}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                    {channelSnap.analytics28d
                      ? `${Math.round(channelSnap.analytics28d.estimatedMinutesWatched)} min assistidos`
                      : 'Sem dados'}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-800 bg-[#080D12] p-4">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-slate-400">
                    <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
                    Monetização (28d)
                  </div>
                  {channelSnap.monetization?.status === 'monetized' ? (
                    <>
                      <div className="text-2xl font-display font-semibold text-emerald-300 mt-1">
                        ${(channelSnap.monetization.estimatedRevenueUsd ?? 0).toFixed(2)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                        RPM ${(channelSnap.monetization.rpmUsd ?? 0).toFixed(2)}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-sm font-mono font-semibold text-amber-300 mt-1.5">
                        Não monetizado / Restrito
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 mt-0.5 leading-snug">
                        {channelSnap.monetization?.note || 'Disponível após entrar no Programa de Parcerias.'}
                      </div>
                    </>
                  )}
                </div>
              </div>

              {channelSnap.analytics28d?.analyticsError && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs font-mono text-amber-200">
                  Analytics 28d retornou erro: {channelSnap.analytics28d.analyticsError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-mono text-slate-400">
                  Conta: {ytEmail || 'sincronizada'} · Última atualização:{' '}
                  {new Date(channelSnap.syncedAt).toLocaleTimeString('pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={loadingStrategy}
                    onClick={() => void handleAnalyzeGrowth()}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs font-mono text-emerald-200 flex items-center gap-1.5 transition-colors disabled:opacity-60"
                  >
                    {loadingStrategy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>Analisar Crescimento com IA</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConnectYouTube(true)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-700 bg-[#080D12] hover:border-slate-500 text-xs font-mono text-slate-300 flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Trocar conta</span>
                  </button>
                </div>
              </div>

              {strategyText && (
                <div className="rounded-xl border border-emerald-500/30 bg-[#060C11] p-4 space-y-2">
                  <div className="text-xs font-mono font-semibold text-emerald-300 flex items-center gap-2">
                    <Sparkles className="w-4 h-4" />
                    Diagnóstico &amp; Próximos Passos (baseado nos dados reais do canal)
                  </div>
                  <div className="text-xs sm:text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {strategyText}
                  </div>
                </div>
              )}

              {/* Recent Videos */}
              <div className="rounded-xl border border-slate-800 bg-[#080D12] p-4 space-y-3">
                <h3 className="text-xs font-mono uppercase tracking-wider text-slate-300">
                  Últimos Vídeos Publicados ({channelSnap.recentVideos.length})
                </h3>
                {channelSnap.recentVideos.length === 0 ? (
                  <p className="text-xs font-mono text-slate-500">
                    Nenhum vídeo publicado neste canal ainda. Use o Radar de Tendências e o Roteiro &amp; Fila para produzir o primeiro.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {channelSnap.recentVideos.map((v) => (
                      <a
                        key={v.id}
                        href={`https://www.youtube.com/watch?v=${v.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex gap-3 p-2.5 rounded-lg border border-slate-800 hover:border-slate-600 bg-[#05080C] transition-colors"
                      >
                        {v.thumbnailUrl && (
                          <img
                            src={v.thumbnailUrl}
                            alt={v.title}
                            className="w-24 h-14 object-cover rounded shrink-0 bg-slate-900"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-slate-100 line-clamp-2 leading-snug">
                            {v.title}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 mt-1 flex flex-wrap gap-x-2.5">
                            <span>{v.views.toLocaleString('pt-BR')} views</span>
                            <span>{v.likes.toLocaleString('pt-BR')} likes</span>
                            <span>{v.comments.toLocaleString('pt-BR')} coment.</span>
                          </div>
                        </div>
                        <ExternalLink className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== 2. RADAR DE TENDÊNCIAS ==================== */}
      {section === 'trends' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-[#080D12] p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Nicho / Tema de Busca
                </label>
                <input
                  type="text"
                  value={trendNiche}
                  onChange={(e) => setTrendNiche(e.target.value)}
                  placeholder="Ex: Inteligência Artificial, Curiosidades, Finanças..."
                  className="w-full h-10 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Formato
                </label>
                <select
                  value={trendFormat}
                  onChange={(e) => setTrendFormat(e.target.value === 'long' ? 'long' : 'shorts')}
                  className="w-full h-10 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                >
                  <option value="shorts">Shorts / Reels / TikTok / Kwai (9:16)</option>
                  <option value="long">YouTube Longo (16:9)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Região
                </label>
                <input
                  type="text"
                  value={trendRegion}
                  onChange={(e) => setTrendRegion(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-mono text-slate-400">
                Usa busca real ao vivo no Google Search para encontrar temas que estão engajando agora.
              </span>
              <button
                type="button"
                disabled={searchingTrends}
                onClick={() => void handleSearchTrends()}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono font-semibold flex items-center gap-2 transition-colors disabled:opacity-60"
              >
                {searchingTrends ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                <span>{searchingTrends ? 'Buscando tendências...' : 'Buscar Virais Agora'}</span>
              </button>
            </div>
          </div>

          {latestTrend ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-emerald-500/25 bg-[#060C11] p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-mono font-semibold text-emerald-300">
                    Radar: {latestTrend.niche} · {latestTrend.region} ·{' '}
                    {latestTrend.format === 'shorts' ? 'Shorts 9:16' : 'Longo 16:9'}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    {new Date(latestTrend.createdAt).toLocaleString('pt-BR')}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">{latestTrend.summary}</p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {latestTrend.trends.map((t, i) => (
                  <div
                    key={`${latestTrend.id}-${i}`}
                    className="rounded-xl border border-slate-800 bg-[#080D12] p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="text-sm font-semibold text-slate-100 leading-snug">{t.title}</div>
                      <div className="text-xs text-slate-300 leading-relaxed">{t.angle}</div>
                      <div className="rounded border border-amber-500/25 bg-amber-500/5 px-2.5 py-1.5 text-[11px] text-amber-200">
                        <strong className="font-mono uppercase text-[10px]">Gancho 0–3s:</strong> &ldquo;{t.hookIdea}&rdquo;
                      </div>
                      <div className="text-[11px] text-slate-400">
                        <strong className="text-slate-300">Por que engaja:</strong> {t.whyItEngages}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                      <span className="text-[10px] font-mono text-slate-500">
                        Alvo: ~{t.suggestedDurationSec || 42}s
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setTopicInput(t.title);
                          setHookInput(t.hookIdea);
                          setTargetPlatform(latestTrend.format === 'long' ? 'youtube_long' : 'youtube_shorts');
                          setDurationSec(t.suggestedDurationSec || (latestTrend.format === 'long' ? 240 : 45));
                          setSection('production');
                        }}
                        className="px-3 py-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] font-mono text-emerald-200 transition-colors"
                      >
                        Criar Roteiro →
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {latestTrend.sources.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-[#080D12] p-3.5 space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    Fontes verificadas na web ({latestTrend.sources.length})
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {latestTrend.sources.map((s, idx) => (
                      <a
                        key={`${s.url}-${idx}`}
                        href={s.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] font-mono text-sky-300 hover:text-sky-200 underline underline-offset-2 flex items-center gap-1"
                      >
                        <span className="truncate max-w-[260px]">{s.title || s.url}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-[#080D12] p-8 text-center text-xs font-mono text-slate-400">
              Clique em <strong>Buscar Virais Agora</strong> para a IA pesquisar tendências reais do seu nicho na web.
            </div>
          )}
        </div>
      )}

      {/* ==================== 3. BÍBLIA DA PERSONA ==================== */}
      {section === 'persona' && persona && (
        <div className="rounded-xl border border-slate-800 bg-[#080D12] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Bíblia Fixa da Digital Influencer (consistência profissional)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Todo roteiro e prompt visual gerado no Estúdio segue exatamente estas regras fixas para evitar visual aleatório.
              </p>
            </div>
            <button
              type="button"
              disabled={savingPersona}
              onClick={() => void handleSavePersona()}
              className="min-h-[38px] px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono font-semibold flex items-center gap-2 disabled:opacity-60"
            >
              {savingPersona ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>Salvar Persona</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Reference anchor image */}
            <div className="space-y-2">
              <label className="block text-[10px] font-mono uppercase text-slate-400">
                Foto-Âncora de Referência (opcional)
              </label>
              <div className="rounded-xl border border-dashed border-slate-700 bg-[#05080C] p-3 text-center space-y-2">
                {persona.anchorImageDataUrl ? (
                  <img
                    src={persona.anchorImageDataUrl}
                    alt="Foto-âncora da persona"
                    className="w-full h-56 object-cover rounded-lg"
                  />
                ) : (
                  <div className="py-12 text-xs font-mono text-slate-500">
                    Nenhuma foto-âncora enviada ainda
                  </div>
                )}
                <div className="flex items-center justify-center gap-2">
                  <label className="cursor-pointer px-3 py-1.5 rounded-md border border-slate-700 hover:border-emerald-400 text-[11px] font-mono text-slate-200">
                    Enviar Foto-Âncora
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleAnchorImageFile(e.target.files?.[0] || null)}
                    />
                  </label>
                  {persona.anchorImageDataUrl && (
                    <button
                      type="button"
                      onClick={() => setPersona({ ...persona, anchorImageDataUrl: '' })}
                      className="px-2.5 py-1.5 rounded-md border border-rose-500/30 text-[11px] font-mono text-rose-300"
                    >
                      Remover
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Persona fields */}
            <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Nome da Persona / Canal</label>
                <input
                  type="text"
                  value={persona.name}
                  onChange={(e) => setPersona({ ...persona, name: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Formato Principal</label>
                <select
                  value={persona.format}
                  onChange={(e) => setPersona({ ...persona, format: e.target.value as ContentFormat })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                >
                  <option value="faceless_cinematic">Faceless Cinematográfico (cenas + narração)</option>
                  <option value="avatar_camera">Influencer Realista falando pra câmera</option>
                  <option value="hibrido">Híbrido (avatar + B-roll cinematográfico)</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Nicho</label>
                <input
                  type="text"
                  value={persona.niche}
                  onChange={(e) => setPersona({ ...persona, niche: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Público-Alvo</label>
                <input
                  type="text"
                  value={persona.audience}
                  onChange={(e) => setPersona({ ...persona, audience: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Tom de Voz</label>
                <input
                  type="text"
                  value={persona.toneOfVoice}
                  onChange={(e) => setPersona({ ...persona, toneOfVoice: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Bordões Fixos</label>
                <input
                  type="text"
                  value={persona.catchphrases}
                  onChange={(e) => setPersona({ ...persona, catchphrases: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Estilo Visual / Lente / Iluminação</label>
                <textarea
                  rows={2}
                  value={persona.visualStyle}
                  onChange={(e) => setPersona({ ...persona, visualStyle: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Cenário Padrão</label>
                <input
                  type="text"
                  value={persona.defaultSetting}
                  onChange={(e) => setPersona({ ...persona, defaultSetting: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Figurino Padrão</label>
                <input
                  type="text"
                  value={persona.wardrobe}
                  onChange={(e) => setPersona({ ...persona, wardrobe: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Direção de Voz (TTS / Locução)</label>
                <input
                  type="text"
                  value={persona.voiceStyle}
                  onChange={(e) => setPersona({ ...persona, voiceStyle: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Regras de Consistência</label>
                <textarea
                  rows={2}
                  value={persona.anchorNotes}
                  onChange={(e) => setPersona({ ...persona, anchorNotes: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 4. ROTEIRO & FILA DE PRODUÇÃO ==================== */}
      {section === 'production' && (
        <div className="space-y-4">
          {/* Generator Box */}
          <div className="rounded-xl border border-slate-800 bg-[#080D12] p-4 space-y-3">
            <div className="text-xs font-mono uppercase tracking-wider text-emerald-300">
              Diretor de Roteiro &amp; Storyboard Cinematográfico
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Tema do Vídeo</label>
                <input
                  type="text"
                  value={topicInput}
                  onChange={(e) => setTopicInput(e.target.value)}
                  placeholder="Ex: 3 funções secretas de IA que quase ninguém usa no celular"
                  className="w-full h-10 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Plataforma Base</label>
                <select
                  value={targetPlatform}
                  onChange={(e) => {
                    const p = e.target.value as TargetPlatform;
                    setTargetPlatform(p);
                    setDurationSec(p === 'youtube_long' ? 240 : 45);
                  }}
                  className="w-full h-10 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                >
                  <option value="youtube_shorts">YouTube Shorts (9:16)</option>
                  <option value="youtube_long">YouTube Longo (16:9)</option>
                  <option value="tiktok">TikTok (9:16)</option>
                  <option value="reels">Instagram Reels (9:16)</option>
                  <option value="kwai">Kwai (9:16)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">Duração (seg)</label>
                <input
                  type="number"
                  min={15}
                  max={600}
                  value={durationSec}
                  onChange={(e) => setDurationSec(Number(e.target.value) || 45)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <input
                type="text"
                value={hookInput}
                onChange={(e) => setHookInput(e.target.value)}
                placeholder="Gancho opcional para os primeiros 3s..."
                className="flex-1 min-w-[220px] h-10 px-3 rounded-lg border border-slate-700 bg-[#05080C] text-xs text-slate-100"
              />
              <button
                type="button"
                disabled={generatingScript}
                onClick={() => void handleGenerateStoryboard()}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono font-semibold flex items-center gap-2 disabled:opacity-60"
              >
                {generatingScript ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>{generatingScript ? 'Criando storyboard...' : 'Gerar Roteiro + Cenas'}</span>
              </button>
            </div>
            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-[11px] font-mono text-emerald-200/90">
              Motor grátis ativo: <strong>Nemotron 3.5 Lightning (NVIDIA)</strong> + busca web ao vivo + fábrica local <strong>FFmpeg</strong> (Opção 1: {hasPexelsKey ? 'B-roll real Pexels HD' : 'imagens NVIDIA FLUX c/ movimento Ken Burns'} + narração PT-BR + legendas dinâmicas na zona segura).
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Queue list */}
            <div className="rounded-xl border border-slate-800 bg-[#080D12] p-3.5 space-y-2 max-h-[600px] overflow-y-auto">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 px-1">
                Fila de Produção ({queue.length})
              </div>
              {queue.length === 0 ? (
                <p className="text-xs font-mono text-slate-500 px-1 py-6">
                  Nenhum roteiro ainda. Gere um acima ou escolha uma tendência no Radar.
                </p>
              ) : (
                queue.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => setSelectedVideoId(item.id)}
                    className={`cursor-pointer rounded-lg border p-2.5 transition-colors space-y-1 ${
                      selectedVideoId === item.id
                        ? 'border-emerald-400/55 bg-emerald-500/10'
                        : 'border-slate-800 bg-[#05080C] hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-medium text-slate-100 line-clamp-2 leading-snug">
                      {item.title}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-slate-400">
                      <span>{item.aspectRatio} · {item.scenes.length} cenas</span>
                      <span className="text-emerald-300">{STATUS_LABEL[item.status]}</span>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Selected video details */}
            <div className="lg:col-span-2">
              {!selectedVideo ? (
                <div className="rounded-xl border border-slate-800 bg-[#080D12] p-10 text-center text-xs font-mono text-slate-500">
                  Selecione um projeto na fila para ver o storyboard cena a cena, adaptações multi-plataforma e enviar ao YouTube.
                </div>
              ) : (
                <div className="rounded-xl border border-slate-800 bg-[#080D12] p-4 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono uppercase text-slate-400">
                        {PLATFORM_LABEL[selectedVideo.platform]} · {selectedVideo.durationTargetSec}s
                      </div>
                      <h3 className="text-base font-semibold text-slate-50 mt-0.5 leading-snug">
                        {selectedVideo.title}
                      </h3>
                      <div className="mt-1.5 text-xs text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded px-2.5 py-1 inline-block">
                        <strong>Gancho 0–3s:</strong> &ldquo;{selectedVideo.hook0to3s}&rdquo;
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={selectedVideo.status}
                        onChange={(e) => void handleUpdateVideoStatus(selectedVideo.id, e.target.value as VideoStatus)}
                        className="h-8 px-2 rounded border border-slate-700 bg-[#05080C] text-[11px] font-mono text-slate-200"
                      >
                        {Object.entries(STATUS_LABEL).map(([val, lbl]) => (
                          <option key={val} value={val}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleDeleteVideo(selectedVideo.id)}
                        className="h-8 px-2 rounded border border-rose-500/30 hover:bg-rose-500/15 text-rose-300"
                        title="Remover projeto da fila"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Option 1 Free MP4 Factory */}
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-mono font-semibold text-emerald-300 flex items-center gap-1.5">
                          <Film className="w-3.5 h-3.5" />
                          Fábrica de Vídeo MP4 (Grátis · Opção 1)
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                          Monta {selectedVideo.aspectRatio === '9:16' ? '1080×1920' : '1920×1080'} com FFmpeg, voz PT-BR e legendas dinâmicas queimadas na zona segura.
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={voiceGender}
                          onChange={(e) => setVoiceGender(e.target.value === 'male' ? 'male' : 'female')}
                          className="h-9 px-2 rounded border border-slate-700 bg-[#080D12] text-[11px] font-mono text-slate-200"
                        >
                          <option value="female">Voz feminina</option>
                          <option value="male">Voz masculina</option>
                        </select>
                        <button
                          type="button"
                          disabled={renderingId === selectedVideo.id}
                          onClick={() => void handleRenderMp4(selectedVideo)}
                          className="h-9 px-3.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono font-semibold flex items-center gap-1.5 disabled:opacity-60"
                        >
                          {renderingId === selectedVideo.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {renderingId === selectedVideo.id
                              ? 'Renderizando MP4...'
                              : selectedVideo.renderedVideo
                                ? 'Renderizar de novo'
                                : 'Gerar Vídeo MP4'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {selectedVideo.renderedVideo && (
                      <div className="flex flex-col sm:flex-row gap-3 items-start pt-1 border-t border-emerald-500/20">
                        <video
                          key={selectedVideo.renderedVideo.renderedAt}
                          src={`${selectedVideo.renderedVideo.publicUrl}?t=${selectedVideo.renderedVideo.renderedAt}`}
                          controls
                          className={`rounded-lg bg-black border border-slate-800 ${
                            selectedVideo.aspectRatio === '9:16'
                              ? 'w-44 aspect-[9/16]'
                              : 'w-full sm:w-72 aspect-video'
                          }`}
                        />
                        <div className="space-y-2 text-[11px] font-mono text-slate-300 min-w-0 flex-1">
                          <div>
                            Duração: <strong className="text-slate-100">{selectedVideo.renderedVideo.durationSec}s</strong> ·{' '}
                            Tamanho: <strong className="text-slate-100">{(selectedVideo.renderedVideo.sizeBytes / 1024 / 1024).toFixed(1)} MB</strong>
                          </div>
                          <div>
                            Visual: <span className="text-emerald-300">{selectedVideo.renderedVideo.visualSourcesUsed.join(', ')}</span>
                          </div>
                          <div>
                            Áudio: <span className="text-sky-300">{selectedVideo.renderedVideo.audioEngineUsed}</span>
                          </div>
                          <div className="flex flex-wrap gap-2 pt-1">
                            <a
                              href={selectedVideo.renderedVideo.publicUrl}
                              download={selectedVideo.renderedVideo.fileName}
                              className="h-8 px-3 rounded border border-slate-700 bg-[#080D12] hover:border-emerald-400 text-slate-200 flex items-center gap-1.5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Baixar MP4</span>
                            </a>
                            <button
                              type="button"
                              disabled={uploadingVideo}
                              onClick={() => void handleUploadRenderedMp4(selectedVideo)}
                              className="h-8 px-3 rounded bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1.5 disabled:opacity-60"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              <span>Subir este MP4 ({uploadPrivacy})</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Direct upload custom .mp4 to YouTube */}
                  <div className="rounded-lg border border-slate-800 bg-[#05080C] p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-mono font-semibold text-slate-200 flex items-center gap-1.5">
                        <Upload className="w-3.5 h-3.5 text-rose-400" />
                        Enviar Vídeo Pronto (.mp4) direto para o YouTube
                      </div>
                      {selectedVideo.youtubeVideoId && (
                        <a
                          href={`https://www.youtube.com/watch?v=${selectedVideo.youtubeVideoId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-mono text-emerald-300 flex items-center gap-1 underline"
                        >
                          Ver no YouTube <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="file"
                        accept="video/mp4,video/*"
                        onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                        className="text-[11px] font-mono text-slate-300 flex-1 min-w-[180px]"
                      />
                      <select
                        value={uploadPrivacy}
                        onChange={(e) => setUploadPrivacy(e.target.value as 'private' | 'unlisted' | 'public')}
                        className="h-9 px-2.5 rounded-md border border-slate-700 bg-[#080D12] text-xs font-mono text-slate-200"
                      >
                        <option value="private">Privado (revisar antes)</option>
                        <option value="unlisted">Não listado</option>
                        <option value="public">Público agora</option>
                      </select>
                      <button
                        type="button"
                        disabled={uploadingVideo || !uploadFile}
                        onClick={() => void handleUploadSelectedVideo(selectedVideo)}
                        className="h-9 px-3.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-mono font-semibold flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {uploadingVideo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                        <span>Publicar</span>
                      </button>
                    </div>
                  </div>

                  {/* Multi-platform Copy Adapter */}
                  <div className="rounded-lg border border-slate-800 bg-[#05080C] p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex gap-1.5">
                        {(['youtube', 'tiktok', 'reels', 'kwai'] as const).map((plat) => (
                          <button
                            key={plat}
                            type="button"
                            onClick={() => setCopyTab(plat)}
                            className={`px-2.5 py-1 rounded text-[11px] font-mono border transition-colors ${
                              copyTab === plat
                                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                                : 'border-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {plat.toUpperCase()}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const text =
                            copyTab === 'youtube'
                              ? `${selectedVideo.title}\n\n${selectedVideo.description}\n\n${selectedVideo.tags.map((t) => `#${t.replace(/^#/, '')}`).join(' ')}`
                              : (() => {
                                  const ad = selectedVideo.adaptations[copyTab];
                                  return ad
                                    ? `${ad.title}\n\n${ad.caption}\n\n${(ad.hashtags || []).join(' ')}`
                                    : selectedVideo.title;
                                })();
                          copyText(`copy-${copyTab}`, text);
                        }}
                        className="px-2.5 py-1 rounded border border-slate-700 hover:border-emerald-400 text-[11px] font-mono text-slate-200 flex items-center gap-1"
                      >
                        {copiedKey === `copy-${copyTab}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedKey === `copy-${copyTab}` ? 'Copiado!' : 'Copiar copy'}</span>
                      </button>
                    </div>
                    <div className="text-xs text-slate-300 whitespace-pre-wrap leading-relaxed">
                      {copyTab === 'youtube' ? (
                        <>
                          <div className="font-semibold text-slate-100">{selectedVideo.title}</div>
                          <div className="mt-1">{selectedVideo.description}</div>
                          <div className="mt-1 text-emerald-300/90 text-[11px] font-mono">
                            {selectedVideo.tags.map((t) => `#${t.replace(/^#/, '')}`).join(' ')}
                          </div>
                        </>
                      ) : selectedVideo.adaptations[copyTab] ? (
                        <>
                          <div className="font-semibold text-slate-100">
                            {selectedVideo.adaptations[copyTab]?.title}
                          </div>
                          <div className="mt-1">{selectedVideo.adaptations[copyTab]?.caption}</div>
                          <div className="mt-1 text-emerald-300/90 text-[11px] font-mono">
                            {(selectedVideo.adaptations[copyTab]?.hashtags || []).join(' ')}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-500">Sem adaptação gerada para esta plataforma.</span>
                      )}
                    </div>
                  </div>

                  {/* Scene-by-scene Storyboard */}
                  <div className="space-y-2.5">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Storyboard Cena a Cena ({selectedVideo.scenes.length} cenas)
                    </div>
                    {selectedVideo.scenes.map((sc) => (
                      <div
                        key={sc.sceneNumber}
                        className="rounded-lg border border-slate-800 bg-[#05080C] p-3 space-y-1.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-emerald-300">
                            CENA {sc.sceneNumber} · {sc.durationSec}s
                          </span>
                          <span className="text-[10px] font-mono text-slate-400">
                            {sc.framing} · {sc.cameraMovement}
                          </span>
                        </div>
                        <div className="text-slate-100 leading-relaxed">
                          <strong className="font-mono text-[10px] text-slate-400 uppercase mr-1">Fala:</strong>
                          &ldquo;{sc.narration}&rdquo;
                        </div>
                        <div className="text-[11px] text-amber-200/90">
                          <strong className="font-mono text-[10px] uppercase mr-1">Legenda tela:</strong>
                          {sc.captionText}
                        </div>
                        <div className="flex items-start justify-between gap-2 rounded border border-slate-800/80 bg-[#080D12] p-2">
                          <div className="text-[11px] font-mono text-slate-300 leading-snug break-words">
                            <strong className="text-sky-300">Prompt visual (EN):</strong> {sc.visualPromptEn}
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(`sc-${sc.sceneNumber}`, sc.visualPromptEn)}
                            className="shrink-0 p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-emerald-300"
                            title="Copiar prompt da cena"
                          >
                            {copiedKey === `sc-${sc.sceneNumber}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        {sc.sfxMusic && (
                          <div className="text-[10px] font-mono text-slate-500">
                            Áudio/SFX: {sc.sfxMusic}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
