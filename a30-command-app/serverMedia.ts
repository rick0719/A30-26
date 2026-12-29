import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Express, Request, Response } from 'express';
import type { AttachmentKind, ChatAttachment } from './src/types/a30.ts';
import { safeSlice, sanitizeUtf16ForJson } from './src/lib/skillHelpers.ts';

const execFileAsync = promisify(execFile);

const CHAT_MEDIA_DIR = path.resolve(process.cwd(), '.local_chat_media');
const MAX_MEDIA_FILES = 240;
const MAX_MEDIA_BYTES = 24 * 1024 * 1024;

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.apk': 'application/vnd.android.package-archive',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.ts': 'text/typescript',
  '.py': 'text/x-python',
  '.sh': 'application/x-sh',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.xml': 'application/xml',
  '.sql': 'application/sql',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export interface ServerMediaDeps {
  hasGeminiApiKey: () => boolean;
  generateVisualPromptAndSvgWithGemini: (
    userPrompt: string,
    mode: 'english_prompt' | 'svg_art',
    style?: string
  ) => Promise<string>;
  generateSpeechWavWithGemini: (
    text: string,
    voiceName?: string,
    style?: string
  ) => Promise<{ base64: string; mimeType: string }>;
  callNvidiaChat?: (
    apiKey: string,
    model: string,
    messages: Array<Record<string, unknown>>,
    withTools: boolean,
    temperature?: number,
    maxTokens?: number
  ) => Promise<Record<string, unknown>>;
  stripThinkTags?: (text: string) => string;
  callHostEndpoint?: (
    hostUrl: string,
    hostToken: string,
    endpoint: string,
    method: 'GET' | 'POST',
    body?: unknown,
    timeoutMs?: number
  ) => Promise<{ ok: boolean; data: Record<string, unknown> }>;
}

function ensureMediaDir(): void {
  if (!fs.existsSync(CHAT_MEDIA_DIR)) {
    fs.mkdirSync(CHAT_MEDIA_DIR, { recursive: true, mode: 0o755 });
  }
}

function pruneOldMediaFiles(): void {
  try {
    ensureMediaDir();
    const entries = fs
      .readdirSync(CHAT_MEDIA_DIR)
      .map((name) => {
        const full = path.join(CHAT_MEDIA_DIR, name);
        const st = fs.statSync(full);
        return { full, mtimeMs: st.mtimeMs, isFile: st.isFile() };
      })
      .filter((e) => e.isFile)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const stale of entries.slice(MAX_MEDIA_FILES)) {
      fs.unlinkSync(stale.full);
    }
  } catch {
    // ignore cleanup failure
  }
}

function sanitizeStoredFileName(raw: string): string {
  const base = path.basename(String(raw || 'arquivo').replace(/\0/g, '').trim());
  const clean = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 90);
  return clean || 'arquivo.bin';
}

export function inferMimeFromFileName(fileName: string, explicitMime?: string): string {
  const cleanExplicit = String(explicitMime || '').split(';')[0].trim().toLowerCase();
  if (cleanExplicit && cleanExplicit !== 'application/octet-stream' && cleanExplicit.includes('/')) {
    return cleanExplicit;
  }
  const ext = path.extname(fileName || '').toLowerCase();
  return EXT_TO_MIME[ext] || 'application/octet-stream';
}

export function classifyAttachmentKind(fileName: string, mime: string): AttachmentKind {
  const ext = path.extname(fileName || '').toLowerCase();
  const m = mime.toLowerCase();
  if (m.startsWith('image/') && m !== 'image/svg+xml') return 'image';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].includes(ext)) return 'image';
  if (m.startsWith('video/') || ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'].includes(ext)) {
    return 'video';
  }
  if (m.startsWith('audio/') || ['.mp3', '.wav', '.ogg', '.opus', '.m4a', '.flac'].includes(ext)) {
    return 'audio';
  }
  if (m === 'application/pdf' || ext === '.pdf') return 'pdf';
  if (
    ['.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp'].includes(ext) ||
    m.includes('officedocument')
  ) {
    return 'office';
  }
  if (['.zip', '.apk', '.jar', '.whl', '.tar', '.gz'].includes(ext) || m.includes('zip')) {
    return 'archive';
  }
  if (
    m.startsWith('text/') ||
    m.includes('json') ||
    m.includes('xml') ||
    m.includes('svg') ||
    m.includes('javascript') ||
    m.includes('typescript') ||
    ['.txt', '.md', '.py', '.ts', '.js', '.html', '.css', '.sh', '.sql', '.csv', '.svg'].includes(ext)
  ) {
    return 'text';
  }
  return 'binary';
}

function formatCompactSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function storeBufferInChatMedia(opts: {
  buffer: Buffer;
  fileName: string;
  mime?: string;
}): {
  storedName: string;
  mime: string;
  size: number;
  mediaUrl: string;
  downloadUrl: string;
} {
  ensureMediaDir();
  if (opts.buffer.length > MAX_MEDIA_BYTES) {
    throw new Error(`Arquivo excede o limite máximo de 24 MB (${formatCompactSize(opts.buffer.length)}).`);
  }
  const safeDisplay = sanitizeStoredFileName(opts.fileName);
  const mime = inferMimeFromFileName(safeDisplay, opts.mime);
  const token = crypto.randomBytes(5).toString('hex');
  const storedName = `${Date.now().toString(36)}-${token}-${safeDisplay}`;
  const fullPath = path.join(CHAT_MEDIA_DIR, storedName);
  fs.writeFileSync(fullPath, opts.buffer, { mode: 0o644 });
  pruneOldMediaFiles();

  return {
    storedName,
    mime,
    size: opts.buffer.length,
    mediaUrl: `/api/chat-media/${encodeURIComponent(storedName)}`,
    downloadUrl: `/api/chat-media/${encodeURIComponent(storedName)}?download=1`,
  };
}

async function createCompactImageThumbnailDataUrl(
  imageBuffer: Buffer,
  mime: string
): Promise<string | undefined> {
  if (imageBuffer.length <= 90_000) {
    return `data:${mime};base64,${imageBuffer.toString('base64')}`;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-thumb-'));
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
  const srcPath = path.join(tmpDir, `in.${ext}`);
  const outPath = path.join(tmpDir, 'thumb.jpg');
  try {
    fs.writeFileSync(srcPath, imageBuffer);
    await execFileAsync('convert', [srcPath, '-resize', '280x280>', '-quality', '78', outPath], {
      timeout: 12000,
    });
    if (fs.existsSync(outPath)) {
      const thumbBuf = fs.readFileSync(outPath);
      return `data:image/jpeg;base64,${thumbBuf.toString('base64')}`;
    }
  } catch {
    // fallback undefined so localStorage never overflows
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
  return undefined;
}

export async function createImageChatAttachment(opts: {
  buffer: Buffer;
  fileName: string;
  mime?: string;
  summaryNote?: string;
}): Promise<ChatAttachment> {
  const mime = inferMimeFromFileName(opts.fileName, opts.mime || 'image/png');
  const stored = storeBufferInChatMedia({ buffer: opts.buffer, fileName: opts.fileName, mime });
  const previewDataUrl = await createCompactImageThumbnailDataUrl(opts.buffer, stored.mime);
  return {
    id: `media-${crypto.randomBytes(5).toString('hex')}`,
    name: path.basename(opts.fileName),
    mime: stored.mime,
    size: stored.size,
    kind: 'image',
    mediaUrl: stored.mediaUrl,
    downloadUrl: stored.downloadUrl,
    ...(previewDataUrl ? { previewDataUrl } : {}),
    summaryNote: opts.summaryNote || `Imagem · ${formatCompactSize(stored.size)}`,
  };
}

export type ImageGenerationMode = 'auto' | 'photo' | 'vector';

export interface ImageGenerationAttempt {
  engine: string;
  provider: string;
  ok: boolean;
  status?: number;
  latencyMs: number;
  reason?: string;
}

export interface ValidatedRasterInfo {
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
  ext: 'png' | 'jpg' | 'webp';
  width: number;
  height: number;
  sizeBytes: number;
}

export class ImageGenerationError extends Error {
  public readonly mode: 'photo' | 'vector';
  public readonly attempts: ImageGenerationAttempt[];
  public readonly suggestion: string;

  constructor(
    message: string,
    opts: { mode: 'photo' | 'vector'; attempts: ImageGenerationAttempt[]; suggestion: string }
  ) {
    super(message);
    this.name = 'ImageGenerationError';
    this.mode = opts.mode;
    this.attempts = opts.attempts;
    this.suggestion = opts.suggestion;
  }
}

export function resolveImageGenerationMode(
  prompt: string,
  style?: string,
  explicitMode?: string
): 'photo' | 'vector' {
  const normMode = String(explicitMode || '').trim().toLowerCase();
  if (normMode === 'vector' || normMode === 'vetor' || normMode === 'svg' || normMode === 'diagrama') {
    return 'vector';
  }
  if (normMode === 'photo' || normMode === 'foto' || normMode === 'raster' || normMode === 'realista') {
    return 'photo';
  }
  const combined = `${prompt || ''} ${style || ''}`.toLowerCase();
  const vectorPattern =
    /\b(svg|vetor|vetorial|vector|diagrama|diagram|fluxograma|flowchart|organograma|infogr[aá]fico|infographic|arquitetura|wireframe|ícone|icone|icon|logo|logotipo|logomarca|esquema|blueprint|chart|gr[aá]fico|ilustra[cç][aã]o\s+flat|flat\s+design|minimalist\s+icon)\b/i;
  const photoPattern =
    /\b(foto|fotografia|photo|photorealistic|fotorrealista|realista|realistic|retrato|portrait|paisagem|landscape|cinema|cinematogr[aá]fic|c[aâ]mera|35mm|8k|dslr|selfie|cena|ultra\s*realista|3d\s*render|anime)\b/i;
  if (vectorPattern.test(combined) && !photoPattern.test(combined)) {
    return 'vector';
  }
  return 'photo';
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) return null;
  }
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (offset + 4 > buf.length) break;
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2 || offset + 2 + segLen > buf.length) break;
    const isSof =
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2 ||
      marker === 0xc3 ||
      marker === 0xc5 ||
      marker === 0xc6 ||
      marker === 0xc7 ||
      marker === 0xc9 ||
      marker === 0xca ||
      marker === 0xcb ||
      marker === 0xcd ||
      marker === 0xce ||
      marker === 0xcf;
    if (isSof && segLen >= 7) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return { width, height };
    }
    offset += 2 + segLen;
  }
  return null;
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = 1 + buf.readUIntLE(24, 3);
    const height = 1 + buf.readUIntLE(27, 3);
    return { width, height };
  }
  if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const b1 = buf[21];
    const b2 = buf[22];
    const b3 = buf[23];
    const b4 = buf[24];
    const width = 1 + (((b2 & 0x3f) << 8) | b1);
    const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
    return { width, height };
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    if (buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return { width, height };
    }
  }
  return null;
}

