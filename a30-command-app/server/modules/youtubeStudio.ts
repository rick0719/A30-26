/**
 * A30 × ULTRON — YouTube Studio IA Backend Engine (Free NVIDIA + Option 1 MP4 Factory)
 * Linha de produção profissional de conteúdo (começando pelo YouTube Shorts/Longo,
 * com adaptações automáticas prontas para TikTok, Instagram Reels e Kwai):
 * - Usa NVIDIA_API_KEY gratuita (padrão: nvidia/nemotron-3.5-lightning-30b-a3b)
 *   + busca real na web (DuckDuckGo HTML) — ZERO dependência obrigatória de GEMINI_API_KEY!
 * - Mantém GEMINI_API_KEY apenas como fallback/upgrade opcional caso configurada.
 * - Renderiza MP4 reais (1080x1920 9:16 ou 1920x1080 16:9) via youtubeVideoFactory.ts (FFmpeg).
 */
import type { Express, Request } from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { eventBus } from './eventBus.ts';
import { COARENA_MODELS, getCoarenaApiKey, getCoarenaChatUrl, isCoarenaModel } from './coarenaProvider.ts';
import { RENDERS_DIR, renderYouTubeVideoOption1 } from './youtubeVideoFactory.ts';

export type ContentFormat = 'avatar_camera' | 'faceless_cinematic' | 'hibrido';
export type VideoStatus = 'idea' | 'scripted' | 'ready_to_upload' | 'scheduled' | 'published';
export type TargetPlatform = 'youtube_shorts' | 'youtube_long' | 'tiktok' | 'reels' | 'kwai';

