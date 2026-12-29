import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AttachmentKind, ChatAttachment } from './src/types/a30.ts';
import { safeSlice, sanitizeUtf16ForJson } from './src/lib/skillHelpers.ts';
import { findPreviousAssistantImage, requestsInspectionOfPreviousImage } from './server/modules/priorImageContext.ts';

export type CallNvidiaFn = (
  apiKey: string,
  model: string,
  messages: Array<Record<string, unknown>>,
  withTools: boolean,
  temperature?: number,
  maxTokens?: number,
  customTools?: Array<Record<string, unknown>>
) => Promise<Record<string, unknown>>;

export type StripThinkTagsFn = (text: string) => string;

export interface IncomingAttachmentInput {
  id?: string;
  name?: string;
  mime?: string;
  size?: number;
  kind?: AttachmentKind;
  mediaUrl?: string;
  downloadUrl?: string;
  previewDataUrl?: string;
  fullDataUrl?: string;
  extractedText?: string;
  summaryNote?: string;
}

export interface IncomingChatMessage {
  role: string;
  content: string;
  attachments?: IncomingAttachmentInput[];
}

const MAX_RAW_ATTACHMENT_BYTES = 18 * 1024 * 1024;
const VISION_CACHE_MAX = 80;
const visionAnalysisCache = new Map<string, string>();

const SAFE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.jsonl', '.ndjson',
  '.log', '.py', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.html', '.htm', '.css', '.scss', '.less', '.sh', '.bash', '.zsh',
  '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf', '.env', '.sql',
  '.xml', '.svg', '.java', '.kt', '.go', '.rs', '.c', '.cpp', '.cc', '.h', '.hpp',
  '.php', '.rb', '.r', '.swift', '.dart', '.lua', '.makefile', '.dockerfile',
]);

export function extractPlainMessageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (!part || typeof part !== 'object') return '';
        const p = part as { type?: string; text?: string };
        return p.type === 'text' && typeof p.text === 'string' ? p.text : '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

