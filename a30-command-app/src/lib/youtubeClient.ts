/**
 * A30 Client-Side YouTube OAuth + Data API v3 + Analytics API v2
 * Tokens ficam EXCLUSIVAMENTE em memória JS (nunca em localStorage/sessionStorage).
 */
import { signInWithAdditionalGoogleScopes } from './gmailAuth';

export const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  'https://www.googleapis.com/auth/yt-analytics-monetary.readonly',
];

let cachedYouTubeToken: string | null = null;
let cachedYouTubeEmail: string | null = null;

export function getYouTubeAccessToken(): string | null {
  return cachedYouTubeToken;
}

export function getYouTubeAccountEmail(): string | null {
  return cachedYouTubeEmail;
}

export function clearYouTubeToken(): void {
  cachedYouTubeToken = null;
  cachedYouTubeEmail = null;
}

export async function connectYouTubeAccount(options?: { forceConsent?: boolean }): Promise<{
  accessToken: string;
  email: string | null;
}> {
  const { user, accessToken } = await signInWithAdditionalGoogleScopes(YOUTUBE_SCOPES, options);
  cachedYouTubeToken = accessToken;
  cachedYouTubeEmail = user.email || null;
  return { accessToken, email: cachedYouTubeEmail };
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

async function ytJson(url: string, token: string): Promise<Record<string, any>> {
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
  if (!resp.ok) {
    throw new Error(data?.error?.message || `HTTP ${resp.status}`);
  }
  return data;
}

function isoDateDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export async function fetchYouTubeChannelOverview(token: string): Promise<YouTubeChannelSnapshot> {
  const chRes = await ytJson(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true',
    token
  );
  const channel = chRes.items?.[0];
  if (!channel) {
    throw new Error('Nenhum canal YouTube encontrado para esta conta Google. Crie um canal no YouTube primeiro.');
  }

  const uploadsPlaylistId = channel.contentDetails?.relatedPlaylists?.uploads as string | undefined;
  let recentVideos: YouTubeChannelSnapshot['recentVideos'] = [];

  if (uploadsPlaylistId) {
    try {
      const plRes = await ytJson(
        `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&maxResults=12&playlistId=${encodeURIComponent(uploadsPlaylistId)}`,
        token
      );
      const videoIds = (plRes.items || [])
        .map((i: any) => i.contentDetails?.videoId)
        .filter(Boolean)
        .join(',');
      if (videoIds) {
        const vRes = await ytJson(
          `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${encodeURIComponent(videoIds)}`,
          token
        );
        recentVideos = (vRes.items || []).map((v: any) => ({
          id: v.id,
          title: v.snippet?.title || '(Sem título)',
          publishedAt: v.snippet?.publishedAt || '',
          views: Number(v.statistics?.viewCount || 0),
          likes: Number(v.statistics?.likeCount || 0),
          comments: Number(v.statistics?.commentCount || 0),
          duration: v.contentDetails?.duration,
          thumbnailUrl: v.snippet?.thumbnails?.medium?.url || v.snippet?.thumbnails?.default?.url,
        }));
      }
    } catch {
      recentVideos = [];
    }
  }

  // Last 28 days Analytics API (views, watch time, retention, subs gained)
  const startDate = isoDateDaysAgo(28);
  const endDate = isoDateDaysAgo(0);
  let analytics28d: YouTubeChannelSnapshot['analytics28d'];
  try {
    const aRes = await ytJson(
      `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=${startDate}&endDate=${endDate}&metrics=views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained`,
      token
    );
    const row = aRes.rows?.[0] || [0, 0, 0, 0, 0];
    analytics28d = {
      views: Number(row[0] || 0),
      estimatedMinutesWatched: Number(row[1] || 0),
      averageViewDurationSec: Number(row[2] || 0),
      averageViewPercentage: Number(row[3] || 0),
      subscribersGained: Number(row[4] || 0),
    };
  } catch (err) {
    analytics28d = {
      views: 0,
      estimatedMinutesWatched: 0,
      averageViewDurationSec: 0,
      averageViewPercentage: 0,
      subscribersGained: 0,
      analyticsError: err instanceof Error ? err.message : String(err),
    };
  }

  // Monetization API probe (separate call so non-monetized channels never break analytics)
  let monetization: YouTubeChannelSnapshot['monetization'];
  try {
    const mRes = await ytJson(
      `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=${startDate}&endDate=${endDate}&metrics=estimatedRevenue,monetizedPlaybacks`,
      token
    );
    const mRow = mRes.rows?.[0] || [0, 0];
    const revenue = Number(mRow[0] || 0);
    const monetizedPlaybacks = Number(mRow[1] || 0);
    const views28 = analytics28d?.views || 0;
    monetization = {
      status: 'monetized',
      estimatedRevenueUsd: revenue,
      monetizedPlaybacks,
      rpmUsd: views28 > 0 ? Number(((revenue / views28) * 1000).toFixed(2)) : 0,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    monetization = {
      status: lower.includes('not eligible') || lower.includes('forbidden') || lower.includes('403')
        ? 'not_eligible_or_disabled'
        : 'api_error',
      note: lower.includes('has not been used') || lower.includes('disabled')
        ? 'Ative a YouTube Analytics API no projeto Google Cloud (gen-lang-client-0893528408).'
        : 'Canal ainda não monetizado no Programa de Parcerias ou sem acesso a métricas de receita.',
    };
  }

  return {
    channelId: channel.id,
    title: channel.snippet?.title || 'Canal YouTube',
    customUrl: channel.snippet?.customUrl,
    subscribers: Number(channel.statistics?.subscriberCount || 0),
    totalViews: Number(channel.statistics?.viewCount || 0),
    videoCount: Number(channel.statistics?.videoCount || 0),
    analytics28d,
    monetization,
    recentVideos,
    syncedAt: Date.now(),
  };
}

export async function uploadVideoToYouTube(params: {
  token: string;
  file: File;
  title: string;
  description: string;
  tags: string[];
  privacyStatus: 'private' | 'unlisted' | 'public';
}): Promise<{ id: string; url: string }> {
  const metadata = {
    snippet: {
      title: params.title.slice(0, 100),
      description: params.description.slice(0, 4900),
      tags: params.tags.slice(0, 15),
      categoryId: '28',
    },
    status: {
      privacyStatus: params.privacyStatus,
      selfDeclaredMadeForKids: false,
    },
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', params.file);

  const resp = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.token}`,
      },
      body: form,
    }
  );
  const data = (await resp.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
  if (!resp.ok || !data.id) {
    throw new Error(data?.error?.message || `Falha no upload YouTube (HTTP ${resp.status})`);
  }
  return {
    id: data.id,
    url: `https://www.youtube.com/watch?v=${data.id}`,
  };
}