export interface PersonaBible {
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

export interface StoryboardScene {
  sceneNumber: number;
  durationSec: number;
  framing: string;
  cameraMovement: string;
  narration: string;
  visualPromptEn: string;
  captionText: string;
  sfxMusic: string;
}

export interface PlatformAdaptation {
  title: string;
  caption: string;
  hashtags: string[];
}

export interface RenderedVideoInfo {
  fileName: string;
  publicUrl: string;
  sizeBytes: number;
  durationSec: number;
  visualSourcesUsed: Array<'pexels' | 'nvidia_flux' | 'studio_card'>;
  audioEngineUsed: 'edge_tts' | 'free_tts_pt' | 'silent_fallback';
  renderedAt: number;
}

export interface ProductionVideoItem {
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
  renderedVideo?: RenderedVideoInfo;
  createdAt: number;
  updatedAt: number;
}

export interface TrendRadarResult {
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
  engineUsed?: string;
  createdAt: number;
}

export interface YouTubeChannelSnapshot {
  channelId: string;
  title: string;
  customUrl?: string;
  subscribers: number;
  totalViews: number;
  videoCount: number;
  analytics28d?: {
    views: number;
    estimatedMinutesWatched: number;
    averageViewDurationSec: number;
    averageViewPercentage: number;
    subscribersGained: number;
    analyticsError?: string;
  };
  monetization?: {
    status: 'monetized' | 'not_eligible_or_disabled' | 'api_error';
    estimatedRevenueUsd?: number;
    monetizedPlaybacks?: number;
    rpmUsd?: number;
    note?: string;
  };
  recentVideos: Array<{
    id: string;
    title: string;
    publishedAt: string;
    views: number;
    likes: number;
    comments: number;
    duration?: string;
    thumbnailUrl?: string;
  }>;
  syncedAt: number;
}

interface StudioStoreData {
  persona: PersonaBible;
  queue: ProductionVideoItem[];
  trends: TrendRadarResult[];
  channelSnapshot: YouTubeChannelSnapshot | null;
}

export interface YouTubeStudioDeps {
  resolveNvidiaKey?: (req: Request) => string;
}

const STUDIO_FILE = path.resolve(process.cwd(), '.a30_youtube_studio.json');
const DEFAULT_NVIDIA_STUDIO_MODELS = [
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'minimaxai/minimax-m3.1-flash',
  'nvidia/nemotron-3.5-bolt-e4b',
  'qwen/qwen4-35b-a3b',
  'z-ai/glm-5.3-flash',
];

const UNAVAILABLE_STUDIO_MODELS = new Set([
  'meta/llama-3.3-70b-instruct',
  'deepseek-ai/deepseek-v4.1-flash',
  'nvidia/nemotron-3-ultra-550b-a55b',
  'google/gemma-3-12b-it',
]);

function supportsDisableThinking(model: string): boolean {
  return /nemotron-3\.5|qwen|glm|minimax|deepseek/i.test(model);
}

function buildStudioModelQueue(preferredModel?: string, hasNvidia = true, hasCoarena = false): string[] {
  const cleaned = typeof preferredModel === 'string' ? preferredModel.trim() : '';
  const ordered: string[] = [];
  const push = (m: string) => {
    if (!m || UNAVAILABLE_STUDIO_MODELS.has(m) || ordered.includes(m)) return;
    if (isCoarenaModel(m) && !hasCoarena) return;
    if (!isCoarenaModel(m) && !hasNvidia) return;
    ordered.push(m);
  };
  if (cleaned) push(cleaned);
  if (cleaned && isCoarenaModel(cleaned)) {
    push('gpt-6-2-sol');
    for (const m of COARENA_MODELS) push(m);
    for (const m of DEFAULT_NVIDIA_STUDIO_MODELS) push(m);
  } else {
    for (const m of DEFAULT_NVIDIA_STUDIO_MODELS) push(m);
    push('gpt-6-2-sol');
    for (const m of COARENA_MODELS) push(m);
  }
  return ordered;
}

const DEFAULT_PERSONA: PersonaBible = {
  name: 'Luna Tech BR',
  niche: 'Curiosidades, Tecnologia e Inteligência Artificial',
  audience: 'Brasileiros 18–38 anos que curtem novidades rápidas e práticas',
  format: 'faceless_cinematic',
  toneOfVoice: 'Direto, empolgante, confiante e acessível — zero enrolação',
  catchphrases: 'Olha o que acabou de vazar..., E o detalhe final muda tudo.',
  visualStyle:
    'Fotorealismo cinematográfico 35mm, contraste rico, iluminação dramática suave, cores limpas sem aspecto plástico',
  defaultSetting: 'Estúdio moderno escuro com LED sutil verde/azul e profundidade de campo rasa',
  wardrobe: 'Jaqueta minimalista escura e visual tech limpo',
  voiceStyle: 'Voz feminina brasileira jovem-adulta, natural, ritmo ágil com pausas estratégicas',
  anchorNotes: 'Manter a mesma identidade visual, temperatura de cor e ritmo de edição em todos os vídeos do canal.',
  updatedAt: Date.now(),
};

let store: StudioStoreData = {
  persona: { ...DEFAULT_PERSONA },
  queue: [],
  trends: [],
  channelSnapshot: null,
};

function loadStore(): void {
  try {
    if (fs.existsSync(STUDIO_FILE)) {
      const raw = JSON.parse(fs.readFileSync(STUDIO_FILE, 'utf-8')) as Partial<StudioStoreData>;
      store = {
        persona: { ...DEFAULT_PERSONA, ...(raw.persona || {}) },
        queue: Array.isArray(raw.queue) ? raw.queue.slice(0, 80) : [],
        trends: Array.isArray(raw.trends) ? raw.trends.slice(0, 20) : [],
        channelSnapshot: raw.channelSnapshot || null,
      };
    }
  } catch {
    // keep defaults
  }
}

function saveStore(): void {
  try {
    fs.writeFileSync(STUDIO_FILE, JSON.stringify(store, null, 2), 'utf-8');
  } catch {
    // ignore read-only env
  }
}

loadStore();

function getOptionalGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function stripThinkTags(raw: string): string {
  return raw.replace(/<(?:think|reasoning|thought)>[\s\S]*?<\/(?:think|reasoning|thought)>/gi, '').trim();
}

function safeParseJson<T>(raw: string): T | null {
  const trimmed = stripThinkTags(raw);
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i) || trimmed.match(/(\{[\s\S]*\})/);
    if (match?.[1]) {
      try {
        return JSON.parse(match[1].trim()) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchLiveDuckDuckGoHits(query: string): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 10_000);
  try {
    const resp = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
      },
      signal: ac.signal,
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    const hits: Array<{ title: string; url: string; snippet: string }> = [];
    const regex = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(html)) && hits.length < 10) {
      let rawUrl = m[1] || '';
      if (rawUrl.includes('uddg=')) {
        const uddg = rawUrl.match(/[?&]uddg=([^&]+)/);
        if (uddg?.[1]) rawUrl = decodeURIComponent(uddg[1]);
      }
      if (!/^https?:\/\//i.test(rawUrl)) continue;
      const title = decodeHtmlEntities(m[2] || '');
      const snippet = decodeHtmlEntities(m[3] || '');
      if (title) hits.push({ title: title.slice(0, 140), url: rawUrl, snippet: snippet.slice(0, 240) });
    }
    return hits;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function callStudioLlm(params: {
  nvidiaApiKey: string;
  preferredModel?: string;
  systemPrompt: string;
  userPrompt: string;
  useGoogleSearchIfGemini?: boolean;
}): Promise<{
  text: string;
  engineUsed: string;
  provider?: 'coarena' | 'nvidia' | 'gemini';
  responseId?: string;
  geminiSources?: Array<{ url: string; title?: string }>;
}> {
  const nvidiaKey = (params.nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim();
  const coarenaKey = getCoarenaApiKey();

  // 1. Primary (FREE): Coarena + NVIDIA NIM via SSE streaming
  if (nvidiaKey || coarenaKey) {
    const modelQueue = buildStudioModelQueue(
      params.preferredModel,
      Boolean(nvidiaKey),
      Boolean(coarenaKey)
    );
    const modelErrors: string[] = [];
    for (let idx = 0; idx < modelQueue.length; idx++) {
      const model = modelQueue[idx];
      const useCoarena = isCoarenaModel(model);
      const endpointUrl = useCoarena ? getCoarenaChatUrl() : 'https://integrate.api.nvidia.com/v1/chat/completions';
      const activeKey = useCoarena ? coarenaKey : nvidiaKey;
      const providerLabel = useCoarena ? 'COARENA' : 'NVIDIA';
      if (!activeKey) continue;

      const isPrimary = idx === 0;
      const idleTimeoutMs = useCoarena ? 20_000 : isPrimary ? 25_000 : 20_000;
      const totalTimeoutMs = useCoarena ? 45_000 : isPrimary ? 55_000 : 40_000;
      const startedAt = Date.now();
      let abortReason = '';
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      let totalTimer: ReturnType<typeof setTimeout> | null = null;
      const ac = new AbortController();

      const resetIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          abortReason = `timeout sem dados por ${Math.round(idleTimeoutMs / 1000)}s`;
          ac.abort();
        }, idleTimeoutMs);
      };

      resetIdle();
      totalTimer = setTimeout(() => {
        abortReason = `timeout total (${Math.round(totalTimeoutMs / 1000)}s)`;
        ac.abort();
      }, totalTimeoutMs);

      let firstChunkMs: number | null = null;
      let reasoningChars = 0;
      let rawContent = '';
      let finishReason = '';
      let responseId = '';

      const doChatPost = async (withDisableThinking: boolean) => {
        const body: Record<string, unknown> = {
          model,
          temperature: 0.6,
          top_p: 0.85,
          max_tokens: 2800,
          stream: true,
          messages: [
            {
              role: 'system',
              content: `${params.systemPrompt} Responda diretamente com o resultado final solicitado.`,
            },
            { role: 'user', content: params.userPrompt },
          ],
        };
        if (withDisableThinking && !useCoarena) {
          body.chat_template_kwargs = { enable_thinking: false };
        }
        return fetch(endpointUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            Authorization: `Bearer ${activeKey}`,
          },
          body: JSON.stringify(body),
          signal: ac.signal,
        });
      };

      try {
        const tryDisable = !useCoarena && supportsDisableThinking(model);
        let resp = await doChatPost(tryDisable);

        if (!resp.ok && tryDisable && (resp.status === 400 || resp.status === 422)) {
          const rejectTxt = await resp.text().catch(() => '');
          if (/chat_template_kwargs|enable_thinking|extra_body|unknown|unexpected/i.test(rejectTxt)) {
            resp = await doChatPost(false);
          } else {
            modelErrors.push(`${providerLabel} ${model}: HTTP ${resp.status} (${rejectTxt.replace(/\s+/g, ' ').trim().slice(0, 120)})`);
            continue;
          }
        }

        if (!resp.ok) {
          let detail = '';
          try {
            const rawErr = (await resp.text()).replace(/\s+/g, ' ').trim();
            if (rawErr) detail = ` (${rawErr.slice(0, 120)})`;
          } catch {
            // ignore body read failure
          }
          modelErrors.push(`${model}: HTTP ${resp.status}${detail}`);
          if (resp.status === 401 || resp.status === 403) {
            throw new Error(
              `NVIDIA_API_KEY inválida ou sem permissão (HTTP ${resp.status}${detail}). Verifique Settings > Secrets ou a aba Hospedeiro.`
            );
          }
          continue;
        }

        const contentType = (resp.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('application/json') || !resp.body) {
          const data = (await resp.json()) as {
            id?: string;
            choices?: Array<{
              finish_reason?: string;
              message?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null };
            }>;
          };
          if (data.id) responseId = data.id;
          const choice = data.choices?.[0];
          rawContent = stripThinkTags(choice?.message?.content || '');
          reasoningChars = (choice?.message?.reasoning_content || choice?.message?.reasoning || '').length;
          finishReason = choice?.finish_reason || '';
        } else {
          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          let sseBuf = '';

          const handleLine = (dataStr: string) => {
            if (!dataStr || dataStr === '[DONE]') return;
            try {
              const evt = JSON.parse(dataStr) as {
                id?: string;
                choices?: Array<{
                  finish_reason?: string | null;
                  delta?: {
                    content?: string | null;
                    reasoning_content?: string | null;
                    reasoning?: string | null;
                  };
                }>;
              };
              if (evt.id && !responseId) responseId = evt.id;
              const ch = evt.choices?.[0];
              if (!ch) return;
              if (ch.finish_reason) finishReason = ch.finish_reason;
              const deltaReasoning = ch.delta?.reasoning_content || ch.delta?.reasoning;
              if (typeof deltaReasoning === 'string' && deltaReasoning) {
                reasoningChars += deltaReasoning.length;
              }
              if (typeof ch.delta?.content === 'string' && ch.delta.content) {
                rawContent += ch.delta.content;
              }
            } catch {
              // ignore malformed SSE chunk
            }
          };

          while (true) {
            const { value, done } = await reader.read();
            if (done) {
              if (sseBuf.trim()) {
                for (const line of sseBuf.split(/\r?\n/)) {
                  if (line.startsWith('data: ')) handleLine(line.slice(6).trim());
                }
              }
              break;
            }
            if (firstChunkMs === null) firstChunkMs = Date.now() - startedAt;
            resetIdle();
            sseBuf += decoder.decode(value, { stream: true });
            const lines = sseBuf.split(/\r?\n/);
            sseBuf = lines.pop() ?? '';
            for (const line of lines) {
              const clean = line.replace(/\r$/, '');
              if (clean.startsWith('data: ')) handleLine(clean.slice(6).trim());
            }
          }
          rawContent = stripThinkTags(rawContent);
        }

        if (rawContent) {
          return {
            text: rawContent,
            engineUsed: model,
            provider: useCoarena ? 'coarena' : 'nvidia',
            ...(responseId ? { responseId } : {}),
          };
        }
        modelErrors.push(
          `${providerLabel} ${model}: resposta vazia em ${Math.round((Date.now() - startedAt) / 1000)}s (finish=${
            finishReason || 'n/a'
          }, raciocínio=${reasoningChars}ch)`
        );
      } catch (err) {
        if (err instanceof Error && /NVIDIA_API_KEY inválida ou sem permissão/i.test(err.message)) {
          modelErrors.push(err.message);
          continue;
        }
        const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
        const reason =
          abortReason || (err instanceof Error ? err.message : String(err));
        modelErrors.push(
          `${providerLabel} ${model}: ${reason} (${elapsedSec}s, ttfb=${firstChunkMs !== null ? `${firstChunkMs}ms` : 'n/a'}, raciocínio=${reasoningChars}ch, conteúdo=${rawContent.length}ch)`
        );
      } finally {
        if (idleTimer) clearTimeout(idleTimer);
        if (totalTimer) clearTimeout(totalTimer);
      }
    }
    // Fall through to Gemini if configured
    const gemini = getOptionalGeminiClient();
    if (!gemini) {
      throw new Error(
        `Falha nos modelos (Coarena/NVIDIA) — ${modelErrors.join(' | ') || 'sem resposta'}.`
      );
    }
  }

  // 2. Optional upgrade/fallback: Gemini (gemini-helium)
  const gemini = getOptionalGeminiClient();
  if (!gemini) {
    throw new Error(
      'Nenhuma chave COARENA_API_KEY, NVIDIA_API_KEY ou GEMINI_API_KEY foi detectada nesta sessão.'
    );
  }
  const interaction = await gemini.interactions.create({
    model: 'gemini-helium',
    store: false,
    ...(params.useGoogleSearchIfGemini ? { tools: [{ type: 'google_search' }] } : {}),
    system_instruction: params.systemPrompt,
    input: params.userPrompt,
  });

  const geminiSources: Array<{ url: string; title?: string }> = [];
  if (params.useGoogleSearchIfGemini) {
    const seen = new Set<string>();
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
                seen.add(ann.url);
                geminiSources.push({ url: ann.url, title: ann.title });
              }
            }
          }
        }
      }
    }
  }
  return {
    text: interaction.output_text || '',
    engineUsed: 'gemini-helium',
    geminiSources,
  };
}

