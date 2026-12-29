/**
 * A30 × ULTRON — Option 1 Automatic Free MP4 Video Factory
 * Monta vídeos MP4 reais (1080x1920 9:16 ou 1920x1080 16:9) usando FFmpeg:
 * 1. Visual por cena:
 *    - Prioridade 1: B-roll real HD sem copyright via Pexels (se PEXELS_API_KEY estiver configurada)
 *    - Prioridade 2: Frame gerado pela NVIDIA NIM (FLUX.1 Dev / SD3 Medium / FLUX.1 Schnell)
 *      animado com movimento suave de câmera (Ken Burns zoom/pan)
 *    - Prioridade 3: Card de estúdio escuro limpo gerado pelo próprio FFmpeg (nunca falha)
 * 2. Narração PT-BR real:
 *    - edge-tts (pt-BR-FranciscaNeural) se instalado no ambiente/hospedeiro
 *    - Fallback TTS gratuito PT-BR em trechos curtos
 *    - Fallback silencioso cronometrado caso rede/TTS falhe
 * 3. Legendas dinâmicas (.ass) queimadas com libass na zona segura de Shorts/TikTok/Reels/Kwai.
 */
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const RENDERS_DIR = path.resolve(process.cwd(), '.a30_youtube_renders');

function ensureRendersDir(): void {
  if (!fs.existsSync(RENDERS_DIR)) {
    fs.mkdirSync(RENDERS_DIR, { recursive: true });
  }
}

export interface FactorySceneInput {
  sceneNumber: number;
  durationSec: number;
  narration: string;
  visualPromptEn: string;
  captionText: string;
}

export interface RenderVideoRequest {
  videoId: string;
  title: string;
  aspectRatio: '9:16' | '16:9';
  scenes: FactorySceneInput[];
  nvidiaApiKey?: string;
  voiceGender?: 'female' | 'male';
}

export interface RenderVideoResult {
  fileName: string;
  filePath: string;
  publicUrl: string;
  sizeBytes: number;
  durationSec: number;
  visualSourcesUsed: Array<'pexels' | 'nvidia_flux' | 'studio_card'>;
  audioEngineUsed: 'edge_tts' | 'free_tts_pt' | 'silent_fallback';
  renderedAt: number;
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N');
}

function formatAssTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  const p = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${h}:${p(m)}:${p(s)}.${p(cs)}`;
}

function buildDynamicAssSubtitles(
  segments: Array<{ startSec: number; endSec: number; text: string }>,
  width: number,
  height: number
): string {
  const isVertical = height > width;
  const fontSize = isVertical ? 62 : 52;
  const marginV = isVertical ? 320 : 95; // safe zone above TikTok/Kwai/Shorts buttons
  const marginLR = isVertical ? 80 : 110;

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,${fontSize},&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,2,2,${marginLR},${marginLR},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines: string[] = [];
  for (const seg of segments) {
    const clean = seg.text.trim();
    if (!clean) continue;
    // Break long narration into punchy 4-5 word chunks for creator-style dynamic pacing
    const words = clean.split(/\s+/).filter(Boolean);
    const chunkSize = isVertical ? 4 : 7;
    const chunks: string[] = [];
    for (let i = 0; i < words.length; i += chunkSize) {
      chunks.push(words.slice(i, i + chunkSize).join(' ').toUpperCase());
    }
    const span = Math.max(0.5, seg.endSec - seg.startSec);
    const perChunk = span / Math.max(1, chunks.length);
    for (let i = 0; i < chunks.length; i += 1) {
      const st = seg.startSec + i * perChunk;
      const en = i === chunks.length - 1 ? seg.endSec : seg.startSec + (i + 1) * perChunk;
      lines.push(
        `Dialogue: 0,${formatAssTime(st)},${formatAssTime(en)},Default,,0,0,0,,${escapeAssText(chunks[i])}`
      );
    }
  }
  return header + lines.join('\n') + '\n';
}

async function probeMediaDuration(filePath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ]);
    const val = Number(stdout.trim());
    return Number.isFinite(val) && val > 0 ? val : null;
  } catch {
    return null;
  }
}

async function tryEdgeTts(text: string, outPath: string, voiceGender: 'female' | 'male'): Promise<boolean> {
  const voice = voiceGender === 'male' ? 'pt-BR-AntonioNeural' : 'pt-BR-FranciscaNeural';
  try {
    await execFileAsync('python3', ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', outPath], {
      timeout: 20_000,
    });
    return fs.existsSync(outPath) && fs.statSync(outPath).size > 400;
  } catch {
    return false;
  }
}

async function tryFreePtBrTts(text: string, outPath: string, tmpDir: string): Promise<boolean> {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  const chunks: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > 160) {
      if (cur) chunks.push(cur.trim());
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }
  if (cur) chunks.push(cur.trim());

  const parts: string[] = [];
  for (let i = 0; i < Math.min(chunks.length, 6); i += 1) {
    const partPath = path.join(tmpDir, `tts_${path.basename(outPath)}_${i}.mp3`);
    const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=pt-BR&client=tw-ob&q=${encodeURIComponent(chunks[i])}`;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 10_000);
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: ac.signal,
      });
      if (!resp.ok) return false;
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length < 400) return false;
      fs.writeFileSync(partPath, buf);
      parts.push(partPath);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  if (parts.length === 0) return false;
  if (parts.length === 1) {
    fs.copyFileSync(parts[0], outPath);
    return true;
  }

  const listPath = path.join(tmpDir, `tts_list_${path.basename(outPath)}.txt`);
  fs.writeFileSync(listPath, parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'), 'utf-8');
  try {
    await execFileAsync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', outPath], {
      timeout: 15_000,
    });
    return fs.existsSync(outPath) && fs.statSync(outPath).size > 400;
  } catch {
    return false;
  }
}

async function tryDownloadPexelsBroll(
  promptEn: string,
  orientation: 'portrait' | 'landscape',
  outPath: string
): Promise<boolean> {
  const key = (process.env.PEXELS_API_KEY || '').trim();
  if (!key) return false;
  const query = promptEn
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .slice(0, 4)
    .join(' ');
  if (!query) return false;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15_000);
  try {
    const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=${orientation}&per_page=3`;
    const resp = await fetch(url, {
      headers: { Authorization: key },
      signal: ac.signal,
    });
    if (!resp.ok) return false;
    const data = (await resp.json()) as {
      videos?: Array<{ video_files?: Array<{ link?: string; width?: number; height?: number; file_type?: string }> }>;
    };
    const files = data.videos?.[0]?.video_files || [];
    const pick =
      files.find((f) => f.file_type === 'video/mp4' && (f.width || 0) >= 720 && (f.width || 0) <= 1920) ||
      files.find((f) => f.file_type === 'video/mp4');
    if (!pick?.link) return false;

    const dl = await fetch(pick.link, { signal: ac.signal });
    if (!dl.ok) return false;
    const buf = Buffer.from(await dl.arrayBuffer());
    if (buf.length < 10_000) return false;
    fs.writeFileSync(outPath, buf);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function tryNvidiaSceneImage(
  promptEn: string,
  aspectRatio: '9:16' | '16:9',
  nvidiaApiKey: string,
  outPath: string
): Promise<boolean> {
  if (!nvidiaApiKey.trim()) return false;
  const width = aspectRatio === '9:16' ? 768 : 1344;
  const height = aspectRatio === '9:16' ? 1344 : 768;

  const endpoints = [
    {
      url: 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.2-klein-4b',
      body: { prompt: promptEn, width, height, steps: 4 },
    },
    {
      url: 'https://ai.api.nvidia.com/v1/genai/stabilityai/stable-diffusion-xl',
      body: {
        text_prompts: [{ text: promptEn, weight: 1 }],
        cfg_scale: 7,
        steps: 28,
        seed: Math.floor(Math.random() * 999999),
      },
    },
    {
      url: 'https://ai.api.nvidia.com/v1/genai/stabilityai/sdxl-turbo',
      body: {
        text_prompts: [{ text: promptEn, weight: 1 }],
        cfg_scale: 5,
        sampler: 'K_EULER_ANCESTRAL',
        steps: 4,
        seed: Math.floor(Math.random() * 999999),
      },
    },
  ];

  for (const ep of endpoints) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 35_000);
    try {
      const resp = await fetch(ep.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${nvidiaApiKey}`,
        },
        body: JSON.stringify(ep.body),
        signal: ac.signal,
      });
      if (!resp.ok) continue;
      const data = (await resp.json()) as {
        image?: string;
        artifacts?: Array<{ base64?: string }>;
        data?: Array<{ b64_json?: string }>;
      };
      const b64 = data.image || data.artifacts?.[0]?.base64 || data.data?.[0]?.b64_json;
      if (!b64) continue;
      const buf = Buffer.from(b64, 'base64');
      if (buf.length < 5000) continue;
      fs.writeFileSync(outPath, buf);
      return true;
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  return false;
}