export function validateRasterImageBuffer(
  buffer: Buffer,
  opts?: { minBytes?: number; minDim?: number; maxDim?: number }
): ValidatedRasterInfo {
  const minBytes = opts?.minBytes ?? 2048;
  const minDim = opts?.minDim ?? 64;
  const maxDim = opts?.maxDim ?? 8192;

  if (!Buffer.isBuffer(buffer) || buffer.length < minBytes) {
    throw new Error(
      `Imagem inválida ou truncada (${Buffer.isBuffer(buffer) ? buffer.length : 0} bytes; mínimo ${minBytes}).`
    );
  }

  let detected: { mime: ValidatedRasterInfo['mime']; ext: ValidatedRasterInfo['ext']; width: number; height: number } | null = null;
  const pngDims = parsePngDimensions(buffer);
  if (pngDims) {
    detected = { mime: 'image/png', ext: 'png', ...pngDims };
  } else {
    const jpgDims = parseJpegDimensions(buffer);
    if (jpgDims) {
      detected = { mime: 'image/jpeg', ext: 'jpg', ...jpgDims };
    } else {
      const webpDims = parseWebpDimensions(buffer);
      if (webpDims) {
        detected = { mime: 'image/webp', ext: 'webp', ...webpDims };
      }
    }
  }

  if (!detected) {
    const headPreview = buffer.subarray(0, 64).toString('utf8').replace(/\s+/g, ' ').trim();
    throw new Error(`Formato binário não reconhecido como PNG/JPEG/WebP (${headPreview.slice(0, 48) || 'bytes inválidos'}).`);
  }

  if (
    !Number.isFinite(detected.width) ||
    !Number.isFinite(detected.height) ||
    detected.width < minDim ||
    detected.height < minDim ||
    detected.width > maxDim ||
    detected.height > maxDim
  ) {
    throw new Error(
      `Dimensões fora do intervalo permitido (${detected.width}×${detected.height}px; esperado ${minDim}–${maxDim}px).`
    );
  }

  return {
    mime: detected.mime,
    ext: detected.ext,
    width: detected.width,
    height: detected.height,
    sizeBytes: buffer.length,
  };
}

export function sanitizeSvgMarkup(raw: string): string {
  let s = String(raw || '').trim();
  const match = s.match(/<svg\b[\s\S]*?<\/svg>/i);
  if (match) s = match[0];

  // Remove potentially dangerous elements & inline event handlers / external refs
  s = s.replace(/<script\b[\s\S]*?<\/script>/gi, '');
  s = s.replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '');
  s = s.replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '');
  s = s.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/\s(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript:|https?:|\/\/)[^"]*"|'\s*(?:javascript:|https?:|\/\/)[^']*')/gi, '');

  if (!/^<svg\b/i.test(s) || !/<\/svg>\s*$/i.test(s)) {
    throw new Error('SVG inválido: tags <svg>...</svg> ausentes ou malformadas.');
  }
  const hasGeometry = /<(?:path|rect|circle|ellipse|polygon|polyline|line|text)\b/i.test(s);
  if (!hasGeometry) {
    throw new Error('SVG inválido: nenhum elemento gráfico vetorial encontrado.');
  }
  if (s.length < 40) {
    throw new Error('SVG inválido: conteúdo vetorial vazio ou incompleto.');
  }
  return s;
}