export function getYouTubeStudioSummaryForSymbiosis(): string {
  const parts: string[] = [];
  if (store.channelSnapshot) {
    const c = store.channelSnapshot;
    const a = c.analytics28d;
    const m = c.monetization;
    parts.push(
      `Canal YouTube conectado: "${c.title}" (${c.subscribers} inscritos · ${c.totalViews} views totais · ${c.videoCount} vídeo(s))` +
        (a
          ? ` | Últimos 28d: ${a.views} views, retenção média ${a.averageViewPercentage.toFixed(1)}%, ${Math.round(a.estimatedMinutesWatched)} min assistidos`
          : '') +
        (m
          ? m.status === 'monetized'
            ? ` | Monetização: ATIVA ($${(m.estimatedRevenueUsd ?? 0).toFixed(2)} USD, RPM $${(m.rpmUsd ?? 0).toFixed(2)})`
            : ` | Monetização: ${m.note || m.status}`
          : '')
    );
  } else {
    parts.push('Canal YouTube: ainda não sincronizado nesta sessão.');
  }
  const renderedCount = store.queue.filter((q) => Boolean(q.renderedVideo)).length;
  parts.push(
    `Estúdio YouTube IA (motor grátis NVIDIA Nemotron 3.5 Lightning): persona "${store.persona.name}" (${store.persona.niche}) · ${store.queue.length} vídeo(s) na fila (${renderedCount} MP4 renderizado(s)) · ${store.trends.length} pesquisa(s) de tendência.`
  );
  return parts.join('\n');
}

