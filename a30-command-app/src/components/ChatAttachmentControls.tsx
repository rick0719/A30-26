import React, { useRef, useState } from 'react';
import {
  Archive,
  Database,
  Download,
  Eye,
  File as FileIcon,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AttachmentKind, ChatAttachment, ChatMessage } from '../types/a30';

export const MAX_CHAT_ATTACHMENTS = 5;
const MAX_CLIENT_FILE_BYTES = 18 * 1024 * 1024;

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Falha ao ler arquivo local.'));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Falha ao decodificar imagem.'));
    img.src = src;
  });
}

async function processImageFile(file: File): Promise<ChatAttachment> {
  const rawDataUrl = await readBlobAsDataUrl(file);
  const id = `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  try {
    const img = await loadImageElement(rawDataUrl);
    const maxFullDim = 1440;
    const scaleFull = Math.min(1, maxFullDim / Math.max(img.width || 1, img.height || 1));
    const fw = Math.max(1, Math.round(img.width * scaleFull));
    const fh = Math.max(1, Math.round(img.height * scaleFull));

    const canvasFull = document.createElement('canvas');
    canvasFull.width = fw;
    canvasFull.height = fh;
    const ctxFull = canvasFull.getContext('2d');
    let fullDataUrl = rawDataUrl;
    if (ctxFull) {
      ctxFull.drawImage(img, 0, 0, fw, fh);
      const isPngPrint = file.type === 'image/png' || file.name.toLowerCase().endsWith('.png');
      fullDataUrl = isPngPrint
        ? canvasFull.toDataURL('image/png')
        : canvasFull.toDataURL('image/jpeg', 0.9);
      // If compressed PNG became heavier than JPEG on large photo, fallback to high-quality JPEG
      if (isPngPrint && fullDataUrl.length > 2_400_000) {
        fullDataUrl = canvasFull.toDataURL('image/jpeg', 0.9);
      }
    }

    const maxThumbDim = 220;
    const scaleThumb = Math.min(1, maxThumbDim / Math.max(img.width || 1, img.height || 1));
    const tw = Math.max(1, Math.round(img.width * scaleThumb));
    const th = Math.max(1, Math.round(img.height * scaleThumb));
    const canvasThumb = document.createElement('canvas');
    canvasThumb.width = tw;
    canvasThumb.height = th;
    const ctxThumb = canvasThumb.getContext('2d');
    let previewDataUrl = fullDataUrl;
    if (ctxThumb) {
      ctxThumb.drawImage(img, 0, 0, tw, th);
      previewDataUrl = canvasThumb.toDataURL('image/jpeg', 0.72);
    }

    return {
      id,
      name: file.name || `print_${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}.png`,
      mime: file.type || 'image/png',
      size: file.size || Math.round((fullDataUrl.length * 3) / 4),
      kind: 'image',
      fullDataUrl,
      previewDataUrl,
      summaryNote: `${img.width}×${img.height}px · ${formatAttachmentSize(file.size)}`,
    };
  } catch {
    return {
      id,
      name: file.name || 'imagem.png',
      mime: file.type || 'image/png',
      size: file.size,
      kind: 'image',
      fullDataUrl: rawDataUrl,
      previewDataUrl: rawDataUrl,
      summaryNote: formatAttachmentSize(file.size),
    };
  }
}

export async function processFilesForChat(
  inputFiles: FileList | File[],
  existingCount = 0
): Promise<{ attachments: ChatAttachment[]; errors: string[] }> {
  const files = Array.from(inputFiles || []);
  const remaining = Math.max(0, MAX_CHAT_ATTACHMENTS - existingCount);
  const attachments: ChatAttachment[] = [];
  const errors: string[] = [];

  if (files.length > remaining) {
    errors.push(`Limite de ${MAX_CHAT_ATTACHMENTS} anexos por mensagem (restavam ${remaining} vagas).`);
  }

  for (const file of files.slice(0, remaining)) {
    if (file.size > MAX_CLIENT_FILE_BYTES) {
      errors.push(`"${file.name}" excede 18 MB.`);
      continue;
    }

    const lower = (file.name || '').toLowerCase();
    const isRasterImage =
      (file.type.startsWith('image/') && file.type !== 'image/svg+xml') ||
      /\.(png|jpe?g|webp|gif|bmp)$/i.test(lower);

    try {
      if (isRasterImage) {
        const processed = await processImageFile(file);
        attachments.push(processed);
      } else {
        const dataUrl = await readBlobAsDataUrl(file);
        const commaIdx = dataUrl.indexOf(',');
        const pureBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
        const parsed = await api.parseAttachment({
          name: file.name || 'arquivo',
          mime: file.type || 'application/octet-stream',
          size: file.size,
          base64: pureBase64,
        });
        if (parsed?.attachment) {
          attachments.push(parsed.attachment);
        }
      }
    } catch (err) {
      errors.push(
        `"${file.name}": ${err instanceof Error ? err.message : 'erro ao processar arquivo'}`
      );
    }
  }

  return { attachments, errors };
}

export function extractClipboardFiles(e: React.ClipboardEvent): File[] {
  const dt = e.clipboardData;
  if (!dt) return [];
  const out: File[] = [];
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          const hasUsefulName = file.name && file.name !== 'image.png';
          if (!hasUsefulName && file.type.startsWith('image/')) {
            const ext = file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
            const renamed = new File(
              [file],
              `print_${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}.${ext}`,
              { type: file.type }
            );
            out.push(renamed);
          } else {
            out.push(file);
          }
        }
      }
    }
  } else if (dt.files && dt.files.length > 0) {
    out.push(...Array.from(dt.files));
  }
  return out;
}

export function trimMessagesForStorage(messages: ChatMessage[], maxMessages = 80): ChatMessage[] {
  return messages.slice(-maxMessages).map((m) => {
    const trimmedTools =
      Array.isArray(m.toolSteps) && m.toolSteps.length > 0
        ? m.toolSteps.slice(0, 8).map((t) => ({
            ...t,
            output: typeof t.output === 'string' ? t.output.slice(0, 1200) : undefined,
          }))
        : undefined;
    const baseMsg: ChatMessage = trimmedTools ? { ...m, toolSteps: trimmedTools } : m;
    if (!baseMsg.attachments || baseMsg.attachments.length === 0) return baseMsg;
    return {
      ...baseMsg,
      attachments: baseMsg.attachments.map((att) => ({
        id: att.id,
        name: att.name,
        mime: att.mime,
        size: att.size,
        kind: att.kind,
        mediaUrl: att.mediaUrl,
        downloadUrl: att.downloadUrl,
        previewDataUrl:
          att.previewDataUrl && att.previewDataUrl.length <= 120_000
            ? att.previewDataUrl
            : undefined,
        extractedText:
          att.extractedText ? att.extractedText.slice(0, 2400) : undefined,
        summaryNote: att.summaryNote,
      })),
    };
  });
}

export function toApiChatMessages(
  messages: ChatMessage[],
  maxMessages = 20
): Array<{ role: 'user' | 'assistant'; content: string; attachments?: ChatAttachment[] }> {
  const sliced = messages.slice(-maxMessages);
  return sliced.map((m, idx) => {
    const isLatestTurn = idx === sliced.length - 1;
    let contentText = m.content;
    if (m.role === 'assistant' && Array.isArray(m.toolSteps) && m.toolSteps.length > 0) {
      const toolBrief = m.toolSteps
        .slice(0, 5)
        .map((t) => `${t.name}(${t.status === 'error' ? 'erro' : 'ok'})`)
        .join(', ');
      if (toolBrief && !contentText.includes('[Ferramentas usadas:')) {
        contentText = `${contentText}\n[Ferramentas usadas: ${toolBrief}]`.trim();
      }
    }
    if (!m.attachments || m.attachments.length === 0) {
      return { role: m.role, content: contentText };
    }
    return {
      role: m.role,
      content: contentText,
      attachments: m.attachments.map((att) => ({
        id: att.id,
        name: att.name,
        mime: att.mime,
        size: att.size,
        kind: att.kind,
        // Send crisp fullDataUrl ONLY on newest turn to keep subsequent payloads lean
        fullDataUrl: isLatestTurn ? att.fullDataUrl || att.previewDataUrl : undefined,
        previewDataUrl: !isLatestTurn ? att.previewDataUrl : undefined,
        extractedText: att.extractedText,
        summaryNote: att.summaryNote,
      })),
    };
  });
}

function getKindIcon(kind: AttachmentKind, name: string) {
  const lower = name.toLowerCase();
  if (kind === 'image') return <ImageIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  if (kind === 'video') return <Film className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />;
  if (kind === 'pdf') return <FileText className="w-3.5 h-3.5 text-rose-400 shrink-0" />;
  if (kind === 'office') {
    if (lower.endsWith('.xlsx') || lower.endsWith('.ods')) {
      return <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
    }
    return <FileText className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
  }
  if (kind === 'archive') return <Archive className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  if (kind === 'audio') return <Volume2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />;
  if (kind === 'binary') {
    if (/\.(db|sqlite3?)$/i.test(lower)) {
      return <Database className="w-3.5 h-3.5 text-violet-400 shrink-0" />;
    }
    return <FileIcon className="w-3.5 h-3.5 text-zinc-400 shrink-0" />;
  }
  if (/\.(py|ts|tsx|js|jsx|html|css|sh|json|sql|go|rs|java|kt)$/i.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />;
  }
  return <FileText className="w-3.5 h-3.5 text-emerald-300 shrink-0" />;
}

export const AttachFileButton: React.FC<{
  onFilesSelected: (files: FileList) => void;
  disabled?: boolean;
  isProcessing?: boolean;
  title?: string;
  compact?: boolean;
}> = ({
  onFilesSelected,
  disabled = false,
  isProcessing = false,
  title = 'Anexar foto, print ou qualquer arquivo (também aceita Ctrl+V e arrastar)',
  compact = false,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="*/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onFilesSelected(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled || isProcessing}
        title={title}
        aria-label={title}
        className={`${
          compact ? 'h-[40px] w-[40px]' : 'h-[44px] w-[44px]'
        } shrink-0 inline-flex items-center justify-center rounded-lg border border-emerald-500/25 bg-[#080D12] text-emerald-300/85 hover:text-emerald-200 hover:border-emerald-400/60 hover:bg-emerald-500/10 disabled:opacity-45 disabled:pointer-events-none transition-colors`}
      >
        {isProcessing ? (
          <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
        ) : (
          <Paperclip className="w-4 h-4" />
        )}
      </button>
    </>
  );
};