async function rasterizeSvgToPngBuffer(svgMarkup: string, width = 1024, height = 1024): Promise<Buffer> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-svg-'));
  const svgPath = path.join(tmpDir, 'art.svg');
  const pngPath = path.join(tmpDir, 'art.png');
  try {
    fs.writeFileSync(svgPath, svgMarkup, 'utf8');
    await execFileAsync(
      'convert',
      ['-background', '#0b1220', '-density', '144', svgPath, '-resize', `${width}x${height}`, pngPath],
      { timeout: 20000 }
    );
    if (!fs.existsSync(pngPath)) {
      throw new Error('ImageMagick não gerou o arquivo PNG.');
    }
    return fs.readFileSync(pngPath);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

async function tryNvidiaGenAiImage(
  nvidiaApiKey: string,
  englishPrompt: string,
  aspectRatio: string,
  attempts: ImageGenerationAttempt[]
): Promise<{ buffer: Buffer; info: ValidatedRasterInfo; modelUsed: string; provider: string } | null> {
  if (!nvidiaApiKey) {
    attempts.push({
      engine: 'NVIDIA NIM GenAI',
      provider: 'nvidia',
      ok: false,
      latencyMs: 0,
      reason: 'NVIDIA_API_KEY não configurada nesta sessão.',
    });
    return null;
  }

  const dimsByAspect: Record<string, { width: number; height: number; sdAspect: string }> = {
    '1:1': { width: 1024, height: 1024, sdAspect: '1:1' },
    '16:9': { width: 1280, height: 720, sdAspect: '16:9' },
    '9:16': { width: 720, height: 1280, sdAspect: '9:16' },
    '4:3': { width: 1024, height: 768, sdAspect: '4:3' },
    '3:4': { width: 768, height: 1024, sdAspect: '3:4' },
  };
  const dims = dimsByAspect[aspectRatio] || dimsByAspect['1:1'];

  // Verified live NVIDIA NIM GenAI endpoints (flux.1-dev / flux.1-schnell reached EOL 2026-12-06)
  const endpoints: Array<{ url: string; label: string; body: Record<string, unknown> }> = [
    {
      url: 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.2-klein-4b',
      label: 'FLUX.2 Klein 4B (NVIDIA NIM)',
      body: {
        prompt: englishPrompt,
        width: dims.width,
        height: dims.height,
        steps: 4,
      },
    },
    {
      url: 'https://ai.api.nvidia.com/v1/genai/stabilityai/stable-diffusion-xl',
      label: 'Stable Diffusion XL (NVIDIA NIM)',
      body: {
        text_prompts: [{ text: englishPrompt, weight: 1 }],
        cfg_scale: 7,
        steps: 30,
        seed: Math.floor(Math.random() * 999999),
      },
    },
    {
      url: 'https://ai.api.nvidia.com/v1/genai/stabilityai/sdxl-turbo',
      label: 'SDXL Turbo (NVIDIA NIM)',
      body: {
        text_prompts: [{ text: englishPrompt, weight: 1 }],
        cfg_scale: 5,
        sampler: 'K_EULER_ANCESTRAL',
        steps: 4,
        seed: Math.floor(Math.random() * 999999),
      },
    },
  ];

  for (const ep of endpoints) {
    const t0 = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const resp = await fetch(ep.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${nvidiaApiKey}`,
        },
        body: JSON.stringify(ep.body),
        signal: ctrl.signal,
      });
      if (!resp.ok) {
        const errBody = (await resp.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 140);
        attempts.push({
          engine: ep.label,
          provider: 'nvidia',
          ok: false,
          status: resp.status,
          latencyMs: Date.now() - t0,
          reason: `HTTP ${resp.status}${errBody ? ` (${errBody})` : ''}`,
        });
        continue;
      }
      const data = (await resp.json()) as {
        image?: string;
        artifacts?: Array<{ base64?: string; finishReason?: string }>;
        data?: Array<{ b64_json?: string }>;
      };
      const b64 =
        data.image ||
        data.artifacts?.[0]?.base64 ||
        data.data?.[0]?.b64_json ||
        '';
      if (!b64) {
        attempts.push({
          engine: ep.label,
          provider: 'nvidia',
          ok: false,
          status: resp.status,
          latencyMs: Date.now() - t0,
          reason: 'Resposta sem dados de imagem base64.',
        });
        continue;
      }
      const clean = b64.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(clean, 'base64');
      const info = validateRasterImageBuffer(buf);
      attempts.push({
        engine: ep.label,
        provider: 'nvidia',
        ok: true,
        status: resp.status,
        latencyMs: Date.now() - t0,
      });
      return {
        buffer: buf,
        info,
        modelUsed: ep.label,
        provider: 'nvidia',
      };
    } catch (err) {
      attempts.push({
        engine: ep.label,
        provider: 'nvidia',
        ok: false,
        latencyMs: Date.now() - t0,
        reason: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

export async function generateChatImage(
  deps: ServerMediaDeps,
  params: {
    prompt: string;
    style?: string;
    aspectRatio?: string;
    mode?: ImageGenerationMode;
    nvidiaApiKey?: string;
    model?: string;
  }
): Promise<{
  attachment: ChatAttachment;
  engineUsed: string;
  provider: string;
  mode: 'photo' | 'vector';
  width: number;
  height: number;
  mime: string;
  sizeBytes: number;
  attempts: ImageGenerationAttempt[];
}> {
  const rawPrompt = String(params.prompt || '').trim();
  if (!rawPrompt) {
    throw new Error('Descreva a imagem que deseja gerar.');
  }
  const style = String(params.style || '').trim();
  const aspectRatio = String(params.aspectRatio || '1:1').trim();
  const mode = resolveImageGenerationMode(rawPrompt, style, params.mode);
  const attempts: ImageGenerationAttempt[] = [];
  const slug =
    rawPrompt
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'imagem';

  const dimsMap: Record<string, [number, number]> = {
    '1:1': [1024, 1024],
    '16:9': [1280, 720],
    '9:16': [720, 1280],
    '4:3': [1024, 768],
    '3:4': [768, 1024],
  };
  const [targetW, targetH] = dimsMap[aspectRatio] || [1024, 1024];

  // =========================================================================
  // MODO 1: FOTO / RASTER (exige motor real de geração de imagens)
  // Nunca rebaixa silenciosamente para SVG desenhado por LLM.
  // =========================================================================
  if (mode === 'photo') {
    let englishPrompt = style ? `${rawPrompt}, style: ${style}` : rawPrompt;
    if (deps.hasGeminiApiKey()) {
      let promptTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        const translated = await Promise.race([
          deps.generateVisualPromptAndSvgWithGemini(rawPrompt, 'english_prompt', style),
          new Promise<string>((resolve) => {
            promptTimer = setTimeout(() => resolve(''), 8_000);
          }),
        ]);
        if (translated) englishPrompt = translated;
      } catch {
        // mantém prompt original sem abortar geração raster
      } finally {
        if (promptTimer) clearTimeout(promptTimer);
      }
    }

    const nimImg = await tryNvidiaGenAiImage(
      String(params.nvidiaApiKey || '').trim(),
      englishPrompt,
      aspectRatio,
      attempts
    );
    if (nimImg) {
      const attachment = await createImageChatAttachment({
        buffer: nimImg.buffer,
        fileName: `${slug}.${nimImg.info.ext}`,
        mime: nimImg.info.mime,
        summaryNote: `${nimImg.modelUsed} · ${nimImg.info.width}×${nimImg.info.height}px · ${nimImg.info.ext.toUpperCase()} · ${formatCompactSize(nimImg.info.sizeBytes)}`,
      });
      return {
        attachment,
        engineUsed: nimImg.modelUsed,
        provider: nimImg.provider,
        mode: 'photo',
        width: nimImg.info.width,
        height: nimImg.info.height,
        mime: nimImg.info.mime,
        sizeBytes: nimImg.info.sizeBytes,
        attempts,
      };
    }

    const summary = attempts
      .map((a) => `${a.engine}: ${a.reason || 'falhou'}`)
      .join(' | ');
    throw new ImageGenerationError(
      `Nenhum motor de imagem fotográfica gerou uma imagem válida (${summary || 'sem provedores configurados'}).`,
      {
        mode: 'photo',
        attempts,
        suggestion:
          'Verifique sua NVIDIA_API_KEY (acesso aos modelos FLUX.2 Klein 4B / SDXL / SDXL Turbo). Se quiser um diagrama ou ilustração vetorial, chame gerar_imagem_chat com modo: "vetor". Não use comandos PowerShell/shell para baixar imagens externas no lugar desta ferramenta.',
      }
    );
  }

  // =========================================================================
  // MODO 2: VETOR / DIAGRAMA / ILUSTRAÇÃO SVG
  // Usa exclusivamente para gráficos vetoriais e informa o motor real.
  // =========================================================================
  let svgRaw = '';
  let engineLabel = '';
  let providerLabel = '';

  if (deps.hasGeminiApiKey()) {
    const t0 = Date.now();
    try {
      const out = await deps.generateVisualPromptAndSvgWithGemini(rawPrompt, 'svg_art', style);
      if (out) {
        svgRaw = out;
        engineLabel = 'Gemini Vetor (SVG)';
        providerLabel = 'gemini';
        attempts.push({ engine: engineLabel, provider: providerLabel, ok: true, latencyMs: Date.now() - t0 });
      }
    } catch (err) {
      attempts.push({
        engine: 'Gemini Vetor (SVG)',
        provider: 'gemini',
        ok: false,
        latencyMs: Date.now() - t0,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!svgRaw && deps.callNvidiaChat) {
    const t0 = Date.now();
    const requestedModel = params.model || 'nvidia/nemotron-3.5-lightning-30b-a3b';
    try {
      const resp = await deps.callNvidiaChat(
        String(params.nvidiaApiKey || '').trim(),
        requestedModel,
        [
          {
            role: 'system',
            content:
              `Output ONLY a complete, clean, valid standalone <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${targetW} ${targetH}" width="${targetW}" height="${targetH}">...</svg> vector illustration or diagram with clear geometry, balanced layout, readable labels when appropriate, gradients, and zero scripts or external links. No markdown, no explanations.`,
          },
          { role: 'user', content: `Subject: ${rawPrompt}${style ? ` (${style})` : ''}` },
        ],
        false,
        0.3,
        3600
      );
      const actualModel = String((resp._actualModel as string) || requestedModel);
      const actualProvider = String((resp._provider as string) || 'coarena_or_nvidia');
      const choices = resp.choices as Array<{ message?: { content?: string } }> | undefined;
      const content = String(choices?.[0]?.message?.content || '');
      const cleanedContent = deps.stripThinkTags ? deps.stripThinkTags(content) : content;
      if (cleanedContent.trim()) {
        svgRaw = cleanedContent;
        engineLabel = `${actualProvider === 'coarena' ? 'Coarena' : actualProvider === 'nvidia' ? 'NVIDIA' : 'LLM'} ${actualModel} (SVG)`;
        providerLabel = actualProvider;
        attempts.push({ engine: engineLabel, provider: providerLabel, ok: true, latencyMs: Date.now() - t0 });
      } else {
        attempts.push({
          engine: `${requestedModel} (SVG)`,
          provider: actualProvider,
          ok: false,
          latencyMs: Date.now() - t0,
          reason: 'Resposta vazia sem marcação SVG.',
        });
      }
    } catch (err) {
      attempts.push({
        engine: `${requestedModel} (SVG)`,
        provider: 'llm',
        ok: false,
        latencyMs: Date.now() - t0,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  let cleanSvg = '';
  try {
    cleanSvg = sanitizeSvgMarkup(svgRaw);
  } catch (err) {
    throw new ImageGenerationError(
      `Falha ao validar ilustração vetorial SVG: ${err instanceof Error ? err.message : String(err)}`,
      {
        mode: 'vector',
        attempts,
        suggestion:
          'Tente simplificar a descrição do diagrama/ilustração vetorial ou use modo: "foto" caso prefira imagem raster realista.',
      }
    );
  }

  try {
    const pngBuf = await rasterizeSvgToPngBuffer(cleanSvg, targetW, targetH);
    const info = validateRasterImageBuffer(pngBuf, { minBytes: 512 });
    const finalEngine = `${engineLabel} → PNG`;
    const attachment = await createImageChatAttachment({
      buffer: pngBuf,
      fileName: `${slug}.png`,
      mime: info.mime,
      summaryNote: `${finalEngine} · ${info.width}×${info.height}px · ${formatCompactSize(info.sizeBytes)}`,
    });
    return {
      attachment,
      engineUsed: finalEngine,
      provider: providerLabel,
      mode: 'vector',
      width: info.width,
      height: info.height,
      mime: info.mime,
      sizeBytes: info.sizeBytes,
      attempts,
    };
  } catch (err) {
    attempts.push({
      engine: 'ImageMagick SVG → PNG',
      provider: 'local_imagemagick',
      ok: false,
      latencyMs: 0,
      reason: err instanceof Error ? err.message : String(err),
    });
    const svgBuf = Buffer.from(cleanSvg, 'utf8');
    const stored = storeBufferInChatMedia({
      buffer: svgBuf,
      fileName: `${slug}.svg`,
      mime: 'image/svg+xml',
    });
    const finalEngine = `${engineLabel} (SVG direto)`;
    return {
      attachment: {
        id: `media-${crypto.randomBytes(5).toString('hex')}`,
        name: `${slug}.svg`,
        mime: 'image/svg+xml',
        size: stored.size,
        kind: 'image',
        mediaUrl: stored.mediaUrl,
        downloadUrl: stored.downloadUrl,
        summaryNote: `${finalEngine} · ${targetW}×${targetH}px · ${formatCompactSize(stored.size)}`,
      },
      engineUsed: finalEngine,
      provider: providerLabel,
      mode: 'vector',
      width: targetW,
      height: targetH,
      mime: 'image/svg+xml',
      sizeBytes: stored.size,
      attempts,
    };
  }
}

export async function generateChatAudio(
  deps: ServerMediaDeps,
  params: {
    text: string;
    voiceName?: string;
    style?: string;
    fileName?: string;
  }
): Promise<ChatAttachment> {
  const speechText = String(params.text || '').trim();
  if (!speechText) {
    throw new Error('Informe o texto para gerar o áudio.');
  }
  const wav = await deps.generateSpeechWavWithGemini(
    speechText,
    params.voiceName || 'Kore',
    params.style || 'Clear, natural, expressive Brazilian Portuguese assistant'
  );
  const buf = Buffer.from(wav.base64, 'base64');
  const safeName = params.fileName
    ? sanitizeStoredFileName(params.fileName)
    : `voz_${Date.now().toString(36)}.wav`;
  const stored = storeBufferInChatMedia({
    buffer: buf,
    fileName: safeName,
    mime: wav.mimeType || 'audio/wav',
  });
  return {
    id: `aud-${crypto.randomBytes(5).toString('hex')}`,
    name: safeName,
    mime: stored.mime,
    size: stored.size,
    kind: 'audio',
    mediaUrl: stored.mediaUrl,
    downloadUrl: stored.downloadUrl,
    extractedText: speechText,
    summaryNote: `Áudio Gemini TTS · ${formatCompactSize(stored.size)}`,
  };
}

export async function generateChatVideo(
  deps: ServerMediaDeps,
  params: {
    prompt: string;
    durationSeconds?: number;
    aspectRatio?: string;
    narrationText?: string;
    voiceName?: string;
    nvidiaApiKey?: string;
    model?: string;
  }
): Promise<{ attachment: ChatAttachment; engineUsed: string }> {
  const prompt = String(params.prompt || '').trim();
  if (!prompt) {
    throw new Error('Descreva o vídeo que deseja gerar.');
  }
  const durationSec = Math.max(3, Math.min(20, Number(params.durationSeconds || 5)));
  const aspect = String(params.aspectRatio || '16:9').trim();
  const dimsByAspect: Record<string, [number, number]> = {
    '16:9': [1280, 720],
    '9:16': [720, 1280],
    '1:1': [720, 720],
    '4:3': [960, 720],
  };
  const [outW, outH] = dimsByAspect[aspect] || [1280, 720];

  const { attachment: baseImg, engineUsed } = await generateChatImage(deps, {
    prompt,
    mode: 'photo',
    aspectRatio: aspect === '9:16' || aspect === '1:1' ? aspect : '16:9',
    nvidiaApiKey: params.nvidiaApiKey,
    model: params.model,
  });

  if (!baseImg.mediaUrl) {
    throw new Error('Falha ao criar imagem base do vídeo.');
  }
  const imgName = decodeURIComponent(path.basename(baseImg.mediaUrl.split('?')[0]));
  const srcImgPath = path.join(CHAT_MEDIA_DIR, imgName);
  if (!fs.existsSync(srcImgPath)) {
    throw new Error('Imagem base do vídeo não encontrada.');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-vid-'));
  const mp4Path = path.join(tmpDir, 'output.mp4');
  let wavPath = '';
  try {
    if (params.narrationText && params.narrationText.trim() && deps.hasGeminiApiKey()) {
      try {
        const tts = await deps.generateSpeechWavWithGemini(params.narrationText.trim(), params.voiceName || 'Kore');
        wavPath = path.join(tmpDir, 'voice.wav');
        fs.writeFileSync(wavPath, Buffer.from(tts.base64, 'base64'));
      } catch {
        wavPath = '';
      }
    }

    const totalFrames = Math.round(durationSec * 24);
    const filterGraph = [
      `scale=${outW * 2}:${outH * 2}:force_original_aspect_ratio=increase`,
      `crop=${outW * 2}:${outH * 2}`,
      `zoompan=z='min(zoom+0.0014,1.24)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${outW}x${outH}:fps=24`,
      `fade=t=in:st=0:d=0.4`,
      `fade=t=out:st=${Math.max(0.5, durationSec - 0.5)}:d=0.45`,
      'format=yuv420p',
    ].join(',');

    const ffArgs = ['-y', '-loop', '1', '-i', srcImgPath];
    if (wavPath) {
      ffArgs.push('-i', wavPath);
    }
    ffArgs.push(
      '-vf',
      filterGraph,
      '-t',
      String(durationSec),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p'
    );
    if (wavPath) {
      ffArgs.push('-c:a', 'aac', '-b:a', '128k', '-shortest');
    } else {
      ffArgs.push('-an');
    }
    ffArgs.push('-movflags', '+faststart', mp4Path);

    await execFileAsync('ffmpeg', ffArgs, { timeout: 60000 });
    if (!fs.existsSync(mp4Path)) {
      throw new Error('ffmpeg não gerou o vídeo MP4.');
    }

    const vidBuf = fs.readFileSync(mp4Path);
    const slug = prompt
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 28) || 'video';
    const fileName = `${slug}.mp4`;
    const stored = storeBufferInChatMedia({
      buffer: vidBuf,
      fileName,
      mime: 'video/mp4',
    });

    return {
      attachment: {
        id: `vid-${crypto.randomBytes(5).toString('hex')}`,
        name: fileName,
        mime: 'video/mp4',
        size: stored.size,
        kind: 'video',
        mediaUrl: stored.mediaUrl,
        downloadUrl: stored.downloadUrl,
        ...(baseImg.previewDataUrl ? { previewDataUrl: baseImg.previewDataUrl } : {}),
        summaryNote: `Vídeo MP4 · ${durationSec}s · ${outW}×${outH} · ${formatCompactSize(stored.size)}`,
      },
      engineUsed: `${engineUsed} + FFmpeg MP4`,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export async function attachAnyFileForChat(
  deps: Pick<ServerMediaDeps, 'callHostEndpoint'>,
  params: {
    fileName?: string;
    filePath?: string;
    contentText?: string;
    contentBase64?: string;
    mime?: string;
    hostUrl?: string;
    hostToken?: string;
  }
): Promise<ChatAttachment> {
  let resolvedName = String(params.fileName || '').trim();
  let buffer: Buffer | null = null;

  if (params.filePath && params.filePath.trim()) {
    const rawPath = params.filePath.trim();
    if (!resolvedName) {
      resolvedName = path.basename(rawPath) || 'arquivo.bin';
    }

    // 1. Try reading from Termux host first if hostUrl is available
    if (params.hostUrl && deps.callHostEndpoint) {
      const pyScript = [
        'import base64,json,os',
        `p = os.path.expanduser(${JSON.stringify(rawPath)})`,
        'if not os.path.isfile(p):',
        '  print(json.dumps({"ok": False, "error": f"Arquivo não encontrado: {p}"}))',
        '  raise SystemExit(0)',
        'sz = os.path.getsize(p)',
        `if sz > ${MAX_MEDIA_BYTES}:`,
        '  print(json.dumps({"ok": False, "error": f"Arquivo maior que 24 MB ({sz} bytes)"}))',
        '  raise SystemExit(0)',
        'with open(p, "rb") as f:',
        '  b64 = base64.b64encode(f.read()).decode("ascii")',
        'print(json.dumps({"ok": True, "name": os.path.basename(p), "b64": b64}))',
      ].join('\n');
      const b64Py = Buffer.from(pyScript, 'utf8').toString('base64');
      try {
        const res = await deps.callHostEndpoint(
          params.hostUrl,
          params.hostToken || '',
          '/executar',
          'POST',
          { comando: `python3 -c 'import base64;exec(base64.b64decode("${b64Py}").decode())'` },
          45000
        );
        const out = String(res.data?.saida || '').trim();
        const jsonLine = out.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
        if (jsonLine) {
          const parsed = JSON.parse(jsonLine) as { ok?: boolean; name?: string; b64?: string; error?: string };
          if (parsed.ok && parsed.b64) {
            buffer = Buffer.from(parsed.b64, 'base64');
            if (parsed.name && !params.fileName) resolvedName = parsed.name;
          } else if (parsed.error && !fs.existsSync(rawPath)) {
            throw new Error(parsed.error);
          }
        }
      } catch (err) {
        if (!fs.existsSync(rawPath)) {
          throw err instanceof Error ? err : new Error(String(err));
        }
      }
    }

    // 2. Fallback: read local server workspace/tmp file if explicitly accessible
    if (!buffer) {
      const candidate = path.resolve(rawPath);
      const allowedRoots = [process.cwd(), os.tmpdir(), CHAT_MEDIA_DIR];
      const isAllowed = allowedRoots.some((root) => candidate.startsWith(path.resolve(root)));
      if (!isAllowed || !fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
        throw new Error(`Arquivo "${rawPath}" não encontrado ou inacessível.`);
      }
      buffer = fs.readFileSync(candidate);
    }
  } else if (params.contentBase64) {
    const cleanB64 = String(params.contentBase64).replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
    buffer = Buffer.from(cleanB64, 'base64');
  } else if (typeof params.contentText === 'string') {
    buffer = Buffer.from(params.contentText, 'utf8');
    if (!resolvedName) resolvedName = 'documento.txt';
  }

  if (!buffer) {
    throw new Error('Informe caminho_arquivo ou conteudo_texto/conteudo_base64 para enviar o arquivo.');
  }
  if (!resolvedName) {
    resolvedName = 'arquivo.bin';
  }

  const mime = inferMimeFromFileName(resolvedName, params.mime);
  const kind = classifyAttachmentKind(resolvedName, mime);
  const stored = storeBufferInChatMedia({ buffer, fileName: resolvedName, mime });

  let previewDataUrl: string | undefined;
  if (kind === 'image') {
    previewDataUrl = await createCompactImageThumbnailDataUrl(buffer, stored.mime);
  }
  let extractedText: string | undefined;
  if (kind === 'text') {
    extractedText = sanitizeUtf16ForJson(safeSlice(buffer.toString('utf8'), 0, 12000));
  }

  return {
    id: `file-${crypto.randomBytes(5).toString('hex')}`,
    name: path.basename(resolvedName),
    mime: stored.mime,
    size: stored.size,
    kind,
    mediaUrl: stored.mediaUrl,
    downloadUrl: stored.downloadUrl,
    ...(previewDataUrl ? { previewDataUrl } : {}),
    ...(extractedText ? { extractedText } : {}),
    summaryNote: `${kind.toUpperCase()} · ${formatCompactSize(stored.size)}`,
  };
}

export function registerChatMediaRoutes(app: Express): void {
  app.get('/api/chat-media/:fileId', (req: Request, res: Response) => {
    const rawId = decodeURIComponent(String(req.params.fileId || '')).trim();
    if (!rawId || rawId.includes('..') || rawId.includes('/') || rawId.includes('\\') || !/^[a-zA-Z0-9._-]+$/.test(rawId)) {
      res.status(400).json({ error: 'ID de mídia inválido.' });
      return;
    }
    const targetPath = path.join(CHAT_MEDIA_DIR, rawId);
    if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
      res.status(404).json({ error: 'Arquivo não encontrado ou expirado.' });
      return;
    }
    const mime = inferMimeFromFileName(rawId);
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (req.query.download === '1') {
      const displayName = rawId.replace(/^[a-z0-9]+-[a-f0-9]+-/, '') || rawId;
      res.setHeader('Content-Disposition', `attachment; filename="${displayName}"`);
    }
    res.sendFile(targetPath);
  });
}