export function registerYouTubeStudioRoutes(app: Express, deps?: YouTubeStudioDeps): void {
  const getNvidiaKey = (req: Request) =>
    (deps?.resolveNvidiaKey?.(req) || process.env.NVIDIA_API_KEY || '').trim();

  app.get('/api/youtube-studio/state', (req, res) => {
    res.json({
      ok: true,
      state: store,
      capabilities: {
        hasNvidiaKey: Boolean(getNvidiaKey(req)),
        hasCoarenaKey: Boolean(getCoarenaApiKey()),
        hasGeminiKey: Boolean((process.env.GEMINI_API_KEY || '').trim()),
        hasPexelsKey: Boolean((process.env.PEXELS_API_KEY || '').trim()),
        defaultModel: DEFAULT_NVIDIA_STUDIO_MODELS[0],
      },
    });
  });

  app.put('/api/youtube-studio/persona', (req, res) => {
    const body = (req.body || {}) as Partial<PersonaBible>;
    const nextAnchor =
      typeof body.anchorImageDataUrl === 'string' && body.anchorImageDataUrl.length < 3_500_000
        ? body.anchorImageDataUrl
        : body.anchorImageDataUrl === ''
          ? undefined
          : store.persona.anchorImageDataUrl;
    store.persona = {
      ...store.persona,
      name: String(body.name ?? store.persona.name).slice(0, 80),
      niche: String(body.niche ?? store.persona.niche).slice(0, 140),
      audience: String(body.audience ?? store.persona.audience).slice(0, 180),
      format:
        body.format === 'avatar_camera' || body.format === 'faceless_cinematic' || body.format === 'hibrido'
          ? body.format
          : store.persona.format,
      toneOfVoice: String(body.toneOfVoice ?? store.persona.toneOfVoice).slice(0, 220),
      catchphrases: String(body.catchphrases ?? store.persona.catchphrases).slice(0, 260),
      visualStyle: String(body.visualStyle ?? store.persona.visualStyle).slice(0, 380),
      defaultSetting: String(body.defaultSetting ?? store.persona.defaultSetting).slice(0, 280),
      wardrobe: String(body.wardrobe ?? store.persona.wardrobe).slice(0, 220),
      voiceStyle: String(body.voiceStyle ?? store.persona.voiceStyle).slice(0, 240),
      anchorNotes: String(body.anchorNotes ?? store.persona.anchorNotes).slice(0, 420),
      anchorImageDataUrl: nextAnchor,
      updatedAt: Date.now(),
    };
    saveStore();
    eventBus.emit('system.custom', 'youtube-studio', {
      kind: 'persona_updated',
      name: store.persona.name,
    });
    res.json({ ok: true, persona: store.persona });
  });

  // Live Trend Radar (FREE: DuckDuckGo live web hits + NVIDIA Nemotron 3.5 Lightning)
  app.post('/api/youtube-studio/trends', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        niche?: string;
        format?: 'shorts' | 'long';
        region?: string;
        model?: string;
      };
      const niche = String(body.niche || store.persona.niche || 'Tecnologia e IA').trim().slice(0, 140);
      const format = body.format === 'long' ? 'long' : 'shorts';
      const region = String(body.region || 'Brasil').trim().slice(0, 60);

      const searchQueries = [
        `${niche} novidades em alta ${region} ${new Date().getFullYear()}`,
        `${niche} viral youtube shorts tiktok ${region}`,
      ];
      const [hitsA, hitsB] = await Promise.all(searchQueries.map((q) => fetchLiveDuckDuckGoHits(q)));
      const seenUrls = new Set<string>();
      const webHits = [...hitsA, ...hitsB].filter((h) => {
        if (seenUrls.has(h.url)) return false;
        seenUrls.add(h.url);
        return true;
      });

      const webContext =
        webHits.length > 0
          ? `RESULTADOS REAIS DA BUSCA WEB AGORA:\n${webHits
              .slice(0, 10)
              .map((h, i) => `${i + 1}. "${h.title}" — ${h.snippet} (${h.url})`)
              .join('\n')}`
          : 'Nenhum snippet retornado pela busca rápida — foque em temas perenes de alto engajamento e deixe claro no resumo.';

      const llm = await callStudioLlm({
        nvidiaApiKey: getNvidiaKey(req),
        preferredModel: body.model,
        useGoogleSearchIfGemini: true,
        systemPrompt:
          'Você é um estrategista sênior de crescimento para YouTube, TikTok, Reels e Kwai. Analise apenas os dados reais recebidos (zero invenção) e responda EXCLUSIVAMENTE em JSON válido sem texto extra.',
        userPrompt: `Com base nas notícias e tendências abaixo sobre "${niche}" em ${region} para vídeos ${
          format === 'shorts'
            ? 'curtos verticais (YouTube Shorts / TikTok / Reels / Kwai, 25–55s)'
            : 'longos (YouTube 6–12 min)'
        }:

${webContext}

Retorne EXATAMENTE este JSON:
{
  "summary": "Resumo direto de 2-3 frases do que está engajando agora no nicho.",
  "trends": [
    {
      "title": "Ideia de título forte e clicável",
      "angle": "Qual tema/notícia/dor real sustenta essa tendência",
      "hookIdea": "Frase exata para os primeiros 3 segundos",
      "whyItEngages": "Por que retém atenção e gera comentário/compartilhamento",
      "suggestedDurationSec": 42
    }
  ]
}
Gere 5 ideias bem distintas, específicas e atuais.`,
      });

      const parsed = safeParseJson<{
        summary?: string;
        trends?: TrendRadarResult['trends'];
      }>(llm.text);

      const sources =
        llm.geminiSources && llm.geminiSources.length > 0
          ? llm.geminiSources
          : webHits.slice(0, 8).map((h) => ({ url: h.url, title: h.title }));

      const result: TrendRadarResult = {
        id: `trd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        niche,
        format,
        region,
        summary: parsed?.summary || llm.text.slice(0, 420),
        trends: Array.isArray(parsed?.trends) ? parsed.trends.slice(0, 6) : [],
        sources,
        engineUsed: llm.engineUsed,
        createdAt: Date.now(),
      };

      store.trends.unshift(result);
      if (store.trends.length > 20) store.trends.length = 20;
      saveStore();
      eventBus.emit('research.completed', 'youtube-studio', {
        niche,
        engineUsed: llm.engineUsed,
        trendsCount: result.trends.length,
        sourcesCount: result.sources.length,
      });
      res.json({ ok: true, result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Professional Scene-by-Scene Director + Multi-Platform Adapter (FREE NVIDIA Nemotron 3.5 Lightning)
  app.post('/api/youtube-studio/storyboard', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        topic?: string;
        hookIdea?: string;
        platform?: TargetPlatform;
        durationSec?: number;
        saveToQueue?: boolean;
        model?: string;
      };
      const topic = String(body.topic || '').trim().slice(0, 240);
      if (!topic) {
        res.status(400).json({ ok: false, error: 'Informe o tema ou escolha uma tendência.' });
        return;
      }
      const platform: TargetPlatform =
        body.platform && ['youtube_shorts', 'youtube_long', 'tiktok', 'reels', 'kwai'].includes(body.platform)
          ? body.platform
          : 'youtube_shorts';
      const isShort = platform !== 'youtube_long';
      const durationSec = Math.max(
        15,
        Math.min(isShort ? 90 : 600, Number(body.durationSec || (isShort ? 45 : 240)))
      );

      const channelContext = store.channelSnapshot
        ? `Métricas reais do canal "${store.channelSnapshot.title}": ${store.channelSnapshot.subscribers} inscritos, ${store.channelSnapshot.totalViews} views totais${
            store.channelSnapshot.analytics28d
              ? `, retenção média 28d ${store.channelSnapshot.analytics28d.averageViewPercentage.toFixed(1)}%`
              : ''
          }.`
        : 'Canal recém-criado — priorize descoberta orgânica, gancho forte nos 3 primeiros segundos e retenção alta.';

      const p = store.persona;
      const llm = await callStudioLlm({
        nvidiaApiKey: getNvidiaKey(req),
        preferredModel: body.model,
        systemPrompt:
          'Você é um Diretor de Cinema e Roteirista Viral para Digital Influencer. Escreva roteiros naturais em PT-BR e prompts visuais ULTRA ESPECÍFICOS em inglês (lente, enquadramento, iluminação, ação física, fundo consistente, sem texto aleatório na tela). Retorne EXCLUSIVAMENTE JSON válido.',
        userPrompt: `Crie um pacote profissional completo de produção para o vídeo:
- Tema: ${topic}
${body.hookIdea ? `- Sugestão de gancho inicial: ${body.hookIdea}` : ''}
- Plataforma principal: ${platform} (${isShort ? 'vertical 9:16' : 'horizontal 16:9'})
- Duração alvo: ${durationSec} segundos
- ${channelContext}

BÍBLIA FIXA DA PERSONA:
- Nome: ${p.name}
- Nicho: ${p.niche}
- Público: ${p.audience}
- Formato: ${p.format}
- Tom de voz: ${p.toneOfVoice}
- Bordões: ${p.catchphrases}
- Estilo visual fixo: ${p.visualStyle}
- Cenário padrão: ${p.defaultSetting}
- Figurino padrão: ${p.wardrobe}
- Voz: ${p.voiceStyle}
- Regras de consistência: ${p.anchorNotes}

Retorne EXATAMENTE este JSON:
{
  "title": "Título SEO principal",
  "altTitles": ["Variação A", "Variação B"],
  "hook0to3s": "Frase exata dita nos primeiros 3 segundos",
  "description": "Descrição completa pronta para o YouTube",
  "tags": ["tag1", "tag2", "tag3", "tag4", "tag5"],
  "scenes": [
    {
      "sceneNumber": 1,
      "durationSec": 4,
      "framing": "Medium close-up, 35mm lens, shallow depth of field",
      "cameraMovement": "Slow push-in",
      "narration": "Fala exata em PT-BR desta cena",
      "visualPromptEn": "Detailed cinematic English prompt matching persona style/setting, photorealistic, no text overlays",
      "captionText": "LEGENDA CURTA DE IMPACTO",
      "sfxMusic": "Whoosh sutil + trilha suave"
    }
  ],
  "adaptations": {
    "tiktok": { "title": "Título curto", "caption": "Legenda nativa TikTok", "hashtags": ["#tag1", "#tag2", "#tag3"] },
    "reels": { "title": "Título curto", "caption": "Legenda nativa Instagram Reels", "hashtags": ["#tag1", "#tag2", "#tag3"] },
    "kwai": { "title": "Título direto", "caption": "Legenda nativa Kwai", "hashtags": ["#tag1", "#tag2", "#tag3"] }
  }
}
Gere ${isShort ? '5 a 7 cenas curtas (4–7s cada)' : '7 a 10 blocos/cenas'} cobrindo início, desenvolvimento e CTA forte.`,
      });

      const parsed = safeParseJson<Partial<ProductionVideoItem>>(llm.text);
      if (!parsed || !Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
        res.status(502).json({
          ok: false,
          error: 'O modelo não retornou o storyboard em JSON válido. Clique novamente para gerar.',
        });
        return;
      }

      const fullScript = parsed.scenes
        .map((s) => `[Cena ${s.sceneNumber} · ${s.durationSec}s] ${s.narration}`)
        .join('\n');

      const item: ProductionVideoItem = {
        id: `vid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: String(parsed.title || topic).slice(0, 120),
        altTitles: Array.isArray(parsed.altTitles) ? parsed.altTitles.slice(0, 3).map(String) : [],
        platform,
        aspectRatio: isShort ? '9:16' : '16:9',
        durationTargetSec: durationSec,
        status: 'scripted',
        hook0to3s: String(parsed.hook0to3s || parsed.scenes[0]?.narration || '').slice(0, 260),
        fullScript,
        description: String(parsed.description || '').slice(0, 2000),
        tags: Array.isArray(parsed.tags) ? parsed.tags.slice(0, 15).map(String) : [],
        scenes: parsed.scenes.slice(0, 16).map((s, idx) => ({
          sceneNumber: Number(s.sceneNumber || idx + 1),
          durationSec: Math.max(2, Number(s.durationSec || 5)),
          framing: String(s.framing || ''),
          cameraMovement: String(s.cameraMovement || ''),
          narration: String(s.narration || ''),
          visualPromptEn: String(s.visualPromptEn || ''),
          captionText: String(s.captionText || ''),
          sfxMusic: String(s.sfxMusic || ''),
        })),
        adaptations: {
          tiktok: parsed.adaptations?.tiktok,
          reels: parsed.adaptations?.reels,
          kwai: parsed.adaptations?.kwai,
        },
        sourceTrend: topic,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      if (body.saveToQueue !== false) {
        store.queue.unshift(item);
        if (store.queue.length > 80) store.queue.length = 80;
        saveStore();
      }
      eventBus.emit('system.custom', 'youtube-studio', {
        kind: 'storyboard_created',
        title: item.title,
        scenes: item.scenes.length,
        engineUsed: llm.engineUsed,
      });
      res.json({ ok: true, item, engineUsed: llm.engineUsed });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Option 1: Render real MP4 video (FFmpeg + Pexels B-roll / NVIDIA FLUX Ken Burns + PT-BR narration + ASS captions)
  app.post('/api/youtube-studio/queue/:id/render', async (req, res) => {
    const id = String(req.params.id || '');
    const idx = store.queue.findIndex((v) => v.id === id);
    if (idx === -1) {
      res.status(404).json({ ok: false, error: 'Vídeo não encontrado na fila.' });
      return;
    }
    const item = store.queue[idx];
    try {
      const voiceGender = req.body?.voiceGender === 'male' ? 'male' : 'female';
      const rendered = await renderYouTubeVideoOption1({
        videoId: item.id,
        title: item.title,
        aspectRatio: item.aspectRatio,
        scenes: item.scenes,
        nvidiaApiKey: getNvidiaKey(req),
        voiceGender,
      });
      store.queue[idx] = {
        ...item,
        status: item.status === 'published' ? 'published' : 'ready_to_upload',
        renderedVideo: {
          fileName: rendered.fileName,
          publicUrl: rendered.publicUrl,
          sizeBytes: rendered.sizeBytes,
          durationSec: rendered.durationSec,
          visualSourcesUsed: rendered.visualSourcesUsed,
          audioEngineUsed: rendered.audioEngineUsed,
          renderedAt: rendered.renderedAt,
        },
        updatedAt: Date.now(),
      };
      saveStore();
      eventBus.emit('system.custom', 'youtube-studio', {
        kind: 'mp4_rendered',
        title: item.title,
        durationSec: rendered.durationSec,
        sources: rendered.visualSourcesUsed.join(','),
        audio: rendered.audioEngineUsed,
      });
      res.json({ ok: true, item: store.queue[idx], rendered: store.queue[idx].renderedVideo });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Safe MP4 serving (prevents path traversal)
  app.get('/api/youtube-studio/renders/:file', (req, res) => {
    const safeName = path.basename(String(req.params.file || ''));
    if (!/^[a-zA-Z0-9_-]+\.mp4$/.test(safeName)) {
      res.status(400).json({ ok: false, error: 'Nome de arquivo inválido.' });
      return;
    }
    const fullPath = path.join(RENDERS_DIR, safeName);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ ok: false, error: 'Vídeo renderizado não encontrado.' });
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.sendFile(fullPath);
  });

  app.patch('/api/youtube-studio/queue/:id', (req, res) => {
    const id = String(req.params.id || '');
    const idx = store.queue.findIndex((v) => v.id === id);
    if (idx === -1) {
      res.status(404).json({ ok: false, error: 'Vídeo não encontrado na fila.' });
      return;
    }
    const body = (req.body || {}) as Partial<ProductionVideoItem>;
    const cur = store.queue[idx];
    const allowedStatuses: VideoStatus[] = ['idea', 'scripted', 'ready_to_upload', 'scheduled', 'published'];
    store.queue[idx] = {
      ...cur,
      title: typeof body.title === 'string' ? body.title.slice(0, 120) : cur.title,
      description: typeof body.description === 'string' ? body.description.slice(0, 2000) : cur.description,
      status: body.status && allowedStatuses.includes(body.status) ? body.status : cur.status,
      youtubeVideoId: typeof body.youtubeVideoId === 'string' ? body.youtubeVideoId : cur.youtubeVideoId,
      updatedAt: Date.now(),
    };
    saveStore();
    res.json({ ok: true, item: store.queue[idx] });
  });

  app.delete('/api/youtube-studio/queue/:id', (req, res) => {
    const id = String(req.params.id || '');
    const found = store.queue.find((v) => v.id === id);
    if (!found) {
      res.status(404).json({ ok: false, error: 'Vídeo não encontrado na fila.' });
      return;
    }
    if (found.renderedVideo?.fileName) {
      try {
        const p = path.join(RENDERS_DIR, path.basename(found.renderedVideo.fileName));
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }
    store.queue = store.queue.filter((v) => v.id !== id);
    saveStore();
    res.json({ ok: true });
  });

  app.post('/api/youtube-studio/analytics-snapshot', (req, res) => {
    const body = (req.body || {}) as { snapshot?: YouTubeChannelSnapshot };
    if (!body.snapshot || !body.snapshot.channelId) {
      res.status(400).json({ ok: false, error: 'Snapshot de canal inválido.' });
      return;
    }
    store.channelSnapshot = {
      ...body.snapshot,
      syncedAt: Date.now(),
    };
    saveStore();
    eventBus.emit('system.custom', 'youtube-studio', {
      kind: 'channel_synced',
      title: store.channelSnapshot.title,
      subscribers: store.channelSnapshot.subscribers,
      views: store.channelSnapshot.totalViews,
    });
    res.json({ ok: true, channelSnapshot: store.channelSnapshot });
  });

  app.post('/api/youtube-studio/strategy', async (req, res) => {
    try {
      if (!store.channelSnapshot) {
        res.status(400).json({
          ok: false,
          error: 'Conecte e sincronize o canal YouTube primeiro para receber análise baseada nos dados reais.',
        });
        return;
      }
      const c = store.channelSnapshot;
      const body = (req.body || {}) as { model?: string };
      const llm = await callStudioLlm({
        nvidiaApiKey: getNvidiaKey(req),
        preferredModel: body.model,
        systemPrompt:
          'Você é um consultor sênior de YouTube Growth & Monetização. Analise somente os números reais fornecidos (zero invenção) e responda em português claro, objetivo e acionável.',
        userPrompt: `Analise o desempenho real deste canal e dê um plano prático para crescer views, retenção e monetização:
- Canal: ${c.title}
- Inscritos: ${c.subscribers} | Views totais: ${c.totalViews} | Vídeos: ${c.videoCount}
- Analytics 28d: ${JSON.stringify(c.analytics28d || {})}
- Monetização: ${JSON.stringify(c.monetization || {})}
- Últimos vídeos: ${JSON.stringify(c.recentVideos.slice(0, 10))}
- Persona do canal: ${store.persona.name} (${store.persona.niche})

Estruture em:
1. Diagnóstico honesto do momento atual
2. O que mais engajou (e o que evitar)
3. 3 próximos vídeos específicos com gancho de 3s para gravar agora.`,
      });
      res.json({ ok: true, analysis: llm.text, engineUsed: llm.engineUsed });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