export const AttachmentPreviewTray: React.FC<{
  attachments: ChatAttachment[];
  onRemove: (id: string) => void;
  isProcessing?: boolean;
  errorText?: string | null;
}> = ({ attachments, onRemove, isProcessing = false, errorText }) => {
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  if (attachments.length === 0 && !isProcessing && !errorText) return null;

  return (
    <div className="mb-2 space-y-1.5">
      {errorText && (
        <div className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-300">
          {errorText}
        </div>
      )}
      {(attachments.length > 0 || isProcessing) && (
        <div className="flex flex-wrap items-center gap-2 p-2 rounded-lg bg-[#05080C] border border-emerald-500/20">
          {attachments.map((att) => {
            const imgSrc = att.previewDataUrl || att.fullDataUrl || att.mediaUrl;
            return (
              <div
                key={att.id}
                className="group relative flex items-center gap-2 rounded-md bg-[#080D12] border border-emerald-500/20 px-2 py-1.5 pr-7 max-w-full sm:max-w-[220px] min-w-0"
              >
                {att.kind === 'image' && imgSrc ? (
                  <button
                    type="button"
                    onClick={() => setLightboxUrl(att.fullDataUrl || att.mediaUrl || imgSrc)}
                    className="w-9 h-9 rounded overflow-hidden border border-emerald-500/25 shrink-0 bg-black/50 hover:border-emerald-400 transition-colors"
                    title="Ampliar imagem"
                  >
                    <img
                      src={imgSrc}
                      alt={att.name}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ) : (
                  <div className="w-8 h-8 rounded bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                    {getKindIcon(att.kind, att.name)}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-emerald-100 truncate">
                    {att.name}
                  </p>
                  <p className="text-[10px] font-mono text-zinc-400 truncate tabular-nums">
                    {att.summaryNote || formatAttachmentSize(att.size)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(att.id)}
                  className="absolute top-1 right-1 p-0.5 rounded text-zinc-500 hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                  title="Remover anexo"
                  aria-label="Remover anexo"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
          {isProcessing && (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-300 font-mono">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Lendo arquivo...
            </div>
          )}
        </div>
      )}

      {lightboxUrl && (
        <ImageLightboxModal src={lightboxUrl} onClose={() => setLightboxUrl(null)} />
      )}
    </div>
  );
};

export const MessageAttachmentsList: React.FC<{
  attachments?: ChatAttachment[];
}> = ({ attachments }) => {
  const [lightbox, setLightbox] = useState<{ src: string; name?: string; downloadHref?: string } | null>(null);
  const [expandedFileId, setExpandedFileId] = useState<string | null>(null);

  if (!attachments || attachments.length === 0) return null;

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-2">
        {attachments.map((att) => {
          const downloadHref = att.downloadUrl || att.mediaUrl || att.fullDataUrl;
          const imgSrc = att.mediaUrl || att.fullDataUrl || att.previewDataUrl;

          if (att.kind === 'image' && imgSrc) {
            return (
              <div
                key={att.id}
                className="group relative rounded-lg overflow-hidden border border-emerald-500/25 bg-[#05080C] hover:border-emerald-400/60 transition-colors max-w-full sm:max-w-[260px]"
              >
                <button
                  type="button"
                  onClick={() =>
                    setLightbox({
                      src: att.mediaUrl || att.fullDataUrl || imgSrc,
                      name: att.name,
                      downloadHref,
                    })
                  }
                  className="block w-full text-left"
                  title={`${att.name} — Clique para ampliar`}
                >
                  <img
                    src={imgSrc}
                    alt={att.name}
                    className="max-h-56 w-full object-contain bg-black/40 block"
                  />
                </button>
                <div className="px-2 py-1 bg-black/80 border-t border-emerald-500/15 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-emerald-200 truncate max-w-[150px]">
                    {att.name}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox({
                          src: att.mediaUrl || att.fullDataUrl || imgSrc,
                          name: att.name,
                          downloadHref,
                        })
                      }
                      className="p-0.5 text-emerald-400/80 hover:text-emerald-300"
                      title="Ampliar imagem"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                    {downloadHref && (
                      <a
                        href={downloadHref}
                        download={att.name}
                        className="p-0.5 text-emerald-400/80 hover:text-emerald-300"
                        title={`Baixar ${att.name}`}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          }

          if (att.kind === 'video' && (att.mediaUrl || att.fullDataUrl)) {
            const vidSrc = att.mediaUrl || att.fullDataUrl || '';
            return (
              <div
                key={att.id}
                className="w-full max-w-full sm:max-w-[360px] rounded-lg overflow-hidden border border-fuchsia-500/30 bg-[#05080C]"
              >
                <video
                  src={vidSrc}
                  controls
                  playsInline
                  preload="metadata"
                  poster={att.previewDataUrl}
                  className="w-full max-h-64 bg-black block"
                />
                <div className="px-2.5 py-1.5 border-t border-fuchsia-500/20 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {getKindIcon(att.kind, att.name)}
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-emerald-100 truncate">
                        {att.name}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400 truncate tabular-nums">
                        {att.summaryNote || formatAttachmentSize(att.size)}
                      </div>
                    </div>
                  </div>
                  {downloadHref && (
                    <a
                      href={downloadHref}
                      download={att.name}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-fuchsia-500/15 border border-fuchsia-500/30 text-[10px] font-mono text-fuchsia-200 hover:bg-fuchsia-500/25 shrink-0"
                    >
                      <Download className="w-3 h-3" />
                      Baixar
                    </a>
                  )}
                </div>
              </div>
            );
          }

          if (att.kind === 'audio' && (att.mediaUrl || att.fullDataUrl)) {
            const audSrc = att.mediaUrl || att.fullDataUrl || '';
            return (
              <div
                key={att.id}
                className="w-full max-w-full sm:max-w-[360px] rounded-lg border border-cyan-500/30 bg-[#05080C] p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {getKindIcon(att.kind, att.name)}
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-emerald-100 truncate">
                        {att.name}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400 truncate tabular-nums">
                        {att.summaryNote || formatAttachmentSize(att.size)}
                      </div>
                    </div>
                  </div>
                  {downloadHref && (
                    <a
                      href={downloadHref}
                      download={att.name}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-cyan-500/15 border border-cyan-500/30 text-[10px] font-mono text-cyan-200 hover:bg-cyan-500/25 shrink-0"
                    >
                      <Download className="w-3 h-3" />
                      Baixar
                    </a>
                  )}
                </div>
                <audio controls preload="metadata" src={audSrc} className="w-full h-9" />
              </div>
            );
          }

          const isExpanded = expandedFileId === att.id;
          return (
            <div key={att.id} className="w-full max-w-full sm:max-w-[360px] min-w-0">
              <div className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#05080C] border border-emerald-500/20 hover:border-emerald-400/45 transition-colors">
                <button
                  type="button"
                  onClick={() =>
                    att.extractedText
                      ? setExpandedFileId(isExpanded ? null : att.id)
                      : undefined
                  }
                  className="flex-1 flex items-center gap-2 min-w-0 text-left"
                >
                  {getKindIcon(att.kind, att.name)}
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-medium text-emerald-100 truncate">
                      {att.name}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-400 truncate tabular-nums">
                      {att.summaryNote || formatAttachmentSize(att.size)}
                    </div>
                  </div>
                </button>
                {downloadHref && (
                  <a
                    href={downloadHref}
                    download={att.name}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono text-emerald-200 hover:bg-emerald-500/25 shrink-0"
                    title={`Baixar ${att.name}`}
                  >
                    <Download className="w-3 h-3" />
                    Baixar
                  </a>
                )}
              </div>
              {isExpanded && att.extractedText && (
                <pre className="mt-1 p-2 rounded-lg bg-[#04070B] border border-emerald-500/15 text-[10px] font-mono text-zinc-300 max-h-40 overflow-auto whitespace-pre-wrap break-words">
                  {att.extractedText.slice(0, 1800)}
                </pre>
              )}
            </div>
          );
        })}
      </div>

      {lightbox && (
        <ImageLightboxModal
          src={lightbox.src}
          name={lightbox.name}
          downloadHref={lightbox.downloadHref}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
};

const ImageLightboxModal: React.FC<{
  src: string;
  name?: string;
  downloadHref?: string;
  onClose: () => void;
}> = ({ src, name, downloadHref, onClose }) => (
  <div
    className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
    onClick={onClose}
  >
    <div
      className="relative max-w-4xl max-h-[90vh] rounded-xl border border-emerald-500/35 bg-[#05080C] p-2 shadow-2xl"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
        {downloadHref && (
          <a
            href={downloadHref}
            download={name || 'imagem.png'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-black/85 border border-emerald-500/35 text-xs font-mono text-emerald-200 hover:text-white hover:border-emerald-400 transition-colors"
            title="Baixar imagem"
          >
            <Download className="w-3.5 h-3.5" />
            Baixar
          </a>
        )}
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg bg-black/80 border border-emerald-500/30 text-emerald-200 hover:text-white hover:border-emerald-400 transition-colors"
          aria-label="Fechar visualização"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <img
        src={src}
        alt={name || 'Visualização em tamanho completo'}
        className="max-h-[84vh] max-w-full rounded-lg object-contain block"
      />
    </div>
  </div>
);