export async function renderYouTubeVideoOption1(req: RenderVideoRequest): Promise<RenderVideoResult> {
  ensureRendersDir();
  const safeId = req.videoId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `vid_${Date.now()}`;
  const outFileName = `${safeId}.mp4`;
  const finalOutPath = path.join(RENDERS_DIR, outFileName);

  const isVertical = req.aspectRatio === '9:16';
  const outW = isVertical ? 1080 : 1920;
  const outH = isVertical ? 1920 : 1080;
  const fps = 30;
  const orientation = isVertical ? 'portrait' : 'landscape';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-yt-factory-'));
  const sceneVideoPaths: string[] = [];
  const subtitleSegments: Array<{ startSec: number; endSec: number; text: string }> = [];
  const visualSourcesUsed: Array<'pexels' | 'nvidia_flux' | 'studio_card'> = [];
  let audioEngineUsed: RenderVideoResult['audioEngineUsed'] = 'silent_fallback';
  let cursorSec = 0;

  try {
    const scenes = req.scenes.slice(0, 12);
    for (let i = 0; i < scenes.length; i += 1) {
      const sc = scenes[i];
      const idxStr = String(i).padStart(2, '0');
      const speechText = (sc.narration || sc.captionText || '').trim();

      // 1. Audio narration for this scene
      const audioPath = path.join(tmpDir, `aud_${idxStr}.mp3`);
      let hasAudio = false;
      if (speechText) {
        if (await tryEdgeTts(speechText, audioPath, req.voiceGender || 'female')) {
          hasAudio = true;
          audioEngineUsed = 'edge_tts';
        } else if (await tryFreePtBrTts(speechText, audioPath, tmpDir)) {
          hasAudio = true;
          if (audioEngineUsed === 'silent_fallback') audioEngineUsed = 'free_tts_pt';
        }
      }

      const audioDur = hasAudio ? await probeMediaDuration(audioPath) : null;
      const sceneDur = Math.max(2.5, Math.min(20, audioDur ? audioDur + 0.35 : Number(sc.durationSec || 4)));

      subtitleSegments.push({
        startSec: cursorSec,
        endSec: cursorSec + sceneDur,
        text: speechText || sc.captionText || '',
      });
      cursorSec += sceneDur;

      // 2. Visual clip for this scene
      const brollPath = path.join(tmpDir, `broll_${idxStr}.mp4`);
      const imgPath = path.join(tmpDir, `img_${idxStr}.png`);
      const segOutPath = path.join(tmpDir, `seg_${idxStr}.mp4`);

      const gotBroll = await tryDownloadPexelsBroll(sc.visualPromptEn || req.title, orientation, brollPath);
      if (gotBroll) {
        visualSourcesUsed.push('pexels');
        const args = [
          '-y',
          '-stream_loop',
          '-1',
          '-i',
          brollPath,
          ...(hasAudio
            ? ['-i', audioPath]
            : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100']),
          '-t',
          sceneDur.toFixed(2),
          '-vf',
          `scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},fps=${fps},format=yuv420p`,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '23',
          '-c:a',
          'aac',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-shortest',
          segOutPath,
        ];
        await execFileAsync('ffmpeg', args, { timeout: 60_000 });
      } else {
        const gotImg = await tryNvidiaSceneImage(
          sc.visualPromptEn || req.title,
          req.aspectRatio,
          req.nvidiaApiKey || '',
          imgPath
        );
        const frames = Math.max(30, Math.round(sceneDur * fps));

        if (gotImg) {
          visualSourcesUsed.push('nvidia_flux');
          // Smooth Ken Burns zoom-in / zoom-out alternating per scene
          const zoomExpr =
            i % 2 === 0
              ? `min(zoom+0.0012,1.15)`
              : `if(eq(on,1),1.12,max(1.0,zoom-0.0012))`;
          const vf = `scale=${outW * 1.25}:${outH * 1.25}:force_original_aspect_ratio=increase,crop=${outW * 1.25}:${outH * 1.25},zoompan=z='${zoomExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${outW}x${outH}:fps=${fps},format=yuv420p`;
          const args = [
            '-y',
            '-loop',
            '1',
            '-i',
            imgPath,
            ...(hasAudio
              ? ['-i', audioPath]
              : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100']),
            '-t',
            sceneDur.toFixed(2),
            '-vf',
            vf,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '23',
            '-c:a',
            'aac',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-shortest',
            segOutPath,
          ];
          await execFileAsync('ffmpeg', args, { timeout: 90_000 });
        } else {
          visualSourcesUsed.push('studio_card');
          const bgHex = i % 2 === 0 ? '0x07111a' : '0x0a0d17';
          const args = [
            '-y',
            '-f',
            'lavfi',
            '-i',
            `color=c=${bgHex}:s=${outW}x${outH}:r=${fps}:d=${sceneDur.toFixed(2)}`,
            ...(hasAudio
              ? ['-i', audioPath]
              : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100']),
            '-t',
            sceneDur.toFixed(2),
            '-vf',
            `format=yuv420p`,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '24',
            '-c:a',
            'aac',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-shortest',
            segOutPath,
          ];
          await execFileAsync('ffmpeg', args, { timeout: 45_000 });
        }
      }

      sceneVideoPaths.push(segOutPath);
    }

    // 3. Concat all scenes
    const concatListPath = path.join(tmpDir, 'concat.txt');
    fs.writeFileSync(
      concatListPath,
      sceneVideoPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'),
      'utf-8'
    );
    const mergedPath = path.join(tmpDir, 'merged.mp4');
    await execFileAsync(
      'ffmpeg',
      ['-y', '-f', 'concat', '-safe', '0', '-i', concatListPath, '-c', 'copy', mergedPath],
      { timeout: 60_000 }
    );

    // 4. Burn dynamic safe-zone ASS captions with libass + faststart
    const assPath = path.join(tmpDir, 'captions.ass');
    fs.writeFileSync(assPath, buildDynamicAssSubtitles(subtitleSegments, outW, outH), 'utf-8');
    const escapedAss = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');

    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        mergedPath,
        '-vf',
        `ass='${escapedAss}'`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-c:a',
        'copy',
        '-movflags',
        '+faststart',
        finalOutPath,
      ],
      { timeout: 120_000 }
    );

    const stat = fs.statSync(finalOutPath);
    return {
      fileName: outFileName,
      filePath: finalOutPath,
      publicUrl: `/api/youtube-studio/renders/${encodeURIComponent(outFileName)}`,
      sizeBytes: stat.size,
      durationSec: Number(cursorSec.toFixed(1)),
      visualSourcesUsed: Array.from(new Set(visualSourcesUsed)),
      audioEngineUsed,
      renderedAt: Date.now(),
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup error
    }
  }
}