export function isVisionCapableModel(model: string): boolean {
  return /(-vl-|vision|neva|llava|pixtral|qwen.*vl|gemini)/i.test(String(model || ''));
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeSafeFileName(raw: string): string {
  const base = path.basename(String(raw || 'arquivo').replace(/\0/g, '').trim());
  const clean = sanitizeUtf16ForJson(base).replace(/[\r\n\t]+/g, '_').slice(0, 160);
  return clean || 'arquivo';
}

function stripDataUrlPrefix(rawBase64: string): { detectedMime: string; pureBase64: string } {
  const s = String(rawBase64 || '').trim();
  const match = s.match(/^data:([^;,]+);base64,(.+)$/is);
  if (match) {
    return {
      detectedMime: match[1].toLowerCase().trim(),
      pureBase64: match[2].replace(/\s+/g, ''),
    };
  }
  return {
    detectedMime: '',
    pureBase64: s.replace(/\s+/g, ''),
  };
}

function detectAttachmentKind(name: string, mime: string, bufHead: Buffer): AttachmentKind {
  const ext = path.extname(name).toLowerCase();
  const m = mime.toLowerCase();
  if (ext === '.svg' || m === 'image/svg+xml') return 'text';
  if (m.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.heic'].includes(ext)) {
    return 'image';
  }
  if (m === 'application/pdf' || ext === '.pdf' || bufHead.slice(0, 5).toString('latin1') === '%PDF-') {
    return 'pdf';
  }
  if (
    ['.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp'].includes(ext) ||
    m.includes('wordprocessingml') ||
    m.includes('spreadsheetml') ||
    m.includes('presentationml') ||
    m.includes('opendocument')
  ) {
    return 'office';
  }
  if (
    ['.zip', '.jar', '.apk', '.whl', '.ipa'].includes(ext) ||
    m === 'application/zip' ||
    m === 'application/x-zip-compressed'
  ) {
    return 'archive';
  }
  if (
    m.startsWith('video/') ||
    ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v', '.3gp'].includes(ext)
  ) {
    return 'video';
  }
  if (
    m.startsWith('audio/') ||
    ['.mp3', '.wav', '.ogg', '.opus', '.m4a', '.aac', '.flac'].includes(ext)
  ) {
    return 'audio';
  }
  if (
    m.startsWith('text/') ||
    m.includes('json') ||
    m.includes('xml') ||
    m.includes('javascript') ||
    m.includes('typescript') ||
    m.includes('yaml') ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    return 'text';
  }
  // Heuristic: if first 2KB is mostly valid UTF-8 printable text with no null bytes, treat as text!
  const sample = bufHead.slice(0, 2048);
  if (sample.length > 0 && !sample.includes(0)) {
    const decoded = sample.toString('utf8');
    let ctrl = 0;
    for (let i = 0; i < decoded.length; i++) {
      const c = decoded.charCodeAt(i);
      if (c < 32 && c !== 9 && c !== 10 && c !== 13) ctrl++;
    }
    if (ctrl / Math.max(1, decoded.length) < 0.04) {
      return 'text';
    }
  }
  return 'binary';
}

const PYTHON_UNIVERSAL_EXTRACTOR = String.raw`
import hashlib
import io
import json
import os
import re
import sqlite3
import sys
import xml.etree.ElementTree as ET
import zipfile
import zlib

file_path = sys.argv[1]
mime = (sys.argv[2] or "").lower()
orig_name = sys.argv[3] or os.path.basename(file_path)
ext = os.path.splitext(orig_name.lower())[1]

with open(file_path, "rb") as f:
    raw = f.read()

size = len(raw)
sha256_short = hashlib.sha256(raw).hexdigest()[:16]

def clean_txt(t, limit=46000):
    if not t:
        return ""
    t = t.replace("\r\n", "\n").replace("\r", "\n")
    t = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", t)
    t = re.sub(r"\n{4,}", "\n\n\n", t)
    if len(t) > limit:
        return t[:limit] + f"\n\n[... conteúdo truncado em {limit} caracteres de {len(t)} totais ...]"
    return t.strip()

def extract_pdf(data):
    note = ""
    # 1. Try installed libraries first (pypdf, PyPDF2, fitz)
    for mod in ("pypdf", "PyPDF2"):
        try:
            lib = __import__(mod)
            reader = lib.PdfReader(io.BytesIO(data))
            pages = len(reader.pages)
            chunks = []
            for idx, page in enumerate(reader.pages[:35]):
                txt = (page.extract_text() or "").strip()
                if txt:
                    chunks.append(f"--- Página {idx + 1} ---\n{txt}")
            full = "\n\n".join(chunks).strip()
            if full:
                return clean_txt(full), f"PDF · {pages} página(s)"
        except Exception:
            pass
    try:
        import fitz
        doc = fitz.open(stream=data, filetype="pdf")
        pages = doc.page_count
        chunks = []
        for idx in range(min(pages, 35)):
            txt = (doc[idx].get_text() or "").strip()
            if txt:
                chunks.append(f"--- Página {idx + 1} ---\n{txt}")
        full = "\n\n".join(chunks).strip()
        if full:
            return clean_txt(full), f"PDF · {pages} página(s)"
    except Exception:
        pass

    # 2. Pure-stdlib PDF stream parser (FlateDecode + BT/ET Tj/TJ)
    page_count = len(re.findall(rb"/Type\s*/Page\b", data))
    uris = sorted({m.decode("latin-1", "ignore") for m in re.findall(rb"/URI\s*\(([^)]{4,300})\)", data)})[:20]
    extracted_parts = []
    for sm in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", data, re.S):
        chunk = sm.group(1)
        candidates = []
        try:
            candidates.append(zlib.decompress(chunk))
        except Exception:
            candidates.append(chunk)
        for dec in candidates:
            # Parse PDF literal strings inside (...) before Tj / ' / " or inside [...] TJ
            for bt_m in re.finditer(rb"BT(.*?)ET", dec, re.S):
                block = bt_m.group(1)
                line_strs = []
                for tm in re.finditer(rb"\((?:\\.|[^\\()])*\)", block):
                    raw_s = tm.group(0)[1:-1]
                    raw_s = raw_s.replace(rb"\\n", b"\n").replace(rb"\\r", b"\r").replace(rb"\\t", b"\t")
                    raw_s = raw_s.replace(rb"\(", b"(").replace(rb"\)", b")").replace(rb"\\", b"\\")
                    if raw_s.startswith(b"\xfe\xff"):
                        s_dec = raw_s[2:].decode("utf-16-be", "ignore")
                    else:
                        s_dec = raw_s.decode("latin-1", "ignore")
                    s_dec = re.sub(r"[\x00-\x08\x0b-\x1f]", "", s_dec)
                    if s_dec.strip():
                        line_strs.append(s_dec)
                if line_strs:
                    extracted_parts.append(" ".join(line_strs))
    full_text = "\n".join(extracted_parts).strip()
    if len(full_text) < 40:
        # Fallback: readable UTF-8/ASCII runs excluding PDF dictionary syntax
        ascii_runs = re.findall(rb"[A-Za-z0-9\xc0-\xff][A-Za-z0-9\xc0-\xff .,;:!?()/%$R+-]{8,}", data)
        filtered = [r.decode("latin-1", "ignore") for r in ascii_runs[:120] if not r.startswith((b"endobj", b"FlateDecode", b"FontDescriptor", b"MediaBox"))]
        if filtered:
            full_text = (full_text + "\n" + "\n".join(filtered)).strip()
    if uris:
        full_text = (full_text + "\n\nLinks encontrados no PDF:\n" + "\n".join(uris)).strip()
    if len(full_text) < 25:
        full_text = "[PDF sem camada de texto selecionável (provavelmente escaneado/imagem). Envie um print da página ou imagem se quiser OCR visual completo.]"
    note = f"PDF · ~{max(1, page_count)} página(s)" if page_count else "PDF"
    return clean_txt(full_text), note

def xml_text(xml_bytes):
    root = ET.fromstring(xml_bytes)
    parts = []
    for elem in root.iter():
        if elem.text and elem.text.strip():
            parts.append(elem.text.strip())
    return " ".join(parts)

def extract_office(data, extension):
    zf = zipfile.ZipFile(io.BytesIO(data))
    names = zf.namelist()
    if extension == ".docx" or "word/document.xml" in names:
        out = []
        for target in sorted(n for n in names if re.match(r"word/(document|header\d*|footer\d*)\.xml$", n)):
            root = ET.fromstring(zf.read(target))
            paras = []
            for p in root.iter():
                if p.tag.endswith("}p"):
                    txt = "".join(t.text or "" for t in p.iter() if t.tag.endswith("}t"))
                    if txt.strip():
                        paras.append(txt.strip())
            if paras:
                out.append("\n".join(paras))
        return clean_txt("\n\n".join(out)), f"DOCX · {len(names)} partes internas"

    if extension == ".xlsx" or any(n.startswith("xl/worksheets/") for n in names):
        shared = []
        if "xl/sharedStrings.xml" in names:
            sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sroot:
                shared.append("".join(t.text or "" for t in si.iter() if t.tag.endswith("}t")))
        sheets = sorted(n for n in names if re.match(r"xl/worksheets/sheet\d+\.xml$", n))
        out = []
        for s_idx, sname in enumerate(sheets[:10]):
            root = ET.fromstring(zf.read(sname))
            rows_txt = [f"=== Planilha {s_idx + 1} ({os.path.basename(sname)}) ==="]
            row_count = 0
            for row in root.iter():
                if not row.tag.endswith("}row"):
                    continue
                vals = []
                for c in row:
                    if not c.tag.endswith("}c"):
                        continue
                    ctype = c.attrib.get("t", "")
                    val_text = ""
                    for child in c:
                        if child.tag.endswith("}v") and child.text is not None:
                            if ctype == "s":
                                try:
                                    val_text = shared[int(child.text)]
                                except Exception:
                                    val_text = child.text
                            else:
                                val_text = child.text
                        elif child.tag.endswith("}is"):
                            val_text = "".join(t.text or "" for t in child.iter() if t.tag.endswith("}t"))
                    vals.append(val_text.strip())
                if any(vals):
                    rows_txt.append(" | ".join(vals))
                    row_count += 1
                    if row_count >= 250:
                        rows_txt.append("[... linhas adicionais omitidas ...]")
                        break
            out.append("\n".join(rows_txt))
        return clean_txt("\n\n".join(out)), f"XLSX · {len(sheets)} aba(s)"

    if extension == ".pptx" or any(n.startswith("ppt/slides/") for n in names):
        slides = sorted(
            (n for n in names if re.match(r"ppt/slides/slide\d+\.xml$", n)),
            key=lambda x: int(re.search(r"slide(\d+)\.xml$", x).group(1))
        )
        out = []
        for sname in slides[:40]:
            snum = re.search(r"slide(\d+)\.xml$", sname).group(1)
            root = ET.fromstring(zf.read(sname))
            paras = []
            for p in root.iter():
                if p.tag.endswith("}p"):
                    txt = "".join(t.text or "" for t in p.iter() if t.tag.endswith("}t"))
                    if txt.strip():
                        paras.append(txt.strip())
            if paras:
                out.append(f"--- Slide {snum} ---\n" + "\n".join(paras))
        return clean_txt("\n\n".join(out)), f"PPTX · {len(slides)} slide(s)"

    if "content.xml" in names:
        txt = xml_text(zf.read("content.xml"))
        return clean_txt(txt), f"OpenDocument ({extension or 'ODF'})"

    return extract_zip(data)

def extract_zip(data):
    zf = zipfile.ZipFile(io.BytesIO(data))
    infos = zf.infolist()
    listing = []
    preview_blocks = []
    for info in infos[:160]:
        kind = "DIR" if info.is_dir() else f"{info.file_size} B"
        listing.append(f"- {info.filename} ({kind})")
        if not info.is_dir() and len(preview_blocks) < 5 and info.file_size <= 28000:
            low = info.filename.lower()
            if low.endswith((".txt", ".md", ".json", ".py", ".ts", ".js", ".html", ".css", ".xml", ".yml", ".yaml", ".csv", ".ini", ".cfg", ".sh", ".env", "readme")):
                try:
                    raw_entry = zf.read(info.filename).decode("utf-8", "replace")
                    preview_blocks.append(f"--- Conteúdo interno: {info.filename} ---\n{raw_entry[:4500]}")
                except Exception:
                    pass
    body = f"Arquivo compactado com {len(infos)} entrada(s):\n" + "\n".join(listing)
    if len(infos) > 160:
        body += f"\n[... +{len(infos) - 160} entradas ...]"
    if preview_blocks:
        body += "\n\n" + "\n\n".join(preview_blocks)
    return clean_txt(body), f"Arquivo compactado · {len(infos)} itens"

def extract_sqlite(path):
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    cur = conn.cursor()
    cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    tables = [r[0] for r in cur.fetchall()]
    out = [f"Banco SQLite com {len(tables)} tabela(s): {', '.join(tables)}"]
    for t in tables[:12]:
        safe_t = '"' + t.replace('"', '""') + '"'
        cur.execute(f"PRAGMA table_info({safe_t})")
        cols = [f"{r[1]} ({r[2] or 'ANY'})" for r in cur.fetchall()]
        cur.execute(f"SELECT COUNT(*) FROM {safe_t}")
        cnt = cur.fetchone()[0]
        cur.execute(f"SELECT * FROM {safe_t} LIMIT 5")
        rows = cur.fetchall()
        out.append(f"\nTabela {t} ({cnt} registros) | Colunas: {', '.join(cols)}")
        for row in rows:
            out.append("  Row: " + json.dumps([str(v)[:120] if v is not None else None for v in row], ensure_ascii=False))
    conn.close()
    return clean_txt("\n".join(out)), f"SQLite · {len(tables)} tabela(s)"

def extract_binary(data):
    head = data[:16]
    magic = "Binário genérico"
    if head.startswith(b"\x7fELF"):
        magic = "Executável/Biblioteca ELF Linux/Android"
    elif head.startswith(b"MZ"):
        magic = "Executável/DLL Windows PE (MZ)"
    elif head.startswith(b"\x1f\x8b"):
        magic = "Arquivo GZIP comprimido"
    elif head.startswith(b"OggS"):
        magic = "Áudio OGG"
    elif head.startswith(b"RIFF") and data[8:12] == b"WAVE":
        magic = "Áudio WAV"
    elif head.startswith((b"ID3", b"\xff\xfb", b"\xff\xf3")):
        magic = "Áudio MP3"
    elif b"ftyp" in data[:24]:
        magic = "Mídia MP4/M4A"

    strings = re.findall(rb"[A-Za-z0-9_./:@=#+-][A-Za-z0-9 _.,;:/@=#+\-()]{5,120}", data[:2_000_000])
    uniq = []
    seen = set()
    for s in strings:
        st = s.decode("utf-8", "ignore").strip()
        if len(st) >= 6 and st not in seen:
            seen.add(st)
            uniq.append(st)
        if len(uniq) >= 90:
            break
    body = (
        f"Tipo detectado: {magic}\n"
        f"Tamanho: {size} bytes | SHA-256: {sha256_short}\n"
        f"Strings legíveis extraídas ({len(uniq)}):\n" + ("\n".join(uniq) if uniq else "(nenhuma string legível significativa)")
    )
    return clean_txt(body, 14000), magic

result = {"ok": True, "extractedText": "", "summaryNote": ""}
try:
    if raw.startswith(b"SQLite format 3\x00") or ext in (".db", ".sqlite", ".sqlite3"):
        txt, note = extract_sqlite(file_path)
        result["extractedText"] = txt
        result["summaryNote"] = note
    elif ext == ".pdf" or mime == "application/pdf" or raw.startswith(b"%PDF-"):
        txt, note = extract_pdf(raw)
        result["extractedText"] = txt
        result["summaryNote"] = note
    elif ext in (".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp") or any(x in mime for x in ("wordprocessingml", "spreadsheetml", "presentationml", "opendocument")):
        txt, note = extract_office(raw, ext)
        result["extractedText"] = txt
        result["summaryNote"] = note
    elif ext in (".zip", ".jar", ".apk", ".whl") or raw.startswith(b"PK\x03\x04"):
        txt, note = extract_zip(raw)
        result["extractedText"] = txt
        result["summaryNote"] = note
    else:
        txt, note = extract_binary(raw)
        result["extractedText"] = txt
        result["summaryNote"] = note
except Exception as exc:
    txt, note = extract_binary(raw)
    result["extractedText"] = f"[Aviso na extração estruturada: {exc}]\n\n{txt}"
    result["summaryNote"] = note or "Arquivo binário"

print(json.dumps(result, ensure_ascii=False))
`;

export async function parseUploadedAttachment(params: {
  name: string;
  mime?: string;
  size?: number;
  base64: string;
  hostUrl?: string;
  hostToken?: string;
  callHostEndpoint?: (
    hostUrl: string,
    hostToken: string,
    endpoint: string,
    method: 'GET' | 'POST',
    body?: unknown,
    timeoutMs?: number
  ) => Promise<{ ok: boolean; data: Record<string, unknown> }>;
  storeMediaBuffer?: (opts: {
    buffer: Buffer;
    fileName: string;
    mime: string;
  }) => { mediaUrl: string; downloadUrl: string };
  transcribeAudioWithGemini?: (base64: string, mimeType: string) => Promise<string>;
  analyzeMediaWithGemini?: (
    base64: string,
    mimeType: string,
    kind: 'image' | 'video' | 'document',
    caption?: string,
    fileName?: string
  ) => Promise<string>;
}): Promise<ChatAttachment> {
  const safeName = sanitizeSafeFileName(params.name);
  const { detectedMime, pureBase64 } = stripDataUrlPrefix(params.base64);
  const cleanB64 = pureBase64.replace(/[^A-Za-z0-9+/=]/g, '');
  if (!cleanB64) {
    throw new Error('Conteúdo do arquivo vazio ou inválido.');
  }

  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length > MAX_RAW_ATTACHMENT_BYTES) {
    throw new Error(`Arquivo "${safeName}" excede o limite de 18 MB por anexo.`);
  }

  const mime = (params.mime || detectedMime || 'application/octet-stream').toLowerCase().trim();
  const kind = detectAttachmentKind(safeName, mime, buffer.slice(0, 4096));
  const actualSize = Number(params.size || buffer.length);
  const id = `att-${crypto.randomBytes(5).toString('hex')}`;

  if (kind === 'image') {
    const safeImageMime = SAFE_IMAGE_MIMES.has(mime)
      ? (mime === 'image/jpg' ? 'image/jpeg' : mime)
      : 'image/png';
    const dataUrl = `data:${safeImageMime};base64,${buffer.toString('base64')}`;
    return {
      id,
      name: safeName,
      mime: safeImageMime,
      size: actualSize,
      kind: 'image',
      fullDataUrl: dataUrl,
      previewDataUrl: dataUrl,
      summaryNote: `Imagem · ${formatBytesCompact(actualSize)}`,
    };
  }

  if (kind === 'text') {
    let text = buffer.toString('utf8');
    if (text.includes('\uFFFD')) {
      text = buffer.toString('latin1');
    }
    const lineCount = text.split(/\r?\n/).length;
    const ext = path.extname(safeName).toLowerCase();
    const trimmed = sanitizeUtf16ForJson(text.slice(0, 46000));
    const truncatedNotice =
      text.length > 46000
        ? `\n\n[... arquivo truncado em 46.000 de ${text.length} caracteres ...]`
        : '';
    return {
      id,
      name: safeName,
      mime,
      size: actualSize,
      kind: 'text',
      extractedText: trimmed + truncatedNotice,
      summaryNote: `${ext ? ext.slice(1).toUpperCase() : 'Texto'} · ${lineCount} linha(s)`,
    };
  }

  if (kind === 'video') {
    const stored = params.storeMediaBuffer?.({
      buffer,
      fileName: safeName,
      mime: mime.startsWith('video/') ? mime : 'video/mp4',
    });
    let summary = '';
    if (params.analyzeMediaWithGemini && buffer.length <= 12 * 1024 * 1024) {
      try {
        summary = await params.analyzeMediaWithGemini(
          buffer.toString('base64'),
          mime.startsWith('video/') ? mime : 'video/mp4',
          'video',
          undefined,
          safeName
        );
      } catch {
        // ignore if Gemini quota/unavailable
      }
    }
    return {
      id,
      name: safeName,
      mime: mime.startsWith('video/') ? mime : 'video/mp4',
      size: actualSize,
      kind: 'video',
      ...(stored ? { mediaUrl: stored.mediaUrl, downloadUrl: stored.downloadUrl } : {}),
      extractedText: summary
        ? `[Análise do Vídeo]\n${sanitizeUtf16ForJson(summary)}`
        : `Vídeo anexado (${safeName} · ${formatBytesCompact(actualSize)}).`,
      summaryNote: `Vídeo · ${formatBytesCompact(actualSize)}`,
    };
  }

  if (kind === 'audio') {
    const stored = params.storeMediaBuffer?.({
      buffer,
      fileName: safeName,
      mime: mime.startsWith('audio/') ? mime : 'audio/ogg',
    });
    let transcript = '';
    if (params.transcribeAudioWithGemini && buffer.length <= 10 * 1024 * 1024) {
      try {
        transcript = await params.transcribeAudioWithGemini(
          buffer.toString('base64'),
          mime.startsWith('audio/') ? mime : 'audio/ogg'
        );
      } catch {
        // fallback to host whisper below
      }
    }
    if (!transcript && params.hostUrl && params.callHostEndpoint) {
      try {
        const pyAudio = [
          'import base64,json,shutil,subprocess,tempfile',
          'from pathlib import Path',
          `raw = base64.b64decode("${cleanB64.slice(0, 12_000_000)}")`,
          'with tempfile.TemporaryDirectory() as td:',
          '  src = Path(td) / "clip.audio"',
          '  src.write_bytes(raw)',
          '  wav = Path(td) / "clip.wav"',
          '  target = src',
          '  if shutil.which("ffmpeg"):',
          '    subprocess.run(["ffmpeg","-y","-i",str(src),"-ar","16000","-ac","1",str(wav)],capture_output=True)',
          '    if wav.exists(): target = wav',
          '  try:',
          '    from faster_whisper import WhisperModel',
          '    m = WhisperModel("tiny", device="cpu", compute_type="int8")',
          '    segs, _ = m.transcribe(str(target), language="pt")',
          '    print(json.dumps({"ok": True, "transcript": " ".join(s.text.strip() for s in segs).strip()}))',
          '    raise SystemExit(0)',
          '  except Exception: pass',
          '  print(json.dumps({"ok": False}))',
        ].join('\n');
        const b64Py = Buffer.from(pyAudio, 'utf8').toString('base64');
        const hostRes = await params.callHostEndpoint(
          params.hostUrl,
          params.hostToken || '',
          '/executar',
          'POST',
          { comando: `python3 -c 'import base64;exec(base64.b64decode("${b64Py}").decode())'` },
          60000
        );
        const out = String(hostRes.data?.saida || '').trim();
        const lastJson = out.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
        if (lastJson) {
          const parsed = JSON.parse(lastJson) as { ok?: boolean; transcript?: string };
          if (parsed.ok && parsed.transcript) {
            transcript = parsed.transcript;
          }
        }
      } catch {
        // fallback to metadata inspection below
      }
    }
    if (transcript) {
      return {
        id,
        name: safeName,
        mime,
        size: actualSize,
        kind: 'audio',
        ...(stored ? { mediaUrl: stored.mediaUrl, downloadUrl: stored.downloadUrl } : {}),
        extractedText: `[Transcrição de Áudio]\n${transcript}`,
        summaryNote: `Áudio transcrito · ${formatBytesCompact(actualSize)}`,
      };
    }
    return {
      id,
      name: safeName,
      mime,
      size: actualSize,
      kind: 'audio',
      ...(stored ? { mediaUrl: stored.mediaUrl, downloadUrl: stored.downloadUrl } : {}),
      extractedText: `Áudio recebido (${safeName} · ${formatBytesCompact(actualSize)}).`,
      summaryNote: `Áudio · ${formatBytesCompact(actualSize)}`,
    };
  }

  const storedOther = params.storeMediaBuffer?.({
    buffer,
    fileName: safeName,
    mime,
  });

  // Write bytes safely to temp file with random filename for Python extraction
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a30-att-'));
  const tmpFile = path.join(tmpDir, `${crypto.randomBytes(6).toString('hex')}.bin`);
  try {
    fs.writeFileSync(tmpFile, buffer, { mode: 0o600 });
    const rawJson = execFileSync(
      'python3',
      ['-c', PYTHON_UNIVERSAL_EXTRACTOR, tmpFile, mime, safeName],
      { encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024 }
    );
    const parsed = JSON.parse(rawJson.trim()) as {
      extractedText?: string;
      summaryNote?: string;
    };
    return {
      id,
      name: safeName,
      mime,
      size: actualSize,
      kind,
      ...(storedOther ? { mediaUrl: storedOther.mediaUrl, downloadUrl: storedOther.downloadUrl } : {}),
      extractedText: sanitizeUtf16ForJson(String(parsed.extractedText || '')),
      summaryNote: String(parsed.summaryNote || `${formatBytesCompact(actualSize)}`),
    };
  } catch (err) {
    return {
      id,
      name: safeName,
      mime,
      size: actualSize,
      kind,
      ...(storedOther ? { mediaUrl: storedOther.mediaUrl, downloadUrl: storedOther.downloadUrl } : {}),
      extractedText: `Arquivo recebido (${safeName}, ${mime}, ${formatBytesCompact(actualSize)}). Não foi possível extrair texto automático (${err instanceof Error ? err.message : 'erro'}).`,
      summaryNote: formatBytesCompact(actualSize),
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

export async function analyzeImageWithVisionCascade(params: {
  nvidiaApiKey: string;
  dataUrl: string;
  fileName?: string;
  userQuestion?: string;
  callNvidiaChat: CallNvidiaFn;
  stripThinkTags: StripThinkTagsFn;
  analyzeWithGemini?: (dataUrl: string, fileName?: string, userQuestion?: string) => Promise<string>;
}): Promise<string> {
  const {
    nvidiaApiKey,
    dataUrl,
    fileName,
    userQuestion,
    callNvidiaChat,
    stripThinkTags,
    analyzeWithGemini,
  } = params;
  if (!dataUrl.startsWith('data:image/')) {
    return '[Imagem em formato não suportado para leitura visual]';
  }

  const focus = safeSlice(String(userQuestion || '').trim(), 0, 260);
  const cacheKey = crypto
    .createHash('sha256')
    .update(`${dataUrl.slice(0, 16000)}|${dataUrl.length}|${focus}`)
    .digest('hex');

  const cached = visionAnalysisCache.get(cacheKey);
  if (cached) return cached;

  if (analyzeWithGemini) {
    try {
      const geminiReading = await analyzeWithGemini(dataUrl, fileName, userQuestion);
      if (geminiReading.trim()) {
        if (visionAnalysisCache.size >= VISION_CACHE_MAX) {
          const oldest = visionAnalysisCache.keys().next().value;
          if (oldest) visionAnalysisCache.delete(oldest);
        }
        visionAnalysisCache.set(cacheKey, geminiReading.trim());
        return geminiReading.trim();
      }
    } catch {
      // fallback to NVIDIA vision models below
    }
  }

  const visionModels = [
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'meta/llama-3.2-90b-vision-instruct',
    'nvidia/neva-22b',
  ];

  const promptText = [
    `Analise cuidadosamente esta imagem${fileName ? ` ("${fileName}")` : ''} enviada pelo usuário.`,
    focus ? `Pergunta/objetivo do usuário sobre esta imagem: "${focus}"` : '',
    'Forneça uma leitura visual completa e fiel em Português (BR):',
    '1. O que aparece na imagem (tipo de tela, cena, app, documento, gráfico, erro ou foto).',
    '2. TRANSCRIÇÃO EXATA (OCR) de todos os textos, códigos de erro, logs, comandos, URLs, botões, valores, datas e tabelas visíveis.',
    '3. Detalhes visuais relevantes e resposta direta para ajudar na pergunta do usuário.',
  ]
    .filter(Boolean)
    .join('\n');

  const visionMessages: Array<Record<string, unknown>> = [
    {
      role: 'user',
      content: [
        { type: 'text', text: promptText },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    },
  ];

  let lastErr = '';
  for (const vModel of visionModels) {
    try {
      const resp = await callNvidiaChat(nvidiaApiKey, vModel, visionMessages, false, 0.15, 1400);
      const choices = resp.choices as Array<{ message?: { content?: string } }> | undefined;
      const content = stripThinkTags(String(choices?.[0]?.message?.content || '')).trim();
      if (content) {
        if (visionAnalysisCache.size >= VISION_CACHE_MAX) {
          const oldest = visionAnalysisCache.keys().next().value;
          if (oldest) visionAnalysisCache.delete(oldest);
        }
        visionAnalysisCache.set(cacheKey, content);
        return content;
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }

  return `[Não foi possível concluir a leitura visual desta imagem (${lastErr || 'modelo de visão indisponível'}).]`;
}

export async function buildMultimodalConversation(params: {
  systemPrompt: string;
  historyInput: IncomingChatMessage[];
  model: string;
  nvidiaApiKey: string;
  callNvidiaChat: CallNvidiaFn;
  stripThinkTags: StripThinkTagsFn;
  analyzeWithGemini?: (dataUrl: string, fileName?: string, userQuestion?: string) => Promise<string>;
  onAnalyzingImage?: (fileName: string) => void;
}): Promise<{
  messages: Array<Record<string, unknown>>;
  textFallbackMessages: Array<Record<string, unknown>>;
  hasImages: boolean;
  hasAnyAttachments: boolean;
}> {
  const {
    systemPrompt,
    historyInput,
    model,
    nvidiaApiKey,
    callNvidiaChat,
    stripThinkTags,
    analyzeWithGemini,
    onAnalyzingImage,
  } = params;

  const useNativeVision = isVisionCapableModel(model);
  let hasImages = false;
  let hasAnyAttachments = false;

  const lastUserIdx = (() => {
    for (let i = historyInput.length - 1; i >= 0; i--) {
      if (historyInput[i]?.role !== 'assistant') return i;
    }
    return historyInput.length - 1;
  })();

  const latestUserText = lastUserIdx >= 0 ? String(historyInput[lastUserIdx]?.content || '') : '';
  const latestUserHasImage = Array.isArray(historyInput[lastUserIdx]?.attachments)
    && historyInput[lastUserIdx].attachments!.some((attachment) => attachment.kind === 'image');
  const priorAssistantImage = !latestUserHasImage && requestsInspectionOfPreviousImage(latestUserText)
    ? findPreviousAssistantImage(historyInput, lastUserIdx)
    : null;

  const messages: Array<Record<string, unknown>> = [{ role: 'system', content: systemPrompt }];
  const textFallbackMessages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemPrompt },
  ];

  for (let i = 0; i < historyInput.length; i++) {
    const item = historyInput[i];
    const role = item.role === 'assistant' ? 'assistant' : 'user';
    const rawText = String(item.content || '');
    const currentAttachments = Array.isArray(item.attachments) ? item.attachments : [];
    const attachments = role === 'user' && i === lastUserIdx && priorAssistantImage
      ? [...currentAttachments, { ...priorAssistantImage, kind: 'image' as const, summaryNote: 'Imagem anterior gerada pelo assistente, recuperada do historico para inspecao visual.' }]
      : currentAttachments;

    if (role !== 'user' || attachments.length === 0) {
      messages.push({ role, content: rawText });
      textFallbackMessages.push({ role, content: rawText });
      continue;
    }

    hasAnyAttachments = true;
    const isLatestUserTurn = i === lastUserIdx;
    const fileSections: string[] = [];
    const visionParts: Array<Record<string, unknown>> = [];
    const visionTextSections: string[] = [];

    for (const att of attachments.slice(0, 6)) {
      const attName = sanitizeSafeFileName(att.name || 'anexo');
      const attMime = String(att.mime || 'application/octet-stream');
      const attSize = formatBytesCompact(Number(att.size || 0));

      if (att.kind === 'image') {
        hasImages = true;
        const imgUrl =
          typeof att.fullDataUrl === 'string' && att.fullDataUrl.startsWith('data:image/')
            ? att.fullDataUrl
            : typeof att.previewDataUrl === 'string' && att.previewDataUrl.startsWith('data:image/')
              ? att.previewDataUrl
              : '';

        if (isLatestUserTurn && imgUrl) {
          if (useNativeVision) {
            visionParts.push({
              type: 'image_url',
              image_url: { url: imgUrl },
            });
            fileSections.push(
              `[IMAGEM/PRINT ANEXO: ${attName} (${attMime} · ${attSize}) — enviado diretamente para sua visão multimodal]`
            );
          } else {
            onAnalyzingImage?.(attName);
            const analysis = await analyzeImageWithVisionCascade({
              nvidiaApiKey,
              dataUrl: imgUrl,
              fileName: attName,
              userQuestion: rawText,
              callNvidiaChat,
              stripThinkTags,
              analyzeWithGemini,
            });
            visionTextSections.push(
              `[VISÃO IA — ANÁLISE DO PRINT/IMAGEM "${attName}" (${attSize})]\n${analysis}\n[FIM DA ANÁLISE VISUAL]`
            );
          }
        } else {
          fileSections.push(
            att.extractedText
              ? `[IMAGEM ANTERIOR: ${attName}]\n${safeSlice(att.extractedText, 0, 1200)}`
              : `[IMAGEM ANTERIOR ANEXADA: ${attName} (${attSize})]`
          );
        }
      } else {
        const extracted = sanitizeUtf16ForJson(String(att.extractedText || '')).trim();
        fileSections.push(
          [
            `[ARQUIVO ANEXO: ${attName} (${attMime} · ${attSize}${att.summaryNote ? ` · ${att.summaryNote}` : ''})]`,
            extracted ? `--- Conteúdo Extraído ---\n${safeSlice(extracted, 0, isLatestUserTurn ? 18000 : 2500)}\n--- Fim do Arquivo ---` : '(sem texto extraível)',
          ].join('\n')
        );
      }
    }

    const baseText = [rawText.trim(), ...fileSections].filter(Boolean).join('\n\n');
    const fallbackText = [rawText.trim(), ...fileSections, ...visionTextSections]
      .filter(Boolean)
      .join('\n\n');

    if (useNativeVision && visionParts.length > 0) {
      messages.push({
        role: 'user',
        content: [{ type: 'text', text: baseText || 'Analise esta imagem.' }, ...visionParts],
      });
      // Text fallback also keeps file contents; if NIM VL rejects tools+image, caller can hydrate vision on demand
      textFallbackMessages.push({ role: 'user', content: fallbackText || 'Analise esta imagem.' });
    } else {
      messages.push({ role: 'user', content: fallbackText || 'Analise o anexo.' });
      textFallbackMessages.push({ role: 'user', content: fallbackText || 'Analise o anexo.' });
    }
  }

  return { messages, textFallbackMessages, hasImages, hasAnyAttachments };
}
